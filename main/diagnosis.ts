// Why a fillet, a chamfer or a boolean failed, as the engine found by trying (`engine/src/torno_kernel/diagnose.py` and
// `booleans.py`), in words. Of a build that failed, edges and faces are numbered by their place in the call or the
// operand (`local`): they are none of a build that was drawn, and so have no ref. Of a trial (`torno_try_fillet`) edges
// are named by ref. Ported from torno's source, `app/src/shared/diagnosis.ts` (dev at 253a5578). Pure.

import { number } from '../ui/shared/modelChecks'

type Point = [number, number, number]

export interface DiagnosedEdge {
  /** Its place in the call, from 0 (`local`). */
  index?: number
  /** Its ref (`object`). */
  ref?: string
  type: string
  length?: number
  lengthExact?: boolean
  start?: Point
  end?: Point
  /** Of a line: the axis it runs along, else its direction. */
  along?: 'X' | 'Y' | 'Z'
  direction?: Point
  radius?: number
  /** The kinds of the faces that meet at it. */
  between: string[]
  /** Of an edge that fails alone: the largest size that works for it alone (null: none down to the step). */
  worksUpTo?: number | null
  failsAt?: number
  complete?: false
  shortestNeighbour?: number
}

interface FailingPair {
  edges: [number | string, number | string]
  adjacent: boolean
  apart?: number
  apartExact?: boolean
}

export interface FilletDiagnosis {
  operation: 'fillet' | 'chamfer'
  size: number
  size2?: number
  frame: 'local' | 'object'
  edgeCount: number
  step: number
  budget: number
  alone: { tried: number; failing: Array<number | string> }
  /** Only when every edge works alone. */
  pairs?: { tried: number; planned: number; failing: FailingPair[] }
  together?: { worksUpTo: number | null; failsAt: number; complete?: false }
  edges: DiagnosedEdge[]
  complete: boolean
  seconds: number
}

interface BooleanOperand {
  name: string
  type: string
  valid?: boolean
  faults?: string[]
  solids?: number
  faces?: number
  box?: { min: Point; max: Point }
}

interface CoincidentFaces {
  base: string
  tool: string
  kind: 'plane' | 'cylinder' | 'sphere'
  facing?: 'same' | 'opposite'
  gap: number
  normal?: Point
  center?: Point
  area?: number
  areaExact?: boolean
}

interface BooleanPair {
  base: string
  tool: string
  apart?: number
  touching?: boolean
  coincident?: CoincidentFaces[]
}

type BooleanCause = 'empty-operand' | 'not-solid' | 'invalid-operand' | 'flush' | 'coincident' | 'apart' | 'touching'

export interface BooleanDiagnosis {
  operation: 'cut' | 'fuse' | 'intersect' | 'split' | 'boolean'
  frame: 'local'
  budget: number
  operands: BooleanOperand[]
  pairs: BooleanPair[]
  /** What the findings come to, the likeliest first; none: nothing was found. */
  causes: BooleanCause[]
  /** When there were more operands than were looked at. */
  operandCount?: { base: number; tools: number }
  complete: boolean
  seconds: number
}

export type BuildDiagnosis = FilletDiagnosis | BooleanDiagnosis

const isFillet = (d: BuildDiagnosis): d is FilletDiagnosis => d.operation === 'fillet' || d.operation === 'chamfer'

/** How the text of a diagnosis begins. */
export const WHY = 'Why: '

/** A fillet's radius `R6`, a chamfer's lengths `4 × 1 mm`. */
export function sizeText(operation: FilletDiagnosis['operation'], size: number, size2?: number): string {
  return operation === 'fillet' ? `R${number(size)}` : `${number(size)}${size2 === undefined ? '' : ` × ${number(size2)}`} mm`
}

/** To the thousandth whatever its magnitude, so that `59.999` is never told as the `60` that failed. */
const thousandth = (mm: number): string => (Math.round(mm * 1000) / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')

const bisectedText = (operation: FilletDiagnosis['operation'], size: number): string =>
  operation === 'fillet' ? `R${thousandth(size)}` : `${thousandth(size)} mm`

/** A first line, and under a head that says the frame, a line for each of the rest, cut from the end and counted. */
function within(first: string, head: string, all: string[], what: string, limit: number): string {
  if (all.length === 0 || first.length + 1 + head.length > limit) return first.length <= limit ? first : `${first.slice(0, limit - 1)}…`
  const lines = [first, head]
  let used = first.length + 1 + head.length
  const more = (n: number): string => `and ${n} more ${what}${n === 1 ? '' : 's'}`
  for (const [i, line] of all.entries()) {
    const left = all.length - i
    if (used + 1 + line.length + (left > 1 ? 1 + more(left - 1).length : 0) > limit) {
      if (used + 1 + more(left).length <= limit) lines.push(more(left))
      break
    }
    lines.push(line)
    used += 1 + line.length
  }
  return lines.join('\n')
}

/** The diagnosis in words, within `limit` characters. */
export function diagnosisText(diagnosis: BuildDiagnosis, limit = Number.POSITIVE_INFINITY): string {
  if (!isFillet(diagnosis)) return booleanText(diagnosis, limit)
  const head =
    diagnosis.frame === 'local'
      ? `Edges (local: numbered by their place in the ${diagnosis.operation} call, from 0; ends in the frame of the shape filleted):`
      : "Edges (in the item's frame):"
  return within(firstLine(diagnosis), head, diagnosis.edges.map((edge) => edgeLine(diagnosis, edge)), 'edge', limit)
}

function firstLine(d: FilletDiagnosis): string {
  const n = d.edgeCount
  const said: string[] = []
  const list = (edges: Array<number | string>): string => `${d.frame === 'local' ? 'edges ' : ''}${edges.join(', ')}`
  const alone = d.alone.failing
  if (alone.length > 0) said.push(`${alone.length} fail${alone.length === 1 ? 's' : ''} alone (${list(alone)})`)
  else if (n > 1 && d.alone.tried >= n) said.push('each works alone')
  else if (n > 1 && d.alone.tried > 0) said.push(`no edge of the ${d.alone.tried} tried fails alone`)
  else if (n > 1) said.push('no edge was tried alone')
  if (d.pairs) said.push(pairsText(d, d.pairs, list))
  if (d.together) said.push(togetherText(d, d.together))
  const undone = cutShort(d)
  return `${WHY}${d.operation} ${sizeText(d.operation, d.size, d.size2)} of ${n} edge${n === 1 ? '' : 's'}: ${said.join('; ')}.${undone ? ` ${undone}` : ''}`
}

function pairsText(d: FilletDiagnosis, pairs: NonNullable<FilletDiagnosis['pairs']>, list: (edges: string[]) => string): string {
  const failing = pairs.failing
  if (failing.length === 0) {
    return pairs.tried >= pairs.planned ? `no pair fails (${pairs.tried} tried): only all ${d.edgeCount} together` : `no pair of the ${pairs.tried} tried fails`
  }
  const adjacent = failing.every((pair) => pair.adjacent) ? 'adjacent ' : ''
  // Those as far apart as each other are said together, with what that distance means for two of the size asked.
  const groups = new Map<string, FailingPair[]>()
  for (const pair of failing) {
    const key = pair.apart === undefined ? '' : `${pair.apartExact === false ? '≈ ' : ''}${number(pair.apart)}`
    groups.set(key, [...(groups.get(key) ?? []), pair])
  }
  const told = [...groups.entries()].map(([apart, group]) => {
    const names = list(group.map((pair) => pair.edges.join('-')))
    if (apart === '') return names
    const two = d.operation === 'fillet' ? sizeText('fillet', d.size) : `chamfers of ${sizeText('chamfer', d.size, d.size2)}`
    return `${names}: ${apart} mm apart${group[0].apart! <= 2 * d.size ? `, two ${two} need more` : ''}`
  })
  return `${failing.length} pair${failing.length === 1 ? '' : 's'} of ${adjacent}edges fail${failing.length === 1 ? 's' : ''} (${told.join('; ')})`
}

function togetherText(d: FilletDiagnosis, together: NonNullable<FilletDiagnosis['together']>): string {
  const who = d.edgeCount === 1 ? 'the edge works' : `the ${d.edgeCount} together work`
  const fails = bisectedText(d.operation, together.failsAt)
  if (together.complete === false) {
    return together.worksUpTo === null
      ? `no size tried works for ${d.edgeCount === 1 ? 'it' : 'them'} (fail at ${fails})`
      : `${who} at ${bisectedText(d.operation, together.worksUpTo)} at least (fail at ${fails})`
  }
  if (together.worksUpTo === null) return `${who} at no size down to ${thousandth(d.step)} mm`
  return `${who} up to ${bisectedText(d.operation, together.worksUpTo)} (fail at ${fails}, bisected to ${thousandth(d.step)} mm)`
}

/** What a diagnosis that ran out of time had no time for, as a sentence; '' of one that did everything. */
function cutShort(d: FilletDiagnosis): string {
  if (d.complete) return ''
  const undone: string[] = []
  const left = (n: number, one: string, tried: string): void => {
    if (n > 0) undone.push(`${n} ${one}${n === 1 ? ' was' : 's were'} not ${tried}`)
  }
  if (d.edgeCount > 1) left(d.edgeCount - d.alone.tried, 'edge', 'tried alone')
  if (d.pairs) left(d.pairs.planned - d.pairs.tried, 'pair', 'tried')
  const what = d.operation === 'fillet' ? 'radius' : 'size'
  if (!d.together) undone.push(`the largest ${what} that works was not looked for`)
  else if (d.together.complete === false) undone.push('the bisection did not end')
  const unlooked = d.edges.filter((e) => d.alone.failing.includes(e.index ?? e.ref ?? -1) && (e.worksUpTo === undefined || e.complete === false)).length
  if (unlooked > 0) undone.push(`the largest ${what} of ${unlooked} edge${unlooked === 1 ? '' : 's'} alone was not found`)
  const listed = undone.length <= 1 ? undone.join('') : `${undone.slice(0, -1).join(', ')}, and ${undone.at(-1)}`
  return `Cut short at ${number(d.budget)} s${listed ? `: ${listed}` : ''}.`
}

const point = (p: readonly number[], say: (c: number) => string = number): string => `(${p.map(say).join(', ')})`

function edgeLine(d: FilletDiagnosis, edge: DiagnosedEdge): string {
  const parts = [edge.type]
  if (edge.radius !== undefined) parts.push(`radius ${number(edge.radius)}`)
  if (edge.length !== undefined) parts.push(`${edge.lengthExact === false ? '≈ ' : ''}${number(edge.length)} mm`)
  if (edge.along) parts.push(`along ${edge.along}`)
  else if (edge.direction) parts.push(`along ${point(edge.direction, (c) => String(Number(c.toFixed(2)) + 0))}`)
  if (edge.between.length > 0) parts.push(`between ${faces(edge.between)}`)
  if (edge.start && edge.end) parts.push(`${point(edge.start)} to ${point(edge.end)}`)
  let line = `${edge.ref ?? edge.index ?? '?'}: ${parts.join(', ')}`
  const alone = d.alone.failing.includes(edge.index ?? edge.ref ?? -1)
  if (alone && edge.worksUpTo !== undefined) {
    if (edge.worksUpTo === null) line += edge.complete === false ? '; alone, no size tried works' : `; alone, none down to ${bisectedText(d.operation, d.step)}`
    else line += `; alone ${edge.complete === false ? 'at' : 'up to'} ${bisectedText(d.operation, edge.worksUpTo)}${edge.complete === false ? ' at least' : ''}`
  }
  if (alone && edge.shortestNeighbour !== undefined) line += `; its shortest neighbour is ${number(edge.shortestNeighbour)} mm`
  return line
}

const article = (kind: string): string => (/^\d/.test(kind) ? kind : `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`)

/** The kinds of the faces that meet at an edge: `2 planes`, `a plane and a cylinder`. */
function faces(kinds: string[]): string {
  if (kinds.length === 2 && kinds[0] === kinds[1]) return `2 ${kinds[0]}s`
  if (kinds.length === 1) return `${article(kinds[0])} and itself`
  return kinds.map(article).join(kinds.length === 2 ? ' and ' : ', ')
}

/** The most operands of each side the engine looks at (`MOST_OPERANDS` in `booleans.py`). */
const MOST_OPERANDS = 4

function booleanText(d: BooleanDiagnosis, limit: number): string {
  const all = [...d.operands.map(operandLine), ...d.pairs.flatMap((pair) => (pair.coincident ?? []).map((c) => coincidentLine(pair, c)))]
  return within(booleanFirstLine(d), 'Operands (local: faces numbered by their place in the operand, from 0; in the frame of the operand):', all, 'line', limit)
}

function booleanFirstLine(d: BooleanDiagnosis): string {
  const said: string[] = []
  const coincident = d.pairs.flatMap((pair) => (pair.coincident ?? []).map((c) => ({ pair, c })))
  const isFlush = ({ c }: (typeof coincident)[number]): boolean => c.kind === 'plane' && c.facing === 'same'
  const flush = coincident.filter(isFlush)
  const lying = coincident.filter((one) => !isFlush(one))
  const andMore = (n: number): string => (n > 1 ? ` (and ${n - 1} more)` : '')
  const area = (c: CoincidentFaces): string => (c.area === undefined ? '' : `, over ${number(c.area)} mm²`)
  for (const cause of d.causes) {
    if (cause === 'empty-operand') {
      const empty = d.operands.filter((o) => o.type === 'empty').map((o) => o.name)
      said.push(`${empty.join(', ')} ${empty.length === 1 ? 'is' : 'are'} empty`)
    } else if (cause === 'not-solid') {
      for (const o of d.operands.filter((o) => o.solids === 0)) said.push(`${o.name} is ${article(o.type)}, not a solid (a boolean needs solids)`)
    } else if (cause === 'invalid-operand') {
      for (const o of d.operands.filter((o) => o.solids && (o.valid === false || o.faults?.length))) {
        said.push(`${o.name} is not a valid solid${o.faults?.length ? ` (it ${o.faults.join(' and ')})` : ''}`)
      }
    } else if (cause === 'flush' && flush[0]) {
      const { pair, c } = flush[0]
      said.push(`face ${c.tool} of ${pair.tool} lies on face ${c.base} of ${pair.base}, facing the same way${area(c)}${andMore(flush.length)}: a tool that ends flush with the face it cuts, not past it`)
    } else if (cause === 'coincident' && lying[0]) {
      const { pair, c } = lying[0]
      const how = c.kind === 'plane' ? 'on each other, facing opposite ways' : `on one ${c.kind}`
      said.push(`face ${c.base} of ${pair.base} and face ${c.tool} of ${pair.tool} lie ${how}${area(c)}${andMore(lying.length)}`)
    } else if (cause === 'apart') {
      const pair = d.pairs.find((p) => p.apart !== undefined && p.apart > 0 && p.touching === false)
      if (pair) said.push(`${pair.tool} is ≈ ${number(pair.apart!)} mm from ${pair.base}: they do not meet`)
    } else if (cause === 'touching') {
      const pair = d.pairs.find((p) => p.touching)
      if (pair) said.push(`${pair.tool} and ${pair.base} touch, and no point sampled on either lies inside the other: they may meet only along a face, an edge or a point`)
    }
  }
  const left = d.operandCount ? ` Only the first ${MOST_OPERANDS} of ${d.operandCount.base} base and ${d.operandCount.tools} tool operands were looked at.` : ''
  const undone = d.complete ? '' : ` Cut short at ${number(d.budget)} s: only what was found in time is told.${left}`
  return `${WHY}${d.operation} failed: ${said.length > 0 ? said.join('; ') : 'no cause was found in its operands'}.${undone}`
}

function operandLine(o: BooleanOperand): string {
  const parts = [o.type]
  if (o.valid !== undefined) parts.push(o.valid ? 'valid' : 'not valid')
  if (o.faults?.length) parts.push(`it ${o.faults.join(' and ')}`)
  if (o.faces !== undefined) parts.push(`${o.faces} face${o.faces === 1 ? '' : 's'}`)
  if (o.box) parts.push(`box ${point(o.box.min)} to ${point(o.box.max)}`)
  return `${o.name}: ${parts.join(', ')}`
}

function coincidentLine(pair: BooleanPair, c: CoincidentFaces): string {
  const parts: string[] = []
  if (c.kind === 'plane') {
    parts.push(`plane, facing ${c.facing === 'same' ? 'the same way' : 'opposite ways'}`)
    const axis = c.normal ? c.normal.findIndex((v) => Math.abs(v) >= Math.cos((0.5 * Math.PI) / 180)) : -1
    if (c.center) parts.push(axis >= 0 ? `at ${'xyz'[axis]} = ${number(c.center[axis])}` : `through ${point(c.center)}`)
    if (c.gap > 0) parts.push(`${number(c.gap)} mm off`)
  } else parts.push(c.kind)
  if (c.area !== undefined) parts.push(`${c.areaExact === false ? '≈ ' : ''}${number(c.area)} mm² shared`)
  return `${pair.base} ${c.base} and ${pair.tool} ${c.tool}: ${parts.join(', ')}`
}
