// `torno_check`: whether two parts clash, how far apart they are, and whether a part will print, asked of the engine
// on the last good build. What the call leaves out of a print check comes from how the part is made (`making.json`),
// and the answer says so. The readings are torno's (`checkTool` of `app/src/main/mcp/readTools.ts`, dev at 253a5578).
// Its kind `model` asks the engine nothing: it answers the model's own checks as that build measured them.

import type { MainHost, ToolDef, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import { checkSentence, inOrder, number } from '../../ui/shared/modelChecks'
import type { Engines } from '../engines'
import { type Built, needPart, ofNewestGood, onNewestGood, partsNamed, Refusal } from './onNewestGood'

const KINDS = ['overlap', 'clearance', 'interference', 'mesh', 'overhang', 'thin', 'bed', 'model'] as const
type Kind = (typeof KINDS)[number]
const TWO: readonly Kind[] = ['overlap', 'clearance']
const WHOLE: readonly Kind[] = ['interference', 'bed']
/** The checks of whether it prints: asked of the print layout where the model has one. */
const PRINTING: readonly Kind[] = ['overhang', 'thin', 'bed', 'mesh']

const OVERHANG_ANGLE = 45
const LEAST_WALL_MM = 0.8

const input = {
  item: z.string().max(40).describe('The part item, such as box.'),
  kind: z.string().max(40).describe(`One of ${KINDS.join(', ')}.`),
  a: z.string().max(200).optional().describe('A part of the item, such as lid, or a group of parts the model names, such as shell/* (one reading for each of its parts). For every kind but interference, bed and model.'),
  b: z.string().max(200).optional().describe('The other part or group, for overlap and clearance alone.'),
  angle: z.number().gt(0).lt(90).optional().describe(`For overhang: degrees from vertical. Default ${OVERHANG_ANGLE}.`),
  min: z.number().positive().lt(1e6).optional().describe(`For thin: the least wall, mm. Default: walls_mm of making.json, else ${LEAST_WALL_MM}.`),
  size: z.array(z.number().positive().lt(1e6)).length(3).optional().describe('For bed: the bed, [x, y, z] in mm. Needed: MOLDA keeps no printer.')
}
export type CheckInput = z.infer<z.ZodObject<typeof input>>

const DESCRIPTION =
  'Check a torno part on its last good build: overlap (the volume two parts share) and clearance (the least distance between them), interference (every pair that shares volume), mesh (whether the mesh to print is closed), overhang, thin (walls under a least thickness), bed (whether the layout fits a bed of the size you give) and model (the checks the model declares in checks(p), each as that build measured it, passing ones too). Print checks are asked of the print layout where the model has one, and take their defaults from making.json. ≈ or approximate marks what is not exact; a thin wall is found by sampling, so none found is not none there.'

/** What each option is for, and no other kind takes it. */
const OPTIONS = [
  ['angle', 'overhang'],
  ['min', 'thin'],
  ['size', 'bed']
] as const

function refuseShape(args: CheckInput): Kind {
  const kind = KINDS.find((one) => one === args.kind)
  if (!kind) throw new Refusal(`torno_check has no kind ${JSON.stringify(args.kind)}: it is one of ${KINDS.join(', ')}.`)
  if (kind === 'model') {
    if (args.a !== undefined || args.b !== undefined) throw new Refusal("model is all of the model's own checks: leave a and b out.")
  } else if (WHOLE.includes(kind)) {
    if (args.a !== undefined || args.b !== undefined) throw new Refusal(`${kind} is of the whole layout: leave a and b out.`)
  } else if (TWO.includes(kind)) {
    if (args.a === undefined || args.b === undefined) throw new Refusal(`${kind} is of two parts: give ${args.a === undefined ? 'a and b' : 'b'}.`)
  } else {
    if (args.a === undefined) throw new Refusal(`${kind} is of the part a: give a.`)
    if (args.b !== undefined) throw new Refusal(`${kind} is of the part a alone: leave b out.`)
  }
  for (const [option, of] of OPTIONS) if (args[option] !== undefined && kind !== of) throw new Refusal(`${option} is for ${of}: leave it out.`)
  if (kind === 'bed' && args.size === undefined) {
    throw new Refusal(
      `bed needs size, the bed in mm, such as {"item": "${args.item}", "kind": "bed", "size": [256, 256, 256]}: MOLDA keeps no printer, so a part is checked against a bed only when you give its size.`
    )
  }
  return kind
}

/** A distance, or what two parts share, where torno moved one of them for display, is torno's and not the model's. */
function refuseMoved({ facts }: Built, parts: string[]): void {
  const moved = parts.find((name) => facts.parts[name]?.moved)
  if (moved === undefined) return
  throw new Refusal(
    `torno moved ${moved} for display (the parts overlapped as the model placed them), so what is between it and another part is torno's, not the model's: give the model an assembly(p) that places the parts.`
  )
}

/** What the engine is asked besides the kind, layout and parts, and what is said of a default that was taken. */
function defaults(args: CheckInput, kind: Kind, built: Built, part: string | undefined): { extra: object; said: string[] } {
  if (kind === 'bed') return { extra: { size: args.size }, said: [] }
  if (kind === 'overhang') {
    return args.angle === undefined
      ? { extra: { angle: OVERHANG_ANGLE }, said: [`The angle, ${OVERHANG_ANGLE}°, is torno's default for a print.`] }
      : { extra: { angle: args.angle }, said: [] }
  }
  if (kind !== 'thin') return { extra: {}, said: [] }
  if (args.min !== undefined) return { extra: { min: args.min }, said: [] }
  const walls = built.facts.making?.parts[part!]?.print?.walls_mm
  return walls === undefined
    ? { extra: { min: LEAST_WALL_MM }, said: [`The least wall, ${LEAST_WALL_MM} mm, is torno's default: making.json names no walls_mm.`] }
    : { extra: { min: walls }, said: [`The least wall, ${number(walls)} mm, is walls_mm in making.json.`] }
}

/** An overhang is of the way up the layout lies. Where that is not how making.json prints the part, it is said. */
function wayUp(built: Built, layout: string, part: string): string[] {
  const down = built.facts.making?.parts[part]?.print?.down
  if (layout === 'print' || !down || down[2] < -0.999) return []
  return [
    `Measured with -z down in the ${layout} layout, but making.json prints ${part} another way up: give the model a printables(p) that lays it out as printed.`
  ]
}

/** The most pairs, or parts, one call reads where a name is a group's: each is a check of the engine's. */
const MOST_READINGS = 12

/**
 * A name a check takes is a part's or a group's, and a group stands for its parts: a part of a group is checked against
 * each part of the other name but itself, a one-part check of each of them. One reading each, said in a line each.
 */
async function checked(args: CheckInput, kind: Kind, built: Built): Promise<string> {
  const { item, facts } = built
  const [as, bs] = [args.a, args.b].map((given) => (given === undefined ? undefined : partsNamed(item.id, facts, given)))
  if (!as?.group && !bs?.group) return checkedOne(args, kind, built, as?.parts[0], bs?.parts[0])
  const pairs = bs === undefined ? as!.parts.map((a) => [a, undefined] as const) : as!.parts.flatMap((a) => bs.parts.filter((b) => b !== a).map((b) => [a, b] as const))
  if (pairs.length === 0) throw new Refusal(`a and b are the same part: ${args.a} and ${args.b}.`)
  if (pairs.length > MOST_READINGS) throw new Refusal(`${args.a}${args.b === undefined ? '' : ` and ${args.b}`} come to ${pairs.length} ${bs === undefined ? 'parts' : 'pairs'}; at most ${MOST_READINGS} are read in one call: name fewer parts.`)
  const stand = [as, bs].filter((one) => one?.group).map((one) => `${one!.rest} stands for ${one!.parts.join(' and ')}`)
  const lines = [`${stand.join('; ')}: ${pairs.length} reading${pairs.length === 1 ? '' : 's'}.`]
  for (const [a, b] of pairs) lines.push(await checkedOne(args, kind, built, a, b))
  return lines.join('\n')
}

async function checkedOne(args: CheckInput, kind: Kind, built: Built, a: string | undefined, b: string | undefined): Promise<string> {
  const { item, facts, number: build } = built
  const layout = PRINTING.includes(kind) && facts.layouts?.includes('print') ? 'print' : facts.layout
  const parts = [a, b].filter((name) => name !== undefined)
  // The facts are of the drawn layout. What another has, the engine says.
  if (layout === facts.layout) for (const name of parts) needPart(item.id, facts, name)
  if (layout === facts.layout) refuseMoved(built, kind === 'interference' ? Object.keys(facts.parts) : TWO.includes(kind) && a !== b ? parts : [])
  const { extra, said } = defaults(args, kind, built, a)
  const answer = await built.ask('check', { kind, layout, ...(a === undefined ? {} : { a }), ...(b === undefined ? {} : { b }), ...extra })
  const named = { kind, ...(a === undefined ? {} : { a: `${item.id}/${a}` }), ...(b === undefined ? {} : { b: `${item.id}/${b}` }) }
  const other = layout === facts.layout ? undefined : layout
  const line = typeof answer === 'object' && answer !== null ? checkReading(named, answer, item.id, other) : null
  if (line === null) throw new Refusal('The engine did not answer with a check.')
  const where = layout === facts.layout ? '' : `, ${layout} layout`
  const notes = [...said, ...(kind === 'overhang' ? wayUp(built, layout, a!) : [])]
  return `On #${build}${where}: ${line}${/\.$/.test(line) ? '' : '.'}${notes.map((note) => ` ${note}`).join('')}`
}

/** The model's own checks as a build kept them, one to a line, failing ones first. */
function modelChecks({ number: build, facts }: Pick<Built, 'number' | 'facts'>): string {
  const checks = inOrder(facts.checks ?? [])
  if (checks.length === 0) return `On #${build}: the model declares no checks. A checks(p) in the model declares them.`
  return [`On #${build}, the model's own checks, as that build measured them:`, ...checks.map(checkSentence)].join('\n')
}

export function checkTool(host: MainHost, engines: Engines): ToolDef<typeof input> {
  return {
    name: 'check',
    description: DESCRIPTION,
    input,
    run: async (args, context) => {
      let kind: Kind
      try {
        kind = refuseShape(args)
      } catch (e) {
        if (e instanceof Refusal) return { text: e.message, refused: true }
        throw e
      }
      if (kind === 'model') return ofNewestGood(host, context.project, args.item, 'check', modelChecks)
      return onNewestGood(host, engines, context, args.item, 'check', (built) => checked(args, kind, built))
    }
  }
}

// The readings.

/** At most so many refs or pairs are named in a reading. */
const NAMED = 5
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isVec = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every(finite)
const vector = (v: readonly number[]): string => `(${v.map(number).join(', ')})`
const counted = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
const names = (list: unknown): string[] => (Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string') : [])

/** A boolean of a part with a solid turned inside out is no answer to rely on: the engine names the parts. */
function broken(reversed: unknown): string {
  const inside = names(reversed)
  if (inside.length === 0) return ''
  return `; ${inside.join(' and ')} ${inside.length === 1 ? 'has' : 'have'} a solid turned inside out (reversed), so this is not to be relied on`
}

type Answer = Record<string, any>

/** How a face the engine names, `tray/F7`, is said. */
type FaceName = (face: string) => string

/**
 * A check's answer in a line; `a` and `b` are the parts as refs. `other` names the layout asked where it is not the one
 * drawn: its shapes are others, so the numbers of its faces are given as its own and never as refs. Null for an answer
 * that is none.
 */
export function checkReading({ kind, a, b }: { kind: Kind; a?: string; b?: string }, answer: object, item: string, other?: string): string | null {
  const face: FaceName = (name) => (other === undefined ? `${item}/${name}` : `${name} of the ${other} layout`)
  const told = answer as Answer
  const pair = `between ${a} and ${b}`
  if (kind === 'overlap') {
    if (!finite(told.volume)) return null
    const box = told.bbox as { min?: unknown; max?: unknown } | null | undefined
    if (!box || !isVec(box.min) || !isVec(box.max)) return `no overlap ${pair}${broken(told.reversed)}`
    const rough = told.volumeExact === false
    const how = typeof told.how === 'string' && told.how.includes('approximate') ? told.how.slice(told.how.indexOf('approximate')) : 'approximate'
    const within = `within ${told.bboxExact === false ? '≈ ' : ''}${vector(box.min)} to ${vector(box.max)}`
    return `overlap ${rough ? '≈ ' : ''}${number(told.volume)} mm³ ${pair}${rough ? ` (${how})` : ''}, ${within}${broken(told.reversed)}`
  }
  if (kind === 'clearance') {
    if (!finite(told.distance)) return null
    const base = `clearance ${told.exact === false ? '≈ ' : ''}${number(told.distance)} mm ${pair}${told.exact === false ? ', approximate' : ''}`
    if (told.overlapping === true) return `${base}: the parts overlap${broken(told.reversed)}`
    // Of a part that is no solid the engine says how far, and cannot say whether they overlap.
    if (told.overlapping !== false) return `${base}${typeof told.how === 'string' ? ` (${told.how})` : ''}${broken(told.reversed)}`
    return `${base}${told.distance === 0 ? ': the parts touch' : ''}${broken(told.reversed)}`
  }
  if (kind === 'interference') return interference(told)
  if (kind === 'overhang') return overhang(told, a!, face)
  if (kind === 'thin') return thin(told, a!, face)
  if (kind === 'bed') return bed(told)
  const { watertight, openEdges, where, triangles } = told
  if (typeof watertight !== 'boolean' || !finite(openEdges) || !finite(triangles)) return null
  if (watertight) return `mesh of ${a}: closed, ${counted(triangles, 'triangle')}`
  if (triangles === 0) return `mesh of ${a}: no triangles`
  const first = Array.isArray(where) && isVec(where[0]) ? `, first at ${vector(where[0])}` : ''
  return `mesh of ${a}: OPEN, ${counted(openEdges, 'open edge')}${first}`
}

function interference(told: Answer): string | null {
  const { layout, parts, interfering, touching, clear, sampling, notSolid, listCut } = told
  if (!finite(parts) || !finite(clear) || !Array.isArray(interfering) || !Array.isArray(touching)) return null
  const some = (list: Answer[], tell: (one: Answer) => string): string =>
    `${list.slice(0, NAMED).map(tell).join('; ')}${list.length > NAMED ? `; and ${list.length - NAMED} more` : ''}`
  const shared = (one: Answer): string => `${one.a} and ${one.b}${finite(one.volume) ? ` ${one.volumeExact === false ? '≈ ' : ''}${number(one.volume)} mm³` : ''}`
  const sharing =
    interfering.length === 0
      ? 'no pair shares volume'
      : `${counted(interfering.length, 'pair')} share${interfering.length === 1 ? 's' : ''} volume (${some(interfering, shared)})${listCut === true ? ' (the list is cut)' : ''}`
  const touches =
    touching.length === 0 ? '' : `, ${counted(touching.length, 'pair')} only touch${touching.length === 1 ? 'es' : ''} (${some(touching, (one) => `${one.a} and ${one.b}`)})`
  const cut = sampling?.complete === false ? `; the time ran out after ${sampling.measured} of ${sampling.of} pairs whose boxes meet, the rest are NOT measured` : ''
  const left = names(notSolid).length > 0 ? `; left out, not solids: ${names(notSolid).join(', ')}` : ''
  return `${layout}: ${counted(parts, 'solid part')}: ${sharing}${touches}; ${counted(clear, 'pair')} clear${cut}${left}${broken(told.reversed)}`
}

/** The faces a print check names. */
const facesOf = (faces: Answer[], total: number, name: FaceName): string =>
  ` (${faces.slice(0, NAMED).map((one) => name(one.ref)).join(', ')}${total > NAMED ? `, and ${total - NAMED} more` : ''})`

function overhang(told: Answer, a: string, face: FaceName): string | null {
  const { angle, faces, count, area, exact } = told
  if (!finite(angle) || !Array.isArray(faces) || !finite(area)) return null
  const of = `of ${a} beyond ${number(angle)}° from vertical`
  if (faces.length === 0) return `no overhang ${of}`
  const n = finite(count) ? count : faces.length
  const rough = exact === false
  return `overhang ${of}: ${counted(n, 'face')}, ${rough ? '≈ ' : ''}${number(area)} mm²${facesOf(faces, n, face)}${rough ? ', approximate: curved faces judged by sampled normals' : ''}`
}

function thin(told: Answer, a: string, face: FaceName): string | null {
  const { min, faces, count, thinnest, sampling } = told
  if (!finite(min) || !Array.isArray(faces)) return null
  const approximate = `, approximate: sampled at points of each face${sampling?.complete === false ? '; the time ran out before every face was' : ''}`
  const least = thinnest && finite(thinnest.value) ? thinnest : null
  if (faces.length === 0) return `no wall of ${a} under ${number(min)} mm where sampled${least ? `, thinnest ≈ ${number(least.value)} mm` : ''}${approximate}`
  const n = finite(count) ? count : faces.length
  return `walls of ${a} under ${number(min)} mm: ${counted(n, 'face')}${least ? `, thinnest ≈ ${number(least.value)} mm at ${face(least.ref)}` : ''}${facesOf(faces, n, face)}${approximate}`
}

function bed(told: Answer): string | null {
  const { layout, bed, size, fits, over, exact } = told
  if (typeof fits !== 'boolean' || !isVec(bed) || !isVec(size) || !isVec(over)) return null
  const rough = exact === false
  const times = (v: Vec3): string => v.map(number).join(' × ')
  const head = `${layout ?? 'the'} layout ${fits ? 'fits' : 'does NOT fit'} a bed of ${times(bed)} mm: it is ${rough ? '≈ ' : ''}${times(size)} mm`
  const beyond = over.flatMap((by, i) => (by > 0 ? [`${number(by)} mm along ${'xyz'[i]}`] : []))
  return `${head}${beyond.length > 0 ? `, over by ${beyond.join(' and ')}` : ''}${rough ? ', approximate' : ''}`
}
