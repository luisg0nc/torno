// What the engine answers one of its geometric checks with (`check` of `engine/src/torno_kernel/checks.py`), in a line.
// `≈` and `approximate` wherever the engine does not say the answer is exact. Ported from torno's `checkReading`.

import { shortNumber } from './paramRows'

/** At most so many are named in a line. */
const MOST_NAMED = 5
const AXES = ['x', 'y', 'z']

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isVec = (value: unknown): value is number[] => Array.isArray(value) && value.length === 3 && value.every(finite)
const vector = (v: readonly number[]): string => `(${v.map(shortNumber).join(', ')})`
const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
const texts = (list: unknown): string[] => (Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : [])

/** A boolean of a part with a solid turned inside out is no answer to rely on: the engine names such parts. */
function broken(reversed: unknown): string {
  const inside = texts(reversed)
  return inside.length > 0 ? `; ${inside.join(' and ')} ${inside.length === 1 ? 'has' : 'have'} a solid turned inside out (reversed), so this is not to be relied on` : ''
}

type Answer = Record<string, unknown>

function overlap(a: string, b: string, { volume, bbox, volumeExact, bboxExact, how, exact, reversed }: Answer): string | null {
  const roughly = exact === false ? ', approximate' : ''
  if (!finite(volume)) return null
  const box = bbox as { min?: unknown; max?: unknown } | null | undefined
  if (!box || !isVec(box.min) || !isVec(box.max)) return `no overlap between ${a} and ${b}${broken(reversed)}`
  const rough = volumeExact === false
  const good = rough ? ` (${typeof how === 'string' && how.includes('approximate') ? how.slice(how.indexOf('approximate')) : 'approximate'})` : ''
  const about = rough || exact === false ? '≈ ' : ''
  return `overlap ${about}${shortNumber(volume)} mm³ between ${a} and ${b}${good}${roughly}, within ${bboxExact === false ? '≈ ' : ''}${vector(box.min)} to ${vector(box.max)}${broken(reversed)}`
}

function clearance(a: string, b: string, { distance, overlapping, how, exact, reversed }: Answer): string | null {
  if (!finite(distance)) return null
  const base = `clearance ${exact === false ? '≈ ' : ''}${shortNumber(distance)} mm between ${a} and ${b}${exact === false ? ', approximate' : ''}`
  if (overlapping === true) return `${base}: the parts overlap${broken(reversed)}`
  // Of a part that is no solid the engine says how far, and that it cannot say whether they overlap.
  if (overlapping !== false) return `${base}${typeof how === 'string' && how ? ` (${how})` : ''}${broken(reversed)}`
  return `${distance === 0 ? `${base}: the parts touch` : base}${broken(reversed)}`
}

function interference({ layout, parts, interfering, touching, clear, sampling, notSolid, listCut, reversed }: Answer): string | null {
  type Pair = { a?: unknown; b?: unknown; volume?: unknown; volumeExact?: unknown }
  if (!finite(parts) || !finite(clear) || !Array.isArray(interfering) || !Array.isArray(touching)) return null
  const named = (pairs: Pair[], tell: (pair: Pair) => string): string =>
    `${pairs.slice(0, MOST_NAMED).map(tell).join('; ')}${pairs.length > MOST_NAMED ? `; and ${pairs.length - MOST_NAMED} more` : ''}`
  const shared = (pair: Pair): string => `${pair.a} and ${pair.b}${finite(pair.volume) ? ` ${pair.volumeExact === false ? '≈ ' : ''}${shortNumber(pair.volume)} mm³` : ''}`
  const sharing =
    interfering.length === 0
      ? 'no pair shares volume'
      : `${count(interfering.length, 'pair')} share${interfering.length === 1 ? 's' : ''} volume (${named(interfering as Pair[], shared)})${listCut === true ? ' (the list is cut)' : ''}`
  const touches = touching.length === 0 ? '' : `, ${count(touching.length, 'pair')} only touch${touching.length === 1 ? 'es' : ''} (${named(touching as Pair[], (pair) => `${pair.a} and ${pair.b}`)})`
  const run = sampling as { measured?: unknown; of?: unknown; complete?: unknown } | undefined
  const cut = run?.complete === false && finite(run.measured) && finite(run.of) ? `; the time ran out after ${run.measured} of ${run.of} pairs whose boxes meet, the rest are NOT measured` : ''
  const left = texts(notSolid).length > 0 ? `; left out, not solids: ${texts(notSolid).join(', ')}` : ''
  return `${layout === undefined ? 'layout' : String(layout)}: ${count(parts, 'solid part')}: ${sharing}${touches}; ${count(clear, 'pair')} clear${cut}${left}${broken(reversed)}`
}

function mesh(a: string, { watertight, openEdges, where, triangles }: Answer): string | null {
  if (typeof watertight !== 'boolean' || !finite(openEdges) || !finite(triangles)) return null
  if (watertight) return `mesh of ${a}: closed, ${count(triangles, 'triangle')}`
  if (triangles === 0) return `mesh of ${a}: no triangles`
  const first = Array.isArray(where) && isVec(where[0]) ? `, first at ${vector(where[0])}` : ''
  return `mesh of ${a}: OPEN, ${count(openEdges, 'open edge')}${first}`
}

const refs = (faces: unknown[], total: number): string =>
  ` (${faces.slice(0, MOST_NAMED).map((face) => String((face as { ref?: unknown }).ref)).join(', ')}${total > MOST_NAMED ? `, and ${total - MOST_NAMED} more` : ''})`

function overhang(a: string, { angle, faces, count: total, area, exact }: Answer): string | null {
  if (!finite(angle) || !Array.isArray(faces) || !finite(area)) return null
  const of = `of ${a} beyond ${shortNumber(angle)}° from vertical`
  if (faces.length === 0) return `no overhang ${of}`
  const n = finite(total) ? total : faces.length
  const rough = exact === false
  return `overhang ${of}: ${count(n, 'face')}, ${rough ? '≈ ' : ''}${shortNumber(area)} mm²${refs(faces, n)}${rough ? ', approximate: curved faces judged by sampled normals' : ''}`
}

function thin(a: string, { min, faces, count: total, thinnest, sampling }: Answer): string | null {
  if (!finite(min) || !Array.isArray(faces)) return null
  const cut = (sampling as { complete?: unknown } | undefined)?.complete === false ? '; the time ran out before every face was' : ''
  const approximate = `, approximate: sampled at points of each face${cut}`
  const found = thinnest as { value?: unknown; ref?: unknown } | null | undefined
  const least = found && finite(found.value) ? { value: found.value, ref: found.ref } : null
  if (faces.length === 0) return `no wall of ${a} under ${shortNumber(min)} mm where sampled${least ? `, thinnest ≈ ${shortNumber(least.value)} mm` : ''}${approximate}`
  const n = finite(total) ? total : faces.length
  return `walls of ${a} under ${shortNumber(min)} mm: ${count(n, 'face')}${least ? `, thinnest ≈ ${shortNumber(least.value)} mm at ${String(least.ref)}` : ''}${refs(faces, n)}${approximate}`
}

function bed({ layout, bed: size, size: taken, fits, over, exact }: Answer): string | null {
  if (typeof fits !== 'boolean' || !isVec(size) || !isVec(taken) || !isVec(over)) return null
  const rough = exact === false
  const times = (v: number[]): string => v.map(shortNumber).join(' × ')
  const head = `${layout === undefined ? 'the' : String(layout)} layout ${fits ? 'fits' : 'does NOT fit'} a bed of ${times(size)} mm: it is ${rough ? '≈ ' : ''}${times(taken)} mm`
  const beyond = over.flatMap((by, i) => (by > 0 ? [`${shortNumber(by)} mm along ${AXES[i]}`] : []))
  return `${head}${beyond.length > 0 ? `, over by ${beyond.join(' and ')}` : ''}${rough ? ', approximate' : ''}`
}

/** A check of the parts `a` and `b`, where it takes any, in a line. Null for a reply that is none. */
export function checkReading({ kind, a = '', b = '' }: { kind: string; a?: string; b?: string }, answer: object): string | null {
  const told = (answer ?? {}) as Answer
  switch (kind) {
    case 'overlap': return overlap(a, b, told)
    case 'clearance': return clearance(a, b, told)
    case 'interference': return interference(told)
    case 'mesh': return mesh(a, told)
    case 'overhang': return overhang(a, told)
    case 'thin': return thin(a, told)
    case 'bed': return bed(told)
    default: return null
  }
}
