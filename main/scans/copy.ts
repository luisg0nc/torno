// A mesh copied into its item's folder, as one of the item's first files: the mesh itself, and what torno's reader
// needs beside it (an OBJ's materials and their textures, a glTF's buffers and images, a PLY's texture). What a mesh
// names is not taken at its word, since a download may name anything and what is copied goes into the project: only a
// plain file in the mesh's own folder or below it, through no link, with an ending that fits what it is named as.

import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, posix, resolve, sep } from 'node:path'

/** Up to here, all that is copied of a mesh is copied without a word. */
export const COPY_UNASKED_BYTES = 64 * 1024 * 1024
/** The most files taken from beside a mesh. */
const MOST_BESIDE = 64
/** No more of a materials file, and of the head of a PLY, is read for the names in it. */
const NAMES_READ = 1024 * 1024
const PLY_HEAD = 64 * 1024

const IMAGES = ['.png', '.jpg', '.jpeg', '.bmp', '.tga', '.tif', '.tiff', '.webp', '.gif', '.ktx2']

/** A file a mesh names beside it: as it is named, from the mesh's folder, and the endings it may have. */
interface Named {
  name: string
  endings: string[]
  /** The mesh cannot be read without it. */
  needed?: boolean
}

/** The lines of a text that begin with one of these words, each as what follows it. */
function linesOf(text: Buffer, words: RegExp): string[] {
  const found: string[] = []
  for (const [, rest] of text.toString('utf8').matchAll(words)) found.push(rest.trim())
  return found
}

/** The `mtllib` lines of an OBJ, which may be too large to be made one string of. */
function materialsOf(obj: Buffer): string[] {
  const found: string[] = []
  for (let at = obj.indexOf('mtllib'); at >= 0; at = obj.indexOf('mtllib', at + 6)) {
    if (at > 0 && obj[at - 1] !== 0x0a) continue
    const end = obj.indexOf('\n', at)
    const line = obj.toString('utf8', at + 6, end < 0 ? obj.length : end)
    if (/^[ \t]/.test(line)) found.push(line.trim())
  }
  return found
}

/** The last word of a map's line where options come before the name, else the whole of it, which may have spaces. */
const mapName = (rest: string): string => (rest.startsWith('-') ? (rest.split(/\s+/).at(-1) ?? '') : rest)

function gltfNames(bytes: Buffer): Named[] {
  type Uris = Array<{ uri?: unknown }> | undefined
  let gltf: { buffers?: Uris; images?: Uris }
  try {
    gltf = JSON.parse(bytes.toString('utf8')) as { buffers?: Uris; images?: Uris }
  } catch {
    // The import says it cannot be read.
    return []
  }
  const of = (list: Uris, endings: string[], needed: boolean): Named[] =>
    (Array.isArray(list) ? list : []).flatMap((one) => {
      const uri = one?.uri
      if (typeof uri !== 'string' || uri.startsWith('data:')) return []
      let name = uri
      try {
        name = decodeURIComponent(uri)
      } catch {
        // As it is written.
      }
      return [{ name, endings, ...(needed ? { needed } : {}) }]
    })
  return [...of(gltf.buffers, ['.bin'], true), ...of(gltf.images, IMAGES, false)]
}

/** What the mesh of these bytes names beside it, a materials file's textures apart. */
function namesOf(path: string, bytes: Buffer): Named[] {
  switch (extname(path).toLowerCase()) {
    case '.obj':
      return materialsOf(bytes).map((name) => ({ name, endings: ['.mtl'] }))
    case '.gltf':
      return gltfNames(bytes)
    case '.ply': {
      const head = bytes.subarray(0, PLY_HEAD)
      const end = head.indexOf('end_header')
      return linesOf(head.subarray(0, end < 0 ? head.length : end), /^comment\s+TextureFile\s+(.+)$/gm).map((name) => ({ name, endings: IMAGES }))
    }
    default:
      return []
  }
}

/** The path from the mesh's folder, with `/`, of a name that stays in it; null for one that does not. */
function within(name: string): string | null {
  const path = posix.normalize(name.replaceAll('\\', '/'))
  if (path === '.' || isAbsolute(name) || /^[A-Za-z]:/.test(path) || path.startsWith('/') || path === '..' || path.startsWith('../')) return null
  return path
}

/** The size of a plain file there that is reached through no link; null for anything else. */
async function plainSize(folder: string, path: string): Promise<number | null> {
  const at = join(folder, path)
  const found = await lstat(at).catch(() => null)
  if (!found?.isFile()) return null
  const real = await Promise.all([realpath(folder), realpath(dirname(at))]).catch(() => null)
  return real && (real[1] === real[0] || real[1].startsWith(real[0] + sep)) ? found.size : null
}

export interface Beside {
  /** The files to take, by their paths from the mesh's folder, with `/`, and their sizes. */
  files: Array<{ path: string; bytes: number }>
  /** What the mesh names that is not taken: not there, or not a file torno copies. */
  left: Array<{ name: string; needed: boolean }>
}

/** What the mesh at `path`, whose bytes are `bytes`, has beside it. */
export async function besideOf(path: string, bytes: Buffer): Promise<Beside> {
  const folder = dirname(path)
  const files = new Map<string, number>()
  const left: Beside['left'] = []
  const queue = namesOf(path, bytes)
  while (queue.length > 0 && files.size < MOST_BESIDE) {
    const { name, endings, needed = false } = queue.shift()!
    const inside = within(name)
    if (inside !== null && files.has(inside)) continue
    const fits = inside !== null && endings.includes(extname(inside).toLowerCase()) && inside !== basename(path)
    const size = fits ? await plainSize(folder, inside) : null
    if (inside === null || size === null) {
      left.push({ name, needed })
      continue
    }
    files.set(inside, size)
    if (extname(inside).toLowerCase() !== '.mtl' || size > NAMES_READ) continue
    // A map is named from the materials file's own folder.
    const maps = linesOf(await readFile(join(folder, inside)), /^[ \t]*(?:map_\w+|bump|disp|decal)[ \t]+(.+)$/gim)
    queue.push(...maps.map((rest) => ({ name: posix.join(posix.dirname(inside), mapName(rest).replaceAll('\\', '/')), endings: IMAGES })))
  }
  return { files: [...files].map(([one, size]) => ({ path: one, bytes: size })), left }
}

/**
 * What the mesh at `path` names beside it that is not there, by the names a person can know them by: what it may be
 * drawn without. Nothing where the mesh cannot be read here, or is of a kind that names nothing.
 */
export async function missingBeside(path: string): Promise<string[]> {
  const ending = extname(path).toLowerCase()
  if (ending !== '.obj' && ending !== '.gltf' && ending !== '.ply') return []
  const bytes = await readFile(path).catch(() => null)
  if (!bytes) return []
  const { left } = await besideOf(path, bytes)
  const missing: string[] = []
  for (const { name } of left) {
    if (await lstat(resolve(dirname(path), name)).catch(() => null)) continue
    missing.push(isAbsolute(name) ? basename(name) : name)
  }
  return missing
}

const mib =(bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MiB`

/** Why the system did not read a file, with none of its path. */
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? 'the system gave no reason'

/**
 * The files that a copy of the mesh at `path` is: the mesh, under its own name, and what comes beside it. Throws, in
 * words with no path in them, where it is not to be made: over `COPY_UNASKED_BYTES` unless `said`, which is the
 * agent's `copy: "in"` or the person's own choice of the file in the host's dialog (`picked`). The size the source may
 * have is `checkSource`'s, before this.
 */
export async function copyOf(path: string, size: number, said: boolean): Promise<Record<string, Uint8Array>> {
  const name = basename(path)
  const read = async (from: string, as: string): Promise<Buffer> => {
    try {
      return await readFile(from)
    } catch (e) {
      throw new Error(`${as} could not be copied (${codeOf(e)}). torno_scans' import can leave it where it is: copy "leave", with the item_new tool.`)
    }
  }
  const mesh = await read(path, name)
  const { files, left } = await besideOf(path, mesh)
  const missing = left.find((one) => one.needed)
  if (missing) throw new Error(`${name} needs ${basename(missing.name)}, which is not a file beside it that torno can copy.`)
  const total = size + files.reduce((sum, one) => sum + one.bytes, 0)
  if (!said && total > COPY_UNASKED_BYTES) {
    const what = files.length === 0 ? `${name} is` : `${name} and the ${files.length} ${files.length === 1 ? 'file' : 'files'} beside it are`
    throw new Error(
      `${what} ${mib(total)}, over the ${COPY_UNASKED_BYTES / 1024 / 1024} MiB torno copies without a word. Ask the person which they want, and say it: copy "in" copies it into the project; copy "leave" leaves it where it is, and the project then depends on a file outside it.`
    )
  }
  const copied: Record<string, Uint8Array> = { [name]: mesh }
  for (const one of files) copied[one.path] = await read(join(dirname(path), one.path), basename(one.path))
  return copied
}
