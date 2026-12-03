// The agent's tools for scans, and how each scan stands, which the panel shows too. A scan is a mesh someone measured:
// nothing told of one is exact, every number taken from it is said with ≈ and to 0.1 mm, every answer says how the
// scan is placed, and nothing is asked of the engine where the scan or the part is not placed, or of a part that torno
// moved for display. The engine is handed the scan with the transform that puts it in the part's frame, which comes of
// the two items' frames. The words of the answers are torno's (`mcp/scanTools.ts`, dev at 253a5578).

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ItemInfo, ProjectRef, ToolDef, ToolReply, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from '../context'
import { ofBuild } from '../features'
import { factsIn, goodBuilds, REST } from '../kind'
import { compose, inverse, transformOf } from './align'
import { goneWords, lastFailure, sourceState, type SourceState } from './import'
import { keptScans } from './kept'
import { type Imported, originOf, readImported, readScanJson, scanDir, SCAN_KIND, type ScanOrigin, shownSource, sourcePath,type Standing, standingOf, tenth, vector } from './kind'

/** Said to the agent, or the person, instead of an answer. */
export class Refusal extends Error {}

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const count = (n: number): string => n.toLocaleString('en-US')

// How a scan stands.

export interface ScanStatus {
  /** The source as it is shown (`shownSource`); null when `scan.json` cannot be read. */
  source: { path: string; outside: boolean; state: SourceState; words: string | null } | null
  /** Whether the mesh was measured or drawn; null when `scan.json` cannot be read. */
  origin: ScanOrigin | null
  imported: Pick<Imported, 'unit' | 'up' | 'assumed' | 'triangles' | 'reduced' | 'missing'> | null
  importing: boolean
  /** Why the last import of this run failed. */
  failed: string | null
  standing: Standing
  problem?: string
}

const CHANGED = 'The source has changed since it was imported: it is read again only on Import again'

export const scansOf = (ctx: TornoCtx, project: ProjectRef): ItemInfo[] =>
  ctx.host.items.list(project).filter((item) => item.toolkit === ctx.host.toolkit.id && item.kind === SCAN_KIND)

export async function statusOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<ScanStatus> {
  const read = await readImported(ctx, project, item)
  const status: ScanStatus = {
    source: null,
    origin: await originOf(ctx, project, item),
    imported: read
      ? { unit: read.unit, up: read.up, assumed: read.assumed, triangles: read.triangles, reduced: read.reduced, ...(read.missing ? { missing: read.missing } : {}) }
      : null,
    importing: ctx.host.jobs.state(project, item.id) !== null,
    failed: lastFailure(project, item),
    standing: await standingOf(ctx, project, item)
  }
  try {
    const path = sourcePath(project, item.dir, (await readScanJson(item)).source)
    const shown = shownSource(project, path)
    // Before any import there is nothing the source could differ from.
    const state = read ? await sourceState(path, read) : await stat(path).then(() => 'same' as const, () => 'missing' as const)
    status.source = { ...shown, state, words: state === 'missing' ? goneWords(shown.path) : state === 'changed' ? CHANGED : null }
  } catch (e) {
    status.problem = whyOf(e)
  }
  return status
}

const upWords = (up: string, assumed: boolean): string => `${up.toUpperCase()} up${assumed ? ' (assumed)' : ''}`

const KINDS: Record<ScanOrigin, string> = { scan: ' (scan)', model: " (model, someone's drawing)" }

function line(id: string, { source, origin, imported, importing, standing, problem }: ScanStatus): string {
  const outside = source?.outside ? ', outside the project, which the project depends on' : ''
  const from = !source ? (problem ?? 'its source is not known') : source.words ? `${source.words}${outside}` : `source ${source.path}${outside}${imported ? ', as imported' : ''}`
  const mesh = imported
    ? `${count(imported.triangles)} triangles${imported.reduced ? `, reduced from ${count(imported.reduced.from)}` : ''}, ${imported.unit}${imported.assumed.unit ? ' (assumed)' : ''}, ${upWords(imported.up, imported.assumed.up)}`
    : 'not imported'
  const without = imported?.missing ? [`not beside it: ${imported.missing.join(', ')}`] : []
  return `${id}${origin ? KINDS[origin] : ''}: ${[from, mesh, ...without, ...(importing ? ['being imported'] : []), standing.told ?? standing.words].join('; ')}.`
}

const NO_SCANS = 'This project has no meshes: the person adds one with New item on the Map, which asks for the file, or make one with item_new, kind scan of toolkit torno, input {source, origin}.'

/** The scans an adopted workspace kept that are not items yet: the person is told of them in the adoption's notice. */
async function keptLines(ctx: TornoCtx, project: ProjectRef): Promise<string[]> {
  let kept
  try {
    kept = await keptScans(ctx, project)
  } catch (e) {
    return [`The kept meshes of the old workspace could not be read: ${whyOf(e)}`]
  }
  if (kept.length === 0) return []
  return [
    'Kept from the old workspace, not items yet. Make one with item_new, kind scan of toolkit torno, with the id and input given: the app asks the person about each.',
    ...kept.map((one) => `- ${one.id ?? 'no id free'} (${one.name}, of ${one.part}): ${one.refused === null ? `input ${JSON.stringify(one.input)}` : `cannot be made now: ${one.refused}`}`)
  ]
}

async function listed(ctx: TornoCtx, project: ProjectRef): Promise<string> {
  const lines = await Promise.all(scansOf(ctx, project).map(async (item) => line(item.id, await statusOf(ctx, project, item))))
  const kept = await keptLines(ctx, project)
  return lines.length + kept.length === 0 ? NO_SCANS : [...lines, ...kept].join('\n')
}

// A part against a scan.

/** The scan named, imported and at rest. */
export async function scanFor(ctx: TornoCtx, project: ProjectRef, id: string): Promise<ItemInfo> {
  const scans = scansOf(ctx, project)
  const scan = scans.find((one) => one.id === id)
  if (!scan) {
    throw new Refusal(`The project has no mesh ${JSON.stringify(id)}${scans.length > 0 ? `; its meshes: ${scans.map((one) => one.id).join(', ')}` : ''}.`)
  }
  if (ctx.host.jobs.state(project, id)) throw new Refusal(`${id} is being imported: ask again when that is done.`)
  if (!(await readImported(ctx, project, scan))) throw new Refusal(`${id} is not imported: the person presses Import again on its Mesh panel.`)
  return scan
}

/** The torno part of this id; refused when it is none. */
export function partItem(ctx: TornoCtx, project: ProjectRef, id: string): ItemInfo {
  const item = ctx.host.items.get(project, id)
  if (!item || item.toolkit !== ctx.host.toolkit.id || item.kind !== 'part') throw new Refusal(`${id} is not a torno part.`)
  return item
}

export const movedForDisplay = (name: string): string =>
  `torno moved ${name} for display (the parts overlapped as the model placed them), so where the mesh is against it there is torno's, not the model's: give the model an assembly(p) that places the parts, or take a part torno did not move.`

/** How the scan stands, refused unless it and the item it is held against are both placed. */
export async function placedAgainst(ctx: TornoCtx, project: ProjectRef, scan: ItemInfo, id: string): Promise<Standing> {
  const standing = await standingOf(ctx, project, scan)
  if (!standing.frame) {
    throw new Refusal(`${scan.id} is not placed, so nothing says where it is against ${id}: the person places it with Floor or Pairs on its Mesh panel, or use item_place.`)
  }
  if (!ctx.host.items.frame(project, id)) {
    throw new Refusal(`${id} is not placed, and a mesh is placed in the project: place ${id} too (item_place, or Place in the Assembly).`)
  }
  return standing
}

/** A part of the newest good build of an item, which torno has not moved for display: only there is a scan against it. */
export async function partOfBuild(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, named: string | undefined) {
  const good = goodBuilds(ctx.host, project, item.id)[0]
  const out = good ? ctx.host.builds.out(project, item.id, good.number) : null
  if (!good || out === null) throw new Refusal(`${item.id} has no build to check yet.`)
  const facts = await factsIn(out)
  if (!facts) throw new Refusal(`What is known of ${item.id}'s build #${good.number} cannot be read.`)
  const names = Object.keys(facts.parts)
  const name = named ?? (names.length === 1 ? names[0] : undefined)
  if (name === undefined) throw new Refusal(`${item.id} is a whole item: name a part of it. Its parts are ${names.join(', ')}.`)
  if (!Object.hasOwn(facts.parts, name)) throw new Refusal(`${item.id} has no part ${name}; its parts are ${names.join(', ')}.`)
  const part = facts.parts[name]
  if (part.moved) throw new Refusal(movedForDisplay(name))
  return { name, faces: part.faces, layout: facts.layout, build: { number: good.number, out } }
}

type PartOfBuild = Awaited<ReturnType<typeof partOfBuild>>

interface Asked {
  item: ItemInfo
  scan: ItemInfo
  part: PartOfBuild
  standing: Standing
  /** Whether the mesh was measured or drawn; null when `scan.json` cannot be read. */
  origin: ScanOrigin | null
  /** As the agent names the part. */
  named: string
}

async function asked(ctx: TornoCtx, project: ProjectRef, partRef: string, scanId: string): Promise<Asked> {
  const scan = await scanFor(ctx, project, scanId)
  const [id, name, ...below] = partRef.split('/')
  if (below.length > 0) throw new Refusal(`${partRef} is a face or an edge: name a whole part, such as ${id}/${name}.`)
  const item = partItem(ctx, project, id)
  const part = await partOfBuild(ctx, project, item, name)
  const standing = await placedAgainst(ctx, project, scan, id)
  return { item, scan, part, standing, origin: await originOf(ctx, project, scan), named: `${id}/${part.name}` }
}

/** Asks the engine that holds the part's build about the scan, put in the part's frame by the two items' frames. */
async function query<T>(ctx: TornoCtx, project: ProjectRef, { item, scan, part, standing }: Asked, name: string, args: object, signal: AbortSignal): Promise<T> {
  const partFrame = ctx.host.items.frame(project, item.id)!
  const wire = {
    id: scan.id,
    path: join(await scanDir(ctx, project, scan), 'mesh.bin'),
    transform: compose(inverse(transformOf(partFrame)), transformOf(standing.frame!)),
    ignore: [],
    only: null
  }
  try {
    return (await ofBuild(ctx.host, ctx.engines, item, { project, build: part.build, signal }, (engine) =>
      engine.query(name, { layout: part.layout, part: part.name, ...args, scan: wire }, { dir: item.dir })
    )) as T
  } catch (e) {
    // The engine's words, with its refs and folders said as the app knows them.
    throw new Refusal(whyOf(e).replaceAll(`${part.layout}:`, '').replaceAll(item.dir, item.id))
  }
}

/** What is said of every number taken from a mesh. Only a scan is a measurement: a model is somebody's drawing. */
const APPROXIMATE: Record<ScanOrigin, string> = {
  scan: 'A scan is a mesh measured by a phone or a scanner: nothing from it is exact.',
  model: "This mesh is a model, someone's drawing, which may itself be off: nothing here is a measurement of the real thing."
}
const UNKNOWN_ORIGIN = 'scan.json cannot be read, so whether this mesh was measured or drawn is not known: rely on none of it.'

/** What the mesh's points and triangles are called in an answer: only what is known to be one is a scan. */
const nounOf = ({ origin }: Pick<Asked, 'origin'>): string => (origin === 'scan' ? 'scan' : 'mesh')

export const ROUGH = 'rough placement, do not rely on it: '

const heading = (tool: string, of: string, { scan, part, standing }: Asked): string =>
  `${tool} ${of} vs ${scan.id} (#${part.build.number}): ${standing.rough ? ROUGH : ''}`

export const placement = ({ scan, standing, origin }: Pick<Asked, 'scan' | 'standing' | 'origin'>): string =>
  `${scan.id} is ${standing.told ?? standing.words}. ${origin ? APPROXIMATE[origin] : UNKNOWN_ORIGIN}`

/** A distance or a depth taken from a scan: to the tenth, and of less than half of one that it is under a tenth. */
const about = (mm: number): string => (Math.abs(mm) < 0.05 ? 'under 0.1 mm' : `≈ ${tenth(mm)} mm`)

const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`

/** What `scan_clash` answers (`engine/src/torno_kernel/scanclash.py`), as far as it is read here. */
interface Clashed {
  points: { candidates: number; checked: number; touching: number }
  inside: {
    count: number
    crossing: number
    crossingAtLeast: boolean
    clusters: Array<{ count: number; centre: Vec3; depth?: number; at?: Vec3; under?: string }>
    clustersOmitted: number
  }
  crossings?: { triangles?: { candidates: number; checked: number; every: number } }
  deepest: { depth: number; at: Vec3; under: string } | null
  nearest: { distance: number; face: string } | null
  sampling: { every: number; partial: boolean; seconds?: number; measured?: number; retakesFailed?: number }
}

/**
 * A clash in a line: how many scan points are inside the part and in how many clusters, the deepest, how many scan
 * triangles cross its surface and the nearest point outside; then what the count is short of. Counts are of what was
 * checked: of a thinned or unfinished answer that is said in the count itself.
 */
function clashLine(of: Asked, said: Clashed, margin: number): string {
  const { points, inside, sampling } = said
  const noun = nounOf(of)
  const face = (name: string): string => `${of.item.id}/${name}`
  const tried = said.crossings?.triangles
  const every = sampling.every || 1
  const due = Math.ceil(points.candidates / every)
  const dueTriangles = tried ? Math.ceil(tried.candidates / Math.max(tried.every, 1)) : 0
  const short = [
    ...(points.checked < due ? [`${count(points.checked)} of ${count(due)} points checked`] : []),
    ...(tried && tried.checked < dueTriangles ? [`${count(tried.checked)} of ${count(dueTriangles)} triangles tried`] : [])
  ]
  const sampled = every > 1 || points.checked < due
  const least = inside.crossingAtLeast
  const why = least ? ` (${tried && tried.every > 1 ? `only every ${nth(tried.every)} was tried` : 'the time ran out'})` : ''
  const crossing = inside.crossing > 0 ? `${least ? 'at least ' : ''}${count(inside.crossing)} ${noun} ${inside.crossing === 1 ? 'triangle crosses' : 'triangles cross'} its surface${why}` : ''
  const noCrossing = least ? `no ${noun} triangle was found to cross its surface among those tried${why}` : `no ${noun} triangle crosses its surface`
  const touching = points.touching > 0 ? `${count(points.touching)} ${noun} ${points.touching === 1 ? 'point lies' : 'points lie'} on its surface, counted on neither side` : ''
  const after = [
    ...(every > 1 ? [`every ${nth(every)} point checked`] : []),
    ...(sampling.partial ? [`the time ran out${sampling.seconds === undefined ? '' : ` after ${tenth(sampling.seconds)} s`}${short.length > 0 ? ` with ${short.join(' and ')}` : ''}`] : []),
    ...(sampling.retakesFailed ? [`${count(sampling.retakesFailed)} of the points could not be measured on the exact geometry`] : [])
  ]
  const line = (pieces: string[]): string => `${heading('scan_clash', of.named, of)}${[pieces.filter(Boolean).join('; '), ...after].join(', ')}.`

  if (inside.count === 0) {
    if (points.candidates === 0) return line([`no ${noun} point is within ${margin} mm of the part${crossing ? `, but ${crossing}` : ''}`])
    const nearest = said.nearest ? `nearest${sampled ? ' of those checked' : ''} ${about(said.nearest.distance)} from ${face(said.nearest.face)}` : ''
    // A count that was thinned, or that the time cut short, is no "no scan point": what was checked comes first.
    const none = sampled
      ? `none of the ≈ ${count(points.checked)} ${noun} points checked (of the ${count(points.candidates)} within ${margin} mm of the part) is inside it${crossing ? `, but ${crossing}` : `, and ${noCrossing}`}`
      : `no ${noun} point is inside the part (≈ ${count(points.checked)} checked within ${margin} mm of it)${crossing ? `, but ${crossing}` : ` and ${noCrossing}`}`
    return line([none, touching, nearest])
  }
  const clusters = inside.clusters.length + inside.clustersOmitted
  const told = inside.clustersOmitted > 0 ? ` (the ${inside.clusters.length} largest are told)` : ''
  // The time ran out before every point was measured to the part: the deepest is of those that were.
  const some = sampling.measured !== undefined && sampling.measured < points.checked ? ` (of the ${count(sampling.measured)} points measured before the time ran out: others may be deeper)` : ''
  const deepest = said.deepest ? `deepest ${about(said.deepest.depth)} at ${vector(said.deepest.at)} under ${face(said.deepest.under)}${some}` : 'how deep was not taken'
  const counted = sampled ? `≈ ${count(inside.count)} of the ${noun} points checked are inside the part` : `≈ ${count(inside.count)} ${noun} ${inside.count === 1 ? 'point' : 'points'} inside the part`
  const nearest = said.nearest ? `nearest ${noun} point outside ${about(said.nearest.distance)} from ${face(said.nearest.face)}` : ''
  return line([`${counted} in ${count(clusters)} cluster${clusters === 1 ? '' : 's'}${told}, ${deepest}`, crossing || noCrossing, touching, nearest])
}

function clashReading(of: Asked, said: Clashed, margin: number): string {
  const clusters = said.inside.clusters.map((one) => {
    const deep = one.depth === undefined || one.under === undefined ? '' : `, ${about(one.depth)} deep under ${of.item.id}/${one.under}`
    return `  ${count(one.count)} ${one.count === 1 ? 'point' : 'points'} at ${vector(one.centre)}${deep}`
  })
  const places = clusters.length > 0 ? [`Clusters, in ${of.item.id}'s frame:`, ...clusters] : []
  return [clashLine(of, said, margin), ...places, placement(of)].join('\n')
}

/** What `scan_deviation` answers, as far as it is read here. */
interface Deviated {
  from: 'part' | 'scan'
  samples: number
  compared: number
  beyond: number
  distance: { min: number; mean: number; max: number; p50: number; p95: number } | null
  signed: { inside: number } | null
  worst: { at: Vec3; face: string } | null
  sampling: { asked?: number; partial: boolean; unsure?: number; surface?: number; retakesFailed?: number }
}

/**
 * A deviation in a line: the least, then the median, the mean, the most and the 95th of a hundred, from how many points
 * of which to which; then what that count is short of, how many distances are unsure, the side of the part the scan is
 * on, how many had nothing within reach, and the furthest.
 */
function deviationReading(of: Asked, what: string, said: Deviated, within: number): string {
  const head = heading('scan_deviation', what, of)
  const end = (text: string): string => `${head}${text}.\n${placement(of)}`
  const { sampling } = said
  const noun = nounOf(of)
  const fromPart = said.from !== 'scan'
  /** What the other side is called: the mesh's of a point of the part, the part of a point of the mesh. */
  const other = fromPart ? noun : 'part'
  const wanted = sampling.asked ?? said.samples
  if (said.samples === 0 && sampling.partial) return end('the time ran out before any point was measured: ask for fewer samples or a smaller within')
  if (!said.distance && sampling.partial) {
    return end(`none of the ${count(said.samples)} points measured before the time ran out (of ${count(wanted)} asked) had the ${other} within ${within} mm: ask for fewer samples or a smaller within`)
  }
  if (!said.distance) return end(`nothing of the ${noun} is within ${within} mm of ${what === of.named ? 'the part' : 'those faces'}`)
  const { min, p50, mean, max, p95 } = said.distance
  const unsure = sampling.unsure ?? 0
  const side = !said.signed
    ? 'the part is no solid, so no side is told'
    : fromPart
      ? `the ${noun} is inside the part at ${said.signed.inside > 0 ? count(said.signed.inside) : 'none'} of them`
      : `${said.signed.inside > 0 ? count(said.signed.inside) : 'none'} of them ${said.signed.inside === 1 ? 'is' : 'are'} inside the part`
  // The least is what "how near does it come" asks. The rest are of the points that have the other within reach:
  // `within` is where the looking stops, not the greatest distance there is.
  const pieces = [
    `${Math.abs(min) < 0.05 ? 'within 0.1 mm' : `≈ ${tenth(min)} mm`} at the nearest`,
    `of the ${count(said.compared)} ${fromPart ? `points of the part that have the ${noun}` : `${noun} points that have the part`} within ${within} mm (further is not looked at): ≈ ${tenth(p50)} mm median, ${tenth(mean)} mm mean, ${tenth(max)} mm the furthest, 95 % within ${tenth(p95)} mm`,
    ...(sampling.partial ? [`the time ran out: ${count(said.samples)} of the ${count(wanted)} asked were measured`] : []),
    ...(unsure > 0 ? [`${count(unsure)} of the distances may be told too far`] : []),
    side,
    ...(said.beyond > 0 ? [`${count(said.beyond)} more had no ${other} within ${within} mm`] : []),
    ...(said.worst ? [`furthest at ${vector(said.worst.at)} ${fromPart ? 'on' : 'from'} ${of.item.id}/${said.worst.face}`] : [])
  ]
  return end(pieces.join('; '))
}

// The tools.

const item = z.string().max(40).optional().describe('The part item, such as box. Then part is a name in it (lid), as the other torno tools take it, and may be left out for an item with one part.')
const part = z.string().max(200).optional().describe('A part of a torno item: lid with item, else box/lid; the item alone (box) when it has one part.')
const scan = z.string().max(100).describe('The id of a mesh, a scan or a model, as torno_scans lists them.')

const clashInput = {
  item,
  part,
  scan,
  margin: z.number().min(0).max(50).optional().describe('How far round the part points of the mesh are looked at, mm. Default 5.')
}

const deviationInput = {
  item,
  part,
  scan,
  faces: z.array(z.string().max(200)).min(1).optional().describe('Refs of faces of the part, to measure those alone, such as ["box/lid/F5"].'),
  from: z.enum(['part', 'scan']).optional().describe('part (default): points of the part, each to the mesh. scan: points of the mesh, each to the part.'),
  within: z.number().min(0.1).max(200).optional().describe('How far from each point the other is looked for, mm. Default 50.'),
  samples: z.number().int().min(100).max(20_000).optional().describe('How many points are measured. Default 10000.')
}

/** The ref of the part asked for: `item` with a name of it (or left out for the item alone), else the whole ref `part`. */
export function partRefOf(item: string | undefined, part: string | undefined): string {
  if (item === undefined) {
    if (part === undefined) throw new Refusal('Say which part: give item, or part as box/lid.')
    return part
  }
  if (part === undefined) return item
  return part === item || part.startsWith(`${item}/`) ? part : `${item}/${part}`
}

/** The numbers of the faces named, each a face of the part. */
function facesOf({ named, part }: Asked, refs: string[], asItem: boolean): number[] {
  const item = named.slice(0, named.indexOf('/'))
  const numbers = refs.map((given) => {
    const ref = given.startsWith(`${item}/`) || !asItem ? given : `${item}/${given}`
    const [, name, letter, digits] = ref.startsWith(`${item}/`) ? (REST.exec(ref.slice(item.length + 1)) ?? []) : []
    if (name !== part.name || letter !== 'F' || Number(digits) >= part.faces) {
      throw new Refusal(`${ref} is not a face of ${named}: it has F0 to F${part.faces - 1}.`)
    }
    return Number(digits)
  })
  return [...new Set(numbers)]
}

async function answered(work: () => Promise<string>): Promise<ToolReply> {
  try {
    return { text: await work() }
  } catch (e) {
    if (e instanceof Refusal) return { text: e.message, refused: true }
    throw e
  }
}

export function scanTools(ctx: TornoCtx): ToolDef[] {
  const scansTool: ToolDef<Record<never, never>> = {
    name: 'scans',
    description:
      "The meshes of the project (torno's items of kind scan): scans, measured from the real thing by a phone or a 3D scanner, and models, which somebody drew and which may be off. Says of each which it is, its source file and whether it is still what was imported, how it was read, and where it stands (placed by its floor, by pairs of points, by hand, or not at all). Nothing taken from a mesh is exact.",
    input: {},
    run: (_input, { project }) => answered(() => listed(ctx, project))
  }
  const clash: ToolDef<typeof clashInput> = {
    name: 'scan_clash',
    description:
      "Which points of a mesh (a scan or a model) are inside a torno part, and which of its triangles go through the part's surface, as the two are placed in the project: how many, in which clusters, how deep, and the nearest point outside. Numbers are approximate. Refused where the mesh or the part is not placed, and for a part torno moved for display.",
    input: clashInput,
    run: (args, { project, signal }) =>
      answered(async () => {
        const of = await asked(ctx, project, partRefOf(args.item, args.part), args.scan)
        const margin = args.margin ?? 5
        return clashReading(of, await query<Clashed>(ctx, project, of, 'scan_clash', { margin }, signal), margin)
      })
  }
  const deviation: ToolDef<typeof deviationInput> = {
    name: 'scan_deviation',
    description:
      'How far a torno part, or some of its faces, lies from a mesh (a scan or a model), as the two are placed in the project: the nearest, the median, the mean, the furthest and the 95th in a hundred, and which side the mesh is on. Numbers are approximate; from a model they are no measurement of the real thing. Refused where the mesh or the part is not placed, and for a part torno moved for display.',
    input: deviationInput,
    run: (args, { project, signal }) =>
      answered(async () => {
        const of = await asked(ctx, project, partRefOf(args.item, args.part), args.scan)
        const faces = args.faces ? facesOf(of, args.faces, args.item !== undefined) : null
        const within = args.within ?? 50
        const said = await query<Deviated>(ctx, project, of, 'scan_deviation', { faces, from: args.from ?? 'part', within, samples: args.samples ?? 10_000 }, signal)
        const what = faces ? `${of.named} (${faces.map((face) => `F${face}`).join(', ')})` : of.named
        return deviationReading(of, what, said, within)
      })
  }
  return [scansTool, clash, deviation] as ToolDef[]
}
