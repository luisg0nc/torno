// The kind `part`: a model in Python, `<item>.py` in the item's folder, built by the engine into what the scene draws.
// The files of a build are in the folder the app gives it: `part.glb`, `part.refs.json`, and `facts.json`, which is what
// is known of the build once no engine holds it: the layout it draws, and how many faces and edges each of its parts
// has, and its volume. A record's `data` may not grow with the model, so it says only the layout and how many parts
// there are. `making.json` beside the model is a source too: how each part is made (`making.ts`), which is added to
// `facts.json`, beside `prints.json`, what each face is, by which a face is found again on a later build (`carry.ts`).
// The areas that add to a build are asked once a good one has written its files: `buildProblems` and `afterBuild`. A
// build is made with the values the person tries (`tries.ts`), and made once more without them where one is of a
// default the file no longer has; the record's `data` says which it was made with, and why any were dropped.

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BuildAnswer, BuildProblem, BuildRecord, Description, ItemInfo, KindDef, MainHost, Need, ProjectRef, Ref, Vec3 } from '@molda/sdk'
import { carryRefs } from './carry'
import { buildProblems, diagnosisProblems } from './checks'
import type { TornoCtx } from './context'
import { changesBetween } from './diff'
import type { Engines } from './engines'
import { partFeatures } from './features'
import type { EngineError, EngineScene, ModelCheck } from './kernel'
import { afterBuild, type BuiltMaking, MAKING_FILE, makingOf } from './making'
import { otherLayouts } from './layouts'
import { needsOf } from './needs'
import { foldersOf, readsOf } from './reads'
import { partSurface } from './surface'
import type { PrintedFacts } from './printed'
import { type Gone, judge, keepFields, restoreTries, settle, triesFor, valuesOf, without } from './tries'

/** The kind's sources: Python, the STEP files a model imports, whose endings come in either case, and how it is made. */
const SOURCES = ['**/*.py', '**/*.{s,S}{t,T}{e,E}{p,P}', '**/*.{s,S}{t,T}{p,P}', MAKING_FILE]

/**
 * What a model may import of the project's own: its `common/` package, whose Python and STEP files every part is built
 * from. The engine's loader reaches no other folder of the project (`_reach_common`, `loader.py`), so these are all.
 */
const SHARED = ['common/**/*.py', 'common/**/*.{s,S}{t,T}{e,E}{p,P}', 'common/**/*.{s,S}{t,T}{p,P}']

/** More records than the app keeps of an item, so that all of them are asked for. */
const ALL_RECORDS = 1000
/** How long the engine has to describe a ref before the ref map's word is given: the app gives `describe` 10 s. */
const DESCRIBE_MS = 5000
/** `<part>`, `<part>/F<i>` or `<part>/E<j>`: no part's name has a `/`. */
export const REST = /^([^/]+)(?:\/([FE])(\d{1,6}))?$/

const FACTS_FILE = 'facts.json'

/** What a new part's model holds: comments that say what goes there. It builds to nothing. */
const EMPTY_MODEL = `# The model of this part. Nothing is built from it yet.
#
# Write it here: a Params dataclass with every size, and assembly(p), which returns the parts by name,
# such as {"lid": shape}. printables(p) returns them as they are printed. The torno-model skill has a
# worked example in example.py.
`
const NOTHING_YET = 'Nothing to show yet: the model file defines no part.'

/** What a build keeps of itself in its folder. */
export interface Facts {
  layout: string
  /**
   * `volume` is in mm³, and `rough` says it is not exact. `bbox` is the part's box as it is drawn, mm. `moved`: the
   * engine set the part beside the others for display, because the model placed them over each other. `reference`:
   * bought, not made. `hollow`: it has no solid.
   */
  parts: Record<
    string,
    { faces: number; edges: number; volume?: number; rough?: true; moved?: true; reference?: true; hollow?: true; bbox?: { min: Vec3; max: Vec3 }; tags?: Tags }
  >
  /** How the parts are made, when the build read a `making.json` it could read. */
  making?: BuiltMaking
  /** The model's layouts, where it has more than the one drawn. */
  layouts?: string[]
  /** The model's own checks, as the engine measured them; absent of a model with none. */
  checks?: ModelCheck[]
  /** Of a build with an "As printed" alternate (`printed.ts`). */
  printed?: PrintedFacts
  /**
   * The model's groups of parts that the drawn layout has parts of (`groups(p)`): the model's name for it, the rest of
   * its ref (`<name>/*`, which no part's rest can be) and its parts, by the names `parts` has. Absent of a model with none.
   */
  groups?: Array<{ name: string; ref: string; parts: string[] }>
}

/** What a model named in a part, by the name it gave: the numbers of the faces and of the edges, as this build numbers them. */
export type Tags = Record<string, { faces?: number[]; edges?: number[]; lit?: number[] }>

/** A tag's rest: a part, `/@`, and the name the model gave (a letter or `_`, then letters, digits, `_`, `.` and `-`). */
export const TAG_REST = /^([^/]+)\/@([A-Za-z_][A-Za-z0-9_.-]*)$/

/** A group's rest: a name, and `/*`. A part's holds no `/`, or is that and `/F<number>`, so none is both. */
export const GROUP_REST = /^([^/]+)\/\*$/

/** What a tag names in a build: the faces and the edges, as `F<n>` and `E<n>` rests of its part. */
export function tagged(facts: Facts, rest: string): { part: string; tag: string; rests: string[] } | null {
  const [, part, tag] = TAG_REST.exec(rest) ?? []
  if (part === undefined || !Object.hasOwn(facts.parts, part)) return null
  const named = Object.hasOwn(facts.parts[part].tags ?? {}, tag) ? facts.parts[part].tags![tag] : undefined
  if (!named) return null
  return { part, tag, rests: [...(named.faces ?? []).map((n) => `${part}/F${n}`), ...(named.edges ?? []).map((n) => `${part}/E${n}`)] }
}

/** The most faces of a tag the 3D view lights (the SDK's limit for what an alias leads to), and the most faces of a model it names. */
const MOST_LIT = 64
const MOST_NAMED = 100_000

const numbers = (letter: string, list: number[]): string => `${list.length === 1 ? (letter === 'F' ? 'face' : 'edge') : letter === 'F' ? 'faces' : 'edges'} ${list.map((n) => `${letter}${n}`).join(', ')}`

/**
 * What of a tag the 3D view does not draw, in words; null when all of it is. A tag is an alias in the ref map, which leads
 * to the faces of it that the map names (`Tags.lit`): an edge is never drawn, and a face is not where the map has none for it
 * (a model too big for it) or the tag has more than it lights. The words say the tag is good, so that a show or a pin that
 * finds nothing to light is not taken for a tag gone stale. Facts of a build before aliases have no `lit`: of their faces nothing is said.
 */
export function unlitWords(facts: Facts, part: string, tag: string): string | null {
  const named = Object.hasOwn(facts.parts, part) && Object.hasOwn(facts.parts[part].tags ?? {}, tag) ? facts.parts[part].tags![tag] : undefined
  if (!named) return null
  const lit = new Set(named.lit)
  const faces = named.lit === undefined ? [] : (named.faces ?? []).filter((n) => !lit.has(n))
  const edges = named.edges ?? []
  const said = [
    ...(edges.length > 0 ? [`${numbers('E', edges)} (that view marks faces and parts, not edges)`] : []),
    ...(faces.length > 0 ? [`${numbers('F', faces)} (the view names at most ${MOST_NAMED} faces of a model and lights at most ${MOST_LIT} of a tag)`] : [])
  ]
  return said.length === 0 ? null : `Not drawn in the 3D view: ${said.join('; ')}. The tag is good as a ref; the picture lacks that part.`
}

/**
 * A rest as the engine knows it: the face or the edge a tag names (`lid/@top` is `lid/F12` of this build), and any
 * other rest as it is. Throws, in words, where a tag names nothing in the build or names several: a measurement or a
 * check is of one.
 */
export function untag(facts: Facts, rest: string): string {
  const [, part, tag] = TAG_REST.exec(rest) ?? []
  if (part === undefined) return rest
  if (!Object.hasOwn(facts.parts, part)) throw new Error(`there is no part ${part}; the parts are ${Object.keys(facts.parts).join(', ')}`)
  const found = tagged(facts, rest)
  if (!found) {
    const names = Object.keys(facts.parts[part].tags ?? {})
    throw new Error(`${part} has no tag @${tag} in this build; ${names.length > 0 ? `its tags are ${names.map((one) => `@${one}`).join(', ')}` : 'the model names none'}`)
  }
  if (found.rests.length !== 1) {
    throw new Error(`${part}/@${tag} names ${found.rests.length} faces and edges (${found.rests.map((one) => one.slice(part.length + 1)).join(', ')}): name one of them`)
  }
  return found.rests[0]
}

const isIndex =(value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0
const isTags = (value: unknown): value is Tags =>
  typeof value === 'object' && value !== null && Object.values(value).every((one) => typeof one === 'object' && one !== null && [(one as { faces?: unknown }).faces, (one as { edges?: unknown }).edges].every((list) => list === undefined || (Array.isArray(list) && list.every(isIndex))))

/**
 * What the map's alias for each tag of a part leads to: the numbers of the faces it names, as `Tags.lit`. A tag of faces gets
 * the list, empty where it has no alias; one of edges alone gets none.
 */
function litOf(part: string, tags: Tags, aliases: Record<string, string[]> | undefined): Tags {
  return Object.fromEntries(
    Object.entries(tags).map(([tag, named]) => {
      if (!named.faces?.length) return [tag, named]
      const leads = Object.hasOwn(aliases ?? {}, `${part}/@${tag}`) ? aliases![`${part}/@${tag}`] : []
      const lit = leads.flatMap((rest) => (rest.startsWith(`${part}/F`) && /^\d+$/.test(rest.slice(part.length + 2)) ? [Number(rest.slice(part.length + 2))] : []))
      return [tag, { ...named, lit }]
    })
  )
}

const isPoint = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n))
const isBox = (value: unknown): value is { min: Vec3; max: Vec3 } => {
  const { min, max } = (value ?? {}) as { min?: unknown; max?: unknown }
  return isPoint(min) && isPoint(max)
}

/** The facts of a build as the engine told it: of the parts of the layout that is drawn. */
export function factsOfScene(scene: EngineScene): Facts {
  const drawn = scene.parts.filter((part) => part.layout === scene.layout)
  return {
    // '' of a build with nothing in it.
    layout: scene.layout ?? '',
    parts: Object.fromEntries(
      drawn.map(({ name, faceCount, edgeCount, volume, volumeExact, arranged, bbox, role, solids, tags }) => [
        name,
        {
          faces: faceCount,
          edges: edgeCount,
          ...(isBox(bbox) ? { bbox: { min: bbox.min, max: bbox.max } } : {}),
          ...(typeof volume === 'number' ? { volume, ...(volumeExact === false ? { rough: true as const } : {}) } : {}),
          ...(arranged ? { moved: true as const } : {}),
          ...(role === 'reference' ? { reference: true as const } : {}),
          ...(solids === 0 ? { hollow: true as const } : {}),
          ...(isTags(tags) && Object.keys(tags).length > 0 ? { tags: litOf(name, tags, scene.refMap?.aliases) } : {})
        }
      ])
    ),
    ...(scene.layouts?.length > 1 ? { layouts: scene.layouts } : {}),
    ...(scene.checks?.length ? { checks: scene.checks } : {}),
    ...(scene.groups?.length ? { groups: scene.groups.map(({ name, ref, parts }) => ({ name, ref, parts })) } : {})
  }
}

/** A failed build said in words, for the person: what happened, and the engine's word for it only where there is no better. */
export function kindWords(kind: string | undefined): string {
  switch (kind) {
    case undefined: return 'The build failed'
    case 'exception': return 'Python error in the model'
    case 'timeout': return 'The build took too long (timeout)'
    case 'crash': return 'The build process stopped (crash)'
    case 'cancelled': return 'The build was cancelled'
    case 'no_model': return 'The folder has no model file'
    case 'not_ready': return "torno's Python environment is not made: press Make it now in the Toolkits room"
    default: return `The build failed (${kind})`
  }
}

export const lastLine = (text: string | undefined): string => (text ?? '').split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? ''

function failed(error: EngineError): BuildAnswer {
  // The last line of a traceback names the error; the rest of it says where in the model, which the agent is told.
  const output = [error.output, error.traceback].filter(Boolean).join('\n')
  return {
    ok: false,
    verdict: kindWords(error.kind),
    problems: [{ message: lastLine(error.traceback) || lastLine(error.message) }, ...diagnosisProblems(error.diagnosis)],
    ...(output ? { output } : {})
  }
}

/** The item's good builds, newest first. Throws when the app cannot say. */
export const goodBuilds = (host: MainHost, project: ProjectRef, item: string): BuildRecord[] =>
  host.builds.latest(project, item, ALL_RECORDS).filter((record) => record.status === 'ok')

async function build(
  ctx: TornoCtx,
  item: ItemInfo,
  { project, number, signal, out, sources, skipped, reads }: Parameters<NonNullable<KindDef['build']>>[1]
): Promise<BuildAnswer> {
  const model = `${item.id}.py`
  // What the app did not read for this build is not built: the history would not hold what the engine ran.
  if (!Object.hasOwn(sources, model)) {
    const why = skipped.find((one) => !one.shared && one.path === model)?.why
    const words = `${model} is not a source of this build${why === undefined ? '' : `: ${why}`}`
    return { ok: false, verdict: words, problems: [{ message: words }] }
  }
  const tries = await triesFor(ctx, project, item)
  const folders = foldersOf(reads)
  const make = (values: typeof tries) => ctx.engines.build(item.dir, model, signal, number, valuesOf(values), folders)
  let result = await make(tries)
  /** The values tried that this build lets go of. */
  let gone: Gone[] = []
  if (result.ok && !signal.aborted) {
    gone = judge(tries, result.scene)
    const { applied } = result.scene
    // One it was made with against another default: the file wins, so it is made again as the file has it.
    if (gone.some((one) => one.why !== '' && Object.hasOwn(applied, one.name))) {
      const rest = without(tries, new Set(gone.map((one) => one.name)))
      result = await make(rest)
      if (result.ok) gone = [...gone, ...judge(rest, result.scene)]
    }
  }
  const cancelled: BuildAnswer = { ok: false, verdict: kindWords('cancelled') }
  // Nothing is written of a build that is cancelled: the app makes nothing of its answer.
  if (signal.aborted) return cancelled
  if (!result.ok) return failed(result.error)

  const { scene, blob } = result
  const facts = factsOfScene(scene)
  const drawn = Object.keys(facts.parts).length
  const read = await makingOf(item, { sources, skipped })
  const told = (): void => ctx.built?.forEach((fn) => fn(project, item.id, number, signal))
  /** What a good build has to say, once its files are written. Nothing wrong with how it is made fails it. */
  const problemsOfBuild = async (): Promise<BuildProblem[]> => {
    const all = [
      ...buildProblems(ctx, item, scene, read.making),
      ...read.problems,
      ...(await afterBuild(ctx, item, out, scene, { making: read.making, number, signal }))
    ]
    // A record keeps the first 100: notes go last.
    return [...all.filter((one) => one.severity !== 'info'), ...all.filter((one) => one.severity === 'info')]
  }
  /** The last thing of a build that is not cancelled: a value tried is let go of by no other. */
  const values = async () => {
    await keepFields(out, scene)
    return settle(ctx, project, item, tries, gone, scene.applied)
  }
  // A model with no statement in it has no layout and nothing to draw. Its facts are kept all the same, for Compare.
  if (!scene.glb) {
    await writeFile(join(out, FACTS_FILE), `${JSON.stringify(facts)}\n`)
    const problems = await problemsOfBuild()
    if (signal.aborted) return cancelled
    const kept = await values()
    told()
    return { ok: true, verdict: NOTHING_YET, problems, output: scene.output, data: { layout: facts.layout, parts: 0, ...kept } }
  }
  const glb = blob.subarray(scene.glb.offset, scene.glb.offset + scene.glb.length)
  const refs = `${JSON.stringify(scene.refMap)}\n`
  const files = { glb: join(out, 'part.glb'), refs: join(out, 'part.refs.json') }
  await writeFile(files.glb, glb)
  await writeFile(files.refs, refs)
  await writeFile(join(out, FACTS_FILE), `${JSON.stringify(facts)}\n`)
  const version = createHash('sha256').update(glb).update(refs).digest('hex').slice(0, 16)
  const problems = await problemsOfBuild()
  const laid = await otherLayouts(ctx, item, out, scene, blob, { making: read.making, number, signal })
  problems.unshift(...laid.problems)
  if (signal.aborted) return cancelled
  const kept = await values()
  told()
  return {
    ok: true,
    ...(laid.alternates.length > 0 ? { alternates: laid.alternates } : {}),
    verdict: `Made ${drawn} ${drawn === 1 ? 'part' : 'parts'} in ${scene.seconds.toFixed(1)} s.`,
    problems,
    scene: { ...files, version },
    output: scene.output,
    data: { layout: facts.layout, parts: drawn, ...kept }
  }
}

/**
 * What the folder of a build says of it; null when there is none to read, as of a build whose folder the app no longer
 * keeps. It is a file in the project.
 */
export async function factsOf(host: MainHost, project: ProjectRef, record: BuildRecord | undefined): Promise<Facts | null> {
  if (!record) return null
  try {
    const out = host.builds.out(project, record.item, record.number)
    return out === null ? null : await factsIn(out)
  } catch {
    return null
  }
}

/** What the build in this folder says of itself; null when there is none to read. */
export async function factsIn(out: string): Promise<Facts | null> {
  try {
    const { layout, parts, making, layouts, checks, printed, groups } = JSON.parse(await readFile(join(out, FACTS_FILE), 'utf8')) as Partial<Facts>
    return typeof layout === 'string' && typeof parts === 'object' && parts !== null
      ? {
          layout,
          parts,
          ...(making ? { making } : {}),
          ...(Array.isArray(layouts) ? { layouts } : {}),
          ...(Array.isArray(checks) ? { checks } : {}),
          ...(Array.isArray(groups) && groups.length > 0 ? { groups } : {}),
          ...(Array.isArray(printed?.parts) ? { printed } : {})
        }
      : null
  } catch {
    return null
  }
}

/** What changed between two builds, by what each kept in its folder. Throws, in words, where there is nothing to go by. */
async function diff(host: MainHost, project: ProjectRef, from: BuildRecord, to: BuildRecord): Promise<{ lines: string[] }> {
  const partsOf = async (record: BuildRecord): Promise<Facts> => {
    if (record.status === 'failed') throw new Error(`#${record.number} failed, so it has no parts to compare.`)
    const facts = await factsOf(host, project, record)
    if (!facts) throw new Error(`what #${record.number} kept of its parts cannot be read.`)
    return facts
  }
  return { lines: changesBetween(await partsOf(from), await partsOf(to)) }
}

/** `KindDef.needs`, from the build's folder alone. A build that cannot be read is said so, and never as needing nothing. */
async function needs(item: ItemInfo, { build, signal }: Parameters<NonNullable<KindDef['needs']>>[1]): Promise<Need[]> {
  signal.throwIfAborted()
  const unread = `what is known of ${item.id}'s build #${build.number} cannot be read`
  const facts = await factsIn(build.out)
  if (!facts) throw new Error(unread)
  try {
    return needsOf(item.id, facts)
  } catch (cause) {
    throw new Error(unread, { cause })
  }
}

/** The one line the engine says of a ref of build `number`; null when none holds it, or does not say in time. */
async function engineLine(engines: Engines, item: ItemInfo, number: number, ref: string): Promise<string | null> {
  const engine = engines.of(item.dir, number)
  if (!engine) return null
  let timer: NodeJS.Timeout | undefined
  try {
    const slow = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), DESCRIBE_MS)))
    const told = (await Promise.race([engine.query('describe', { ref }, { dir: item.dir }), slow])) as { descriptor?: unknown } | null
    return typeof told?.descriptor === 'string' ? told.descriptor : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function describe(host: MainHost, engines: Engines, ref: Ref, item: ItemInfo, project: ProjectRef): Promise<Description | null> {
  if (!ref.startsWith(`${item.id}/`)) return null
  const rest = ref.slice(item.id.length + 1)
  const group = GROUP_REST.exec(rest)
  const tag = TAG_REST.exec(rest)
  if (tag) {
    const good = goodBuilds(host, project, item.id)[0]
    const facts = await factsOf(host, project, good)
    const found = facts && tagged(facts, rest)
    if (!found) return null
    // Said as the face or the edge it names is, and which tag it is: the ref may be asked of a build whose numbers are others.
    // What of the tag the 3D view lacks, said where the tag is: it is good, and a show or a pin of it may find less to light.
    const unlit = unlitWords(facts, found.part, found.tag)
    const added = (line: string): string => (unlit === null ? line : `${line}. ${unlit}`)
    if (found.rests.length === 1) {
      const named = await describe(host, engines, `${item.id}/${found.rests[0]}`, item, project)
      return named && { label: `${named.label} (@${found.tag})`, line: added(named.line) }
    }
    const rests = found.rests.map((one) => one.slice(found.part.length + 1))
    return { label: `Tag @${found.tag} of ${found.part}`, line: added(`names ${rests.length} ${rests.every((one) => one[0] === 'F') ? 'faces' : rests.every((one) => one[0] === 'E') ? 'edges' : 'faces and edges'}: ${rests.join(', ')}`) }
  }
  const [, name, letter, digits] = group ? [] : (REST.exec(rest) ?? [])
  if (group) {
    const found = (await factsOf(host, project, goodBuilds(host, project, item.id)[0]))?.groups?.find((one) => one.ref === rest)
    return found ? { label: `Group ${found.name}`, line: `a group of ${found.parts.length} part${found.parts.length === 1 ? '' : 's'}: ${found.parts.join(', ')}` } : null
  }
  if (name === undefined) return null
  const good = goodBuilds(host, project, item.id)[0]
  const facts = await factsOf(host, project, good)
  if (!facts || !Object.hasOwn(facts.parts, name)) return null
  const { faces, edges } = facts.parts[name]
  const index = Number(digits)
  if (letter !== undefined && index >= (letter === 'F' ? faces : edges)) return null
  const [label, line] =
    letter === 'F'
      ? [`Face F${index} of ${name}`, `a face of ${name}`]
      : letter === 'E'
        ? [`Edge E${index} of ${name}`, `an edge of ${name}`]
        : [`Part ${name}`, `a part of ${faces} faces and ${edges} edges`]
  // The engine's word is the better one, while it holds the build. After a reopen it holds none.
  return { label, line: (await engineLine(engines, item, good.number, `${facts.layout}:${rest}`)) ?? line }
}

export function partKind(ctx: TornoCtx): KindDef {
  const { host, engines } = ctx
  return {
    kind: 'part',
    name: 'Part',
    create: async (item) => ({ [`${item.id}.py`]: EMPTY_MODEL }),
    sources: [...SOURCES],
    shared: [...SHARED],
    build: (item, context) => build(ctx, item, context),
    // What a model reads of other items by `read_item`: the app builds them first, and this one again after each.
    reads: (item) => readsOf(item),
    forget: (item) => engines.forget(item.dir),
    // A part keeps its name, a group and a tag the name the model gives them (`<name>/*` and `<part>/@<tag>`, the forms of
    // a ref with a "/" that last: a tag is taken again from the model at each build, so it needs no `carry`). A part's
    // faces and edges, the only other refs below the item, are numbered by each build anew.
    lasting: (rest) => !rest.includes('/') || GROUP_REST.test(rest) || TAG_REST.test(rest),
    // Asked of a part just after a project is opened, perhaps before anything of it is built.
    describe: (ref, item, { project }) => describe(host, engines, ref, item, project),
    features: (ref, item, context) => partFeatures(host, engines, ref, item, context),
    surface: (ref, item, context) => partSurface(host, engines, ref, item, context),
    carry: (refs, item, context) => carryRefs(ctx, refs, item, context),
    diff: (_item, from, to, { project }) => diff(host, project, from.record, to.record),
    needs,
    wentBack: (item, { project, to }) => restoreTries(ctx, project, item, to)
  }
}
