// Whether a folder is a workspace of the standalone torno, and which of its object folders can be parts here. It only
// reads: a folder with `pyproject.toml` and at least one object folder with a model in it. An object that does not fit
// is left, with why. torno never renames or moves a person's file, so a part is the folder as it is: its id is the
// folder's name, and its model is `<id>.py`.

import type { Dirent } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

export interface Found {
  /** The folders that can be parts, by name. */
  parts: string[]
  skipped: Array<{ folder: string; why: string }>
}

/** Folders of a workspace that are never objects. */
const NOT_OBJECTS = new Set(['common', 'tests', 'out'])
/** The app's rule of an item's id, and the names it keeps: an offer that names another is refused whole. */
const ITEM_ID = /^[a-z][a-z0-9-]{0,39}$/
const KEPT_NAMES = new Set(['map', 'assembly', 'scene', 'builds', 'export', 'exports', 'brief', 'shelf', 'project', 'history'])
/** The most folders the app takes in one offer, of parts and of those left. */
const MOST_NAMED = 500

/** As the engine's loader has it. */
const isTestFile = (name: string): boolean => name.startsWith('test_') || name.endsWith('_test.py') || name === 'conftest.py'

const listed = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** The `.py` files at the top of a folder; empty for one that cannot be read. */
async function pythonAt(dir: string): Promise<Dirent[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter((one) => one.name.endsWith('.py') && !one.name.startsWith('.') && one.name !== '__init__.py' && (one.isFile() || one.isSymbolicLink()))
}

/** Why the folder `name`, whose Python files are `files`, cannot be a part; null when it can. */
function whyLeft(name: string, files: Dirent[]): string | null {
  if (!ITEM_ID.test(name)) {
    const words = `${name} is not a name an item can have: small letters, digits and hyphens, a letter first`
    return /^[a-z][a-z0-9-]{40,}$/.test(name) ? `${words}, 40 at most` : words
  }
  if (KEPT_NAMES.has(name)) return `"${name}" is a name MOLDA keeps, so no item can have it`
  const models = files.filter((one) => !isTestFile(one.name))
  const own = models.find((one) => one.name === `${name}.py`)
  if (own) return own.isSymbolicLink() ? 'its model file is a link' : null
  if (models.length === 0) return 'it has no model file, only tests'
  if (models.length === 1) return `its model file is ${models[0].name}, and a part here is built from ${name}.py: torno does not rename your file`
  return `${name} has ${listed(models.map((one) => one.name).sort())}, and none is ${name}.py`
}

/** What of `dir` can be taken; null for a folder that is no workspace of torno's, or one with no part to take. */
export async function lookAt(dir: string, signal: AbortSignal): Promise<Found | null> {
  signal.throwIfAborted()
  if (!(await lstat(join(dir, 'pyproject.toml')).catch(() => null))?.isFile()) return null
  const found: Found = { parts: [], skipped: [] }
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const { name } = entry
    if (name.startsWith('.') || name.startsWith('_') || NOT_OBJECTS.has(name)) continue
    const link = entry.isSymbolicLink()
    if (!entry.isDirectory() && !(link && (await stat(join(dir, name)).catch(() => null))?.isDirectory())) continue
    signal.throwIfAborted()
    const files = await pythonAt(join(dir, name))
    if (files.length === 0) continue
    const why = link ? 'it is a link, and a part has a folder of its own' : whyLeft(name, files)
    if (why === null) found.parts.push(name)
    else found.skipped.push({ folder: name, why })
  }
  if (found.parts.length === 0) return null
  return { parts: found.parts.slice(0, MOST_NAMED), skipped: found.skipped.slice(0, MOST_NAMED) }
}
