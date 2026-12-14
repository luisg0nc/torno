// `torno_try_params`: what a part gives with other values of its `Params`. The engine builds the model as it stands, in
// a process of its own that keeps nothing, in a hold of the item's turn, and answers the measurements and checks asked
// for there. It changes nothing (not the model, not the values the person tries, not the build on show), and everything
// it answers is said to be of the trial. A trial has no face or edge of any build to give, so it is asked about whole
// parts by name alone. Ported from torno's `try_params`.

import type { ItemInfo, ProjectRef, ToolDef, ToolReply } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from '../context'
import { changesBetween } from '../diff'
import type { TrialAnswer, TrialQuery, TrialResult } from '../kernel'
import { factsOf, factsOfScene } from '../kind'
import { checkReading } from '../checkReading'
import { type Measured, reading } from '../measure'
import { triedSaid } from '../paramRows'
import { foldersOfNow } from '../reads'
import { fieldsOf, latestGood, MOST_FIELDS, MOST_TEXT, triesFor, type Value, valuesOf, without } from '../tries'

const MEASURES = ['bbox', 'volume', 'area', 'mass', 'distance'] as const
const CHECKS = ['overlap', 'clearance', 'interference', 'mesh', 'overhang', 'thin', 'bed'] as const
/** The checks that are of the print layout where the model has one. */
const PRINTING: readonly string[] = ['overhang', 'thin', 'bed']
/** The most of each, so that both stay within the 20 queries a trial of the engine's carries. */
const MOST_EACH = 10
const OVERHANG_ANGLE = 45

const word = z.string().max(200)

const input = {
  item: z.string().max(40).describe('The id of the torno part.'),
  set: z
    .record(z.string().max(100), z.union([z.number(), z.boolean(), z.string().max(MOST_TEXT)]))
    .describe('The fields of Params to change, such as {"wall": 2.4, "lid": false}.'),
  measure: z
    .array(z.strictObject({ kind: z.enum(MEASURES), a: word, b: word.optional(), density: z.number().positive().optional(), layout: word.optional() }))
    .max(MOST_EACH)
    .optional()
    .describe('Measurements of whole parts by name, such as [{"kind": "bbox", "a": "lid"}]. distance takes a and b.'),
  check: z
    .array(
      z.strictObject({
        kind: z.enum(CHECKS),
        a: word.optional(),
        b: word.optional(),
        angle: z.number().optional(),
        min: z.number().positive().optional(),
        size: z.array(z.number().positive()).length(3).optional(),
        layout: word.optional()
      })
    )
    .max(MOST_EACH)
    .optional()
    .describe('Checks: overlap and clearance take a and b; mesh, overhang and thin (with min) take a; interference and bed (with size) take neither.')
}

export type TryInput = z.infer<z.ZodObject<typeof input>>
type Check = NonNullable<TryInput['check']>[number]
type Measure = NonNullable<TryInput['measure']>[number]

const DESCRIPTION =
  "Try other values of a torno part's Params without changing anything: the model is built apart with them, with the measurements and checks asked for answered of that trial, and thrown away. Use it to choose a value before editing the model. Nothing is kept: not the values, not a build."

/** Said to the agent instead of an answer. */
class Refusal extends Error {}

/** A name of a whole part: a trial has no face, edge or mark of any build to give. */
function partName(value: string | undefined): void {
  if (value === undefined || (value !== '' && !value.includes('/'))) return
  throw new Refusal(`A trial is asked about whole parts by name, such as lid: a face or an edge, such as ${JSON.stringify(value)}, is of a build, not of a trial.`)
}

function measureQuery({ kind, a, b, density }: Measure, layout: string): TrialQuery {
  partName(a)
  partName(b)
  if ((kind === 'distance') !== (b !== undefined)) throw new Refusal(kind === 'distance' ? 'distance is between two parts: give b.' : `${kind} is of a alone: leave b out.`)
  const end = (name: string): { ref: string } => ({ ref: `${layout}:${name}` })
  return { name: 'measure', args: { kind, a: end(a), ...(b === undefined ? {} : { b: end(b) }), ...(density === undefined ? {} : { density }) } }
}

function checkQuery({ kind, a, b, angle, min, size }: Check, layout: string): TrialQuery {
  partName(a)
  partName(b)
  const two = kind === 'overlap' || kind === 'clearance'
  const whole = kind === 'bed' || kind === 'interference'
  if (two && b === undefined) throw new Refusal(`${kind} is of two parts: give b.`)
  if (!two && b !== undefined) throw new Refusal(`${kind} is of ${whole ? 'the whole layout' : 'the part a alone'}: leave b out.`)
  if (whole !== (a === undefined)) throw new Refusal(whole ? `${kind} is of the whole layout: leave a out.` : `${kind} is of the part a: give a.`)
  if (kind === 'thin' && min === undefined) throw new Refusal('thin needs min, the least wall in mm.')
  if (kind === 'bed' && size === undefined) throw new Refusal('bed needs size, the bed in mm: [256, 256, 256].')
  const extra = kind === 'overhang' ? { angle: angle ?? OVERHANG_ANGLE } : kind === 'thin' ? { min } : kind === 'bed' ? { size } : {}
  return { name: 'check', args: { kind, layout, ...(a === undefined ? {} : { a }), ...(b === undefined ? {} : { b }), ...extra } }
}

/** One answer in a line, worded as a measurement and a check are. */
function lineOf(asked: { measure: Measure } | { check: Check }, answer: TrialAnswer | undefined): string {
  const given = 'measure' in asked ? asked.measure : asked.check
  const label = [given.kind, given.a, given.b].filter(Boolean).join(' ')
  if (!answer?.ok) return `${label}: not answered${answer ? `: ${answer.error.message}` : ''}`
  const said =
    'measure' in asked
      ? reading(answer.result as Measured, [{ text: asked.measure.a }, ...(asked.measure.b === undefined ? [] : [{ text: asked.measure.b }])])
      : checkReading(asked.check, answer.result as object)
  return said ?? `${label}: the engine did not answer with that`
}

/** Why a trial that failed did, in a line or a few. */
function failure({ error }: Extract<TrialResult, { ok: false }>, tried: string): Refusal {
  const { kind, message, traceback } = error
  if (kind === 'cancelled') return new Refusal(`Tried ${tried} and threw it away: the trial was cancelled (${message}).`)
  const passing = ['busy', 'no_room', 'timeout', 'crash', 'not_ready'].includes(kind)
  const last = (traceback ?? '').split('\n').filter((line) => line.trim() !== '').slice(-3).join('\n')
  return new Refusal(`Tried ${tried} and threw it away, nothing changed: it ${passing ? 'could not be tried: ' : 'did not build: '}${message}${last ? `\n${last}` : ''}`)
}

async function tried(ctx: TornoCtx, project: ProjectRef, { item: id, set, measure = [], check = [] }: TryInput, signal: AbortSignal): Promise<string> {
  const { host, engines } = ctx
  const names = Object.keys(set)
  if (names.length === 0 || names.length > MOST_FIELDS) throw new Refusal('try_params needs set, the fields to change: {"set": {"wall": 2.4}}.')
  const item: ItemInfo | null = host.items.get(project, id)
  if (!item) throw new Refusal(`The project has no item ${JSON.stringify(id)}.`)
  if (item.toolkit !== host.toolkit.id || item.kind !== 'part') throw new Refusal(`${id} is not a torno part.`)
  const good = latestGood(host, project, id)
  const [facts, fields] = await Promise.all([factsOf(host, project, good), fieldsOf(host, project, good)])
  if (!facts || !fields) throw new Refusal(`${id} has no good build to try other values on yet: call mcp__molda__build_wait first.`)

  const layoutOf = (wanted: string | undefined, printing: boolean): string => {
    const layout = wanted ?? (printing && fields.layouts.includes('print') ? 'print' : facts.layout)
    if (!fields.layouts.includes(layout)) throw new Refusal(`${id} has no layout ${JSON.stringify(layout)}; its layouts are ${fields.layouts.join(', ')}.`)
    return layout
  }
  const asked = [...measure.map((one) => ({ measure: one })), ...check.map((one) => ({ check: one }))]
  const queries = asked.map((one) =>
    'measure' in one ? measureQuery(one.measure, layoutOf(one.measure.layout, false)) : checkQuery(one.check, layoutOf(one.check.layout, PRINTING.includes(one.check.kind)))
  )

  const own = without(await triesFor(ctx, project, item), new Set(names))
  const values: Record<string, Value> = { ...valuesOf(own), ...set }
  const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Refusal('The trial was cancelled.')), { once: true }))
  const turn = host.builds.hold(project, id, async (over) => {
    const reads = await foldersOfNow(host, project, item)
    return engines.trial(item.dir, `${id}.py`, values, AbortSignal.any([over, signal]), queries, reads)
  })
  // The app's own words, as of a hold that took too long.
  const result = await Promise.race([turn, stopped]).catch((e: unknown) => {
    throw e instanceof Refusal ? e : new Refusal(e instanceof Error ? e.message : String(e))
  })

  const params = result.ok ? result.scene.params : fields.params
  const fieldNamed = (name: string) => params.find((one) => one.name === name)
  const said = names.map((name) => {
    const field = fieldNamed(name)
    return triedSaid(name, set[name], field?.default, field?.editable === 'float')
  })
  if (!result.ok) throw failure(result, `${said.join(', ')} on ${id}`)

  const refused = result.scene.dropped.filter((one) => names.includes(one.name))
  if (refused.length > 0) {
    const offered = result.scene.params.filter((one) => one.editable).map((one) => one.name)
    throw new Refusal(`Nothing to answer: ${refused.map((one) => `${one.name}: ${one.reason}`).join('; ')}. The fields that can be tried: ${offered.join(', ') || 'none'}.`)
  }
  const standing = Object.entries(own)
    .filter(([name]) => Object.hasOwn(result.scene.applied, name))
    .map(([name, one]) => triedSaid(name, one.value, one.default, fieldNamed(name)?.editable === 'float'))
  return [
    `Tried ${said.join(', ')} on ${id} and threw it away: nothing is changed or kept, and these are of the trial, not of any build.`,
    ...(standing.length > 0 ? [`The person's own tries stand with it: ${standing.join(', ')}.`] : []),
    // A trial draws nothing, so its scene names no layout: its parts are those of the one a build would draw.
    ...changesBetween(facts, factsOfScene({ ...result.scene, layout: result.scene.layouts[0] })),
    ...asked.map((one, i) => lineOf(one, result.answers[i]))
  ].join('\n')
}

export function tryParamsTool(ctx: TornoCtx): ToolDef<typeof input> {
  return {
    name: 'try_params',
    description: DESCRIPTION,
    input,
    run: async (args, { project, signal }): Promise<ToolReply> => {
      try {
        return { text: await tried(ctx, project, args, signal) }
      } catch (e) {
        if (e instanceof Refusal) return { text: e.message, refused: true }
        throw e
      }
    }
  }
}
