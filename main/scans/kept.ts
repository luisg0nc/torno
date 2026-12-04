// The scans an adopted workspace had. Adopting makes no item of them, since only the person's yes, or the agent's tool,
// makes an item once the project is open: it keeps what it knew in `workspace/scans.json` (`../workspace/adopt.ts`),
// and the adoption's notice and `torno_scans` tell of them. The file is in the project and kept in git, so nothing in it is taken on
// trust: each source is shown to the person in the app's question before an item is made of it.

import { lstat, readdir, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { ProjectRef } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from '../context'
import { checkSource } from './import'
import { copyName, readScanJson, SCAN_KIND, type ScanUnit, type ScanUp, shownSource, sourcePath, UNITS, UPS } from './kind'

const WHERE = '.molda/torno/workspace/scans.json'
const MOST_BYTES = 1024 * 1024
/** The most characters of an item's id, and what an id is. */
const ID_LIMIT = 40
const ID = /^[a-z][a-z0-9-]{0,39}$/

const entry = z.object({
  item: z.string().max(200),
  part: z.string().max(200),
  name: z.string().max(500),
  source: z.string().min(1).max(4096),
  unit: z.enum(UNITS).nullable().catch(null),
  up: z.enum(UPS).nullable().catch(null)
})
type Entry = z.infer<typeof entry>

export interface KeptScan {
  /** The id its item is asked for with; null where that one cannot be had, and the app gives the next free one. */
  id: string | null
  part: string
  name: string
  /** What the new item is made with. */
  input: { source: string; unit?: ScanUnit; up?: ScanUp }
  /** Why no item can be made of it now, in words; null when one can. */
  refused: string | null
}

async function entries(ctx: TornoCtx, project: ProjectRef): Promise<Entry[]> {
  const path = join(await ctx.host.storage.dir(project), 'workspace', 'scans.json')
  const unread = (why: string): Error => new Error(`${WHERE} cannot be read: ${why}`)
  let text: string
  try {
    const found = await lstat(path)
    if (!found.isFile() || found.size > MOST_BYTES) throw unread('it is no plain file, or too large')
    text = await readFile(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw unread('it is not JSON')
  }
  const file = z.object({ format: z.literal(1), scans: z.array(z.unknown()) }).safeParse(value)
  if (!file.success) throw unread('it is not what torno writes')
  return file.data.scans.flatMap((one) => {
    const read = entry.safeParse(one)
    return read.success ? [read.data] : []
  })
}

/** Those of which no scan item is made yet. An item stands for one of them by its source, whatever its id. */
async function notMade(ctx: TornoCtx, project: ProjectRef, all: Entry[]): Promise<Entry[]> {
  const made = await Promise.all(
    ctx.host.items
      .list(project)
      .filter((item) => item.toolkit === ctx.host.toolkit.id && item.kind === SCAN_KIND)
      .map(async (item) => {
        const read = await readScanJson(item).catch(() => null)
        return read ? { id: item.id, source: sourcePath(project, item.dir, read.source), copy: copyName(project, item.dir, read.source) } : null
      })
  )
  const left = [...all]
  const items = made.filter((one) => one !== null)
  /** An item stands for one it reads the very source of, or holds a copy of a file of that name. */
  const holds = (item: (typeof items)[number], one: Entry): boolean => {
    const path = resolve(project.dir, one.source)
    return item.copy === null ? item.source === path : item.copy === basename(path)
  }
  // Those under the id they were to have first, so that two of one source are not taken for each other.
  const sameId = (item: { id: string }, one: Entry): boolean => item.id === one.item
  for (const matches of [sameId, () => true]) {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      const at = left.findIndex((one) => matches(item, one) && holds(item, one))
      if (at < 0) continue
      left.splice(at, 1)
      items.splice(i, 1)
    }
  }
  return left
}

/** The id kept, its part's end cut where the whole is too long for an id. */
function cutId(id: string): string {
  const number = /-s\d+$/.exec(id)?.[0]
  if (id.length <= ID_LIMIT || !number) return id
  return `${id.slice(0, ID_LIMIT - number.length).replace(/-+$/, '')}${number}`
}

/** One of the files macOS's Finder leaves in a folder, which the app does not count as something in it. */
const isFinderFile = (name: string): boolean => name === '.DS_Store' || name.startsWith('._')

/** Whether a new item could have this id: no item has it, and no folder with something in it stands where it would be. */
async function free(ctx: TornoCtx, project: ProjectRef, id: string): Promise<boolean> {
  if (!ID.test(id) || ctx.host.items.get(project, id)) return false
  return readdir(join(project.dir, id)).then(
    (held) => held.every(isFinderFile),
    (e: NodeJS.ErrnoException) => e.code === 'ENOENT'
  )
}

export async function keptScans(ctx: TornoCtx, project: ProjectRef): Promise<KeptScan[]> {
  const taken = new Set<string>()
  const offered: KeptScan[] = []
  for (const one of await notMade(ctx, project, await entries(ctx, project))) {
    const wanted = cutId(one.item)
    const id = !taken.has(wanted) && (await free(ctx, project, wanted)) ? wanted : null
    if (id) taken.add(id)
    const path = resolve(project.dir, one.source)
    const refused = await checkSource(path, `There is no file at ${shownSource(project, path).path}`).then(
      () => null,
      (e: Error) => e.message
    )
    const input = { source: one.source, ...(one.unit ? { unit: one.unit } : {}), ...(one.up ? { up: one.up } : {}) }
    offered.push({ id, part: one.part, name: one.name, input, refused })
  }
  return offered
}
