// A part's dimensions. One with a target or a tolerance is a requirement of the brief: an entry with torno's check
// `dimension`, which the app runs on each new good build and whose refs it carries there. One with neither only shows a
// size: it is torno's own, in `dimensions/<item>.json` of its storage, each with the build its refs are of, and torno
// carries those itself (`carry.ts`) after each good build, or when they are next asked for. Both are measured with the
// exact geometry, as `torno_measure` measures (`measure.ts`), and drawn by one layer of the window.

import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BriefEntry, CheckBuild, CheckResult, ItemInfo, MeasuredSize, ProjectRef, Ref, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import { carryRefs } from './carry'
import type { TornoCtx } from './context'
import type { Kernel } from './kernel'
import { ofBuild, ofShownBuild } from './features'
import { type Facts, factsIn, goodBuilds, REST, untag } from './kind'
import { askMeasure } from './measure'
import { faceIn, faceOfRest, surfacesIn } from './surface'
import { dimensionShowTool } from './tools/dimensionShow'
import { unlessAborted } from './unlessAborted'

export const DIMENSION_CHECK = 'dimension'
export const MEASURES = ['distance', 'angle', 'radius', 'diameter', 'thickness'] as const
export type DimensionMeasure = (typeof MEASURES)[number]
/** The measures taken between two ends. */
const BETWEEN: readonly DimensionMeasure[] = ['distance', 'angle']
/** The most shown sizes an item keeps. */
export const MOST_SHOWN = 100
export const SHOWN_LOST = 'A shown size was on a face this build no longer has'

/** How far off its expected value a dimension may be when nothing says: mm, and degrees for an angle. */
const TOLERANCE_MM = 0.05
const TOLERANCE_DEGREES = 0.1
/** What is compared beyond the tolerance, so that 8.05 against 8 ± 0.05 passes whatever the last bit says. */
const SLACK = 1e-6
/** The folder of torno's storage the shown sizes are in. */
const FOLDER = 'dimensions'
/** How long one measurement asked by the window or the agent has. */
const MEASURE_MS = 25_000
/** How long the list the window asks for waits for sizes to be carried before it answers with what there is. */
const LIST_WAITS_MS = 5000
/** How often, and how many times, a build is looked for in the records once it has answered. */
const RECORD_EVERY_MS = 50
const RECORD_TRIES = 200

export interface Dimension {
  measure: DimensionMeasure
  /** Refs of one item: parts, faces or edges. */
  a: Ref
  b?: Ref
  /** Of `thickness` alone: where on face `a` the wall is measured, mm in the item's frame. With none, its middle. */
  point?: number[]
}

export interface ShownSize extends Dimension {
  id: string
  /** The number of the build its refs are of. */
  of: number
}

export interface Measurement {
  value: number
  exact: boolean
  /** The two points the value is taken between, in the item's frame; null where the engine tells of none. */
  points: [Vec3, Vec3] | null
}

/** A measurement as the window is told of it. */
export interface DimensionPoints {
  build: number
  /** Whether that is the newest good build of the item. */
  current: boolean
  points: [Vec3, Vec3] | null
  value: number
  text: string
}

const ref = z.string().min(1).max(200)

/** What a requirement's check `dimension` takes. */
const checkInput = {
  measure: z.enum(MEASURES),
  a: ref.describe('A part, a face or an edge of the item, such as box/lid/F12 or box/lid/E3.'),
  b: ref.optional().describe('The other end, for distance and angle alone.'),
  point: z
    .array(z.number().min(-1e9).max(1e9))
    .length(3)
    .optional()
    .describe("For thickness alone: a point of face a, [x, y, z] in mm in the item's frame, where the wall is measured. Default: the middle of the face."),
  expected: z.number().describe('The target, in mm, or degrees for an angle.'),
  tolerance: z.number().positive().optional().describe('How far off the target may be. Default: 0.05 mm, or 0.1 degrees for an angle.')
}

// How a size is written.

const placesOf = (n: number): number => {
  const [digits, exponent] = String(n).split('e')
  return Math.max(0, (digits.split('.')[1]?.length ?? 0) - Number(exponent ?? 0))
}

/** A value with two places, or as many as the tolerance it is held to has, up to six, and no trailing zeros. */
const written = (value: number, tolerance = 0): string => String(Number(value.toFixed(Math.min(6, Math.max(2, placesOf(tolerance))))) + 0)

export function sizeText(measure: DimensionMeasure, value: number, exact: boolean, tolerance?: number): string {
  const sign = measure === 'diameter' ? '⌀ ' : measure === 'radius' ? 'R ' : ''
  return `${exact ? '' : '≈ '}${sign}${written(value, tolerance)}${measure === 'angle' ? '°' : ' mm'}`
}

/** What the check `dimension` says of a value that was measured. */
export function judge(measure: DimensionMeasure, value: number, expected: number, tolerance: number | undefined, exact: boolean): CheckResult {
  const within = tolerance ?? (measure === 'angle' ? TOLERANCE_DEGREES : TOLERANCE_MM)
  const state = Math.abs(value - expected) <= within + SLACK ? 'passing' : 'failing'
  const words = `${state === 'passing' ? 'Passing' : 'Failing'}, ${sizeText(measure, value, exact, within)} (${expected} ± ${within})`
  return { state, words, value }
}

/**
 * The params by which `dimension` holds a size the person measured in MOLDA's view (`fromSize`), or null where torno has
 * no check for it. An end that is the axis of a round face is torno's ref of that face, which torno measures from its
 * axis to another axis, and at an angle to a flat face. From an axis to a flat face it would measure between the two
 * surfaces, which is not the size the person saw, so that one has no check.
 */
export function fromSize({ measure, a, b, at }: MeasuredSize, { target, tolerance }: { target: number; tolerance?: number }): z.infer<z.ZodObject<typeof checkInput>> | null {
  const held = { expected: target, ...(tolerance === undefined ? {} : { tolerance }) }
  switch (measure) {
    case 'diameter':
    case 'radius':
      return { measure, a: a.ref, ...held }
    case 'distance':
    case 'angle':
      if (!b || (measure === 'distance' && !a.axis !== !b.axis)) return null
      return { measure, a: a.ref, b: b.ref, ...held }
    case 'wall':
      return at ? { measure: 'thickness', a: a.ref, point: at, ...held } : null
    default:
      return null
  }
}

// Measuring.

/**
 * A wall's point taken onto the plane its face is in this build. The point is where the person pressed, and a face that
 * a change to the model has moved in or out is still measured there. One that is no longer over the face is refused by
 * the engine, in words.
 */
async function onFace(out: string, facts: Facts, rest: string, point: number[]): Promise<number[]> {
  const face = faceOfRest(facts, rest)
  const surface = face && faceIn((await surfacesIn(out)) ?? {}, face.part, face.index)
  if (surface?.type !== 'plane') return point
  const length = Math.hypot(...surface.normal)
  const normal = surface.normal.map((n) => n / length)
  const off = point.reduce((sum, c, i) => sum + (c - surface.at[i]) * normal[i], 0)
  return point.map((c, i) => c - off * normal[i])
}

/** The part, face or edge a ref names of the item, held against what a build has. Throws, in words. */
function endOf(ref: Ref, item: string, facts: Facts, number: number): void {
  const asked = ref.startsWith(`${item}/`) ? ref.slice(item.length + 1) : ''
  // A tag is the face or the edge it names in this build, which says in words where it names none or several.
  const [, part, letter, digits] = REST.exec(untag(facts, asked)) ?? []
  if (part === undefined) throw new Error(`${ref} is not a part, a face or an edge of ${item}`)
  const has = Object.hasOwn(facts.parts, part) ? facts.parts[part] : undefined
  if (!has) throw new Error(`${item} has no part ${item}/${part} in #${number}`)
  if (letter !== undefined && Number(digits) >= (letter === 'F' ? has.faces : has.edges)) {
    throw new Error(`${item} has no ${letter === 'F' ? 'face' : 'edge'} ${ref} in #${number}`)
  }
}

/** The refs of a dimension, held against how many ends its measure has and what the build has. */
async function endsOf(item: ItemInfo, build: CheckBuild, { measure, a, b, point }: Dimension): Promise<{ facts: Facts; refs: Ref[] }> {
  const between = BETWEEN.includes(measure)
  if (between && b === undefined) throw new Error(`${measure} is between two ends: it needs b`)
  if (!between && b !== undefined) throw new Error(`${measure} is of a alone: it takes no b`)
  if (point !== undefined && measure !== 'thickness') throw new Error('a point is for thickness alone')
  const facts = await factsIn(build.out)
  if (!facts) throw new Error(`what is known of ${item.id}'s build #${build.number} cannot be read`)
  const refs = b === undefined ? [a] : [a, b]
  for (const one of refs) endOf(one, item.id, facts, build.number)
  return { facts, refs }
}

const isPoint = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n))

/**
 * Measures a dimension on one build of the item, held again quietly first when no engine holds it (`ofBuild`). For a
 * scene of the window, `reading` is `ofShownBuild`, which reaches an earlier build too. Rejects with why, in words.
 */
export async function measureDimension(
  ctx: TornoCtx,
  item: ItemInfo,
  context: { project: ProjectRef; build: CheckBuild; signal: AbortSignal },
  dimension: Dimension,
  reading: typeof ofShownBuild = ofBuild
): Promise<Measurement> {
  const { build, signal } = context
  const { facts, refs } = await endsOf(item, build, dimension)
  const at = dimension.point && (await onFace(build.out, facts, dimension.a.slice(item.id.length + 1), dimension.point))
  const asked = reading(ctx.host, ctx.engines, item, context, (engine: Pick<Kernel, 'query'>) =>
    askMeasure(engine, facts, { item: item.id, dir: item.dir, kind: dimension.measure, refs, at })
  )
  const told = await unlessAborted(asked, signal, `${item.id}'s build #${build.number} was not measured in time: it may still be building`)
  if (typeof told?.value !== 'number' || !Number.isFinite(told.value)) throw new Error('the engine did not answer with a measurement')
  const [from, to] = Array.isArray(told.points) ? told.points : []
  return { value: told.value, exact: told.exact === true, points: isPoint(from) && isPoint(to) ? [from, to] : null }
}

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function check(ctx: TornoCtx, item: ItemInfo, params: z.infer<z.ZodObject<typeof checkInput>>, context: { project: ProjectRef; build: CheckBuild; signal: AbortSignal }): Promise<CheckResult> {
  try {
    const { value, exact } = await measureDimension(ctx, item, context, params)
    return judge(params.measure, value, params.expected, params.tolerance, exact)
  } catch (e) {
    return { state: 'unchecked', words: `Not checked: ${whyOf(e)}` }
  }
}

// The shown sizes.

const shownShape = z.object({
  format: z.literal(1),
  shown: z.array(z.object({ id: z.string().min(1).max(20), measure: z.enum(MEASURES), a: ref, b: ref.optional(), of: z.number().int().min(0) })).max(MOST_SHOWN)
})

const unreadable = (item: string): string => `${FOLDER}/${item}.json cannot be read, so it is not written over`

const fileOf = async (ctx: TornoCtx, project: ProjectRef, item: string): Promise<string> =>
  join(await ctx.host.storage.dir(project, FOLDER), `${item}.json`)

/** The sizes shown of an item. Throws for a file that is there and cannot be read, which is then left as it is. */
async function readShown(ctx: TornoCtx, project: ProjectRef, item: string): Promise<ShownSize[]> {
  const path = await fileOf(ctx, project, item)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error(unreadable(item))
  }
  try {
    return shownShape.parse(JSON.parse(text)).shown
  } catch {
    throw new Error(unreadable(item))
  }
}

/** Writes them, whole or not at all, and tells the window. */
async function writeShown(ctx: TornoCtx, project: ProjectRef, item: string, shown: ShownSize[]): Promise<void> {
  const path = await fileOf(ctx, project, item)
  const temporary = `${path}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify({ format: 1, shown })}\n`, { flag: 'wx' })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
  ctx.host.ui.send('dimensions', { item })
}

/** One change at a time to an item's file: by project and item. */
const lines = new WeakMap<TornoCtx, Map<string, Promise<unknown>>>()
/** The newest build on which each item's carrying lost a size: by project and item, for as long as the app runs. */
const losses = new WeakMap<TornoCtx, Map<string, number>>()

const keyOf = (project: ProjectRef, item: string): string => `${project.id} ${item}`

function mapOf<T>(maps: WeakMap<TornoCtx, Map<string, T>>, ctx: TornoCtx): Map<string, T> {
  let map = maps.get(ctx)
  if (!map) maps.set(ctx, (map = new Map()))
  return map
}

function inTurn<T>(ctx: TornoCtx, project: ProjectRef, item: string, work: () => Promise<T>): Promise<T> {
  const map = mapOf(lines, ctx)
  const key = keyOf(project, item)
  const done = (map.get(key) ?? Promise.resolve()).then(work)
  map.set(
    key,
    done.catch(() => {})
  )
  return done
}

/** The item, refused in words when it is not a part of torno's. */
function partOf(ctx: TornoCtx, project: ProjectRef, id: unknown): ItemInfo {
  const item = typeof id === 'string' ? ctx.host.items.get(project, id) : null
  if (!item || item.toolkit !== ctx.host.toolkit.id || item.kind !== 'part') throw new Error(`${String(id)} is not a torno part`)
  return item
}

/** The newest good build of the item with its folder; throws, in words, with none. */
function newestOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): CheckBuild {
  const number = goodBuilds(ctx.host, project, item.id)[0]?.number
  const out = number === undefined ? null : ctx.host.builds.out(project, item.id, number)
  if (number === undefined || out === null) throw new Error(`${item.id} has no build to measure yet`)
  return { number, out }
}

/**
 * Carries the shown sizes of the item that are of an earlier build to its newest good one. One whose face or edge has no
 * like there is dropped. One that could not be asked about, as while the item is building, is kept to carry later.
 */
async function carryShown(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<void> {
  const shown = await readShown(ctx, project, item.id)
  if (shown.length === 0 || !goodBuilds(ctx.host, project, item.id)[0]) return
  const to = newestOf(ctx, project, item)
  const behind = shown.filter((one) => one.of < to.number)
  if (behind.length === 0 || !(await factsIn(to.out))) return

  const likes = new Map<ShownSize, ShownSize | null>()
  for (const from of new Set(behind.map((one) => one.of))) {
    const held = behind.filter((one) => one.of === from)
    const out = ctx.host.builds.out(project, item.id, from)
    if (out === null) {
      for (const one of held) likes.set(one, null)
      continue
    }
    const refs = [...new Set(held.flatMap((one) => (one.b === undefined ? [one.a] : [one.a, one.b])))]
    let found: Record<Ref, Ref | null>
    try {
      found = await carryRefs(ctx, refs, item, { project, from: { number: from, out }, to, signal: AbortSignal.timeout(MEASURE_MS) })
    } catch (e) {
      ctx.host.log(`the shown sizes of ${item.id} were not carried to #${to.number}: ${whyOf(e)}`)
      continue
    }
    for (const one of held) {
      const a = found[one.a]
      const b = one.b === undefined ? undefined : found[one.b]
      likes.set(one, !a || (one.b !== undefined && !b) ? null : { ...one, a, ...(b ? { b } : {}), of: to.number })
    }
  }
  if (likes.size === 0) return
  const next = shown.flatMap((one) => {
    const like = likes.get(one)
    return like === undefined ? [one] : like === null ? [] : [like]
  })
  if (next.length < shown.length) mapOf(losses, ctx).set(keyOf(project, item.id), to.number)
  await writeShown(ctx, project, item.id, next)
}

const settle = (ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<void> =>
  inTurn(ctx, project, item.id, () => carryShown(ctx, project, item))

/** Once the app has recorded a build that answered, the sizes shown of the item are carried to it. */
async function afterRecord(ctx: TornoCtx, project: ProjectRef, id: string, number: number, signal: AbortSignal): Promise<void> {
  for (let tries = 0; tries < RECORD_TRIES && !signal.aborted; tries++) {
    await new Promise((resolve) => setTimeout(resolve, RECORD_EVERY_MS).unref())
    if ((ctx.host.builds.latest(project, id)[0]?.number ?? 0) < number) continue
    return settle(ctx, project, partOf(ctx, project, id))
  }
}

const same = (a: Dimension, b: Dimension): boolean => a.measure === b.measure && a.a === b.a && a.b === b.b

/** Keeps a size shown, of the build `of` its refs are of: the one there is, when it is shown already. */
export function addShown(ctx: TornoCtx, project: ProjectRef, item: string, { measure, a, b }: Dimension, of: number): Promise<{ id: string }> {
  return inTurn(ctx, project, item, async () => {
    const shown = await readShown(ctx, project, item)
    const size: Dimension = { measure, a, ...(b === undefined ? {} : { b }) }
    const there = shown.find((one) => same(one, size))
    if (there) return { id: there.id }
    if (shown.length >= MOST_SHOWN) throw new Error(`${item} shows ${MOST_SHOWN} sizes already: remove one first`)
    const id = `s${Math.max(0, ...shown.map((one) => Number(one.id.slice(1)) || 0)) + 1}`
    await writeShown(ctx, project, item, [...shown, { id, ...size, of }])
    return { id }
  })
}

/** Measures on the newest good build and keeps the size shown: what `torno_dimension_show` does. */
export async function showMeasured(
  ctx: TornoCtx,
  project: ProjectRef,
  id: string,
  dimension: Dimension,
  signal: AbortSignal
): Promise<{ id: string; build: number; text: string }> {
  const item = partOf(ctx, project, id)
  const build = newestOf(ctx, project, item)
  const { value, exact } = await measureDimension(ctx, item, { project, build, signal }, dimension)
  await settle(ctx, project, item)
  const kept = await addShown(ctx, project, item.id, dimension, build.number)
  return { id: kept.id, build: build.number, text: sizeText(dimension.measure, value, exact) }
}

// What the window asks.

const itemBody = z.object({ item: z.string() })
const dimensionBody = z.object({ item: z.string(), measure: z.enum(MEASURES), a: ref, b: ref.optional(), of: z.number().int().positive().optional() })
const hideBody = z.object({ item: z.string(), shown: z.string() })
/** `build` is the one the scene that asks draws. */
const drawnBuild = z.number().int().positive().optional()
const pointsBody = z.union([
  z.strictObject({ item: z.string(), entry: z.string(), build: drawnBuild }),
  z.strictObject({ item: z.string(), shown: z.string(), build: drawnBuild })
])

/** The dimension an entry's check holds, and the build its verdict is of; null for one that is not to be measured. */
function entryDimension(ctx: TornoCtx, entry: BriefEntry | undefined, item: string): { dimension: Dimension; of: number } | null {
  const { check: held, verdict, scope } = entry ?? {}
  if (held?.test !== 'toolkit' || held.toolkit !== ctx.host.toolkit.id || held.check !== DIMENSION_CHECK) return null
  // With no verdict, or one that says it was not checked, the refs may name another face in the build there is.
  if (scope?.on !== 'item' || scope.item !== item || !verdict || verdict.state === 'unchecked') return null
  const params = z.object(checkInput).safeParse(held.params)
  const of = verdict.builds?.[item]
  return params.success && of !== undefined ? { dimension: params.data, of } : null
}

/** The folder of build `number` of the item; throws, in words, once it is gone. */
function keptBuild(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, number: number): CheckBuild {
  const out = ctx.host.builds.out(project, item.id, number)
  if (out === null) throw new Error(`${item.id}'s build #${number} is no longer kept`)
  return { number, out }
}

/** Measures on build `number` of the item for the window; rejects with why. */
async function pointsOn(
  ctx: TornoCtx,
  project: ProjectRef,
  item: ItemInfo,
  number: number,
  dimension: Dimension,
  reading: typeof ofShownBuild = ofBuild
): Promise<DimensionPoints> {
  const build = keptBuild(ctx, project, item, number)
  const { value, exact, points } = await measureDimension(ctx, item, { project, build, signal: AbortSignal.timeout(MEASURE_MS) }, dimension, reading)
  const current = goodBuilds(ctx.host, project, item.id)[0]?.number === number
  return { build: number, current, points, value, text: sizeText(dimension.measure, value, exact) }
}

/**
 * A dimension whose refs are of build `of`, for a scene that draws build `drawn`. One that draws an earlier build, as a
 * side of Compare does, has each ref found there and the size measured there; null where one has no like. Any other has
 * it as it is on build `of`.
 */
async function pointsFor(
  ctx: TornoCtx,
  project: ProjectRef,
  item: ItemInfo,
  { dimension, of }: { dimension: Dimension; of: number },
  drawn: number | undefined
): Promise<DimensionPoints | null> {
  if (drawn === undefined) return pointsOn(ctx, project, item, of, dimension)
  if (drawn >= of) return pointsOn(ctx, project, item, of, dimension, ofShownBuild)
  const { a, b } = dimension
  const context = { project, from: keptBuild(ctx, project, item, of), to: keptBuild(ctx, project, item, drawn), signal: AbortSignal.timeout(MEASURE_MS) }
  const like = await carryRefs(ctx, b === undefined ? [a] : [a, b], item, context, ofShownBuild)
  const there = like[a]
  const other = b === undefined ? undefined : like[b]
  if (!there || (b !== undefined && !other)) return null
  return pointsOn(ctx, project, item, drawn, { ...dimension, a: there, ...(other ? { b: other } : {}) }, ofShownBuild)
}

function handlers(ctx: TornoCtx): Record<string, (project: ProjectRef, body: unknown) => Promise<unknown>> {
  return {
    'dimensions.list': async (project, body) => {
      const item = partOf(ctx, project, itemBody.parse(body).item)
      // The carrying goes on past the wait, and the window is told when it has written.
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, LIST_WAITS_MS)))
      const carried = settle(ctx, project, item).catch((e: unknown) => ctx.host.log(whyOf(e)))
      await Promise.race([carried, late])
      clearTimeout(timer)
      const newest = goodBuilds(ctx.host, project, item.id)[0]?.number
      const lost = newest !== undefined && mapOf(losses, ctx).get(keyOf(project, item.id)) === newest ? SHOWN_LOST : false
      try {
        return { shown: await readShown(ctx, project, item.id), lost }
      } catch (e) {
        return { shown: [], lost, problem: whyOf(e) }
      }
    },
    'dimensions.measure': async (project, body) => {
      const { item: id, ...dimension } = dimensionBody.parse(body)
      const item = partOf(ctx, project, id)
      return pointsOn(ctx, project, item, newestOf(ctx, project, item).number, dimension)
    },
    'dimensions.show': async (project, body) => {
      const { item: id, of, ...dimension } = dimensionBody.parse(body)
      const item = partOf(ctx, project, id)
      // The window says which build it measured on: its refs are of that one, and are carried from it.
      const number = of ?? newestOf(ctx, project, item).number
      const out = ctx.host.builds.out(project, item.id, number)
      if (out === null) throw new Error(`${item.id}'s build #${number} is no longer kept`)
      await endsOf(item, { number, out }, dimension)
      const kept = await addShown(ctx, project, item.id, dimension, number)
      await settle(ctx, project, item)
      return kept
    },
    'dimensions.hide': async (project, body) => {
      const { item: id, shown: gone } = hideBody.parse(body)
      const item = partOf(ctx, project, id)
      await inTurn(ctx, project, item.id, async () => {
        const shown = await readShown(ctx, project, item.id)
        await writeShown(ctx, project, item.id, shown.filter((one) => one.id !== gone))
      })
      return null
    },
    // Null for whatever cannot be measured now: the layer keeps what it last drew, dimmed.
    'dimensions.points': async (project, body) => {
      const asked = pointsBody.parse(body)
      const item = partOf(ctx, project, asked.item)
      try {
        if ('entry' in asked) {
          const entry = ctx.host.brief.list(project, item.id).find((one) => one.id === asked.entry)
          const held = entryDimension(ctx, entry, item.id)
          return held ? await pointsFor(ctx, project, item, held, asked.build) : null
        }
        await settle(ctx, project, item)
        const shown = (await readShown(ctx, project, item.id)).find((one) => one.id === asked.shown)
        return shown ? await pointsFor(ctx, project, item, { dimension: shown, of: shown.of }, asked.build) : null
      } catch (e) {
        ctx.host.log(`${item.id}'s dimension was not measured: ${whyOf(e)}`)
        return null
      }
    }
  }
}

export function registerDimensions(ctx: TornoCtx): void {
  const { host } = ctx
  host.brief.registerCheck({
    id: DIMENSION_CHECK,
    kind: 'part',
    name: 'Dimension',
    description:
      "A size of a torno part, measured on each new good build with the exact geometry: distance or angle between a and b, or radius, diameter or thickness (the wall, at point when one is given) of a. expected is the target and tolerance how far off it may be (default 0.05 mm, or 0.1 degrees). Add one only with a target or a tolerance the person gave or agreed; a size that is only to be read is torno_dimension_show's.",
    input: checkInput,
    refs: ['a', 'b'],
    run: (item, params, context) => check(ctx, item, params, context),
    fromSize
  })
  for (const [op, run] of Object.entries(handlers(ctx))) {
    host.ui.handle(op, async (body, { project }) => {
      if (!project) throw new Error('No project is open.')
      return run(project, body)
    })
  }
  host.tools.register(dimensionShowTool((project, id, dimension, signal) => showMeasured(ctx, project, id, dimension, signal)))
  ;(ctx.built ??= []).push((project, item, number, signal) => {
    void afterRecord(ctx, project, item, number, signal).catch((e: unknown) => ctx.host.log(`the shown sizes of ${item} were not carried to #${number}: ${whyOf(e)}`))
  })
}
