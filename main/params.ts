// A part's parameters: the fields of its model's `Params`, as the Parameters panel reads and tries them, the lines of
// each prompt that say what is tried, and `try_params`. What is kept of the values, and what each build makes of them,
// is in `tries.ts`; what a value drives, in `drives.ts`.

import type { ItemInfo, ProjectRef } from '@molda/sdk'
import type { TornoCtx } from './context'
import { Drives } from './drives'
import type { Overrides, ParamField } from './kernel'
import { paramRow, type ParamRow, triedSaid } from './paramRows'
import { tryParamsTool } from './tools/tryParams'
import { changeTries, fieldsOf, isName, latestGood, MOST_FIELDS, MOST_TEXT, type Note, notesOf, same, setNotes, triesFor, type Value, valuesOf, without } from './tries'

/** The most characters of an item's line in a prompt. */
const LINE_LIMIT = 500

/** What the Parameters panel draws. */
export interface ParamsList {
  /** The newest good build, whose fields these are; null with none. */
  build: number | null
  rows: ParamRow[]
  /** Why values were dropped, of fields that have no row any more. */
  dropped: Note[]
}

/** The values a build of the item is made with in place of the model's own, by the name of a field of `Params`. */
export async function overridesFor(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<Overrides> {
  return valuesOf(await triesFor(ctx, project, item))
}

export async function listParams(ctx: TornoCtx, project: ProjectRef, item: ItemInfo): Promise<ParamsList> {
  const good = latestGood(ctx.host, project, item.id)
  const fields = (await fieldsOf(ctx.host, project, good))?.params ?? []
  const tries = await triesFor(ctx, project, item)
  const notes = notesOf(ctx, project, item.id)
  const rows = fields.map((field) => paramRow(field, Object.hasOwn(tries, field.name) ? tries[field.name] : undefined, notes.find((one) => one.name === field.name)?.why ?? null))
  const named = new Set(fields.map((field) => field.name))
  return { build: good?.number ?? null, rows, dropped: notes.filter((one) => !named.has(one.name)) }
}

/** Why a field does not take a value, in words; null when it does. */
function fault({ name, editable, choices, metadata }: ParamField, value: unknown): string | null {
  const given = (what: string): string => `${name} is ${what}, not ${JSON.stringify(value) ?? String(value)}`
  switch (editable) {
    case 'bool':
      return typeof value === 'boolean' ? null : `${name} is a bool: give true or false`
    case 'choice':
      if (!(choices ?? []).some((one) => one === value)) return given(`one of ${JSON.stringify(choices)}`)
      return typeof value === 'string' && value.length > MOST_TEXT ? `${name}: a value tried is at most ${MOST_TEXT} characters` : null
    case 'int':
    case 'float': {
      if (editable === 'int' && !Number.isInteger(value)) return `${name} is an int: give a whole number`
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${name} is a float: give a number`
      const { min, max } = metadata ?? {}
      if ((min === undefined || value >= min) && (max === undefined || value <= max)) return null
      return given(min === undefined ? `at most ${max}` : max === undefined ? `at least ${min}` : `${min} to ${max}`)
    }
    default:
      return `${name} cannot be tried: only a number, a bool or a choice with a literal default can`
  }
}

const forget = (ctx: TornoCtx, project: ProjectRef, item: string, name?: string): void =>
  setNotes(ctx, project, item, name === undefined ? [] : notesOf(ctx, project, item).filter((one) => one.name !== name))

/**
 * The person tries `value` for a field of the newest good build. The file's own value is no try: an earlier one is let
 * go of. A build is asked for when what is tried changes. Throws, in words, for what the field does not take.
 */
export async function setParam(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, name: string, value: unknown): Promise<void> {
  const fields = await fieldsOf(ctx.host, project, latestGood(ctx.host, project, item.id))
  if (!fields) throw new Error(`${item.id} has no build to read its Params from yet.`)
  const field = isName(name) ? fields.params.find((one) => one.name === name) : undefined
  if (!field) throw new Error(`${name.slice(0, 100)} is not a field of Params.`)
  const why = fault(field, value)
  if (why !== null) throw new Error(why)
  const changed = await changeTries(ctx, project, item, (held) => {
    const now = Object.hasOwn(held, name) ? held[name] : undefined
    if (same(value, field.default)) return now ? without(held, new Set([name])) : null
    if (now && same(now.value, value) && same(now.default, field.default)) return null
    if (!now && Object.keys(held).length >= MOST_FIELDS) throw new Error(`At most ${MOST_FIELDS} values can be tried of one part: reset one first.`)
    return { ...held, [name]: { value: value as Value, default: field.default } }
  })
  forget(ctx, project, item.id, name)
  if (changed) ctx.host.builds.request(project, item.id, { note: `${name} set to ${String(value)}` })
}

/** Back to the file's value, of one field or of all. */
export async function resetParams(ctx: TornoCtx, project: ProjectRef, item: ItemInfo, name?: string): Promise<void> {
  const changed = await changeTries(ctx, project, item, (held) => {
    const names = Object.keys(held).filter((one) => name === undefined || one === name)
    return names.length === 0 ? null : without(held, new Set(names))
  })
  forget(ctx, project, item.id, name)
  if (changed) ctx.host.builds.request(project, item.id)
}

const isPart = (ctx: TornoCtx, item: ItemInfo): boolean => item.toolkit === ctx.host.toolkit.id && item.kind === 'part'

/** One line for each part that tries values: `box tries Params: wall=2.4 (file 2.0).` */
export async function paramLines(ctx: TornoCtx, project: ProjectRef): Promise<string[]> {
  const lines: string[] = []
  for (const item of ctx.host.items.list(project).filter((one) => isPart(ctx, one))) {
    const tries = Object.entries(await triesFor(ctx, project, item))
    if (tries.length === 0) continue
    // The fields say which numbers are floats: `2.0`, not `2`.
    const fields = (await fieldsOf(ctx.host, project, latestGood(ctx.host, project, item.id)))?.params ?? []
    const float = (name: string): boolean => fields.find((one) => one.name === name)?.editable === 'float'
    const line = `${item.id} tries Params: ${tries.map(([name, one]) => triedSaid(name, one.value, one.default, float(name))).join(', ')}.`
    lines.push(line.length <= LINE_LIMIT ? line : `${line.slice(0, LINE_LIMIT - 1)}…`)
  }
  return lines
}

const textIn = (body: unknown, key: string): string | undefined => {
  const value = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[key] : undefined
  return typeof value === 'string' ? value : undefined
}

export function registerParams(ctx: TornoCtx): void {
  const drives = new Drives(ctx)
  /** Answers one thing the panel asks of a part of the open project. */
  const handle = (op: string, fn: (project: ProjectRef, item: ItemInfo, body: unknown) => unknown): void =>
    ctx.host.ui.handle(op, async (body, { project }) => {
      if (!project) throw new Error('No project is open.')
      const id = textIn(body, 'item') ?? ''
      const item = ctx.host.items.get(project, id)
      if (!item) throw new Error(`The project has no item ${JSON.stringify(id)}.`)
      if (!isPart(ctx, item)) throw new Error(`${item.id} is not a torno part.`)
      return fn(project, item, body)
    })
  const named = (body: unknown): string => {
    const name = textIn(body, 'name')
    if (name === undefined) throw new Error('No field is named.')
    return name
  }
  /** A change is a build on its way: what is being tried of what the part's values drive is of the build before it. */
  const changing = async (item: ItemInfo, change: Promise<void>): Promise<null> => {
    await change
    drives.stop(item)
    return null
  }
  handle('params.list', (project, item) => listParams(ctx, project, item))
  handle('params.set', (project, item, body) => changing(item, setParam(ctx, project, item, named(body), (body as { value?: unknown }).value)))
  handle('params.reset', (project, item, body) => changing(item, resetParams(ctx, project, item, textIn(body, 'name'))))
  handle('params.drives', (project, item, body) => drives.of(project, item, named(body)))
  ctx.host.tools.register(tryParamsTool(ctx))
  ctx.lines.push((project) => paramLines(ctx, project))
}
