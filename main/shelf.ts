// torno's kind of shelf entry, a part kept across projects: a folder with `part.py`, whose docstring's first line is its
// name, which has `Params` and `body(p)` (and may have `cutout(p)` and `keepout(p)`), and a few other files, such as its
// datasheet. A copy goes into `shelf/<id>` of a part, and its model imports it from there. `part.py` is read as text and
// never run: this says what a folder is, and the engine runs it when a model that imports it is built.

import { constants } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ShelfKindDef } from '@molda/sdk'
import type { TornoCtx } from './context'
import { pictureIn } from './library'
import { LibraryError } from './libraryEngine'

const PART_FILE = 'part.py'
/** A `part.py` past this is no part of a shelf. */
const MOST_SOURCE_BYTES = 256 * 1024
const MOST_OTHER_FILES = 8
const OTHER_ENDINGS = /\.(pdf|png|jpe?g|webp|step|stp)$/i

/** The text of `part.py`; null when there is no plain file of that name, or one too large. */
async function sourceOf(dir: string): Promise<string | null> {
  const handle = await open(join(dir, PART_FILE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!handle) return null
  try {
    const what = await handle.stat()
    return what.isFile() && what.size <= MOST_SOURCE_BYTES ? await handle.readFile('utf8') : null
  } finally {
    await handle.close()
  }
}

/** A comment, or a string literal in any of its four quotes: one that is not closed runs to the end. */
const COMMENT_OR_STRING = /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[^\\])*(?:\1|$)|(["'])(?:\\[\s\S]|(?!\2)[^\\\n])*(?:\2|$)/g

/** The code with its comments gone and each string emptied, and the module's docstring, if it has one. */
function outline(source: string): { code: string; doc: string | null } {
  let doc: string | null = null
  let before = ''
  let from = 0
  const code = source.replace(COMMENT_OR_STRING, (found: string, triple: string | undefined, single: string | undefined, at: number) => {
    before += source.slice(from, at)
    from = at + found.length
    const quote = triple ?? single
    if (quote === undefined) return ''
    // The first statement of the module, when it is a string, is its docstring.
    if (/^\s*[rRuU]?$/.test(before) && doc === null) doc = found.slice(quote.length, found.endsWith(quote) ? -quote.length : undefined)
    before += '""'
    return '""'
  })
  return { code, doc }
}

/** The files beside `part.py`, by their paths from the folder, sorted: what is hidden and what Python leaves are not counted. */
async function otherFiles(dir: string, signal: AbortSignal): Promise<string[]> {
  const found: string[] = []
  const walk = async (inside: string): Promise<void> => {
    signal.throwIfAborted()
    for (const entry of await readdir(join(dir, inside), { withFileTypes: true })) {
      const path = inside ? `${inside}/${entry.name}` : entry.name
      if (entry.name.startsWith('.') || entry.name === '__pycache__' || path === PART_FILE) continue
      if (entry.isDirectory()) await walk(path)
      else found.push(path)
    }
  }
  await walk('')
  return found.sort()
}

const read: ShelfKindDef['read'] = async (dir, { signal }) => {
  signal.throwIfAborted()
  const source = await sourceOf(dir)
  if (source === null) return null
  const { code, doc } = outline(source.replace(/\r\n?/g, '\n'))
  const [first = '', ...rest] = (doc ?? '').trim().split('\n').map((line) => line.trim())
  const problems: string[] = []
  if (!first) problems.push("part.py has no docstring: its first line is the part's name.")
  if (!/^(class\s+Params\b|Params\s*=)/m.test(code)) problems.push('part.py has no Params.')
  if (!/^def\s+body\s*\(\s*[A-Za-z_]/m.test(code)) problems.push('part.py has no body(p): the part as bought.')
  const others = await otherFiles(dir, signal)
  if (others.length > MOST_OTHER_FILES) problems.push(`${others.length} files are beside part.py: a part keeps at most ${MOST_OTHER_FILES}.`)
  const strange = others.find((path) => !OTHER_ENDINGS.test(path))
  if (strange !== undefined) problems.push(`${strange} is not a PDF, a picture or a STEP file.`)
  const what = rest.filter(Boolean).join(' ')
  return { name: first || 'part', line: what || first || 'A part with no name.', problems }
}

export function registerShelf(ctx: TornoCtx): void {
  ctx.host.shelf.registerKind({
    kind: 'part',
    name: 'Part',
    into: ['part'],
    read,
    place: (entry) => `shelf/${entry.id}`,
    // The part as its `body(p)` makes it at the defaults of `Params`, made by the engine that makes the library's
    // pictures. Its code runs there, as it does when a model that imports it is built; the folder is only read.
    preview: async (dir, out, signal) => {
      const { library } = ctx
      if (!library) return null
      try {
        return pictureIn(out, await library.call({ op: 'preview_part', dir, out }, signal))
      } catch (e) {
        // A part that does not make a shape at its defaults has no picture: the logo stands in.
        if (e instanceof LibraryError && e.kind === 'failed') return null
        throw e
      }
    }
  })
}
