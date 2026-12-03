// How a field of a model's `Params` is said to the person and to the agent: its row in the Parameters panel, its unit,
// where its comment says it comes from, and its values in words. Ported from torno's `params.ts` and `paramRows.ts`.

import type { ParamField } from './kernel'

/**
 * Where a size says it comes from: the first word of the field's comment, before a `:` (`# assumed: 5 perimeters`).
 * `M<n>` and `S<n>` stand for a mark and a scan; `ref` and `datasheet` may be followed by a name. It is the model's own
 * claim, which torno does not check.
 */
const SOURCES = ['brief', 'mark', 'scan', 'ref', 'object', 'datasheet', 'listing', 'measured', 'standard', 'person', 'derived', 'assumed'] as const
type Source = (typeof SOURCES)[number] | 'unsaid'

const written = (doc: string | null): string => /^\s*([A-Za-z][^:\n]*?)\s*(?:≈\s*)?:/.exec(doc ?? '')?.[1] ?? ''

/** The source a comment begins with; `unsaid` for none, or for a word that is not one of these. */
function sourceOf(doc: string | null): Source {
  const word = written(doc).toLowerCase()
  if (!word) return 'unsaid'
  if (/^m\d+$/.test(word)) return 'mark'
  if (/^s\d+$/.test(word)) return 'scan'
  if (word === 'ref' || word.startsWith('ref ')) return 'ref'
  if (word === 'datasheet' || word.startsWith('datasheet ')) return 'datasheet'
  if (/^(?:iso|din|en)\s*\d/.test(word)) return 'standard'
  return (SOURCES as readonly string[]).includes(word) ? (word as Source) : 'unsaid'
}

/**
 * The one word a row says of its source: the model's own, shortened (`ref photo-1.jpg` is `photo-1`, `person` is `you`,
 * `derived` is `model`). A number with none says `no source`; another kind of field says nothing.
 */
export function sourceLine({ doc, default: file }: Pick<ParamField, 'doc' | 'default'>): string {
  const source = sourceOf(doc)
  if (source === 'unsaid') return typeof file === 'number' ? 'no source' : ''
  if (source === 'person') return 'you'
  if (source === 'derived') return 'model'
  const named = /^(?:ref|datasheet)\s+(.+)$/i.exec(written(doc))?.[1]
  return (named ?? written(doc)).replace(/\.(?:jpe?g|png|webp|pdf)$/i, '')
}

export const isAssumed = ({ doc }: Pick<ParamField, 'doc'>): boolean => sourceOf(doc) === 'assumed'

/** The counts over the panel's list that a field may be in, besides all of them. */
export type Counted = 'assumed' | 'brief' | 'none'

/** Only a size has a source to be assumed, from the brief or missing; another kind of field is in no count. */
function countOf({ doc, default: file }: Pick<ParamField, 'doc' | 'default'>): Counted | null {
  if (typeof file !== 'number') return null
  const source = sourceOf(doc)
  return source === 'unsaid' ? 'none' : source === 'assumed' || source === 'brief' ? source : null
}

/**
 * The unit a field's value is read in, as it is written beside it; '' for none. Only a number has one. It is what the
 * field's metadata says; where that says nothing, a float is in millimetres, as every length of torno is, and a whole
 * number has none, being most often a count. `deg` is written `°`, and `count` not at all.
 */
export function unitMark({ type, default: file, editable, unit }: Pick<ParamField, 'type' | 'default' | 'editable' | 'unit'>): string {
  if (typeof file !== 'number' || editable === 'choice') return ''
  const said = typeof unit === 'string' ? unit : editable === 'float' || (editable !== 'int' && /\bfloat\b/.test(type)) ? 'mm' : ''
  return said === 'deg' ? '°' : said === 'count' ? '' : said
}

/** A number to four significant digits at most, with no trailing zeros. */
export function shortNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  if (Math.abs(value) < 1e-9) return '0'
  const decimals = 3 - Math.floor(Math.log10(Math.abs(value)))
  if (decimals <= 0) return String(Math.round(value))
  return value.toFixed(Math.min(decimals, 100)).replace(/0+$/, '').replace(/\.$/, '')
}

/** A value as a row reads it. */
export function shown(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (typeof value === 'number') return shortNumber(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** A value as a line for the agent says it, whole: a float's whole number as Python writes it (`2.0`). */
export function literal(value: unknown, float: boolean): string {
  if (typeof value === 'number') return float && Number.isInteger(value) ? value.toFixed(1) : String(value)
  return JSON.stringify(value) ?? 'None'
}

/** One value tried in place of the file's, as the agent is told it: `wall=2.4 (file 2.0)`. */
export const triedSaid = (name: string, value: unknown, file: unknown, float: boolean): string =>
  `${name}=${literal(value, float)} (file ${literal(file, float)})`

/** What the Parameters panel draws for one field. */
export interface ParamRow {
  name: string
  /** The field's comment, as the model has it. */
  doc: string | null
  /** Where the comment says it comes from, in a word; '' for none to say. */
  source: string
  assumed: boolean
  /** Which of the panel's counts it is in; null for none. */
  counted: Counted | null
  /** Whether the model works the value out: its default is no literal (an expression, a `default_factory`). */
  worked: boolean
  /** As written beside the value; '' for none. */
  unit: string
  /** What may be tried in its place; null: the row is text. */
  editable: ParamField['editable']
  choices: Array<number | boolean | string>
  /** What the next build uses: the value tried, or the file's. */
  value: unknown
  /** The value as it is read; '' for one worked out in the model that the engine has no value of. */
  text: string
  /** With a value tried: the file's, as it is read. Null without. */
  file: string | null
  /** Why a value tried was dropped; null where none was. */
  why: string | null
  min?: number
  max?: number
  step?: number
}

/** The row of a field, with the value the person tries and why an earlier try of it was dropped. */
export function paramRow(field: ParamField, tried: { value: unknown } | undefined, why: string | null): ParamRow {
  const value = tried ? tried.value : field.default
  const { min, max, step } = field.metadata ?? {}
  const worked = !field.literal
  return {
    worked,
    name: field.name,
    doc: field.doc,
    source: sourceLine(field),
    assumed: isAssumed(field),
    counted: countOf(field),
    unit: unitMark(field),
    editable: field.editable,
    choices: field.choices ?? [],
    value,
    text: worked && (value === null || value === undefined) ? '' : shown(value),
    file: tried ? shown(field.default) : null,
    why,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    ...(step === undefined ? {} : { step })
  }
}
