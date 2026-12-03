// What the person takes out of MOLDA from a part: its files for other programs and machines, STEP, STL and 3MF. Each
// is made by the engine of the build the app names, which answers it as bytes, written into the folder the app made and
// read back by the engine (`export_check`) before the set is made. The rules are torno's own (`export.py`): a STEP is
// the parts as the layout has them, and a mesh is of what is made, so never of a bought part. A part that is printed
// with a `down` in its making goes into a mesh as it lies on the bed. The names carry no build number.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckBuild, ExportDef, ItemInfo, ProjectRef, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from './context'
import { ofBuild } from './features'
import { KernelError } from './kernel'
import { type Facts, factsIn } from './kind'
import { unlessAborted } from './unlessAborted'

/** The engine's own defaults and limits of a mesh made for a file (`export.py`). */
const TOLERANCE = 0.01
const ANGLE = 5
const MESH = {
  tolerance: z.number().min(0.001).max(1).default(TOLERANCE).describe('Furthest a triangle may be from a face, mm'),
  angle: z.number().min(0.5).max(45).default(ANGLE).describe('Most the normals of a triangle may differ, degrees')
}

type Format = 'step' | 'stl' | '3mf'

/** One file of a set, and the parts in it. */
interface Planned {
  name: string
  parts: string[]
}

type Context = { project: ProjectRef; build: CheckBuild; signal: AbortSignal }

async function factsOfBuild(item: ItemInfo, build: CheckBuild): Promise<Facts> {
  const facts = await factsIn(build.out)
  if (!facts) throw new Error(`what is known of ${item.id}'s build #${build.number} cannot be read`)
  return facts
}

/** The parts a file of this format can be of: a mesh is of solids that are made. */
const partsFor = (format: Format, facts: Facts): string[] =>
  Object.keys(facts.parts).filter((name) => format === 'step' || !(facts.parts[name].reference || facts.parts[name].hollow))

/** The most bytes of a part's name in a file's, so that with the item's id and the ending it stays a file's name. */
const MOST_PART_BYTES = 180

function fileSafe(name: string): string {
  let safe = ''
  for (const char of name.replace(/[\u0000-\u001f\\/]/g, '-')) {
    if (Buffer.byteLength(safe + char) > MOST_PART_BYTES) break
    safe += char
  }
  return safe
}

/** A file for each part, `<item>-<part>.<ending>`, and no two of one name. */
function eachPart(item: string, parts: string[], ending: Format): Planned[] {
  const taken = new Set<string>()
  return parts.map((part) => {
    const plain = `${item}-${fileSafe(part)}`
    let stem = plain
    for (let n = 2; taken.has(stem); n++) stem = `${plain}-${n}`
    taken.add(stem)
    return { name: `${stem}.${ending}`, parts: [part] }
  })
}

/** The way down of each of these parts that is printed and says one, by its name. */
function downsOf(facts: Facts, parts: string[]): Record<string, Vec3> {
  return Object.fromEntries(
    parts.flatMap((name) => {
      const down = facts.making && Object.hasOwn(facts.making.parts, name) ? facts.making.parts[name].print?.down : null
      return down ? [[name, down]] : []
    })
  )
}

const listed = (names: string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** Writes one file into `out` and has the engine that made it read it back. Throws, naming the file, when it may not be kept. */
async function writeChecked(ctx: TornoCtx, item: ItemInfo, context: Context, out: string, name: string, args: object): Promise<void> {
  const { signal, build } = context
  const path = join(out, name)
  const made = ofBuild(ctx.host, ctx.engines, item, context, async (engine) => {
    signal.throwIfAborted()
    const { blob } = await engine.queryFile('export', args, { dir: item.dir })
    signal.throwIfAborted()
    await writeFile(path, blob)
    return (await engine.query('export_check', { ...args, path }, { dir: item.dir })) as { passed?: boolean; problems?: string[] }
  })
  const found = await unlessAborted(made, signal, `the export of ${item.id} #${build.number} was cancelled`)
  if (found.passed !== true) throw new Error(`${name} failed its check: ${found.problems?.join('; ') || 'the engine did not say why'}`)
}

async function makeFiles(
  ctx: TornoCtx,
  item: ItemInfo,
  format: Format,
  options: { parts?: 'all' | 'each'; tolerance?: number; angle?: number },
  { out, say, pieces, ...context }: Context & { out: string; say(line: string): void; pieces: string[] }
): Promise<{ verdict: string; files: string[] }> {
  context.signal.throwIfAborted()
  const facts = await factsOfBuild(item, context.build)
  const together = format === '3mf' || (format === 'step' && options.parts !== 'each')
  const planned = together ? [{ name: `${item.id}.${format}`, parts: pieces }] : eachPart(item.id, pieces, format)
  const turned = new Set<string>()
  for (const { name, parts } of planned) {
    say(`Writing ${name}`)
    const down = format === 'step' ? {} : downsOf(facts, parts)
    Object.keys(down).forEach((part) => turned.add(part))
    const args = {
      layout: facts.layout,
      format,
      parts,
      // A STEP's whole is named for the item.
      ...(format === 'step' ? { name: item.id } : { tolerance: options.tolerance, angle: options.angle }),
      ...(Object.keys(down).length > 0 ? { down } : {})
    }
    await writeChecked(ctx, item, context, out, name, args).catch((e: unknown) => {
      // The engine's words, with its layout and folders said as the app knows them.
      if (!(e instanceof KernelError)) throw e
      throw new Error(e.message.replaceAll(`${facts.layout}:`, '').replaceAll(item.dir, item.id))
    })
  }
  const files = planned.map((one) => one.name)
  const lies = turned.size > 0 ? ` As ${turned.size === 1 ? 'it lies' : 'they lie'} on the bed: ${listed([...turned])}.` : ''
  return { verdict: `${format.toUpperCase()}: ${files.length} ${files.length === 1 ? 'file' : 'files'}, read back and checked.${lies}`, files }
}

const NO_MAKING = 'No making.json: the files are as drawn.'

/**
 * What the page says beside the export of this format for how the build's parts are made. An export is suggested only
 * where every part that is made is made its way, since a suggestion is also what "Make usual" makes: where the ways are
 * mixed, none is, and each export says so.
 */
async function advise(item: ItemInfo, format: Format, build: CheckBuild): ReturnType<NonNullable<ExportDef['advice']>> {
  const facts = await factsOfBuild(item, build)
  if (!facts.making) return { line: NO_MAKING }
  const { parts } = facts.making
  const made = partsFor('3mf', facts).map((name) => (Object.hasOwn(parts, name) ? parts[name] : null))
  const ways = new Set(made.map((one) => one?.process ?? 'other'))
  if (ways.size > 1) {
    const which = ways.size === 2 && ways.has('print') && ways.has('machined') ? 'Printed and machined pieces' : 'Pieces made in different ways'
    return { line: `${which}: choose them in the export.` }
  }
  if (format === '3mf' && ways.has('print')) {
    const materials = new Set(made.map((one) => one?.material))
    const [material] = materials
    const of = materials.size === 1 && material ? ` in ${material}` : ''
    return { line: `Printed${of}: 3MF carries each part as it lies on the bed.`, suggest: { options: { tolerance: TOLERANCE, angle: ANGLE }, pieces: 'all' } }
  }
  if (format === 'step' && ways.has('machined')) {
    return { line: 'Machined: STEP is what a shop takes.', suggest: { options: { parts: 'all' }, pieces: 'all' } }
  }
  return null
}

/** An export's id starts with a letter, so the 3MF's is not its ending. */
const ID: Record<Format, string> = { step: 'step', stl: 'stl', '3mf': 'plate-3mf' }

function exportOf<S extends z.ZodRawShape>(ctx: TornoCtx, format: Format, name: string, line: string, options: S): ExportDef<S> {
  return {
    id: ID[format],
    kind: 'part',
    name,
    line,
    options,
    pieces: async (item, { build }) => partsFor(format, await factsOfBuild(item, build)).map((part) => ({ id: part, name: part })),
    advice: (item, { build }) => advise(item, format, build),
    make: (item, given, context) => makeFiles(ctx, item, format, given as Parameters<typeof makeFiles>[3], context)
  }
}

export function registerExports(ctx: TornoCtx): void {
  ctx.host.exports.register(
    exportOf(ctx, 'step', 'STEP', 'The exact shapes, for another CAD program or a machine shop.', {
      parts: z.enum(['all', 'each']).default('all').describe('One file of all the parts, or one for each')
    })
  )
  ctx.host.exports.register(exportOf(ctx, 'stl', 'STL', 'A mesh of each part, one file a part, for a slicer.', MESH))
  ctx.host.exports.register(exportOf(ctx, '3mf', '3MF', 'A mesh of every part in one file, each by its name, for a slicer.', MESH))
}
