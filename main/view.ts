// A part cut open or drawn apart. Both are the app's scene controls, for display alone: nothing is rebuilt or moved.
// The window asks here for the parts' boxes (what an explode goes by) and for the loops a plane cuts (the cut faces its
// layer draws), measured by the engine on the build the scene draws. The agent has `torno_view`, which pictures a part cut
// or apart, or takes the person to it, and `torno_section`, which says in words what a plane cuts, of a part and of a
// scan beside it. torno calls the app's `scene.show` from `torno_view`'s own call and nowhere else.

import { join } from 'node:path'
import type { CheckBuild, ItemInfo, Plane, ProjectRef, SceneControls, ToolDef, ToolReply, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from './context'
import { type Axis, cutAlong, CUT_AXES, planeText } from '../ui/shared/cut'
import { boxOf } from '../ui/shared/parts'
import { explodeOffsets, type ExplodePart, type ExplodeState, EXPLODED_NOTE, explodeText, isExploded, nothingApart } from '../ui/shared/explode'
import { ofShownBuild } from './features'
import { type Facts, factsIn, factsOf, goodBuilds, TAG_REST, unlitWords } from './kind'
import { labelOf } from './layouts'
import { compose, inverse, transformOf } from './scans/align'
import { originOf, scanDir, vector as scanVector } from './scans/kind'
import { movedForDisplay, placedAgainst, placement, Refusal, ROUGH, scanFor } from './scans/tools'
import { unlessAborted } from './unlessAborted'

export const BOTH = 'A part cut and drawn apart reads wrong: ask for one'
/** How long the engine has to cut a build, built again quietly when none holds it. */
const CUT_MS = 25_000
/** The most refs the app lets an item's offsets name. */
const MOST_MOVED = 500
/** What the engine says of a part with no solid. */
const SURFACE = 'outline of the surface: the part is not a solid'
/** How often, and how many times, a build is looked for in the records once it has answered. */
const RECORD_EVERY_MS = 50
const RECORD_TRIES = 200

export interface CutLoop {
  /** `[u, v]` along the plane's axes. */
  points: Array<[number, number]>
  closed: boolean
  /** Positive of a loop that bounds material, negative of a hole; null of one that is open. */
  area: number | null
}

export interface CutPart {
  part: string
  ref: string
  loops: CutLoop[]
  area: number | null
  areaExact: boolean
  solid: boolean
}

/** What the window's layer draws a cut from. */
export interface CutAnswer {
  build: number
  /** A point `[u, v]` of a loop is `origin + u·x + v·y` in the item's frame. */
  plane: { origin: Vec3; normal: Vec3; x: Vec3; y: Vec3 }
  parts: CutPart[]
}

/** What `explode.parts` answers; null with nothing built. */
export interface PartsAnswer {
  build: number
  parts: ExplodePart[]
}

/** What the window is told of a part's "As printed" alternate (`printed.ts`): null for a build with none. */
export interface LayoutAnswer {
  build: number
  /** The layout the build draws, with its refs: what the Layout choice's first option is. */
  first: { name: string; label: string }
  /** The other contents of the build to look at, in the order of the model's layouts. */
  alternates: Array<{ name: string; label: string }>
  printed: { bed: [number, number] | null; parts: ExplodePart[] } | null
}

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The item, refused in words when it is not a part of torno's. */
function itemOf(ctx: TornoCtx, project: ProjectRef, id: unknown): ItemInfo {
  const item = typeof id === 'string' ? ctx.host.items.get(project, id) : null
  if (!item || item.toolkit !== ctx.host.toolkit.id || item.kind !== 'part') throw new Error(`${String(id)} is not a torno part`)
  return item
}

/** The newest good build of the item with what is known of it; null with none. */
async function newestOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<{ build: CheckBuild; facts: Facts } | null> {
  const number = goodBuilds(ctx.host, project, item.id)[0]?.number
  const out = number === undefined ? null : ctx.host.builds.out(project, item.id, number)
  if (number === undefined || out === null) return null
  const facts = await factsIn(out)
  return facts ? { build: { number, out }, facts } : null
}

/** Build `number` of the item, as a side of Compare draws it, with what is known of it; throws, in words. */
async function drawnOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, number: number): Promise<{ build: CheckBuild; facts: Facts }> {
  const out = ctx.host.builds.out(project, item.id, number)
  if (out === null) throw new Error(`${item.id}'s build #${number} is no longer kept`)
  const facts = await factsIn(out)
  if (!facts || Object.keys(facts.parts).length === 0) throw new Error(`${item.id}'s build #${number} has nothing to cut`)
  return { build: { number, out }, facts }
}

async function builtOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<{ build: CheckBuild; facts: Facts }> {
  const newest = await newestOf(ctx, project, item)
  if (!newest || Object.keys(newest.facts.parts).length === 0) throw new Error(`${item.id} has nothing built yet`)
  return newest
}

/**
 * What an explode moves, each by its ref: a part in no group, and a group as one body by its own ref, with the box round
 * its parts, standing where its first part does. The scene's offset of a group's ref moves all under it, so its parts
 * keep their places in it.
 */
function partsOf(item: ItemInfo, { build, facts }: { build: CheckBuild; facts: Facts }): ExplodePart[] {
  const boxes = Object.entries(facts.parts).map(([name, { bbox }]) => {
    if (!bbox) throw new Error(`${item.id}'s build #${build.number} does not say where its parts are: build it again`)
    return [name, bbox] as const
  })
  const groupOf = new Map<string, NonNullable<Facts['groups']>[number]>()
  for (const group of facts.groups ?? []) for (const part of group.parts) if (Object.hasOwn(facts.parts, part)) groupOf.set(part, group)
  const bodies: ExplodePart[] = []
  const placed = new Set<string>()
  for (const [name, bbox] of boxes) {
    const group = groupOf.get(name)
    if (!group) bodies.push({ ref: `${item.id}/${name}`, bbox })
    else if (!placed.has(group.ref)) {
      placed.add(group.ref)
      bodies.push({ ref: `${item.id}/${group.ref}`, bbox: boxOf(boxes.filter(([member]) => groupOf.get(member) === group).map(([member, box]) => ({ ref: `${item.id}/${member}`, bbox: box }))) })
    }
  }
  return bodies
}

/** Asks the engine that holds the build, with the engine's folders and layout said as the app knows them. */
async function queried<T>(
  ctx: TornoCtx,
  project: ProjectRef,
  item: ItemInfo,
  { build, facts }: { build: CheckBuild; facts: Facts },
  signal: AbortSignal,
  name: string,
  args: object
): Promise<T> {
  const over = AbortSignal.any([signal, AbortSignal.timeout(CUT_MS)])
  const asked = ofShownBuild(ctx.host, ctx.engines, item, { project, build, signal: over }, (engine) => engine.query(name, args, { dir: item.dir }))
  try {
    return (await unlessAborted(asked, over, `${item.id}'s build #${build.number} was not cut in time: it may still be building`)) as T
  } catch (e) {
    throw new Error(whyOf(e).replaceAll(`${facts.layout}:`, '').replaceAll(item.dir, item.id))
  }
}

interface EngineCut {
  plane: CutAnswer['plane']
  parts: Array<{ part: string; loops: CutLoop[]; area: number | null; areaExact: boolean; how: string }>
}

const engineCut = ({ at, normal }: Plane): { origin: Vec3; normal: Vec3 } => ({ origin: at, normal })

/** What a plane in the item's frame cuts of each part of its newest good build, or of build `number`. */
async function cutOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, plane: Plane, signal: AbortSignal, number?: number): Promise<CutAnswer> {
  const of = number === undefined ? await builtOf(ctx, project, item) : await drawnOf(ctx, project, item, number)
  const { layout, parts } = of.facts
  const told = await queried<EngineCut>(ctx, project, item, of, signal, 'section', { layout, plane: engineCut(plane), parts: Object.keys(parts) })
  return {
    build: of.build.number,
    plane: told.plane,
    parts: told.parts.map(({ part, loops, area, areaExact, how }) => ({
      part,
      ref: `${item.id}/${part}`,
      loops: loops.map(({ points, closed, area }) => ({ points, closed, area })),
      area,
      areaExact,
      solid: how !== SURFACE
    }))
  }
}

// Where the plane crosses a scan, held to the rules of the scans' other tools (`scans/tools.ts`).

interface ScanLines {
  polylines: Array<{ points: Array<[number, number]>; closed: boolean }>
  omitted: number
  bounds: { min: [number, number]; max: [number, number] } | null
}

const said = (n: number): string => String(Math.round(n * 100) / 100 + 0)
const vector = (v: readonly number[]): string => `(${v.map(said).join(', ')})`
const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

async function scanWords(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, scanId: string, plane: Plane, signal: AbortSignal): Promise<string[]> {
  const scan = await scanFor(ctx, project, scanId)
  const standing = await placedAgainst(ctx, project, scan, item.id)
  const newest = await builtOf(ctx, project, item)
  // One part moved for display is enough: the scan's lines would be held against all of them.
  const moved = Object.keys(newest.facts.parts).find((name) => newest.facts.parts[name].moved)
  if (moved !== undefined) throw new Refusal(movedForDisplay(moved))
  const told = await queried<ScanLines & { plane: CutAnswer['plane'] }>(ctx, project, item, newest, signal, 'scan_section', {
    layout: newest.facts.layout,
    plane: engineCut(plane),
    scan: {
      id: scan.id,
      path: join(await scanDir(ctx, project, scan), 'mesh.bin'),
      transform: compose(inverse(transformOf(ctx.host.items.frame(project, item.id)!)), transformOf(standing.frame!)),
      ignore: [],
      only: null
    }
  })
  const origin = await originOf(ctx, project, scan)
  const head = `${standing.rough ? ROUGH : ''}${origin === 'scan' ? 'scan' : 'mesh'} ${scan.id}:`
  const how = placement({ scan, standing, origin })
  if (told.polylines.length === 0 || !told.bounds) return [`${head} the plane does not cross it.`, how]
  const closed = told.polylines.filter((line) => line.closed).length
  const left = told.omitted > 0 ? `, ${told.omitted} shorter left out` : ''
  return [
    `${head} ${many(told.polylines.length, 'line')} (${closed} closed${left}), from ≈ ${scanVector(told.bounds.min)} to ${scanVector(told.bounds.max)} mm.`,
    `Of the plane's own axes, u is along ${vector(told.plane.x)} and v along ${vector(told.plane.y)}, from ${vector(told.plane.origin)}.`,
    how
  ]
}

function partLine({ part, loops, area, areaExact, solid }: CutPart): string {
  if (loops.length === 0) return `${part}: not cut`
  const about = areaExact ? '' : '≈ '
  const size = area === null ? 'no area (an outline is open)' : `${about}${said(area)} mm²`
  return solid ? `${part}: ${many(loops.length, 'loop')}, ${size}` : `${part}: not a solid, ${many(loops.length, 'outline')}, ${size}`
}

// The tools.

const coordinate = z.number().min(-1e9).max(1e9)
const triple = z.array(coordinate).length(3)
const axis = z.enum(CUT_AXES)
const planeInput = z.union([z.strictObject({ axis, at: coordinate }), z.strictObject({ at: triple, normal: triple })])

type PlaneInput = z.infer<typeof planeInput>

function planeOf(given: PlaneInput): Plane {
  if ('axis' in given) return cutAlong(given.axis as Axis, given.at)
  if (Math.hypot(...given.normal) === 0) throw new Error("a plane's normal is not zero")
  return { at: given.at as Vec3, normal: given.normal as Vec3 }
}

const explodeInput = z.union([
  z.number().min(0).max(1),
  z.strictObject({ amount: z.number().min(0).max(1), axis: z.enum(['centre', 'x', 'y', 'z']).optional(), scale: z.number().min(0.25).max(4).optional() })
])

const explodeOf = (given: z.infer<typeof explodeInput>): ExplodeState => ({
  axis: 'centre',
  scale: 1,
  ...(typeof given === 'number' ? { amount: given } : given)
})

const viewInput = {
  item: z.string().min(1).max(40).optional().describe('The part item, such as box, as the other torno tools take it. Then view may be left out (the part itself), and ref may name a part of it (lid) or a face (lid/F3).'),
  view: z.string().min(1).max(200).optional().describe('As the look tool takes it: a torno part (box), one of its views (box/scene) or assembly. Left out with item: the part itself.'),
  ref: z.string().min(1).max(200).optional().describe('What to frame. With assembly and a section or an explode, it says which part (with item, which part of it).'),
  section: planeInput
    .nullable()
    .optional()
    .describe("Cut the part: {axis, at} takes away what is beyond that coordinate along the axis; {at, normal} takes away the side the normal points to. mm, in the item's frame. null: not cut."),
  explode: explodeInput.optional().describe('Draw the parts apart, for display: an amount from 0 to 1, or {amount, axis (centre, x, y, z), scale (0.25 to 4)}.'),
  show: z.boolean().optional().describe('true: take the person there, with the cut or the explode set in their window. Otherwise you get a picture and their view is left as it is.')
}

/** The item a section or an explode is of: the view's, or with the assembly the ref's. */
function viewedItem(ctx: TornoCtx, project: ProjectRef, view: string, ref: string | undefined, item?: string): ItemInfo {
  if (item !== undefined) return itemOf(ctx, project, item)
  const head = view.split('/')[0]
  const named = head === 'assembly' || head === 'map' ? ref?.split('/')[0] : head
  if (named === undefined) throw new Error('Say which part: give a ref of it with the assembly')
  return itemOf(ctx, project, named)
}

/** What of a tag the 3D view does not draw, where the ref is one (`box/lid/@top`): the words say the tag is good all the same. */
async function lackedOfTag(ctx: TornoCtx, project: ProjectRef, ref: string | undefined): Promise<string[]> {
  const [item, ...rest] = ref?.split('/') ?? []
  const [, part, tag] = TAG_REST.exec(rest.join('/')) ?? []
  if (item === undefined || part === undefined) return []
  try {
    const facts = await factsOf(ctx.host, project, goodBuilds(ctx.host, project, item)[0])
    const lacked = facts && unlitWords(facts, part, tag)
    return lacked ? [lacked] : []
  } catch {
    return []
  }
}

async function viewed(ctx: TornoCtx, args: z.infer<z.ZodObject<typeof viewInput>>, project: ProjectRef, signal: AbortSignal): Promise<ToolReply> {
  const { section, show } = args
  if (args.view === undefined && args.item === undefined) throw new Error('Say what to look at: give item, or view such as box, box/scene or assembly.')
  const view = args.view ?? args.item!
  // With the item, a ref is of it as the other tools take one: `lid` is `box/lid`; a whole ref stays as it is.
  const ref = args.item === undefined || args.ref === undefined || args.ref === args.item || args.ref.startsWith(`${args.item}/`) ? args.ref : `${args.item}/${args.ref}`
  const explode = args.explode === undefined ? undefined : explodeOf(args.explode)
  if (section && isExploded(explode)) throw new Error(BOTH)
  const spec: { view: string; ref?: string; controls?: Record<string, Partial<SceneControls>> } = { view, ...(ref === undefined ? {} : { ref }) }
  const words: string[] = await lackedOfTag(ctx, project, ref)
  let about = view
  if (section !== undefined || explode !== undefined) {
    const item = viewedItem(ctx, project, view, ref, args.item)
    const controls: Partial<SceneControls> = {}
    spec.controls = { [item.id]: controls }
    if (section) {
      const plane = planeOf(section)
      controls.clip = plane
      about = `${item.id}: ${planeText(plane)}.`
      // A picture waits for nothing a layer loads: the window has the cut faces before it is asked for one.
      try {
        ctx.host.ui.send('section.loops', { project: project.id, item: item.id, plane, answer: await cutOf(ctx, project, item, plane, signal) })
      } catch (e) {
        words.push(`The cut faces are not drawn: ${whyOf(e)}`)
      }
    } else if (isExploded(explode)) {
      const parts = partsOf(item, await builtOf(ctx, project, item))
      const why = nothingApart(explode, parts)
      if (why !== null) {
        throw new Error(
          why === 'one part'
            ? `Nothing of ${item.id} can be drawn apart: it has fewer than two parts.`
            : `Nothing of ${item.id} is drawn apart from the centre: its parts share it. Give an axis, such as {"amount": 0.5, "axis": "z"}.`
        )
      }
      const offsets = Object.fromEntries(Object.entries(explodeOffsets(parts, explode)).filter(([, by]) => by.some((n) => n !== 0)))
      if (Object.keys(offsets).length > MOST_MOVED) throw new Error(`${item.id} has more parts to move than the ${MOST_MOVED} the app draws apart.`)
      controls.offsets = offsets
      about = `${item.id}: ${explodeText(explode)}.`
      words.push(EXPLODED_NOTE)
    } else about = `${item.id}: whole and as assembled.`
  }
  if (show) {
    await ctx.host.scene.show(project, spec)
    return { text: [`Shown to the person, or offered to them if they are busy. ${about}`, ...words].join('\n') }
  }
  const picture = await ctx.host.scene.look(project, spec)
  return { text: [about === view ? `A picture of ${view}.` : about, ...words].join('\n'), images: [{ data: picture.data, mimeType: picture.mimeType }] }
}

const sectionInput = {
  item: z.string().describe('The id of a torno part.'),
  plane: planeInput.describe("{axis, at} or {at, normal}, mm, in the item's frame."),
  scan: z.string().optional().describe('The id of a torno mesh, a scan or a model: where the same plane crosses it is said too, in the part’s frame.')
}

async function sectioned(ctx: TornoCtx, args: z.infer<z.ZodObject<typeof sectionInput>>, project: ProjectRef, signal: AbortSignal): Promise<ToolReply> {
  const item = itemOf(ctx, project, args.item)
  const plane = planeOf(args.plane)
  const cut = await cutOf(ctx, project, item, plane, signal)
  const scan = args.scan === undefined ? [] : await scanWords(ctx, project, item, args.scan, plane, signal)
  return { text: [`${item.id} #${cut.build}, ${planeText(plane)}:`, ...cut.parts.map(partLine), ...scan].join('\n') }
}

const refusing = async (reply: Promise<ToolReply>): Promise<ToolReply> => reply.catch((e: unknown) => ({ text: whyOf(e), refused: true }))

function tools(ctx: TornoCtx): [ToolDef<typeof viewInput>, ToolDef<typeof sectionInput>] {
  return [
    {
      name: 'view',
      description:
        'Look inside a torno part: picture it cut by a plane (section) or with its parts drawn apart (explode), never both, or with show: true take the person there. For display only: nothing is rebuilt and no measure changes.',
      input: viewInput,
      run: (args, { project, signal }) => refusing(viewed(ctx, args, project, signal))
    },
    {
      name: 'section',
      description:
        "What a plane cuts of a torno part, in words, from the exact geometry of its last good build: each part's loops and area. With scan, also where the plane crosses that mesh (a scan or a model), in the part's frame.",
      input: sectionInput,
      run: (args, { project, signal }) => refusing(sectioned(ctx, args, project, signal))
    }
  ]
}

/** Once the app has recorded a build that answered, the window is told, so that a cut is asked for again. */
async function afterRecord(ctx: TornoCtx, project: ProjectRef, item: string, number: number, signal: AbortSignal): Promise<void> {
  for (let tries = 0; tries < RECORD_TRIES && !signal.aborted; tries++) {
    await new Promise((resolve) => setTimeout(resolve, RECORD_EVERY_MS).unref())
    if ((ctx.host.builds.latest(project, item)[0]?.number ?? 0) < number) continue
    ctx.host.ui.send('section', { project: project.id, item })
    return
  }
}

const partsBody = z.object({ item: z.string() })
const loopsBody = z.object({ item: z.string(), plane: z.strictObject({ at: triple, normal: triple }), build: z.number().int().positive().optional() })

export function registerView(ctx: TornoCtx): void {
  const { host } = ctx
  const handle = (op: string, run: (project: ProjectRef, body: unknown) => Promise<unknown>): void =>
    host.ui.handle(op, async (body, { project }) => {
      if (!project) throw new Error('No project is open.')
      return run(project, body)
    })
  handle('explode.parts', async (project, body): Promise<PartsAnswer | null> => {
    const item = itemOf(ctx, project, partsBody.parse(body).item)
    const newest = await newestOf(ctx, project, item)
    return newest ? { build: newest.build.number, parts: partsOf(item, newest) } : null
  })
  handle('layout', async (project, body): Promise<LayoutAnswer | null> => {
    const item = itemOf(ctx, project, partsBody.parse(body).item)
    const newest = await newestOf(ctx, project, item)
    if (!newest) return null
    const { printed, layout } = newest.facts
    const record = goodBuilds(ctx.host, project, item.id).find(({ number }) => number === newest.build.number)
    return {
      build: newest.build.number,
      first: { name: layout, label: labelOf(layout) },
      alternates: (record?.alternates ?? []).map(({ name, label }) => ({ name, label })),
      printed: printed ? { bed: printed.bed, parts: printed.parts.map(({ name, bbox }) => ({ ref: `${item.id}/${name}`, bbox })) } : null
    }
  })
  handle('section.loops', async (project, body) => {
    const asked = loopsBody.parse(body)
    const item = itemOf(ctx, project, asked.item)
    return cutOf(ctx, project, item, planeOf(asked.plane), new AbortController().signal, asked.build)
  })
  const [view, section] = tools(ctx)
  host.tools.register(view)
  host.tools.register(section)
  ;(ctx.built ??= []).push((project, item, number, signal) => {
    void afterRecord(ctx, project, item, number, signal).catch((e: unknown) => ctx.host.log(`the window was not told of ${item} #${number}: ${whyOf(e)}`))
  })
}
