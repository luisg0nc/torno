// What is brought over from a workspace of the standalone torno once its parts are items. Of each part's folder,
// `brief.md` and `.torno/` are read and never written; no link is followed, and a file that cannot be read costs only
// what was in it. torno keeps in its own storage the values tried (as the parts' own) and what is known of the scans,
// and answers what the app writes: entries of the brief, pins, and the lines the person and the first prompt are told.
//
// A face's number is of one build, and of torno's builds none is here. So a dimension with a target keeps its refs as
// they were, for the app to hold unchecked until they are named again, and a size that was only shown is left.

import { lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Adopted, Frame, ProjectRef, Vec3 } from '@molda/sdk'
import type { TornoCtx } from '../context'
import { DIMENSION_CHECK, type DimensionMeasure, MEASURES } from '../dimensions'
import { REST } from '../kind'
import { changeTries, cleanTries } from '../tries'
import { placeOf } from './frames'

type Entry = Adopted['entries'][number]

/** The most of an entry's text, and of a mark's note. */
const MAX_TEXT = 2000
/** The most entries one `brief.md` becomes. */
const MOST_PIECES = 10
/** The most lines the app says of one adoption, and the most of one line here. */
const MOST_LINES = 20
const MOST_UNREAD = 5
const NOTE_SAID = 80
const MOST_NAMES = 5
/** No more of a file than this is read. */
const MOST_BRIEF_BYTES = 1024 * 1024
const MOST_FILE_BYTES = 32 * 1024 * 1024

const NOT_TAKEN = "History, chat, tracings, sketches, notes, reviews and sets were not brought. torno's own files are as they were."

/** What of a scan is kept for the item it would be. */
interface KeptScan {
  item: string
  part: string
  name: string
  /** Where the file it was imported from was. It is not looked at, copied or read. */
  source: string
  unit: string | null
  up: string | null
  /** The layout whose alignment `frame` is: the first the file names. */
  layout: string | null
  /** Where it stood, from its part's frame; null for one that was not aligned. */
  frame: Frame | null
  scale: number
}

/** What is gathered of the parts, to be said at the end. */
interface Gathered {
  entries: Entry[]
  marks: Adopted['marks']
  scans: KeptScan[]
  unread: string[]
  cut: string[]
  /** Requirements whose check names a face or an edge, and those with no check at all. */
  unnamed: number
  unchecked: number
  shown: number
  badMarks: number
  badScans: number
  resolved: number
  /** A line for each mark of a kind that has no like here. */
  others: string[]
  dropped: boolean
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isPoint = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n))
const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
const oneLine = (words: string): string => words.replace(/\s+/g, ' ').trim()
const cut = (words: string, most: number): string => (words.length <= most ? words : `${words.slice(0, most - 1)}…`)
const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`

function listed(names: string[]): string {
  const said = names.length > MOST_NAMES ? [...names.slice(0, MOST_NAMES), `${names.length - MOST_NAMES} more`] : names
  return said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`
}

const there = (path: string) => lstat(path).catch(() => null)

const unreadWords = (path: string, why: string): string => `${path} could not be read (${why}): nothing of it was brought.`

/** The text of a plain file; null for none, and for one that cannot be read, which is then said. */
async function textOf(into: Gathered, root: string, path: string, most: number): Promise<string | null> {
  const refused = (why: string): null => (into.unread.push(unreadWords(path, why)), null)
  try {
    const found = await lstat(join(root, path))
    if (!found.isFile()) return refused('it is a link or no plain file')
    if (found.size > most) return refused(`it is larger than ${most / (1024 * 1024)} MB`)
    return await readFile(join(root, path), 'utf8')
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : refused('it cannot be opened')
  }
}

/** A `.torno` file as `read` takes it; null for none, and for one that is not JSON or not of the shape, which is said. */
async function jsonOf<T>(into: Gathered, root: string, path: string, read: (value: Record<string, unknown>) => T | null): Promise<T | null> {
  const text = await textOf(into, root, path, MOST_FILE_BYTES)
  if (text === null) return null
  const refused = (why: string): null => (into.unread.push(unreadWords(path, why)), null)
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return refused('it is not JSON')
  }
  const taken = isObject(value) ? read(value) : null
  return taken ?? refused('it is not what torno writes')
}

// brief.md.

/** The text of a `brief.md` in pieces an entry holds, cut between paragraphs where they fit. */
function pieces(text: string): string[] {
  const whole = text.replace(/\r\n?/g, '\n').trim()
  // A heading alone is the folder's name and says nothing.
  if (whole === '' || /^#[^\n]*$/.test(whole)) return []
  const held: string[] = []
  let joins = false
  for (const paragraph of whole.split(/\n[ \t]*\n/).map((one) => one.trim()).filter(Boolean)) {
    const together = joins ? `${held.at(-1)}\n\n${paragraph}` : null
    if (together !== null && together.length <= MAX_TEXT) {
      held[held.length - 1] = together
      continue
    }
    for (let at = 0; at < paragraph.length; at += MAX_TEXT) held.push(paragraph.slice(at, at + MAX_TEXT))
    joins = paragraph.length <= MAX_TEXT
  }
  return held
}

async function words(into: Gathered, root: string, part: string): Promise<void> {
  const text = await textOf(into, root, `${part}/brief.md`, MOST_BRIEF_BYTES)
  if (text === null) return
  const all = pieces(text)
  if (all.length > MOST_PIECES) into.cut.push(part)
  for (const piece of all.slice(0, MOST_PIECES)) into.entries.push({ item: part, kind: 'words', by: 'person', text: piece })
}

// marks.json.

/** The ref an end of a dimension is on, in the part item's words; null for an end on nothing a ref names. */
function refOf(part: string, end: unknown): string | null {
  if (!isObject(end)) return null
  const named = [end.ref, end.edge, end.part].find((one) => typeof one === 'string' && one !== '') as string | undefined
  const ref = named === undefined || !REST.test(named) ? null : `${part}/${named}`
  return ref === null || ref.length > 200 ? null : ref
}

/** The name of the torno part an end is on. */
function nameOf(end: unknown): string | undefined {
  if (!isObject(end)) return undefined
  const named = typeof end.part === 'string' && end.part !== '' ? end.part : typeof end.ref === 'string' ? end.ref.split('/')[0] : ''
  return named === '' ? undefined : named
}

const written = (value: number): string => String(Number(value.toFixed(6)) + 0)

const TITLES: Record<DimensionMeasure, string> = { distance: 'Distance', angle: 'Angle', radius: 'Radius', diameter: 'Diameter', thickness: 'Thickness' }

/** A dimension of torno's: a requirement when it has a target or a tolerance, else a size that was only shown. */
function dimension(into: Gathered, part: string, mark: Record<string, unknown>, by: Entry['by'], note: string): void {
  const measure = MEASURES.find((one) => one === mark.measure)
  if (!measure) return void into.badMarks++
  const expected = finite(mark.expected)
  const given = finite(mark.tolerance)
  if (expected === undefined && given === undefined) return void into.shown++

  const tolerance = given !== undefined && given > 0 ? given : undefined
  // With a tolerance alone, what torno last measured is the target, taken once: nothing is measured here.
  const target = expected ?? finite(mark.value)
  const between = measure === 'distance' || measure === 'angle'
  const ends = between ? [mark.a, mark.b] : [mark.a]
  const refs = ends.map((end) => refOf(part, end))

  const names = [...new Set(ends.map(nameOf).filter((one): one is string => one !== undefined))]
  const unit = measure === 'angle' ? '°' : ' mm'
  const size = [
    ...(target === undefined ? [] : [`${written(target)}${unit}`]),
    ...(tolerance === undefined ? [] : [`within ${written(tolerance)}`]),
    'from torno',
    ...(expected === undefined && target !== undefined ? ['as torno last measured it'] : [])
  ].join(', ')
  const said = `${TITLES[measure]}${names.length ? ` of ${listed(names)}` : ''}: ${size}.${note.trim() ? ` ${note.trim()}` : ''}`
  const entry: Entry = { item: part, kind: 'requirement', by, text: cut(said, MAX_TEXT) }

  const [a, b] = refs
  if (target === undefined || !a || (between && !b)) into.unchecked++
  else {
    entry.check = { check: DIMENSION_CHECK, params: { measure, a, ...(b ? { b } : {}), expected: target, ...(tolerance === undefined ? {} : { tolerance }) } }
    // A part's ref names it in every build; a face's or an edge's is a number of one.
    if (refs.some((ref) => ref !== null && ref.split('/').length > 2)) into.unnamed++
  }
  into.entries.push(entry)
}

function oneMark(into: Gathered, part: string, mark: unknown): void {
  if (!isObject(mark) || typeof mark.kind !== 'string' || !/^[a-z]{1,20}$/.test(mark.kind)) return void into.badMarks++
  if (mark.status === 'resolved') return void into.resolved++
  const by = mark.author === 'agent' ? 'agent' : 'person'
  const note = typeof mark.note === 'string' ? mark.note : ''
  if (mark.kind === 'dimension') return dimension(into, part, mark, by, note)
  if (mark.kind === 'pin') {
    const point = isObject(mark.anchor) ? mark.anchor.point : undefined
    if (!isPoint(point)) return void into.badMarks++
    // On no ref: the one torno kept is a face of its own builds.
    into.marks.push({ item: part, by, note: note.slice(0, MAX_TEXT), anchor: { in: 'scene', ref: null, point: [...point] } })
    return
  }
  const article = /^[aeiou]/.test(mark.kind) ? 'An' : 'A'
  const said = oneLine(note)
  into.others.push(`${article} ${mark.kind} mark of ${part} was not brought${said ? `: "${cut(said, NOTE_SAID)}"` : '.'}`)
}

// params.json.

/** The values tried become the part's own, unless it has some, and it is built with them. */
async function values(ctx: TornoCtx, project: ProjectRef, into: Gathered, part: string): Promise<void> {
  const path = `${part}/.torno/params.json`
  const tries = await jsonOf(into, project.dir, path, (value) => (isObject(value.overrides) ? cleanTries(value.overrides) : null))
  const item = ctx.host.items.get(project, part)
  if (!tries || !item || Object.keys(tries).length === 0) return
  try {
    // The first build may have started already, without them.
    if (await changeTries(ctx, project, item, (held) => (Object.keys(held).length > 0 ? null : tries))) ctx.host.builds.request(project, part)
  } catch (e) {
    into.unread.push(unreadWords(path, e instanceof Error ? e.message : String(e)))
  }
}

// scans.json.

function keptScan(part: string, scan: unknown): KeptScan | null {
  if (!isObject(scan) || typeof scan.id !== 'string') return null
  const number = /^S([1-9]\d{0,5})$/.exec(scan.id)?.[1]
  const source = isObject(scan.source) ? scan.source.path : undefined
  if (number === undefined || typeof source !== 'string' || source === '') return null
  const imported = isObject(scan.imported) ? scan.imported : {}
  const [layout, alignment] = Object.entries(isObject(scan.alignments) ? scan.alignments : {})[0] ?? []
  const place = isObject(alignment) ? placeOf(alignment.transform) : null
  return {
    item: `${part}-s${number}`,
    part,
    name: typeof scan.name === 'string' && scan.name !== '' ? scan.name : scan.id,
    source,
    unit: ['mm', 'cm', 'm', 'in'].find((one) => one === imported.unit) ?? null,
    up: ['y', 'z'].find((one) => one === imported.up) ?? null,
    layout: layout ?? null,
    frame: place?.frame ?? null,
    scale: place?.scale ?? 1
  }
}

async function scans(into: Gathered, root: string, part: string): Promise<void> {
  const all = await jsonOf(into, root, `${part}/.torno/scans.json`, (value) => (Array.isArray(value.scans) ? value.scans : null))
  for (const raw of all ?? []) {
    const kept = keptScan(part, raw)
    if (kept) into.scans.push(kept)
    else into.badScans++
  }
}

/** Written whole or not at all. */
async function keepScans(ctx: TornoCtx, project: ProjectRef, kept: KeptScan[]): Promise<void> {
  const path = join(await ctx.host.storage.dir(project, 'workspace'), 'scans.json')
  const aside = `${path}.tmp`
  try {
    await rm(aside, { force: true })
    await writeFile(aside, `${JSON.stringify({ format: 1, scans: kept }, null, 2)}\n`, { flag: 'wx' })
    await rename(aside, path)
  } finally {
    await rm(aside, { force: true })
  }
}

// The rest.

async function partOf(ctx: TornoCtx, project: ProjectRef, into: Gathered, part: string): Promise<void> {
  const root = project.dir
  await words(into, root, part)
  const own = await there(join(root, part, '.torno'))
  if (!own) return
  if (!own.isDirectory()) return void into.unread.push(unreadWords(`${part}/.torno`, 'it is a link or no folder'))
  const marks = await jsonOf(into, root, `${part}/.torno/marks.json`, (value) => (Array.isArray(value.marks) ? value.marks : null))
  for (const mark of marks ?? []) oneMark(into, part, mark)
  await values(ctx, project, into, part)
  await scans(into, root, part)
  const scene = await jsonOf(into, root, `${part}/.torno/scene.json`, (value) => value)
  if (scene && ((Array.isArray(scene.views) && scene.views.length > 0) || isObject(scene.section))) into.dropped = true
}

/** How many folders of `common/parts` hold a `part.py`. */
async function shelfParts(root: string): Promise<number> {
  let count = 0
  for (const at of ['common', 'common/parts']) if (!(await there(join(root, at)))?.isDirectory()) return 0
  for (const entry of await readdir(join(root, 'common/parts'), { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && (await there(join(root, 'common/parts', entry.name, 'part.py')))?.isFile()) count++
  }
  return count
}

/** The lines, in the order they matter: a prompt may be told only the first of them. */
function linesOf(into: Gathered, shelf: number): string[] {
  const { unnamed, unchecked, shown, badMarks, badScans, resolved, others } = into
  const unread = into.unread.length > MOST_UNREAD ? [...into.unread.slice(0, MOST_UNREAD - 1), `${into.unread.length - MOST_UNREAD + 1} more files could not be read.`] : into.unread
  const scanned = into.scans.length
  const first = [
    ...unread,
    unnamed === 1 ? "1 requirement names faces as torno's builds numbered them, so it reads as not checked: have Claude measure it on a new build and add it again." : '',
    unnamed > 1 ? `${unnamed} requirements name faces as torno's builds numbered them, so they read as not checked: have Claude measure each on a new build and add it again.` : '',
    unchecked ? `${many(unchecked, 'requirement has', 'requirements have')} no check, since torno's mark does not say what to measure: ${unchecked === 1 ? 'it is' : 'they are'} words only.` : '',
    shown ? `${many(shown, 'size', 'sizes')} torno only showed ${shown === 1 ? 'was' : 'were'} not brought: measure ${shown === 1 ? 'it' : 'them'} again.` : '',
    scanned === 1 ? '1 scan is not an item yet: ask Claude to bring it in (torno_scans lists it), then place it.' : '',
    scanned > 1 ? `${scanned} scans are not items yet: ask Claude to bring them in (torno_scans lists them), then place them.` : '',
    badScans ? `${many(badScans, 'scan', 'scans')} could not be read and ${badScans === 1 ? 'was' : 'were'} not brought.` : '',
    shelf ? `${many(shelf, 'shelf part is', 'shelf parts are')} in common/parts: ask Claude to put ${shelf === 1 ? 'it' : 'them'} on the shelf.` : '',
    into.cut.length ? `The end of ${listed(into.cut.map((part) => `${part}'s brief.md`))} did not fit: the whole of it is still in the file.` : '',
    badMarks ? `${many(badMarks, 'mark', 'marks')} could not be read and ${badMarks === 1 ? 'was' : 'were'} not brought.` : ''
  ].filter(Boolean)
  const last = [
    resolved ? `${many(resolved, 'resolved mark was', 'resolved marks were')} not brought.` : '',
    into.dropped ? 'Saved views and sections (scene.json) were not brought.' : '',
    NOT_TAKEN
  ].filter(Boolean)
  const room = Math.max(1, MOST_LINES - first.length - last.length)
  const middle = others.length > room ? [...others.slice(0, room - 1), `${others.length - room + 1} more marks of other kinds were not brought.`] : others
  return [...first, ...middle, ...last]
}

/** What the app writes for the parts it has just made items of. */
export async function adopt(ctx: TornoCtx, project: ProjectRef, parts: readonly string[], signal: AbortSignal): Promise<Adopted> {
  const into: Gathered = { entries: [], marks: [], scans: [], unread: [], cut: [], unnamed: 0, unchecked: 0, shown: 0, badMarks: 0, badScans: 0, resolved: 0, others: [], dropped: false }
  for (const part of parts) {
    signal.throwIfAborted()
    await partOf(ctx, project, into, part)
  }
  signal.throwIfAborted()
  if (into.scans.length > 0) {
    await keepScans(ctx, project, into.scans).catch((e: unknown) => {
      ctx.host.log(`what is known of the workspace's scans was not kept: ${e instanceof Error ? e.message : String(e)}`)
      into.unread.push("What is known of the scans could not be kept: it is in each part's .torno/scans.json.")
      into.scans = []
    })
  }
  return { entries: into.entries, marks: into.marks, frames: {}, lines: linesOf(into, await shelfParts(project.dir)) }
}
