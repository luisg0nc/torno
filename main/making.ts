// How a part is made: `<item>/making.json`, which Claude writes as it writes the model, and torno alone reads. A build
// reads it with the model. Nothing wrong in it fails a build: each fault is a problem that names the field. Once a good
// build has written its files, the engine is asked of it which face lies on the bed of each part that is printed, and
// what each face is (`prints.json`), which is how a later build's like is found (`carry.ts`).

import { lstat, open, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BuildContext, BuildProblem, ItemInfo, ProjectRef, Vec3 } from '@molda/sdk'
import type { TornoCtx } from './context'
import type { EngineScene, FacePrints, Kernel } from './kernel'
import { SOLIDS_DIR } from './reads'
import { FACES_FILE, type Surfaces } from './surface'
import { unlessAborted } from './unlessAborted'

/** In the item's folder. A source of the part: a change to it is a build. */
export const MAKING_FILE = 'making.json'
export const MAKING_MAX_BYTES = 65_536
/** In a build's folder. */
export const PRINTS_FILE = 'prints.json'
const FACTS_FILE = 'facts.json'

const PROCESSES = ['print', 'machined', 'sheet', 'cast', 'other'] as const
export type Process = (typeof PROCESSES)[number]
export const PATTERNS = ['grid', 'lines', 'triangles', 'cubic', 'gyroid', 'honeycomb', 'concentric', 'other'] as const

/** One part's making, as read and filled from the defaults: `down` a unit vector in the part's frame as drawn. */
export interface PartMaking {
  process: Process
  material: string | null
  print?: { down: Vec3 | null; walls_mm?: number; top_bottom_mm?: number; infill?: { percent: number; pattern: (typeof PATTERNS)[number] }; layer_mm?: number }
  sheet?: { thickness_mm: number }
  note?: string
}

/** What the file says of the parts it names, and of the whole, which is what every other part is made like. */
export interface Making {
  parts: Record<string, PartMaking>
  whole: PartMaking
  /** The size of the bed printed on, `[x, y]` mm, where the file says it. */
  bed?: [number, number]
}

/** The face of a part that lies on the bed, by its number, or why there is none. */
export interface Bed {
  face: number | null
  why?: string
}

/** What a build keeps in `facts.json`: of each part it draws. */
export interface BuiltMaking {
  parts: Record<string, PartMaking & { bed?: Bed }>
}

/** What a build keeps of its faces. `arranged`: how far the engine moved a part for display. */
export type Prints = FacePrints & { layout: string; arranged?: Record<string, Vec3> }

type Severity = 'error' | 'warning'
const problem = (severity: Severity, message: string): BuildProblem => ({ severity, code: 'making', message })

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const AXES: Record<string, Vec3> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] }

function unitOf(value: unknown): Vec3 | null {
  if (typeof value === 'string') return Object.hasOwn(AXES, value) ? [...AXES[value]] : null
  if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => Number.isFinite(n))) return null
  // By the largest first, so that no length is past what a number holds.
  const largest = Math.max(...(value as number[]).map(Math.abs))
  if (largest === 0) return null
  const scaled = (value as number[]).map((n) => n / largest)
  const length = Math.hypot(...scaled)
  return scaled.map((n) => n / length + 0) as Vec3
}

/** What one object of the file says: only the fields that could be read, and the keys torno does not know, as they are. */
interface Said {
  fields: Record<string, unknown>
  print?: Record<string, unknown>
  /** It writes a process that is not one. */
  badProcess: boolean
}

type Say = (severity: Severity, words: string) => void

/** Warns of each key of `value` that is not of `known`, and answers them. */
function unknown(value: Record<string, unknown>, known: readonly string[], at: string, say: Say): Record<string, unknown> {
  const kept = Object.entries(value).filter(([key]) => !known.includes(key))
  for (const [key] of kept) say('warning', `${at}${key} is not a key torno knows.`)
  return Object.fromEntries(kept)
}

function numberIn(value: unknown, least: number, most: number, at: string, say: Say): number | undefined {
  if (typeof value === 'number' && value >= least && value <= most) return value
  say('error', `${at} must be a number from ${least} to ${most}.`)
  return undefined
}

function readInfill(value: unknown, at: string, say: Say): object | undefined {
  if (!isObject(value)) return void say('error', `${at} must be an object with percent and pattern.`)
  const percent = numberIn(value.percent, 0, 100, `${at}.percent`, say)
  const pattern = PATTERNS.find((one) => one === value.pattern)
  if (pattern === undefined) say('error', `${at}.pattern must be one of ${PATTERNS.join(', ')}.`)
  const kept = unknown(value, ['percent', 'pattern'], `${at}.`, say)
  return percent === undefined || pattern === undefined ? undefined : { ...kept, percent, pattern }
}

const RANGES = { walls_mm: [0.1, 20], top_bottom_mm: [0, 20], layer_mm: [0.01, 2] } as const

function readPrint(value: unknown, at: string, say: Say): Record<string, unknown> | undefined {
  if (!isObject(value)) return void say('error', `${at} must be an object.`)
  const kept = unknown(value, ['down', 'infill', ...Object.keys(RANGES)], `${at}.`, say)
  const fields: Record<string, unknown> = {}
  if (value.down !== undefined) {
    fields.down = unitOf(value.down)
    // One that is wrong is no way down at all, and not the one of the whole.
    if (fields.down === null) say('error', `${at}.down must be +x, -x, +y, -y, +z or -z, or three numbers not all zero.`)
  }
  for (const [key, [least, most]] of Object.entries(RANGES)) {
    if (value[key] === undefined) continue
    const read = numberIn(value[key], least, most, `${at}.${key}`, say)
    if (read !== undefined) fields[key] = read
  }
  if (value.infill !== undefined) {
    const infill = readInfill(value.infill, `${at}.infill`, say)
    if (infill) fields.infill = infill
  }
  return { ...kept, ...fields }
}

function readSheet(value: unknown, at: string, say: Say): object | undefined {
  if (!isObject(value)) return void say('error', `${at} must be an object.`)
  const thickness_mm = numberIn(value.thickness_mm, 0.1, 50, `${at}.thickness_mm`, say)
  const kept = unknown(value, ['thickness_mm'], `${at}.`, say)
  return thickness_mm === undefined ? undefined : { ...kept, thickness_mm }
}

const KEYS = ['process', 'material', 'print', 'sheet', 'note']

/** The bed's `[x, y]`; a height after them is taken and not kept. */
function readBed(value: unknown, say: Say): [number, number] | undefined {
  if (Array.isArray(value) && (value.length === 2 || value.length === 3) && value.every((n) => Number.isFinite(n) && (n as number) > 0)) {
    return [value[0] as number, value[1] as number]
  }
  return void say('error', 'bed must be [x, y] or [x, y, z] in mm, numbers above 0.')
}

/** `at` is '' for the whole, whose `process` must be said, and `parts.<name>.` for a part. */
function readSection(value: Record<string, unknown>, at: string, beside: readonly string[], say: Say): Said {
  const kept = unknown(value, [...KEYS, ...beside], at, say)
  const fields: Record<string, unknown> = {}
  let badProcess = false
  if (value.process !== undefined || at === '') {
    const process = PROCESSES.find((one) => one === value.process)
    if (process !== undefined) fields.process = process
    else {
      badProcess = true
      say('error', `${at}process must be one of ${PROCESSES.join(', ')}.`)
    }
  }
  const { material, note } = value
  if (material !== undefined && material !== null) {
    if (typeof material === 'string' && material.trim() !== '' && material.length <= 60 && !/[\r\n]/.test(material)) fields.material = material
    else say('error', `${at}material must be 1 to 60 characters on one line.`)
  }
  const print = value.print === undefined ? undefined : readPrint(value.print, `${at}print`, say)
  if (value.sheet !== undefined) {
    const sheet = readSheet(value.sheet, `${at}sheet`, say)
    if (sheet) fields.sheet = sheet
  }
  if (note !== undefined) {
    if (typeof note === 'string') fields.note = note
    else say('error', `${at}note must be text.`)
  }
  return { fields: { ...kept, ...fields }, ...(print ? { print } : {}), badProcess }
}

/** What `said` comes to over `under`: a field it says is its own, and of `print` each field of it. */
function filled(said: Said, under?: Said): { making: PartMaking; print?: Record<string, unknown> } {
  const fields = { ...under?.fields, ...said.fields }
  const print = under?.print || said.print ? { ...under?.print, ...said.print } : undefined
  const { sheet, ...rest } = fields
  const process = (fields.process ?? 'other') as Process
  const making = {
    ...rest,
    process,
    material: (fields.material ?? null) as string | null,
    ...(process === 'print' ? { print: { down: null, ...print } } : {}),
    ...(process === 'sheet' && sheet ? { sheet } : {})
  } as PartMaking
  return { making, ...(print ? { print } : {}) }
}

/**
 * What `making.json` says, and what is wrong with it. `text` is the file's, or null when there is none; `item` names the
 * part in the words of that. A file that cannot be read at all, or is of a newer format, is read as none.
 */
export function readMaking(text: string | null, item = 'the part'): { making: Making | null; problems: BuildProblem[] } {
  const none = (severity: Severity, message: string): { making: null; problems: BuildProblem[] } => ({ making: null, problems: [problem(severity, message)] })
  if (text === null) return none('warning', `No ${MAKING_FILE}: how ${item} is made is not said.`)
  if (Buffer.byteLength(text) > MAKING_MAX_BYTES) return none('error', `${MAKING_FILE} is over ${MAKING_MAX_BYTES / 1024} KiB, so it is not read.`)
  let file: unknown
  try {
    file = JSON.parse(text.replace(/^﻿/, ''))
  } catch (e) {
    return none('error', `${MAKING_FILE} is not JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!isObject(file)) return none('error', `${MAKING_FILE} must be a JSON object.`)
  if (typeof file.format === 'number' && file.format > 1) return none('warning', `${MAKING_FILE} was written by a newer torno (format ${file.format})`)

  const problems: BuildProblem[] = []
  const say: Say = (severity, words) => void problems.push(problem(severity, `${MAKING_FILE}: ${words}`))
  if (file.format !== 1) say('error', 'format must be 1.')
  const whole = readSection(file, '', ['format', 'parts', 'bed'], say)
  const bed = file.bed === undefined ? undefined : readBed(file.bed, say)

  const named: Array<[string, Said]> = []
  if (file.parts !== undefined && !isObject(file.parts)) say('error', 'parts must be an object, by part name.')
  else {
    for (const [name, value] of Object.entries(file.parts ?? {})) {
      if (!isObject(value)) say('error', `parts.${name} must be an object.`)
      named.push([name, readSection(isObject(value) ? value : {}, `parts.${name}.`, [], say)])
    }
  }

  const base = filled(whole)
  const parts = named.map(([name, said]) => ({ name, said, ...filled(said, whole) }))

  // Of each thing written for a process that does not use it. Nothing is said where the process itself is wrong.
  const unused = (key: 'print' | 'sheet', at: string, said: Said, making: PartMaking, others: PartMaking[]): void => {
    const wrote = key === 'print' ? said.print : said.fields.sheet
    if (!wrote || said.badProcess || (!said.fields.process && whole.badProcess)) return
    if ([making, ...others].some((one) => one.process === key)) return
    say('warning', `${at}${key} is not used, since the process is ${making.process}.`)
  }
  const inherited = parts.map((part) => part.making)
  for (const key of ['print', 'sheet'] as const) {
    unused(key, '', whole, base.making, inherited)
    for (const part of parts) unused(key, `parts.${part.name}.`, part.said, part.making, [])
  }
  const noDown = (at: string): void => say('warning', `${at}print.down is not said, so no face is looked for on the bed.`)
  // A way down that was said wrong has its own error.
  const unsaid = (print: Record<string, unknown> | undefined): boolean => print?.down === undefined
  const wholeWants = base.making.process === 'print' && unsaid(base.print)
  if (wholeWants) noDown('')
  for (const part of parts) {
    if (part.making.process !== 'print' || !unsaid(part.print)) continue
    // It is as the whole is, which has been said.
    if (!wholeWants) noDown(`parts.${part.name}.`)
  }

  return { making: { parts: Object.fromEntries(parts.map((part) => [part.name, part.making])), whole: base.making, ...(bed ? { bed } : {}) }, problems }
}

/** A warning for each part the file names and the build, whose parts are `names`, has none of. */
export function unknownParts(making: Making | null, names: readonly string[]): BuildProblem[] {
  return Object.keys(making?.parts ?? {})
    .filter((name) => !names.includes(name))
    .map((name) => problem('warning', `${MAKING_FILE}: parts.${name}: the build has no part ${name}.`))
}

/** At most one byte more than is read of the file, which is enough to say it is too large. */
async function textOf(path: string): Promise<string> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(MAKING_MAX_BYTES + 1)
    let length = 0
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null)
      length += bytesRead
      if (bytesRead === 0 || length === buffer.length) return buffer.toString('utf8', 0, length)
    }
  } finally {
    await handle.close()
  }
}

/** The item's making as a build reads it: only what the app read as a source of that build, as with the model. */
export async function makingOf(item: ItemInfo, { sources, skipped }: Pick<BuildContext, 'sources' | 'skipped'>): Promise<{ making: Making | null; problems: BuildProblem[] }> {
  const wrong = (message: string): { making: null; problems: BuildProblem[] } => ({ making: null, problems: [problem('error', message)] })
  if (!Object.hasOwn(sources, MAKING_FILE)) {
    const why = skipped.find((one) => !one.shared && one.path === MAKING_FILE)?.why
    return why === undefined ? readMaking(null, item.id) : wrong(`${MAKING_FILE} is not a source of this build: ${why}`)
  }
  try {
    return readMaking(await textOf(join(item.dir, MAKING_FILE)), item.id)
  } catch (e) {
    return wrong(`${MAKING_FILE} could not be read: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** The time all the faces of a build's beds have, past which the rest are not looked for. */
const BEDS_MS = 60_000

export interface Built {
  making: Making | null
  number: number
  signal: AbortSignal
}

/**
 * What follows a good build, once its files are in its folder, `out`, and its engine holds it: how each part drawn is
 * made goes into `facts.json`, with the face on the bed of each that is printed, and the prints of the faces and edges
 * into `prints.json`. Answers the problems it found, of the file's part names and of the beds.
 */
export async function afterBuild(ctx: TornoCtx, item: ItemInfo, out: string, scene: EngineScene, { making, number, signal }: Built): Promise<BuildProblem[]> {
  const problems = unknownParts(making, scene.parts.map((part) => part.name))
  const drawn = scene.parts.filter((part) => part.layout === scene.layout)
  const engine = ctx.engines.of(item.dir, number)
  const layout = scene.layout ?? ''

  if (making) {
    const built: BuiltMaking = { parts: {} }
    const late = AbortSignal.any([signal, AbortSignal.timeout(BEDS_MS)])
    const parts: Array<[string, PartMaking & { bed?: Bed }]> = []
    for (const { name } of drawn) {
      const how: PartMaking & { bed?: Bed } = { ...(Object.hasOwn(making.parts, name) ? making.parts[name] : making.whole) }
      // A key of the file's own by this name would be read as the engine's answer.
      delete how.bed
      const down = how.print?.down
      if (down && engine) {
        const bed = await bedOf(engine, item, { layout, part: name, down }, late)
        if (bed) how.bed = bed
        if (bed?.face === null) problems.push({ ...problem('warning', bed.why!), ref: `${item.id}/${name}` })
      }
      parts.push([name, how])
    }
    built.parts = Object.fromEntries(parts)
    if (signal.aborted) return problems
    const facts = JSON.parse(await readFile(join(out, FACTS_FILE), 'utf8')) as object
    await writeFile(join(out, FACTS_FILE), `${JSON.stringify({ ...facts, making: built })}\n`)
  }

  if (drawn.length > 0 && engine && !signal.aborted) {
    try {
      const { parts, edges } = (await unlessAborted(engine.query('face_prints', { layout }, { dir: item.dir }), signal, 'the build was cancelled')) as FacePrints
      const arranged = Object.fromEntries(drawn.flatMap((part) => (part.arranged ? [[part.name, part.arranged as Vec3]] : [])))
      const prints: Prints = { layout, parts, ...(edges ? { edges } : {}), ...(Object.keys(arranged).length > 0 ? { arranged } : {}) }
      if (!signal.aborted) await writeFile(join(out, PRINTS_FILE), `${JSON.stringify(prints)}\n`)
    } catch (e) {
      // With none, what is held on a face of this build is not found again on a later one. The build is no less good.
      ctx.host.log(`the faces of ${item.id} #${number} were not written down: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  // Which faces are flat and which round, so that a size measured in the viewer is exact with no engine running.
  if (drawn.length > 0 && engine && !signal.aborted) {
    try {
      const { parts } = (await unlessAborted(engine.query('surfaces', { layout }, { dir: item.dir }), signal, 'the build was cancelled')) as { parts: Surfaces }
      if (!signal.aborted) await writeFile(join(out, FACES_FILE), `${JSON.stringify(parts)}\n`)
    } catch (e) {
      // With none, the engine is asked when a size is measured (`surface.ts`).
      ctx.host.log(`the flat and round faces of ${item.id} #${number} were not written down: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  // The solids as built, for a part that reads this one (`reads.ts`): nothing is read of its sources.
  if (drawn.length > 0 && engine && !signal.aborted) {
    try {
      await unlessAborted(engine.query('solids', { layout, dir: join(out, SOLIDS_DIR) }, { dir: item.dir }), signal, 'the build was cancelled')
    } catch (e) {
      if (!signal.aborted) problems.push(problem('warning', `The solids of ${item.id} could not be written, so a part that reads it cannot: ${e instanceof Error ? e.message : String(e)}`))
    }
  }
  return problems
}

/** What the engine says lies on the bed of a part, or why it could not say; null for a build that is cancelled. */
async function bedOf(engine: Kernel, item: ItemInfo, args: { layout: string; part: string; down: Vec3 }, signal: AbortSignal): Promise<Bed | null> {
  try {
    signal.throwIfAborted()
    const told = (await unlessAborted(engine.query('bed', args, { dir: item.dir }), signal, 'it took too long')) as { face?: unknown; why?: unknown }
    if (typeof told.face === 'number') return { face: told.face }
    return { face: null, why: typeof told.why === 'string' ? told.why : `No flat face of ${args.part} lies on the bed` }
  } catch (e) {
    const words = e instanceof Error ? e.message : String(e)
    return { face: null, why: `The face of ${args.part} on the bed could not be looked for: ${words}` }
  }
}

/** The most parts with no making.json a prompt names. */
const MOST_NAMED = 5

/** Whether there is anything by that name in the item's folder. */
const written = (item: ItemInfo): Promise<boolean> =>
  lstat(join(item.dir, MAKING_FILE)).then(
    () => true,
    () => false
  )

async function unmadeLines(ctx: TornoCtx, project: ProjectRef): Promise<string[]> {
  const lines: string[] = []
  for (const item of ctx.host.items.list(project)) {
    if (item.toolkit !== ctx.host.toolkit.id || item.kind !== 'part' || (await written(item))) continue
    lines.push(`${item.id}: no ${MAKING_FILE}; settle how it is made before designing (torno-making).`)
    if (lines.length === MOST_NAMED) break
  }
  return lines
}

export function registerMaking(ctx: TornoCtx): void {
  ctx.lines.push((project) => unmadeLines(ctx, project))
}
