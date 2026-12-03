// The kind `scan`, which a person reads as Mesh: a mesh of the real thing or what is round it, scanned from it or
// modelled by somebody (`origin`, a scan where it says nothing: only a scan is a measurement). Its folder holds
// `scan.json`, which names the source file: a copy of it in the folder, made with the item, or a file left where it
// was. The source is never changed. It is not built. An import
// (`import.ts`) makes what is drawn, in torno's storage, `scans/<item>/`:
//   mesh.bin        the mesh in mm, Z up, in the scan's own frame: what the engine reads
//   scan.glb        the same mesh, as the app draws it, and scan.refs.json beside it
//   read.json       how the source was read
//   settings.json   the unit and the up axis the person chose in the panel
//   placed.json     how the scan was last placed, to be held against where it stands
// Where it stands is the item's frame, which the app keeps.

import { existsSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Frame, ItemInfo, KindDef, ProjectRef } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from '../context'
import { copyOf } from './copy'
import { checkSource, startImport } from './import'

export const SCAN_KIND = 'scan'
export const SCAN_FILE = 'scan.json'
export const UNITS = ['mm', 'cm', 'm', 'in'] as const
export const UPS = ['y', 'z'] as const
export type ScanUnit = (typeof UNITS)[number]
export type ScanUp = (typeof UPS)[number]
export const ORIGINS = ['scan', 'model'] as const
/** The endings of the meshes torno reads. */
export const MESH_EXTENSIONS = ['glb', 'gltf', 'obj', 'ply', 'stl'] as const
export type ScanOrigin = (typeof ORIGINS)[number]

/** How long a new scan's item has to be listed before its first import is given up on: more than `create` has. */
const LISTED_MS = 40_000
const LOOK_EVERY_MS = 50

const unit = z.enum(UNITS)
const up = z.enum(UPS)
const point = z.tuple([z.number(), z.number(), z.number()])

const origin = z.enum(ORIGINS)
const scanJson = z.object({ format: z.literal(1), source: z.string().min(1), unit: unit.optional(), up: up.optional(), origin: origin.optional() })
export type ScanJson = z.infer<typeof scanJson>

/** What the person chose on the Mesh panel: how to read the file, and what the mesh is, over what `scan.json` said. */
const settingsJson = z.object({ unit: unit.optional(), up: up.optional(), origin: origin.optional() })
export type ScanSettings = z.infer<typeof settingsJson>

const readJson = z.object({
  unit,
  up,
  /** Whether each was guessed from the format and the size, not chosen. */
  assumed: z.object({ unit: z.boolean(), up: z.boolean() }),
  triangles: z.number(),
  reduced: z.object({ from: z.number(), cell: z.number() }).nullable(),
  source: z.object({ path: z.string(), bytes: z.number(), sha256: z.string() }),
  /** When the source was last written, as it was imported: with its size, it spares reading it again. */
  sourceMtimeMs: z.number(),
  /** The box of the mesh in the scan's own frame, mm. */
  bbox: z.object({ min: point, max: point }),
  /** Of what is drawn. */
  version: z.string(),
  /** What the mesh named beside it that was not there. */
  missing: z.array(z.string()).optional()
})
export type Imported = z.infer<typeof readJson>

const frame = z.object({ position: point, rotation: point })
const placedJson = z.object({
  by: z.enum(['floor', 'pairs']),
  pairs: z.number().optional(),
  rms: z.number().optional(),
  rough: z.boolean().optional(),
  frame,
  /** How the scan was read when it was placed. */
  read: z.object({ sha256: z.string(), unit, up })
})
export type Placed = z.infer<typeof placedJson>

export const scanDir = (ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<string> => ctx.host.storage.dir(project, 'scans', item.id)

/** A file as its shape reads it; null where there is none, or it is not of that shape. */
async function readAs<T>(path: string, shape: z.ZodType<T>): Promise<T | null> {
  try {
    return shape.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    return null
  }
}

/** Written whole or not at all. */
export async function writeWhole(path: string, content: string | Uint8Array): Promise<void> {
  const temporary = `${path}.tmp`
  await writeFile(temporary, content)
  await rename(temporary, path)
}

/** The item's `scan.json`. Throws, in words. */
export async function readScanJson(item: ItemInfo): Promise<ScanJson> {
  const read = await readAs(join(item.dir, SCAN_FILE), scanJson)
  if (!read) throw new Error(`${item.id}/${SCAN_FILE} cannot be read: it is {"format": 1, "source": "<path>"}, with "unit", "up" and "origin" ("scan" or "model") or without`)
  return read
}

/**
 * What the mesh is: what the person chose on its panel, else what its `scan.json` says; one that says nothing is a scan.
 * Null where `scan.json` cannot be read. A toolkit writes nothing in an item's folder, so a choice is kept in settings.
 */
export async function originOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<ScanOrigin | null> {
  const read = await readScanJson(item).then(
    (one) => one,
    () => null
  )
  if (!read) return null
  return (await readSettings(ctx, project, item)).origin ?? read.origin ?? 'scan'
}

/** Whether `path` is below `folder`. */
const below = (folder: string, path: string): boolean => {
  const from = relative(folder, path)
  return from !== '' && from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from)
}

/**
 * The whole path of the source of the item whose folder is `dir`. One that is not absolute is a file of that folder, as
 * a copied mesh is; where there is none there, it is taken from the project's folder, as every one was before.
 */
export function sourcePath(project: ProjectRef, dir: string, source: string): string {
  const own = resolve(dir, source)
  if (isAbsolute(source) || (below(dir, own) && existsSync(own))) return own
  const projects = resolve(project.dir, source)
  return existsSync(projects) ? projects : own
}

/** The copy of a mesh that the item holds, by its name; null where its source is no file of its own folder. */
export const copyName = (project: ProjectRef, dir: string, source: string): string | null => {
  const path = sourcePath(project, dir, source)
  return below(dir, path) && existsSync(path) ? basename(path) : null
}

/** How a source is shown: by its path in the project, and one outside the project by its file's name alone. */
export const shownSource = (project: ProjectRef, path: string): { path: string; outside: boolean } =>
  below(project.dir, path) ? { path: relative(project.dir, path).replaceAll(sep, '/'), outside: false } : { path: basename(path), outside: true }

export const readSettings = async (ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<ScanSettings> =>
  (await readAs(join(await scanDir(ctx, project, item), 'settings.json'), settingsJson)) ?? {}

export async function writeSettings(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, settings: ScanSettings): Promise<void> {
  await writeWhole(join(await scanDir(ctx, project, item), 'settings.json'), `${JSON.stringify(settings)}\n`)
}

/** How the last import read the source; null before one ended well. */
export const readImported = async (ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<Imported | null> =>
  readAs(join(await scanDir(ctx, project, item), 'read.json'), readJson)

export const readPlaced = async (ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<Placed | null> =>
  readAs(join(await scanDir(ctx, project, item), 'placed.json'), placedJson)

export async function writePlaced(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, placed: Omit<Placed, 'read'>): Promise<void> {
  const read = await readImported(ctx, project, item)
  if (!read) throw new Error(`${item.id} is not imported`)
  const kept: Placed = { ...placed, read: { sha256: read.source.sha256, unit: read.unit, up: read.up } }
  await writeWhole(join(await scanDir(ctx, project, item), 'placed.json'), `${JSON.stringify(kept)}\n`)
}

/** To a tenth, and never -0: nothing of a scan is finer. */
export const tenth = (n: number): string => String(Math.round(n * 10) / 10 + 0)
export const vector = (v: readonly number[]): string => `(${v.map(tenth).join(', ')})`

const sameFrame = (a: Frame, b: Frame): boolean =>
  [...a.position, ...a.rotation].every((n, i) => Math.abs(n - [...b.position, ...b.rotation][i]) < 1e-4)

export interface Standing {
  frame: Frame | null
  /** Where it stands and by what it was put there, in words a person reads: no tool is named. */
  words: string
  /** The same as the agent is told it, where that says more: the agent has a tool of that name. */
  told?: string
  /** It rests on a fit that left its pairs far apart. A move by hand afterwards makes that fit no better. */
  rough: boolean
}

export async function standingOf(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<Standing> {
  const stands = ctx.host.items.frame(project, item.id)
  if (!stands) return { frame: null, words: 'not placed', rough: false }
  const where = `at ${vector(stands.position)}, turned ${vector(stands.rotation)}`
  const placed = await readPlaced(ctx, project, item)
  if (!placed) return { frame: stands, words: `placed ${where}`, told: `placed by hand or with item_place, ${where}`, rough: false }
  const read = await readImported(ctx, project, item)
  if (read && (read.source.sha256 !== placed.read.sha256 || read.unit !== placed.read.unit || read.up !== placed.read.up)) {
    return { frame: stands, words: `placed when the mesh was read otherwise: place it again; it is ${where}`, rough: false }
  }
  const rough = placed.rough === true
  const rms = placed.rms === undefined ? '' : `, ${rough ? 'rough: ' : ''}≈ ${tenth(placed.rms)} mm RMS`
  const by = placed.by === 'floor' ? 'by its floor' : `by ${placed.pairs} pairs`
  const level = placed.by === 'floor' ? ', level on z 0' : ''
  const words = sameFrame(stands, placed.frame) ? `placed ${by}${level}${rms}` : `moved since it was placed ${by}${rms}`
  return { frame: stands, words: `${words}, ${where}`, rough }
}

/**
 * The first import of a new scan. `create` is called before the app lists the item, and a job is of an item it lists: so
 * the item is looked for until it is there with the file `create` answered. One that never comes was not made.
 */
function importWhenListed(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, written: string): void {
  const until = Date.now() + LISTED_MS
  const look = async (): Promise<void> => {
    // Throws once the project is closed, or the toolkit released: nothing is to be done then.
    const listed = ctx.host.items.get(project, item.id)
    if (listed && (await readFile(join(item.dir, SCAN_FILE), 'utf8').catch(() => null)) === written) {
      await startImport(ctx, project, listed)
      return
    }
    if (Date.now() < until) again()
  }
  const again = (): void => {
    setTimeout(() => {
      look().catch((e: unknown) => ctx.host.log(`the first import of ${item.id} was not started: ${e instanceof Error ? e.message : String(e)}`))
    }, LOOK_EVERY_MS).unref()
  }
  again()
}

const createInput = {
  source: z
    .string()
    .min(1)
    .describe('The path of the mesh file: .glb, .gltf, .obj, .ply or .stl. A path that is not absolute is taken from the project folder. The file is never changed.'),
  copy: z
    .enum(['in', 'leave'])
    .optional()
    .describe(
      "in: copy the mesh into the item's folder, with what it needs beside it. leave: leave it where it is, and the project depends on that file. Left out, a mesh of 64 MiB or less is copied in; for a larger one, ask the person which they want and say it here."
    ),
  origin: origin
    .optional()
    .describe('Say which it is: scan, measured from the real thing by a phone or a 3D scanner, or model, drawn by somebody (a download, CAD) and no measurement of anything. Left out, it counts as a scan.'),
  unit: unit.optional().describe('The unit the file is in. Left out, it is assumed from the format and the size.'),
  up: up.optional().describe('Which of its axes is up. Left out, it is assumed from the format.')
}

export function scanKind(ctx: TornoCtx): KindDef {
  return {
    kind: SCAN_KIND,
    name: 'Mesh',
    createInput,
    // New item on the Map asks for the file, and says nothing of what the mesh is: it counts as a scan, and the person
    // changes that on the Mesh's panel.
    createPick: { key: 'source', title: 'Choose a mesh', extensions: [...MESH_EXTENSIONS] },
    async create(item, { project, input, picked }) {
      const parsed = z.object(createInput).parse(input)
      const { source, unit, up, origin } = parsed
      // A file the person chose in the host's dialog, and said yes to the item (whose question warns of a large one), is
      // copied in at any size `checkSource` allows. Then `copy` is not read: it is the agent's to say.
      const copy = picked === true ? 'in' : parsed.copy
      const path = resolve(project.dir, source)
      // Refused here, before an item is made: the person is told why while they still look at what they chose.
      const { size } = await checkSource(path, `There is no file at ${shownSource(project, path).path}`)
      const copied = copy === 'leave' ? {} : await copyOf(path, size, copy === 'in')
      // A copy is named by its path in the item's folder; one left where it is, as it was given.
      const named = copy === 'leave' ? source : basename(path)
      const written = `${JSON.stringify({ format: 1, source: named, ...(origin ? { origin } : {}), ...(unit ? { unit } : {}), ...(up ? { up } : {}) }, null, 2)}\n`
      importWhenListed(ctx, project, item, written)
      // `scan.json` last: with it written, the mesh it names is there.
      return { ...copied, [SCAN_FILE]: written }
    },
    // Drawn from what was imported, whatever has become of the source since.
    async scene(item, { project }) {
      const read = await readImported(ctx, project, item)
      if (!read) return null
      const dir = await scanDir(ctx, project, item)
      const glb = join(dir, 'scan.glb')
      // A project fetched without the files git passes over has none until it is imported here.
      if (!(await stat(glb).then((found) => found.isFile(), () => false))) return null
      return { glb, refs: join(dir, 'scan.refs.json'), version: read.version }
    }
  }
}
