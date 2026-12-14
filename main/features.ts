// What a ref of a part has for the app's link checks (`KindDef.features`), as the engine tells it of the build the app
// hands over: a part its box; a face its centre, the way it faces or turns, and of a flat one its outline; an edge and
// the whole item nothing. All in millimetres, in the item's frame, which the engine's shapes are in. What the build
// has of parts, faces and edges is read from its folder.
//
// When no engine holds that build it is built again quietly in a hold of the item's turn, as for a measurement
// (`measure.ts`), and only while the item's sources are still those it was built from. It reads of other items the very
// builds it read before (`reads.ts`).

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildRecord, CheckBuild, Feature, ItemInfo, MainHost, ProjectRef, Ref, Vec3 } from '@molda/sdk'
import type { Engines } from './engines'
import { type Kernel, KernelError } from './kernel'
import { factsIn, goodBuilds, kindWords, lastLine, REST, TAG_REST, tagged, untag } from './kind'
import { foldersOfRecord, sameSources, SOLIDS_DIR, SOLIDS_INDEX } from './reads'
import { overridesOfRecord } from './tries'
import { unlessAborted } from './unlessAborted'

interface Context {
  project: ProjectRef
  build: CheckBuild
  signal: AbortSignal
}

/** What is read of one build of the item, from whatever engine holds it. */
type Read<T> = (engine: Kernel) => Promise<T>

const changed = (item: string, number: number): Error =>
  new Error(`${item} changed since its build #${number}, which can no longer be read: it can be once the item has a new good build`)

/** What `read` answers of the engine that holds the build; null when none does. */
async function askHeld<T>(engines: Engines, item: ItemInfo, number: number, read: (engine: Kernel) => Promise<T>): Promise<{ value: T } | null> {
  const engine = engines.of(item.dir, number)
  if (!engine) return null
  const landed = engines.landed(item.dir)
  try {
    const value = await read(engine)
    // A build of the app's that landed meanwhile may be what answered.
    if (engines.landed(item.dir) !== landed) throw new Error(`${item.id} was built again while it was read`)
    return { value }
  } catch (e) {
    if (e instanceof KernelError && e.kind === 'no_build') return null
    throw e
  }
}

/** What `read` answers of build `number`, built again quietly first when no engine holds it. */
export async function ofBuild<T>(host: MainHost, engines: Engines, item: ItemInfo, { project, build, signal }: Context, read: Read<T>): Promise<T> {
  const { number } = build
  const held = await askHeld(engines, item, number, read)
  if (held) return held.value

  const record: BuildRecord | undefined = goodBuilds(host, project, item.id).find((one) => one.number === number)
  if (!record) throw new Error(`${item.id} has no good build #${number} any more`)
  const stillItsSources = async (): Promise<void> => {
    if (!(await sameSources(host, project, record))) throw changed(item.id, number)
  }
  await stillItsSources()
  signal.throwIfAborted()

  return host.builds.hold(project, item.id, async (over) => {
    // Another asking may have given the engine this build while the turn was waited for.
    const given = await askHeld(engines, item, number, read)
    if (given) return given.value
    await stillItsSources()
    const result = await engines.quietly(item.dir, `${item.id}.py`, over, overridesOfRecord(record), foldersOfRecord(host, project, record))
    const made = engines.built(item.dir)
    if (!result.ok) {
      if (result.error.kind === 'cancelled') throw changed(item.id, number)
      // Looked up again: of a folder the app pruned while it built, the engine could only say what it did not find.
      foldersOfRecord(host, project, record)
      const why = lastLine(result.error.traceback) || lastLine(result.error.message)
      // Of an environment that is not made, the reason says all of it.
      const what = result.error.kind === 'not_ready' ? '' : `${kindWords(result.error.kind)}: `
      throw new Error(`${item.id} could not be built to read it: ${what}${why}`)
    }
    // Sources saved while it built make what the engine holds no record's.
    await stillItsSources()
    engines.confirm(item.dir, number, made)
    const now = await askHeld(engines, item, number, read)
    if (!now) throw changed(item.id, number)
    return now.value
  })
}

/**
 * What `read` answers of build `number` as the window draws it, which a side of Compare does of an earlier one. No
 * engine holds such a build once a later one has landed, and its sources are others, so the engine of the newest good
 * build is asked about the solids the earlier one kept in its folder (`solidsIn`). Of the newest, of one that is held,
 * and of one that kept no solids, this is `ofBuild`. `read` is handed what asks the engine.
 */
export async function ofShownBuild<T>(host: MainHost, engines: Engines, item: ItemInfo, context: Context, read: (engine: Pick<Kernel, 'query'>) => Promise<T>): Promise<T> {
  const held = await askHeld(engines, item, context.build.number, read)
  if (held) return held.value
  const solidsIn = join(context.build.out, SOLIDS_DIR)
  const newest = goodBuilds(host, context.project, item.id)[0]?.number
  const out = newest === undefined || newest === context.build.number ? null : host.builds.out(context.project, item.id, newest)
  if (newest === undefined || out === null || !existsSync(join(solidsIn, SOLIDS_INDEX))) return ofBuild(host, engines, item, context, read)
  return ofBuild(host, engines, item, { ...context, build: { number: newest, out } }, (engine) =>
    read({ query: (name, args, opts) => engine.query(name, { ...args, solidsIn }, opts) })
  )
}

const isVec = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n))

/** What the engine's `describe` says of a part or of a face, as far as it is read here. */
interface Described {
  type?: string
  bbox?: { min?: unknown; max?: unknown }
  center?: unknown
  normal?: unknown
  axis?: { at?: unknown; direction?: unknown } | null
}

/** The features of a part (`face` false) or of a face, which the engine knows as `ref`. */
async function read(engine: Kernel, dir: string, ref: string, face: boolean): Promise<Feature[]> {
  const told = (await engine.query('describe', { ref }, { dir })) as Described
  const unsaid = new Error('the engine did not say where it is')
  if (!face) {
    const { min, max } = told.bbox ?? {}
    if (!isVec(min) || !isVec(max)) throw unsaid
    return [{ type: 'box', min, max }]
  }
  const { center, normal, axis } = told
  if (!isVec(center)) throw unsaid
  const features: Feature[] = [{ type: 'point', at: center }]
  if (told.type === 'plane') {
    if (isVec(normal)) features.push({ type: 'axis', at: center, direction: normal })
    const wire = (await engine.query('outline', { ref }, { dir })) as { points?: unknown; normal?: unknown }
    if (!Array.isArray(wire.points) || !wire.points.every(isVec) || !isVec(wire.normal)) throw unsaid
    features.push({ type: 'outline', points: wire.points, normal: wire.normal })
  } else if (axis && isVec(axis.at) && isVec(axis.direction)) {
    features.push({ type: 'axis', at: axis.at, direction: axis.direction })
  }
  return features
}

export async function partFeatures(host: MainHost, engines: Engines, ref: Ref, item: ItemInfo, context: Context): Promise<Feature[] | null> {
  if (ref === item.id) return []
  if (!ref.startsWith(`${item.id}/`)) return null
  const named = ref.slice(item.id.length + 1)
  const tag = TAG_REST.test(named)
  if (!tag && !REST.test(named)) return null
  const { build, signal } = context
  const facts = await factsIn(build.out)
  if (!facts) throw new Error(`what is known of ${item.id}'s build #${build.number} cannot be read`)
  // A tag is what it names in this build: a ref the build has none for is none, and one of several is refused in words.
  if (tag && !tagged(facts, named)) return null
  const rest = untag(facts, named)
  const [, name, letter, digits] = REST.exec(rest) ?? []
  if (!Object.hasOwn(facts.parts, name)) return null
  const { faces, edges, moved } = facts.parts[name]
  if (letter !== undefined && Number(digits) >= (letter === 'F' ? faces : edges)) return null
  if (letter === 'E') return []
  // As a measurement refuses a distance to it: where it is drawn is not where the model put it.
  if (moved) {
    throw new Error(
      `torno moved ${name} for display (the parts overlapped as the model placed them), so where it is drawn is not the model's place: give the model an assembly(p) that places the parts`
    )
  }
  const engineRef = `${facts.layout}:${rest}`
  const asked = ofBuild(host, engines, item, context, (engine) => read(engine, item.dir, engineRef, letter === 'F')).catch((e: unknown) => {
    // The engine's words, with its refs and folders said as the app knows them.
    if (!(e instanceof KernelError)) throw e
    throw new Error(e.message.replaceAll(`${facts.layout}:`, '').replaceAll(item.dir, item.id))
  })
  return unlessAborted(asked, signal, `${item.id}'s build #${build.number} was not read in time: it may still be building`)
}
