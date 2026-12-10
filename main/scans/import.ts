// A scan's import: the job `Import` of the item. What is too large or no scan is refused here before anything reads it.
// The engine's import process (`python -m torno_kernel.scans import`) then reads the source, which it only ever reads,
// and writes a mesh in mm, Z up, reduced above 2,000,000 triangles; the `.glb` the app draws is made of that here.
// The limits are torno's (`main/scans/importer.ts` and `kernel/src/torno_kernel/scans.py`, dev at 253a5578).

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import type { Engine, ItemInfo, JobEnd, ProjectRef, Vec3 } from '@molda/sdk'
import type { TornoCtx } from '../context'
import { besideOf, missingBeside } from './copy'
import { type Imported, readScanJson, readSettings, scanDir, type ScanUnit, type ScanUp, shownSource, sourcePath, writeWhole } from './kind'

export const SCAN_FORMATS = ['.glb', '.gltf', '.obj', '.ply', '.stl'] as const
export const MAX_SOURCE_BYTES = 2 * 2 ** 30
export const MAX_SOURCE_TRIANGLES = 20_000_000
export const IMPORT_TIMEOUT_MS = 300_000
const JOB_LABEL = 'Import'
const ENGINE = 'engine'
const MODULE = 'torno_kernel.scans'
/** No more of a PLY is looked through for the end of its head. */
const PLY_HEAD = 1 << 16
/** How much of what the process writes is kept: its answer is its last line. */
const OUTPUT_KEPT = 64 * 1024
const STAGE_EVERY_MS = 300
/** How long the last of what a process wrote is waited for once it has gone. */
const LAST_WORDS_MS = 1000

const count = (n: number): string => n.toLocaleString('en-US')

/** How many triangles a file says in its head that it has; null where it does not say. */
async function declared(path: string, size: number): Promise<number | null> {
  const suffix = extname(path).toLowerCase()
  if (suffix !== '.stl' && suffix !== '.ply') return null
  const file = await open(path, 'r')
  try {
    const head = Buffer.alloc(Math.min(size, suffix === '.stl' ? 84 : PLY_HEAD))
    await file.read(head, 0, head.length, 0)
    if (suffix === '.stl') {
      // A binary STL says it after its 80 bytes, and is one when its size is that of so many triangles.
      if (head.length < 84) return null
      const triangles = head.readUInt32LE(80)
      return size === 84 + 50 * triangles ? triangles : null
    }
    const text = head.toString('latin1')
    const end = text.indexOf('end_header')
    if (!text.startsWith('ply') || end < 0) return null
    const faces = /^element\s+face\s+(\d+)\s*$/m.exec(text.slice(0, end))
    return faces ? Number(faces[1]) : null
  } finally {
    await file.close()
  }
}

/** What is said of a source that was there and is not: by what it is shown as, never a whole path outside the project. */
export const goneWords = (shown: string): string => `The source ${shown} is not where it was any more`

/**
 * That a file may be read as a scan, by its name, its size and what its head says. Throws why not, with the limit it is
 * over and no more of its path than its name; `gone` is said of one that is not there.
 */
export async function checkSource(path: string, gone = goneWords(basename(path))): Promise<{ size: number; mtimeMs: number }> {
  const name = basename(path)
  if (!(SCAN_FORMATS as readonly string[]).includes(extname(path).toLowerCase())) {
    throw new Error(`${name} is not a mesh torno reads: ${SCAN_FORMATS.slice(0, -1).join(', ')} or ${SCAN_FORMATS.at(-1)}`)
  }
  const found = await stat(path).catch((e: NodeJS.ErrnoException) => {
    throw new Error(e.code === 'ENOENT' || e.code === 'ENOTDIR' ? gone : `${name} could not be read: ${e.code ?? 'the system gave no reason'}`)
  })
  if (!found.isFile()) throw new Error(`${name} is not a file`)
  if (found.size > MAX_SOURCE_BYTES) throw new Error(`${name} is ${(found.size / 2 ** 30).toFixed(1)} GiB: more than the 2 GiB torno reads`)
  const triangles = await declared(path, found.size)
  if (triangles !== null && triangles > MAX_SOURCE_TRIANGLES) {
    throw new Error(`${name} says in its head that it has ${count(triangles)} triangles: more than the ${count(MAX_SOURCE_TRIANGLES)} torno reads`)
  }
  return { size: found.size, mtimeMs: found.mtimeMs }
}

// Whether the source is still what was read.

/** The hashes worked out, by path, size and time: a scan may be 2 GiB. */
const hashes = new Map<string, Promise<string>>()

function hashOf(path: string, size: number, mtimeMs: number): Promise<string> {
  const key = `${path}\0${size}\0${mtimeMs}`
  let held = hashes.get(key)
  if (!held) {
    held = (async () => {
      const digest = createHash('sha256')
      for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer)
      return digest.digest('hex')
    })()
    held.catch(() => hashes.delete(key))
    hashes.set(key, held)
  }
  return held
}

export type SourceState = 'same' | 'changed' | 'missing'

/** The source against what the last import read. It is read again only when its time has changed and its size has not. */
export async function sourceState(path: string, read: Imported): Promise<SourceState> {
  const found = await stat(path).catch(() => null)
  if (!found?.isFile()) return 'missing'
  if (found.size !== read.source.bytes) return 'changed'
  if (path === read.source.path && found.mtimeMs === read.sourceMtimeMs) return 'same'
  const sha256 = await hashOf(path, found.size, found.mtimeMs).catch(() => null)
  return sha256 === null ? 'missing' : sha256 === read.source.sha256 ? 'same' : 'changed'
}

// The .glb.

const MESH_MAGIC = 'TORNOSCN'
const MESH_HEADER = 64

/** Linear light, 0 to 65535, of each sRGB byte: a glTF's vertex colours are linear. */
const LINEAR = Uint16Array.from({ length: 256 }, (_, byte) => {
  const c = byte / 255
  return Math.round((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 65535)
})

/**
 * The `.glb` of a `mesh.bin` (`engine/src/torno_kernel/scanfile.py`): one node, `scan`, with the mesh's own vertices
 * and triangles, in mm, Z up, and its colours if it has them.
 */
export function glbOf(mesh: Buffer): { glb: Buffer; bbox: { min: Vec3; max: Vec3 } } {
  const wrong = new Error('the import wrote something that is not a mesh torno wrote')
  if (mesh.length < MESH_HEADER || mesh.toString('latin1', 0, 8) !== MESH_MAGIC || mesh.readUInt32LE(8) !== 1) throw wrong
  const coloured = (mesh.readUInt32LE(12) & 1) === 1
  const vertices = mesh.readUInt32LE(16)
  const triangles = mesh.readUInt32LE(20)
  const sizes = { position: 12 * vertices, rgba: coloured ? 4 * vertices : 0, index: 12 * triangles }
  if (vertices === 0 || triangles === 0 || mesh.length !== MESH_HEADER + sizes.position + sizes.rgba + sizes.index) throw wrong
  const corner = (at: number): Vec3 => [mesh.readFloatLE(at), mesh.readFloatLE(at + 4), mesh.readFloatLE(at + 8)]
  const bbox = { min: corner(24), max: corner(36) }

  const positions = mesh.subarray(MESH_HEADER, MESH_HEADER + sizes.position)
  const indices = mesh.subarray(mesh.length - sizes.index)
  let colours = Buffer.alloc(0)
  if (coloured) {
    colours = Buffer.alloc(8 * vertices)
    const rgba = mesh.subarray(MESH_HEADER + sizes.position, MESH_HEADER + sizes.position + sizes.rgba)
    for (let i = 0; i < rgba.length; i++) colours.writeUInt16LE(i % 4 === 3 ? 65535 : LINEAR[rgba[i]], 2 * i)
  }

  const views = [
    { buffer: 0, byteOffset: 0, byteLength: positions.length, target: 34962 },
    { buffer: 0, byteOffset: positions.length, byteLength: indices.length, target: 34963 },
    ...(coloured ? [{ buffer: 0, byteOffset: positions.length + indices.length, byteLength: colours.length, target: 34962 }] : [])
  ]
  const length = positions.length + indices.length + colours.length
  const gltf = {
    asset: { version: '2.0', generator: 'torno' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'scan', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, ...(coloured ? { COLOR_0: 2 } : {}) }, indices: 1, material: 0 }] }],
    // A scan is seen from both sides, and shines nowhere. One with no colours of its own is a grey.
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: coloured ? [1, 1, 1, 1] : [0.55, 0.55, 0.55, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: length }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3', min: bbox.min, max: bbox.max },
      { bufferView: 1, componentType: 5125, count: 3 * triangles, type: 'SCALAR' },
      ...(coloured ? [{ bufferView: 2, componentType: 5123, normalized: true, count: vertices, type: 'VEC4' }] : [])
    ]
  }
  const text = Buffer.from(JSON.stringify(gltf), 'utf8')
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
  const chunk = (size: number, type: string): Buffer => {
    const head = Buffer.alloc(8)
    head.writeUInt32LE(size, 0)
    head.write(type, 4, 'latin1')
    return head
  }
  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'latin1')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + json.length + 8 + length, 8)
  return { glb: Buffer.concat([header, chunk(json.length, 'JSON'), json, chunk(length, 'BIN\0'), positions, indices, colours]), bbox }
}

// The process.

/** What the process says it wrote: its last line. */
interface Reply {
  unit: ScanUnit
  up: ScanUp
  assumed: { unit: boolean; up: boolean }
  triangles: number
  reduced: { from: number; cell: number } | null
  source: { bytes: number; sha256: string }
}

/** The reply of a process from what it wrote. Throws its own words, or with none, what it last wrote on stderr. */
function replyOf(stdout: string, stderr: string): Reply {
  type Said = { ok?: unknown; error?: { message?: unknown } } | null
  const said = ((): Said => {
    try {
      return JSON.parse(stdout.trimEnd().split('\n').at(-1) ?? '') as Said
    } catch {
      // not an answer
      return null
    }
  })()
  if (said?.ok === true) return said as unknown as Reply
  if (said?.ok === false && typeof said.error?.message === 'string' && said.error.message !== '') throw new Error(said.error.message)
  const wrote = stderr.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('stage: '))
  throw new Error(wrote.length === 0 ? 'the import process ended without an answer' : `the import could not be run: ${wrote.slice(-6).join('\n')}`)
}

/** The command of the import process. For the tests of the app it is the stand-in's, as the kernel's is (`index.ts`). */
function command(ctx: TornoCtx, args: string[]): { command: string[]; env: Record<string, string> } {
  const stand = process.env.MOLDA_TEST === '1' ? process.env.MOLDA_TORNO_KERNEL : undefined
  if (stand) return { command: [process.execPath, stand, 'scans', ...args], env: { ELECTRON_RUN_AS_NODE: '1' } }
  return ctx.host.engine.python({ project: ENGINE, module: MODULE, args, sync: false })
}

const under = (folder: string, path: string): boolean => {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`))
}

/**
 * What an engine in a container (MOLDA 1.2) needs to read the mesh at `source`: the mesh by its real path, and outside
 * the project, which is mounted, the mesh and the files beside it that it names and that are there, each to be mounted
 * at its own path. Read by their real paths, since MOLDA mounts no path with a link on the way, and a link in the project
 * that leads out of it leads nowhere in the container.
 */
export async function importReads(project: ProjectRef, source: string): Promise<{ source: string; reads: string[] }> {
  const real = await realpath(source)
  if (under(await realpath(project.dir), real)) return { source: real, reads: [] }
  const ending = extname(real).toLowerCase()
  // Only these name files beside them (`copy.ts`); their bytes are read here only to find the names.
  if (ending !== '.obj' && ending !== '.gltf' && ending !== '.ply') return { source: real, reads: [real] }
  const { files } = await besideOf(real, await readFile(real))
  return { source: real, reads: [real, ...files.map((one) => join(dirname(real), ...one.path.split('/')))] }
}

/** Runs the import once. `signal` and the time limit end the process; each rejects in words. */
async function run(ctx: TornoCtx, args: string[], reads: string[], say: (line: string) => void, signal: AbortSignal, timeoutMs: number): Promise<Reply> {
  signal.throwIfAborted()
  const spec = command(ctx, args)
  // No bytecode: nothing is written but under torno's storage.
  const proc: Engine = ctx.host.engine.start({
    command: spec.command,
    cwd: join(ctx.host.toolkit.dir, ENGINE),
    env: { ...spec.env, PYTHONDONTWRITEBYTECODE: '1' },
    ...(reads.length > 0 ? { reads } : {})
  })
  let out = ''
  proc.stdout.on('data', (chunk: Buffer) => (out = (out + chunk.toString('utf8')).slice(-OUTPUT_KEPT)))
  const drained = new Promise<void>((resolve) => proc.stdout.once('end', () => resolve()))
  let ended: string | null = null
  const stop = (why: string): void => {
    ended ??= why
    void proc.dispose()
  }
  const cancel = (): void => stop('the import was cancelled')
  signal.addEventListener('abort', cancel, { once: true })
  const limit = setTimeout(() => stop(`the import took more than ${timeoutMs / 1000} s and was stopped`), timeoutMs)
  const stages = new Set<string>()
  const watch = setInterval(() => {
    for (const [, stage] of proc.stderrTail().matchAll(/^stage: (.+)$/gm)) {
      if (!stages.has(stage)) say(stage)
      stages.add(stage)
    }
  }, STAGE_EVERY_MS)
  try {
    await proc.exited
    let late: NodeJS.Timeout | undefined
    await Promise.race([drained, new Promise<void>((resolve) => (late = setTimeout(resolve, LAST_WORDS_MS)))])
    clearTimeout(late)
    if (ended !== null) throw new Error(ended)
    return replyOf(out, proc.stderrTail())
  } finally {
    clearTimeout(limit)
    clearInterval(watch)
    signal.removeEventListener('abort', cancel)
    await proc.dispose()
  }
}

/** The mesh and the `.glb` of a large scan are large, and an import of the source makes them again: git passes over them. */
const IGNORED = '# Made from the source by an import: kept out of git.\n*/mesh.bin\n*/mesh.next.bin*\n*/scan.glb\n*.tmp\n'

async function importScan(
  ctx: TornoCtx,
  project: ProjectRef,
  item: ItemInfo,
  say: (line: string) => void,
  signal: AbortSignal,
  timeoutMs: number
): Promise<JobEnd> {
  const made = await readScanJson(item)
  const settings = await readSettings(ctx, project, item)
  const source = sourcePath(project, item.dir, made.source)
  const shown = shownSource(project, source)
  const { mtimeMs } = await checkSource(source, goneWords(shown.path))
  const dir = await scanDir(ctx, project, item)
  await writeFile(join(dirname(dir), '.gitignore'), IGNORED, { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EEXIST') throw e
  })
  const next = join(dir, 'mesh.next.bin')
  /** What a run that ended badly may have left, of this one or of one that was killed. */
  const sweep = async (): Promise<void> => {
    for (const name of await readdir(dir)) if (name.startsWith('mesh.next.bin') || name.endsWith('.tmp')) await rm(join(dir, name), { force: true })
  }
  await sweep()
  try {
    const unit = settings.unit ?? made.unit
    const up = settings.up ?? made.up
    say(`Reading ${basename(source)}`)
    // In a container the engine is handed the mesh by its real path, which it is mounted at.
    const given = ctx.host.engine.where?.() === 'container' ? await importReads(project, source) : { source, reads: [] }
    const args = ['import', ...(unit ? ['--unit', unit] : []), ...(up ? ['--up', up] : []), given.source, next]
    // The process is handed the whole path, and its words may hold it.
    const reply = await run(ctx, args, given.reads, say, signal, timeoutMs).catch((e: unknown) => {
      throw new Error((e instanceof Error ? e.message : String(e)).replaceAll(given.source, shown.path).replaceAll(source, shown.path))
    })
    const missing = await missingBeside(source)
    const { glb, bbox } = glbOf(await readFile(next))
    signal.throwIfAborted()
    const read: Imported = {
      unit: reply.unit,
      up: reply.up,
      assumed: reply.assumed,
      triangles: reply.triangles,
      reduced: reply.reduced,
      source: { path: source, bytes: reply.source.bytes, sha256: reply.source.sha256 },
      sourceMtimeMs: mtimeMs,
      bbox,
      version: createHash('sha256').update(glb).digest('hex').slice(0, 16),
      ...(missing.length > 0 ? { missing } : {})
    }
    await rename(next, join(dir, 'mesh.bin'))
    await writeWhole(join(dir, 'scan.glb'), glb)
    await writeWhole(join(dir, 'scan.refs.json'), `${JSON.stringify({ format: 1, nodes: {}, ranges: [] })}\n`)
    await writeWhole(join(dir, 'read.json'), `${JSON.stringify(read, null, 2)}\n`)
    ctx.host.scene.changed(project, item.id)
    const assumed = (yes: boolean): string => (yes ? ' (assumed)' : '')
    const reduced = read.reduced ? `, reduced from ${count(read.reduced.from)}` : ''
    return {
      verdict: [
        `Imported ${basename(source)}: ${count(read.triangles)} triangles${reduced}, in ${read.unit}${assumed(read.assumed.unit)}, ${read.up.toUpperCase()} up${assumed(read.assumed.up)}.`,
        ...(missing.length > 0 ? [`Not beside it, so it may be drawn without its colours: ${missing.join(', ')}.`] : []),
        ...(shown.outside ? ['The mesh is outside the project, so the project depends on a file outside it.'] : [])
      ].join(' ')
    }
  } finally {
    await sweep()
  }
}

/** Why the last import of a scan failed, of this run of the app, by project and item. */
const failures = new Map<string, string>()
const keyOf = (project: ProjectRef, item: ItemInfo): string => `${project.id} ${item.id}`
export const lastFailure = (project: ProjectRef, item: ItemInfo): string | null => failures.get(keyOf(project, item)) ?? null

/**
 * Starts the job `Import` of the scan; rejects, in words, when the app starts none, as while one runs. The scan's panel
 * is told when it starts and when it ends.
 */
export async function startImport(
  ctx: TornoCtx,
  project: ProjectRef,
  item: ItemInfo,
  { timeoutMs = IMPORT_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<{ done: Promise<JobEnd> }> {
  const told = (): void => ctx.host.ui.send('scans', { item: item.id })
  const job = await ctx.host.jobs.run(project, { item: item.id, label: JOB_LABEL }, (say, signal) => importScan(ctx, project, item, say, signal, timeoutMs))
  failures.delete(keyOf(project, item))
  told()
  void job.done
    .catch((e: unknown) => void failures.set(keyOf(project, item), e instanceof Error ? e.message : String(e)))
    // The app records the end after the work is over: the panel asks once it has.
    .finally(() => setImmediate(told))
  return job
}
