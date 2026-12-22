// `torno_measure`: the engine measures a part's last good build, and the answer is said in one line, worded as torno
// words a dimension (`measureTool` of torno's app). Nothing is taken for exact that the engine does not say is.
//
// An engine may hold no build: after a reopen, or once it was ended or started again. It is then built quietly, which
// the app hears nothing of, if the item's sources are still those of its last good build, and reads of other items what
// that build read. It runs in a hold of the item's turn, so no build of the app's runs beside it.

import type { BuildRecord, ItemInfo, MainHost, ProjectRef, ToolDef, ToolReply, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { Engines } from './engines'
import { isBusy, type Kernel, KernelError } from './kernel'
import { type Facts, factsOf, factsOfScene, goodBuilds, kindWords, lastLine, untag } from './kind'
import { foldersOfRecord, sameSources } from './reads'
import { overridesOfRecord } from './tries'

/** The time one measurement has, a quiet build with it. */
export const MEASURE_MS = 30_000

const KINDS = ['distance', 'angle', 'radius', 'diameter', 'thickness', 'bbox', 'volume', 'area', 'mass'] as const
type Kind = (typeof KINDS)[number]
const BETWEEN: readonly Kind[] = ['distance', 'angle']

/** No coordinate is further from the origin than this, mm: the engine's own rule (`FARTHEST` in `queries.py`). */
const coordinate = z.number().min(-1e9).max(1e9)
const point = z.array(coordinate).length(3)
const ref = z.string().max(200)
const end = z.union([ref, z.strictObject({ point }), z.strictObject({ ref, point })])

const input = {
  item: z.string().max(40).optional().describe('The part item, such as box. Then a and b name parts of it (lid, lid/F12) as the other torno tools do; left out, give them whole (box/lid, box/lid/F12).'),
  kind: z.enum(KINDS).describe('What to measure.'),
  a: end.describe(
    'A ref of a part, a face or an edge (box/lid, box/lid/F12, box/lid/E3), or {"point": [x, y, z]} in mm in the item\'s frame. For thickness it may be {"ref": a face, "point": a point on that face}.'
  ),
  b: end.optional().describe('The other end, for distance and angle alone. At least one of a and b is a ref.'),
  density: z.number().positive().optional().describe('For mass, in g/cm³. Default: PLA, 1.24.')
}

export type MeasureInput = z.infer<z.ZodObject<typeof input>>
type End = MeasureInput['a']

const DESCRIPTION =
  "Measure a torno part on its last good build, with the exact geometry: distance and angle between a and b; radius, diameter, thickness (the wall at face a: at its centre, or at the point given with it), bbox, volume, area or mass of a. Answers one line with the value, its unit and how it was taken; ≈ or 'approximate' marks a value that is not exact."

/** Said to the agent instead of an answer. */
class Refusal extends Error {}

/** A ref of an item, of a part, or of a face or an edge: `<item>[/<part>[/F<i>|/E<j>|/@<tag>]]`. */
const REF = /^([a-z][a-z0-9-]{0,39})(?:\/([^/\s]+)(\/[FE]\d{1,6}|\/@[A-Za-z_][A-Za-z0-9_.-]*)?)?$/

interface Target {
  /** As the agent named it: the ref, or the point when there is no ref. */
  text: string
  ref?: { item: string; part?: string; rest: string }
  /** The point itself, or with a ref the point of it where it is measured. */
  point?: number[]
}

/** A ref of an item the agent named by its part: `lid/F12` is `box/lid/F12` of the item box. A whole ref stays as it is. */
const inItem = (item: string | undefined, ref: string): string => (item === undefined || ref.startsWith(`${item}/`) ? ref : `${item}/${ref}`)

function inItems(item: string | undefined, value: End): End {
  if (item === undefined) return value
  if (typeof value === 'string') return inItem(item, value)
  return 'ref' in value ? { ...value, ref: inItem(item, value.ref) } : value
}

function targetOf(value: End): Target {
  if (typeof value !== 'string' && !('ref' in value)) return { text: vector(value.point), point: value.point }
  const { ref: named, point: at } = typeof value === 'string' ? { ref: value, point: undefined } : value
  const [, item, part, sub = ''] = REF.exec(named) ?? []
  if (item === undefined) {
    throw new Refusal(`${JSON.stringify(named)} is not a ref torno measures: give a part, a face or an edge, such as box/lid, box/lid/F12 or box/lid/E3.`)
  }
  return { text: named, ref: { item, part, rest: part === undefined ? '' : `${part}${sub}` }, ...(at ? { point: at } : {}) }
}

/** The item of this id, refused when it is not a torno part. */
function partOf(host: MainHost, project: ProjectRef, id: string): ItemInfo {
  const item = host.items.get(project, id)
  if (!item) throw new Refusal(`The project has no item ${JSON.stringify(id)}.`)
  if (item.toolkit !== host.toolkit.id) throw new Refusal(`${id} is not a torno part: torno_measure measures torno’s parts alone.`)
  return item
}

/** Waits for `work` no longer than the measurement has; then `words` say why there is no answer. */
type InTime = <T>(work: Promise<T>, words: string | (() => string)) => Promise<T>

interface Asking {
  host: MainHost
  project: ProjectRef
  engines: Engines
  inTime: InTime
  /** The time of the measurement, as it is said. */
  seconds: string
  kind: Kind
  density?: number
  item: string
  /** The item's folder. */
  dir: string
  /** The item's newest good build. */
  good: BuildRecord
  ends: Target[]
}

const unread = ({ item, seconds }: Asking): string => `${item}'s sources could not be read within ${seconds}; measure again in a moment.`

/** Whether the item's sources are those of its last good build, as far as the app can tell in the time. */
const sourcesStill = (asking: Asking): Promise<boolean> =>
  asking.inTime(sameSources(asking.host, asking.project, asking.good), unread(asking))

const changed = (item: string): Refusal => new Refusal(`${item} changed since its last build: call mcp__molda__build_wait, then measure.`)

/** Refuses a ref the build has no part for, and a distance that would be of where the engine put the parts. */
function checkParts({ kind, item, ends }: Pick<Asking, 'kind' | 'item' | 'ends'>, facts: Facts): void {
  const names = Object.keys(facts.parts).join(', ')
  for (const { ref } of ends) {
    if (!ref) continue
    if (ref.part === undefined) throw new Refusal(`${item} is a whole item: name a part of it, or a face or an edge. Its parts are ${names}.`)
    if (!Object.hasOwn(facts.parts, ref.part)) throw new Refusal(`${item} has no part ${ref.part}; its parts are ${names}.`)
  }
  // A part is moved, never turned: an angle is the same, and so is what is of one part.
  const parts = ends.map((one) => one.ref?.part)
  if (kind !== 'distance' || parts[0] === parts[1]) return
  const moved = parts.find((part) => part !== undefined && facts.parts[part].moved)
  if (moved !== undefined) {
    throw new Refusal(
      `torno moved ${moved} for display (the parts overlapped as the model placed them), so a distance to it from outside it is torno's, not the model's: measure within one part, or give the model an assembly(p) that places the parts.`
    )
  }
}

const slowEngine = (seconds: string): string => `the engine did not answer within ${seconds}; the part may be too large for this measurement`

/** What is asked of an engine that holds a build. */
type Query = Pick<Asking, 'kind' | 'density' | 'dir' | 'item' | 'inTime' | 'seconds' | 'ends'>

/**
 * One measurement of the build `engine` holds, whose facts are `facts`, between refs of the item: what a dimension is
 * measured with (`dimensions.ts`). It rejects with why, in words. A `no_build` of the engine's passes as it is, so that
 * whoever asked can build it again.
 */
export function askMeasure(
  engine: Pick<Kernel, 'query'>,
  facts: Facts,
  { item, dir, kind, refs, at }: { item: string; dir: string; kind: MeasureInput['kind']; refs: string[]; at?: number[] }
): Promise<Measured> {
  const inTime: InTime = (work) => work
  // `at` is the point of the first end where a wall is measured.
  const ends = refs.map((one, i) => ({ ...targetOf(one), ...(i === 0 && at ? { point: at } : {}) }))
  return query({ kind, item, dir, inTime, seconds: `${MEASURE_MS / 1000} s`, ends }, engine, facts) as Promise<Measured>
}

/** Asks the engine, in its own refs: the layout the build draws before each. */
async function query(asking: Query, engine: Pick<Kernel, 'query'>, facts: Facts): Promise<unknown> {
  const { kind, density, dir, item, inTime, seconds, ends } = asking
  checkParts(asking, facts)
  const { layout } = facts
  const slow = slowEngine(seconds)
  const ask = (name: string, args: object): Promise<unknown> => inTime(engine.query(name, args, { dir }), slow)
  const wire = ({ ref, point }: Target): { ref?: string; layout?: string; point?: number[] } =>
    ref ? { ref: `${layout}:${untag(facts, ref.rest)}`, ...(point ? { point } : {}) } : { layout, point }
  try {
    const [a, b] = ends.map(wire)
    // A wall is measured at a point of its face: with none given, at its centre, which the engine refuses when it is
    // not on it.
    if (kind === 'thickness' && a.ref !== undefined && a.point === undefined) {
      const face = (await ask('describe', { ref: a.ref })) as { kind?: unknown; center?: number[] } | null
      if (face?.kind === 'face') a.point = face.center
    }
    return await ask('measure', { kind, a, ...(b ? { b } : {}), ...(density === undefined ? {} : { density }) })
  } catch (e) {
    if (e instanceof Refusal || (e instanceof KernelError && e.kind === 'no_build')) throw e
    if (e instanceof KernelError && e.kind === 'timeout' && !isBusy(e)) throw new Refusal(slow)
    const words = e instanceof Error ? e.message : String(e)
    // Of a centre taken here, the engine's words would be of a point the agent never gave.
    const [first] = ends
    if (kind === 'thickness' && first.point === undefined && /^the point is .+: give a point on the face$/.test(words)) {
      throw new Refusal(
        `the centre of ${first.text} is not on the face (a hole or a ring is there): give a as {"ref": "${first.text}", "point": [x, y, z]}, with a point on the face.`
      )
    }
    // The engine's words, with its refs and folders said as the agent knows them.
    throw new Refusal(words.replaceAll(`${layout}:`, '').replaceAll(dir, item))
  }
}

/** The answer of the build the engine holds, if it holds the last good one; null when it holds none to ask. */
async function askHeld(asking: Asking): Promise<{ reply: unknown } | null> {
  const { engines, dir, item, good, inTime, seconds, host, project } = asking
  const held = engines.of(dir, good.number)
  const facts = held
    ? await inTime(factsOf(host, project, good), `what is known of ${item}'s last build could not be read within ${seconds}; measure again in a moment.`)
    : null
  if (!held || !facts) return null
  try {
    return { reply: await query(asking, held, facts) }
  } catch (e) {
    if (e instanceof KernelError && e.kind === 'no_build') return null
    throw e
  }
}

/** What a hold of the item's turn is at, for the words of a measurement whose time is up. */
type Phase = 'waiting' | 'reading' | 'building' | 'asking'

/** Builds the last good build again in the engine, for it alone, and asks it. For a hold of the item's turn. */
async function buildAndAsk(asking: Asking, signal: AbortSignal, at: (now: Phase) => void): Promise<unknown> {
  at('building')
  const { engines, dir, item, good, project, host } = asking
  // With the values that build was made with: without them it would be another model.
  const result = await engines.quietly(dir, `${item}.py`, signal, overridesOfRecord(good), foldersOfRecord(host, project, good))
  const made = engines.built(dir)
  if (!result.ok) {
    // Cancelled: the hold is over, or the engine was ended.
    if (result.error.kind === 'cancelled') throw changed(item)
    // Looked up again: of a folder the app pruned while it built, the engine could only say what it did not find.
    foldersOfRecord(host, project, good)
    const why = lastLine(result.error.traceback) || lastLine(result.error.message)
    // Of an environment that is not made, the reason says all of it.
    const what = result.error.kind === 'not_ready' ? '' : `${kindWords(result.error.kind)}: `
    throw new Refusal(`${item} could not be built to measure it: ${what}${why}`)
  }
  at('reading')
  // However long it takes: of sources that were saved while it built, the engine holds what no record is of, and it is
  // given no number.
  if (!(await sameSources(host, project, good))) throw changed(item)
  engines.confirm(dir, good.number, made)
  at('asking')
  const engine = engines.of(dir, good.number)
  if (!engine) throw changed(item)
  try {
    return await query(asking, engine, factsOfScene(result.scene))
  } catch (e) {
    if (e instanceof KernelError) throw new Refusal(e.message.replaceAll(dir, item))
    throw e
  }
}

/** The answer of the build the engine holds, built quietly first when it holds none. */
async function answerOf(asking: Asking): Promise<unknown> {
  const { engines, dir, item, inTime, seconds, host, project } = asking
  // Counted before the engine is asked: one it is given from here on may be asked in the hold.
  const built = engines.built(dir)
  const now = await askHeld(asking)
  if (now) return now.reply
  if (!(await sourcesStill(asking))) throw changed(item)

  let phase: Phase = 'waiting'
  const turn = host.builds.hold(project, item, async (signal) => {
    phase = 'reading'
    // The turn may have taken a while to come, and a build of the app's may have been the last good one meanwhile.
    const now = { ...asking, good: goodBuilds(host, project, item)[0] ?? asking.good }
    if (!(await sourcesStill(now))) throw changed(item)
    // Another measurement, or that build, may have given the engine one.
    if (engines.built(dir) !== built) {
      phase = 'asking'
      const given = await askHeld(now)
      if (given) return given.reply
    }
    return buildAndAsk(now, signal, (at) => (phase = at))
  })
  const refused = turn.catch((e: unknown) => {
    // The app's own words, as of a hold that took too long.
    throw e instanceof Refusal ? e : new Refusal(e instanceof Error ? e.message : String(e))
  })
  // The hold goes on when the time is up, and what it builds is there for the next measurement to find.
  return inTime(refused, () => {
    if (phase === 'reading') return unread(asking)
    if (phase === 'asking') return slowEngine(seconds)
    const more = `that takes more than ${seconds}: measure again in a moment.`
    if (phase === 'building') return `${item} is being built so that it can be measured, and ${more}`
    const { status } = host.builds.state(project, item)
    if (status === 'building' || status === 'pending') return `${item} is building: call mcp__molda__build_wait, then measure.`
    return `${item} waits its turn to be built so that it can be measured, and ${more}`
  })
}

async function measured(host: MainHost, engines: Engines, project: ProjectRef, args: MeasureInput, inTime: InTime, seconds: string): Promise<string> {
  const { kind, density } = args
  const between = BETWEEN.includes(kind)
  if (between && args.b === undefined) throw new Refusal(`${kind} is between two ends: give b.`)
  if (!between && args.b !== undefined) throw new Refusal(`${kind} is of a alone: leave b out.`)
  const ends = [args.a, ...(args.b === undefined ? [] : [args.b])].map((end) => targetOf(inItems(args.item, end)))
  if (kind !== 'thickness' && ends.some((one) => one.ref && one.point)) {
    throw new Refusal('a ref with a point is for thickness alone: give each end as a ref or as a point.')
  }
  const items = ends.flatMap((one) => (one.ref ? [one.ref.item] : []))
  // The item named says which item points are in.
  if (items.length === 0 && args.item !== undefined) items.push(args.item)
  if (items.length === 0) {
    throw new Refusal(between ? 'a or b must be a ref: it says which item the points are in.' : 'a must be a ref: it says which item is measured.')
  }
  const [{ id: item, dir }, other] = items.map((id) => partOf(host, project, id))
  if (other && other.id !== item) throw new Refusal(`a is of ${item} and b of ${other.id}: both ends of a measurement are in one item.`)

  for (let tries = 0; ; tries++) {
    const good = goodBuilds(host, project, item)[0]
    if (!good) throw new Refusal(`${item} has no build to measure yet.`)
    // A good build with nothing to draw is of a model with no statement in it.
    if (!good.scene) throw new Refusal(`${item} has no part yet: its model file defines none.`)
    const landed = engines.landed(dir)
    const building = engines.building(dir)
    let reply: unknown
    let refusal: unknown
    try {
      reply = await answerOf({ host, project, engines, inTime, seconds, kind, density, item, dir, good, ends })
    } catch (e) {
      refusal = e
    }
    // A build that landed meanwhile may be what was answered, or refused, of: all of it is asked again, once.
    if (engines.landed(dir) !== landed) {
      if (tries === 0) continue
      throw new Refusal(`${item} was built again while it was measured: measure again.`)
    }
    if (refusal !== undefined) throw refusal
    const line = reading(reply as Measured, ends)
    if (line === null) throw new Refusal('the engine did not answer with a measurement')
    const { status, number } = host.builds.state(project, item)
    if (building || engines.building(dir) || status === 'building') return `${line}. ${item} is building: measured on #${good.number}, its last good build.`
    // A save settles for a moment before its build starts.
    if (status === 'pending') return `${line}. ${item} has a change not built yet: measured on #${good.number}.`
    if (status === 'failed') return `${line}. ${item} #${number} failed: measured on #${good.number}, its last good build.`
    return line
  }
}

/** Measures in at most `limitMs`. Never rejects for what the engine or the build makes of it: that is refused in words. */
export async function measure(host: MainHost, engines: Engines, project: ProjectRef, args: MeasureInput, limitMs = MEASURE_MS): Promise<ToolReply> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), limitMs)))
  const inTime: InTime = async <T>(work: Promise<T>, words: string | (() => string)): Promise<T> => {
    const first = await Promise.race([work.then((value) => ({ value })), late])
    if (first === 'late') throw new Refusal(typeof words === 'string' ? words : words())
    return first.value
  }
  try {
    return { text: await measured(host, engines, project, args, inTime, `${limitMs / 1000} s`) }
  } catch (e) {
    if (e instanceof Refusal) return { text: e.message, refused: true }
    throw e
  } finally {
    clearTimeout(timer)
  }
}

export function measureTool(host: MainHost, engines: Engines): ToolDef<typeof input> {
  return {
    name: 'measure',
    description: DESCRIPTION,
    input,
    run: (args, { project }) => measure(host, engines, project, args)
  }
}

// The reading, as torno writes it.

/** What the engine answers `measure` with (`engine/src/torno_kernel/measure.py`). */
export interface Measured {
  kind?: Kind
  value?: number
  how?: string
  exact?: boolean
  points?: Vec3[]
  /** Of a wall: how far the point was moved onto its face, mm. */
  moved?: number
  /** Of a mass: the volume it is of, mm³. */
  volume?: number
  min?: number[]
  max?: number[]
  size?: number[]
}

/** At most four significant digits and no trailing zeros, as the engine writes its numbers. Under a millionth is 0. */
function number(value: number): string {
  if (Math.abs(value) < 1e-6) return '0'
  const decimals = 3 - Math.floor(Math.log10(Math.abs(value)))
  if (decimals <= 0) {
    const step = 10 ** -decimals
    return String(Math.round(value / step) * step)
  }
  const text = value.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '')
  return text === '-0' ? '0' : text
}

const vector = (v: readonly number[]): string => `(${v.map(number).join(', ')})`
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isVec = (value: unknown): value is number[] => Array.isArray(value) && value.length === 3 && value.every(finite)

/**
 * A measurement in a line: the value, how it was taken, and of what. `≈` and `approximate` wherever the engine does not
 * say the value is exact. Null for a reply that is no measurement.
 */
export function reading(measured: Measured, [a, b]: Pick<Target, 'text'>[]): string | null {
  const ends = b ? `${a.text} to ${b.text}` : a.text
  const how = typeof measured?.how === 'string' ? measured.how : ''
  const exact = measured?.exact === true
  const about = exact ? '' : '≈ '
  // Said once: a way that already says it is approximate is not followed by the word.
  const roughly = exact || /approximate/.test(how) ? '' : ', approximate'
  if (measured?.kind === 'bbox') {
    const { size, min, max } = measured
    if (!isVec(size) || !isVec(min) || !isVec(max)) return null
    const taken = [how, roughly.replace(/^, /, '')].filter(Boolean).join(', ')
    return [`bbox ${about}${size.map(number).join(' × ')} mm`, `from ${vector(min)} to ${vector(max)}`, taken, ends].filter(Boolean).join(', ')
  }
  const { kind, value } = measured ?? {}
  if (!finite(value)) return null
  switch (kind) {
    case 'distance':
      return `${about}${number(value)} mm ${how}${roughly}, ${ends}`
    case 'angle':
      return `${about}${number(value)}° ${how}${roughly}, ${ends}`
    case 'radius':
    case 'diameter': {
      // Of a radius the way is what the thing is, which its ref says already: said only when it says which radius.
      const which = /^(cylinder|circle|sphere)$/.test(how) || how === '' ? '' : ` (${how})`
      return `${about}${kind === 'diameter' ? '⌀' : 'R'} ${number(value)} mm${which}${roughly}, ${ends}`
    }
    case 'thickness': {
      const at = measured.points?.[0]
      const moved = finite(measured.moved) && number(measured.moved) !== '0' ? ` (the point was moved ${number(measured.moved)} mm onto the face)` : ''
      return `${about}${number(value)} mm ${how}${roughly}, ${isVec(at) ? `${a.text} at ${vector(at)}` : a.text}${moved}`
    }
    case 'volume':
      return `volume ${about}${number(value)} mm³ ${how}${roughly}, ${ends}`
    case 'area':
      return `area ${about}${number(value)} mm² ${how}${roughly}, ${ends}`
    case 'mass':
      return `mass ${about}${number(value)} g, ${how}${roughly}, ${ends}${finite(measured.volume) ? ` (volume ${about}${number(measured.volume)} mm³)` : ''}`
    default:
      return null
  }
}
