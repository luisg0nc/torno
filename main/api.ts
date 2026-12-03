// What torno publishes for the toolkits that depend on it (`host.provide`): of a part, its newest good build, how it is
// made, a STEP file of it, the geometry of a face, and the like of a ref on a later build. All of it is plain JSON, in
// millimetres, in the item's own frame. A toolkit that uses it declares these types for itself.

import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { lstat, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BuildRecord, ItemInfo, ProjectRef, Ref, Vec3 } from '@molda/sdk'
import { carryRefs } from './carry'
import type { TornoCtx } from './context'
import { ofBuild } from './features'
import { factsIn, goodBuilds, REST, TAG_REST, tagged } from './kind'
import type { PartMaking } from './making'
import { unlessAborted } from './unlessAborted'

export type { PartMaking } from './making'

export interface TornoApi {
  readonly api: 1
  /** The newest good build of a torno part and its parts' names; null for no such item or no good build. */
  latest(project: ProjectRef, itemId: string): { build: number; parts: string[] } | null
  /** How the part is made, as that build read it (the newest good one unless named); null: none to read. */
  making(project: ProjectRef, itemId: string, opts?: { build?: number }): Promise<{ build: number; parts: Record<string, PartMaking & { bed?: { face: Ref | null; why?: string } }>; problems: string[] } | null>
  /** A STEP file of the build's parts (all unless named), made once and kept while the build's folder is kept. */
  step(project: ProjectRef, itemId: string, opts: { build?: number; parts?: string[]; signal: AbortSignal }): Promise<{ build: number; file: string }>
  /** A face ref's geometry in its build, the engine's `face`; null for a ref that is not a face of that build. */
  face(project: ProjectRef, ref: Ref, opts: { build?: number; signal: AbortSignal }): Promise<(FaceGeometry & { ref: Ref; build: number }) | null>
  /** As the kind's `carry`, for a toolkit whose own sources name torno refs. */
  carry(project: ProjectRef, refs: Ref[], from: number, to: number, opts: { signal: AbortSignal }): Promise<Record<Ref, Ref | null>>
}

export interface FaceGeometry { type: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'; area: number; centre: Vec3; normal?: Vec3; axis?: { at: Vec3; direction: Vec3 }; radius?: number; box: { min: Vec3; max: Vec3 }; outline?: Vec3[]; mesh: { positions: number[]; triangles: number[] } }

/** torno's folder of these files: `<storage>/api/<item>/<build>/<hash of the parts>.step`. */
const FOLDER = 'api'

/** One good build of a part, and its folder. */
interface Of {
  item: ItemInfo
  record: BuildRecord
  out: string
}

export function tornoApi(ctx: TornoCtx): TornoApi {
  const { host } = ctx

  const partOf = (project: ProjectRef, id: string): ItemInfo | null => {
    const item = host.items.get(project, id)
    return item && item.toolkit === host.toolkit.id && item.kind === 'part' ? item : null
  }

  /** The good build named, or the newest one, with its folder; null when there is no such build or its folder is gone. */
  const buildOf = (project: ProjectRef, item: ItemInfo, number?: number): Of | null => {
    const good = goodBuilds(host, project, item.id)
    const record = number === undefined ? good[0] : good.find((one) => one.number === number)
    const out = record ? host.builds.out(project, item.id, record.number) : null
    return record && out !== null ? { item, record, out } : null
  }

  /** The files being made, by path: one asked for twice at once is made once. */
  const making = new Map<string, Promise<void>>()

  /** Deletes the files of the item's builds whose folders the app no longer keeps. */
  async function prune(project: ProjectRef, item: string): Promise<void> {
    const folder = await host.storage.dir(project, FOLDER, item)
    for (const name of await readdir(folder)) {
      if (!/^\d+$/.test(name) || host.builds.out(project, item, Number(name)) !== null) continue
      await rm(join(folder, name), { recursive: true, force: true })
    }
  }

  /** Writes the STEP of these parts to `file`, whole or not at all. */
  async function exportTo(project: ProjectRef, { item, record, out }: Of, parts: string[], layout: string, file: string): Promise<void> {
    // No one caller's signal: another may be waiting for the same file.
    const context = { project, build: { number: record.number, out }, signal: new AbortController().signal }
    const blob = await ofBuild(host, ctx.engines, item, context, async (engine) => (await engine.queryFile('export', { layout, format: 'step', parts }, { dir: item.dir })).blob)
    const temporary = `${file}.${randomBytes(4).toString('hex')}.tmp`
    try {
      await writeFile(temporary, blob, { flag: 'wx' })
      await rename(temporary, file)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  return {
    api: 1,

    latest(project, itemId) {
      const item = partOf(project, itemId)
      const of = item && buildOf(project, item)
      if (!of) return null
      try {
        // Read at once, since this answers at once: the file is small.
        const { parts } = JSON.parse(readFileSync(join(of.out, 'facts.json'), 'utf8')) as { parts: object }
        return { build: of.record.number, parts: Object.keys(parts) }
      } catch {
        return null
      }
    },

    async making(project, itemId, opts = {}) {
      const item = partOf(project, itemId)
      const of = item && buildOf(project, item, opts.build)
      if (!of) return null
      const kept = (await factsIn(of.out))?.making
      if (!kept) return null
      const parts = Object.fromEntries(
        Object.entries(kept.parts).map(([name, { bed, ...how }]) => [
          name,
          { ...how, ...(bed ? { bed: { ...bed, face: bed.face === null ? null : `${itemId}/${name}/F${bed.face}` } } : {}) }
        ])
      )
      const problems = of.record.problems.filter((one) => one.code === 'making').map((one) => one.message)
      return { build: of.record.number, parts, problems }
    },

    async step(project, itemId, { build, parts, signal }) {
      signal.throwIfAborted()
      const item = partOf(project, itemId)
      if (!item) throw new Error(`${itemId} is not a torno part`)
      await prune(project, itemId)
      const of = buildOf(project, item, build)
      if (!of) throw new Error(build === undefined ? `${itemId} has no good build` : `${itemId} #${build} is no longer kept, or was never a good build`)
      const { number } = of.record
      const facts = await factsIn(of.out)
      if (!facts) throw new Error(`what is known of ${itemId}'s build #${number} cannot be read`)
      const all = Object.keys(facts.parts)
      const asked = [...new Set(parts ?? all)].sort()
      if (asked.length === 0) throw new Error(parts ? 'name at least one part, or none to have all of them' : `${itemId} #${number} has no part to export`)
      const stranger = asked.find((name) => !Object.hasOwn(facts.parts, name))
      if (stranger !== undefined) throw new Error(`${itemId} #${number} has no part ${stranger}; its parts are ${all.join(', ')}`)
      // With the version of what the build drew: a number given again, to another build, is another file.
      const hash = createHash('sha256').update(JSON.stringify([of.record.scene?.version ?? null, asked])).digest('hex').slice(0, 16)
      const file = join(await host.storage.dir(project, FOLDER, itemId, String(number)), `${hash}.step`)

      let work = making.get(file)
      if (!work) {
        const there = await lstat(file).then((found) => found.isFile(), () => false)
        // Another may have started it while the disk was asked.
        work = making.get(file)
        if (!work && !there) {
          work = exportTo(project, of, asked, facts.layout, file).finally(() => making.delete(file))
          making.set(file, work)
        }
      }
      if (work) await unlessAborted(work, signal, `the STEP of ${itemId} #${number} was not made in time`)
      return { build: number, file }
    },

    async face(project, ref, { build, signal }) {
      const [, id, named] = /^([^/]+)\/(.+)$/.exec(ref) ?? []
      if (id === undefined || (!TAG_REST.test(named) && !REST.test(named))) return null
      const item = partOf(project, id)
      const of = item && buildOf(project, item, build)
      const facts = of && (await factsIn(of.out))
      if (!of || !facts) return null
      // A tag is the one face it names in this build: of an edge, of several or of none it is no face.
      const found = TAG_REST.test(named) ? tagged(facts, named) : null
      const rest = found ? (found.rests.length === 1 ? found.rests[0] : '') : named
      const [, name, letter, digits] = REST.exec(rest) ?? []
      if (letter !== 'F' || !Object.hasOwn(facts.parts, name) || Number(digits) >= facts.parts[name].faces) return null
      // As the link checks refuse it: where it is drawn is not where the model put it.
      if (facts.parts[name].moved) {
        throw new Error(`torno moved ${name} for display (the parts overlapped as the model placed them), so where it is drawn is not the model's place: give the model an assembly(p) that places the parts`)
      }
      const { number } = of.record
      const asked = ofBuild(host, ctx.engines, item!, { project, build: { number, out: of.out }, signal }, (engine) =>
        engine.query('face', { layout: facts.layout, ref: `${name}/F${Number(digits)}` }, { dir: item!.dir })
      )
      const told = (await unlessAborted(asked, signal, `${id}'s build #${number} was not read in time: it may still be building`)) as FaceGeometry
      return { ...told, ref, build: number }
    },

    async carry(project, refs, from, to, { signal }) {
      if (refs.length === 0) return {}
      const id = refs[0].split('/')[0]
      // Each item numbers its own builds.
      if (refs.some((ref) => ref.split('/')[0] !== id)) throw new Error('carry takes the refs of one item')
      const item = partOf(project, id)
      const was = item ? host.builds.out(project, id, from) : null
      const now = item ? host.builds.out(project, id, to) : null
      if (!item || was === null || now === null) return Object.fromEntries(refs.map((ref) => [ref, null]))
      return carryRefs(ctx, refs, item, { project, from: { number: from, out: was }, to: { number: to, out: now }, signal })
    }
  }
}
