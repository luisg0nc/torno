// The values of a part's `Params` that the person tries in place of the model's own: what is kept of them, in torno's
// storage as `params/<item>.json` (`{ "format": 1, "overrides": { "wall": { "value": 2.4, "default": 2 } } }`, each
// with the default the file had when it was made), what each good build makes of them, and what a build keeps of its
// fields in its folder. The model file is never written, and the file always wins: a value tried is dropped once its
// field is gone, no longer takes it, or has another default than the one it was made against. Why is kept in memory,
// and in the build records, until the person says something of that field.

import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BuildRecord, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import type { TornoCtx } from './context'
import type { EngineScene, Overrides, ParamField } from './kernel'
import { shown } from './paramRows'

export type Value = number | boolean | string
export interface Override {
  value: Value
  /** The file's default of the field when the value was tried: what it is held against. */
  default: unknown
}
export type Tries = Record<string, Override>

/** A value tried that was let go of, and why. */
export interface Note {
  name: string
  why: string
}

export const MOST_FIELDS = 200
export const MOST_TEXT = 200
const MOST_NAME = 100
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const FORMAT = 1
/** A file of 200 values is far under this. */
const MOST_BYTES = 256 * 1024
/** What a record keeps of notes, and how much of each reason. */
const MOST_NOTES = 50
const MOST_WHY = 300
/** What `overrides` and `dropped` may take of a record's `data`, which the app holds to 64 KB in all. */
const MOST_DATA = 60_000
/** More records than the app keeps of an item, so that all of them are asked for. */
const ALL_RECORDS = 1000
/** In a build's folder: the fields of the model's `Params` as that build read them, and the model's layouts. */
const FIELDS_FILE = 'params.json'

export const isName = (name: string): boolean => NAME.test(name) && name.length <= MOST_NAME
const isValue = (value: unknown): value is Value =>
  (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean' || (typeof value === 'string' && value.length <= MOST_TEXT)
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether two values of a field are one, as a number that went through JSON and a build is. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
  return typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b)
}

/** What can be taken for values tried of what a file or a record holds, which may be anything. */
export function cleanTries(raw: unknown): Tries {
  const kept: Array<[string, Override]> = []
  for (const [name, one] of Object.entries(isRecord(raw) ? raw : {})) {
    if (kept.length >= MOST_FIELDS) break
    if (isName(name) && isRecord(one) && isValue(one.value)) kept.push([name, { value: one.value, default: one.default }])
  }
  return Object.fromEntries(kept)
}

export const valuesOf = (tries: Tries): Overrides => Object.fromEntries(Object.entries(tries).map(([name, one]) => [name, one.value]))

export const without = (tries: Tries, names: ReadonlySet<string>): Tries => Object.fromEntries(Object.entries(tries).filter(([name]) => !names.has(name)))

const dataOf = (record: BuildRecord | undefined): Record<string, unknown> => (isRecord(record?.data) ? record.data : {})

/** The overrides a build was made with, by its record: what builds it again as it was. */
export const overridesOfRecord = (record: BuildRecord | undefined): Overrides => valuesOf(cleanTries(dataOf(record).overrides))

/** The item's newest good build. Throws when the app cannot say. */
export const latestGood = (host: MainHost, project: ProjectRef, item: string): BuildRecord | undefined =>
  host.builds.latest(project, item, ALL_RECORDS).find((record) => record.status === 'ok')

// The file.

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const fileOf = async (ctx: TornoCtx, project: ProjectRef, item: string): Promise<string> =>
  join(await ctx.host.storage.dir(project, 'params'), `${item}.json`)

/** What the file holds. `foreign`: it is of a format this torno does not know, so it is not written over. */
async function read(path: string): Promise<{ tries: Tries; there: boolean; foreign: boolean }> {
  const none = { tries: {}, there: false, foreign: false }
  try {
    const found = await lstat(path)
    if (!found.isFile() || found.size > MOST_BYTES) return { ...none, there: true }
    const held = JSON.parse(await readFile(path, 'utf8')) as unknown
    if (!isRecord(held)) return { ...none, there: true }
    if (held.format !== FORMAT) return { ...none, there: true, foreign: typeof held.format === 'number' }
    return { tries: cleanTries(held.overrides), there: true, foreign: false }
  } catch (e) {
    // None, or not JSON: none are held.
    return { ...none, there: (e as NodeJS.ErrnoException).code !== 'ENOENT' }
  }
}

let written = 0

/** Written whole or not at all, and never through a link left where it goes. */
async function write(path: string, overrides: Tries): Promise<void> {
  const aside = `${path}.${process.pid}-${++written}.tmp`
  try {
    await writeFile(aside, `${JSON.stringify({ format: FORMAT, overrides }, null, 2)}\n`, { flag: 'wx' })
    await rename(aside, path)
  } finally {
    await rm(aside, { force: true })
  }
}

/** The last change of each item's file, so that there is one at a time. */
const changing = new Map<string, Promise<unknown>>()

const keyOf = (project: ProjectRef, item: string): string => `${project.dir}\0${item}`

function inTurn<T>(project: ProjectRef, item: string, fn: () => Promise<T>): Promise<T> {
  const key = keyOf(project, item)
  const done = (changing.get(key) ?? Promise.resolve()).then(fn)
  changing.set(key, done.catch(() => {}))
  return done
}

/** The values the person tries of an item. None where its file cannot be read, which is said in the log. */
export async function triesFor(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<Tries> {
  try {
    const path = await fileOf(ctx, project, item.id)
    return await inTurn(project, item.id, async () => (await read(path)).tries)
  } catch (e) {
    ctx.host.log(`the values tried of ${item.id} could not be read: ${words(e)}`)
    return {}
  }
}

/** A change the person asks for: `apply` answers what is to be kept, or null where nothing changes. Throws in words. */
export async function changeTries(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, apply: (held: Tries) => Tries | null): Promise<boolean> {
  const path = await fileOf(ctx, project, item.id)
  return inTurn(project, item.id, async () => {
    const held = await read(path)
    if (held.foreign) throw new Error(`${item.id}'s file of tried values is of a format this torno does not know, so it is not written over.`)
    const next = apply(held.tries)
    if (next === null) return false
    await write(path, next)
    return true
  })
}

// Why others were dropped.

/** By host, so that a torno started again remembers nothing but what the records say; then by project and item. */
const noted = new WeakMap<MainHost, Map<string, Note[]>>()

function notesFrom(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return []
  return raw
    .flatMap((one) => (isRecord(one) && typeof one.name === 'string' && typeof one.why === 'string' && isName(one.name) ? [{ name: one.name, why: one.why.slice(0, MOST_WHY) }] : []))
    .slice(-MOST_NOTES)
}

/** Why values of the item were dropped. After a reopen, what its newest good build's record says of it. */
export function notesOf(ctx: TornoCtx, project: ProjectRef, item: string): Note[] {
  let byItem = noted.get(ctx.host)
  if (!byItem) noted.set(ctx.host, (byItem = new Map()))
  const key = keyOf(project, item)
  let notes = byItem.get(key)
  if (!notes) {
    try {
      notes = notesFrom(dataOf(latestGood(ctx.host, project, item)).dropped)
    } catch {
      return []
    }
    byItem.set(key, notes)
  }
  return notes
}

export function setNotes(ctx: TornoCtx, project: ProjectRef, item: string, notes: Note[]): void {
  notesOf(ctx, project, item)
  noted.get(ctx.host)!.set(keyOf(project, item), notes.slice(-MOST_NOTES))
}

// What a good build makes of them.

export interface Gone {
  name: string
  /** '' for one that is the file's own value, which is dropped with no word. */
  why: string
}

/** The values of `sent` that cannot stand after a good build that was asked for them. */
export function judge(sent: Tries, scene: EngineScene): Gone[] {
  return Object.entries(sent).flatMap(([name, one]) => {
    const field = scene.params.find((each) => each.name === name)
    const gone = (why: string): Gone[] => [{ name, why: why.slice(0, MOST_WHY) }]
    if (!field) return gone(`${name} is not in Params any more`)
    const refused = scene.dropped.find((each) => each.name === name)?.reason
    if (refused !== undefined || !field.editable) return gone(refused ?? `${name} can no longer be tried`)
    if (same(field.default, one.value)) return gone('')
    return same(field.default, one.default) ? [] : gone(`the file's default of ${name} is now ${shown(field.default)}, not ${shown(one.default)}: the file wins`)
  })
}

/** What a build's record keeps of the values: those it was made with, and why others were dropped. */
export interface Kept {
  overrides: Tries
  dropped: Note[]
}

/** The two, in no more than a record has room for. */
function within({ overrides, dropped }: Kept): Kept {
  const kept = { overrides: { ...overrides }, dropped: [...dropped] }
  const size = (): number => Buffer.byteLength(JSON.stringify(kept))
  while (size() > MOST_DATA && kept.dropped.length > 0) kept.dropped.shift()
  for (const name of Object.keys(kept.overrides).reverse()) {
    if (size() <= MOST_DATA) break
    delete kept.overrides[name]
  }
  return kept
}

/**
 * Lets go of the values of `gone`, unless the person has tried the field again since `sent` was read, and notes why.
 * `applied` is what the build's scene was made with. A build is not failed for a file that cannot be written.
 */
export async function settle(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, sent: Tries, gone: Gone[], applied: Overrides): Promise<Kept> {
  const dropped = new Set(gone.map((one) => one.name))
  const made = Object.fromEntries(Object.entries(without(sent, dropped)).filter(([name]) => Object.hasOwn(applied, name)))
  try {
    const path = await fileOf(ctx, project, item.id)
    await inTurn(project, item.id, async () => {
      const held = await read(path)
      const untouched = gone.filter(({ name }) => {
        const now = held.tries[name]
        return now !== undefined && same(now.value, sent[name]?.value) && same(now.default, sent[name]?.default)
      })
      const next = without(held.tries, new Set(untouched.map((one) => one.name)))
      if (untouched.length > 0 && !held.foreign) await write(path, next)
      const told = untouched.filter((one) => one.why !== '')
      const again = new Set(told.map((one) => one.name))
      setNotes(ctx, project, item.id, [...notesOf(ctx, project, item.id).filter((one) => !again.has(one.name) && !Object.hasOwn(next, one.name)), ...told])
    })
  } catch (e) {
    ctx.host.log(`the values tried of ${item.id} could not be settled: ${words(e)}`)
  }
  return within({ overrides: made, dropped: notesOf(ctx, project, item.id) })
}

/** The values become those the build `record` was made with, as when the person goes back to it. */
export async function restoreTries(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, record: BuildRecord): Promise<void> {
  const wanted = cleanTries(dataOf(record).overrides)
  const path = await fileOf(ctx, project, item.id)
  await inTurn(project, item.id, async () => {
    const held = await read(path)
    if (!held.foreign && (held.there || Object.keys(wanted).length > 0)) await write(path, wanted)
    setNotes(ctx, project, item.id, [])
  })
}

// What a build keeps of its fields.

export interface BuiltFields {
  params: ParamField[]
  layouts: string[]
}

export async function keepFields(out: string, scene: EngineScene): Promise<void> {
  const kept: BuiltFields = { params: scene.params ?? [], layouts: scene.layouts }
  await writeFile(join(out, FIELDS_FILE), `${JSON.stringify(kept)}\n`)
}

/** The fields as the build `record` read them; null where its folder is gone or says none. It is a file in the project. */
export async function fieldsOf(host: MainHost, project: ProjectRef, record: BuildRecord | undefined): Promise<BuiltFields | null> {
  if (!record) return null
  try {
    const out = host.builds.out(project, record.item, record.number)
    if (out === null) return null
    const { params, layouts } = JSON.parse(await readFile(join(out, FIELDS_FILE), 'utf8')) as Partial<BuiltFields>
    if (!Array.isArray(params) || !Array.isArray(layouts)) return null
    return { params: params.filter((one) => isRecord(one) && typeof one.name === 'string'), layouts: layouts.filter((one) => typeof one === 'string') }
  } catch {
    return null
  }
}
