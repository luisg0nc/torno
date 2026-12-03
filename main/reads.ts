// What a part reads of other items (`KindDef.reads`). A model says it with `read_item("<id>")`, the id a string in the
// call, which is what the app is told: the items are built before the part, and the part again when one of them is. What
// the model is handed is the other item's shape as built, its solids in its own frame, written into its newest good
// build's folder (`solids/`, by `afterBuild`); never its sources, and never where it stands in the Assembly.

import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { BuildContext, ItemInfo, Reads } from '@molda/sdk'
import type { ReadFolders } from './kernel'

/** The folder of a build where the solids of its parts are, for a part that reads it. */
export const SOLIDS_DIR = 'solids'
/** The file of that folder that names the parts in it. */
export const SOLIDS_INDEX = 'index.json'

/** The most Python a part's sources are read as, in bytes: a model larger than this reads nothing the app can see. */
const MOST_BYTES = 2 * 1024 * 1024
const MOST_FILES = 2000
/** `read_item("id")` or `torno_items.read_item('id')`: not another function of such a name, and not an id made in the code. */
const CALL = /(?<![\w])read_item\(\s*(["'])([A-Za-z0-9][A-Za-z0-9_-]*)\1\s*\)/g

/** The ids a source reads, each once, in the order it first reads them. */
export function readIds(source: string): string[] {
  return [...new Set([...source.matchAll(CALL)].map((found) => found[2]!))]
}

/** `KindDef.reads` of the part kind: every Python file of the item's folder, as the kind's sources are. */
export async function readsOf(item: ItemInfo): Promise<Reads> {
  const found = new Set<string>()
  let seen = 0
  const entries = await readdir(item.dir, { recursive: true, withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.py') || ++seen > MOST_FILES) continue
    const path = join(entry.parentPath, entry.name)
    // Not a folder of the environment's or the cache's, which a build does not read either.
    if (relative(item.dir, path).split(sep).some((part) => part.startsWith('.') || part === '__pycache__' || part === 'node_modules')) continue
    const size = await stat(path).then((one) => one.size, () => MOST_BYTES + 1)
    if (size > MOST_BYTES) continue
    for (const id of readIds(await readFile(path, 'utf8').catch(() => ''))) found.add(id)
  }
  return { items: [...found] }
}

/** What a build is handed of the items it reads, as the engine takes it: the folder of each one's solids. */
export function foldersOf(reads: BuildContext['reads']): ReadFolders {
  return Object.fromEntries(Object.entries(reads).map(([id, { out }]) => [id, join(out, SOLIDS_DIR)]))
}
