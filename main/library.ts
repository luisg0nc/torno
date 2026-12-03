// torno's library: the standard parts of bd_warehouse (screws, nuts, washers, bearings, flanges, pipes, threads and
// sprockets), searched and described by the engine, which is the one that has the module (`engine/src/torno_kernel/
// library.py`). A person searches it in the Shelf room and the agent with the `library` tool. An entry is a family,
// which a model makes at a size it asks for, so `describe` says its parameters in words; the picture of one is made at
// a size torno picks. It writes nothing of a project and is handed none.

import { join } from 'node:path'
import type { LibraryEntry, Preview } from '@molda/sdk'
import type { TornoCtx } from './context'
import { LibraryError } from './libraryEngine'

/** The library's id. */
export const LIBRARY = 'warehouse'
/** What a picture is called inside the folder the host hands `preview`; the engine writes it. */
const PICTURE = 'preview.glb'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The engine's answer to a search, read for what it must be. Throws what it is not, in words. */
function entriesOf(reply: unknown): { entries: LibraryEntry[]; more: number } {
  const said = reply as { entries?: unknown; more?: unknown } | null
  if (!said || !Array.isArray(said.entries)) throw new Error("the library's process answered something else than entries")
  const entries: LibraryEntry[] = []
  for (const one of said.entries as Array<Record<string, unknown>>) {
    if (typeof one?.id !== 'string' || typeof one.name !== 'string') continue
    entries.push({ id: one.id, name: one.name, line: text(one.line), ...(typeof one.group === 'string' && one.group !== '' ? { group: one.group } : {}) })
  }
  return { entries, more: typeof said.more === 'number' && Number.isSafeInteger(said.more) && said.more > 0 ? said.more : 0 }
}

/** The picture the engine wrote in `out`, as the host is told of it: the file's whole path, a `.glb` in millimetres, Z up. */
export function pictureIn(out: string, reply: unknown): Preview | null {
  const name = (reply as { glb?: unknown } | null)?.glb
  return name === PICTURE ? { glb: join(out, PICTURE) } : null
}

export function registerLibrary(ctx: TornoCtx): void {
  const { library } = ctx
  if (!library) return
  ctx.host.library.register({
    id: LIBRARY,
    name: 'Standard parts',
    search: async (query, { limit, signal }) => entriesOf(await library.call({ op: 'search', query, limit }, signal)),
    describe: async (entry, signal) => {
      try {
        const said = (await library.call({ op: 'describe', entry }, signal)) as { words?: unknown; use?: unknown }
        const words = text(said?.words)
        const use = text(said?.use)
        if (!words || !use) throw new Error("the library's process described nothing")
        return { words, use }
      } catch (e) {
        // An entry that is not there is said as it is, with no word of the process.
        if (e instanceof LibraryError && e.kind === 'no_entry') throw new Error(e.message)
        throw e
      }
    },
    // A family is drawn at a size the engine picks (`library.make`), small enough to read as a part in a thumbnail.
    preview: async (entry, out, signal) => {
      try {
        return pictureIn(out, await library.call({ op: 'preview', entry, out }, signal))
      } catch (e) {
        // A family that cannot be made at its size, or one that is gone: the logo stands in, with no word to the person.
        if (e instanceof LibraryError && (e.kind === 'failed' || e.kind === 'no_entry')) return null
        throw e
      }
    }
  })
}
