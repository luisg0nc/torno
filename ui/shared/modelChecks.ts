// A check the model declares in its `checks(p)` and the engine measured on a build, in words: the same in the build's
// problems, the prompt and the Checks panel. Ported from torno's source, `app/src/shared/modelChecks.ts` (dev at
// 253a5578). Pure.

import type { ModelCheck } from '../../main/kernel'

/** At most four significant digits and no trailing zeros, as the engine writes its numbers. Under a millionth is 0. */
export function number(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  if (Math.abs(value) < 1e-6) return '0'
  const decimals = 3 - Math.floor(Math.log10(Math.abs(value)))
  if (decimals <= 0) {
    const step = 10 ** -decimals
    return String(Math.round(value / step) * step)
  }
  const text = value.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '')
  return text === '-0' ? '0' : text
}

/** What is wanted of a check's value: `0.15 to 0.25 mm`, `at least 1.2 mm`, `at most 0 mm`, `exactly 1 solids`. */
export function wantedText({ bounds, unit }: Pick<ModelCheck, 'bounds' | 'unit'>): string {
  const { min, max } = bounds
  const said = (text: string): string => (unit ? `${text} ${unit}` : text)
  if (min !== null && max !== null) return said(min === max ? `exactly ${number(min)}` : `${number(min)} to ${number(max)}`)
  if (min !== null) return said(`at least ${number(min)}`)
  if (max !== null) return said(`at most ${number(max)}`)
  return 'nothing in particular'
}

const measured = (check: ModelCheck): boolean => check.status === 'pass' || check.status === 'fail'

/** What was measured; a `thin` that found no wall under its least says so. */
function readingText({ value, unit, kind }: ModelCheck): string {
  if (value === null) return kind === 'thin' ? 'none found by sampling' : 'no value'
  return unit ? `${number(value)} ${unit}` : number(value)
}

/** The second line of a check's row: what was measured against what is wanted, or why it was not. */
export function checkDetail(check: ModelCheck): string {
  if (!measured(check)) return check.reason ?? 'no reason given'
  const reading = readingText(check)
  // A caution the reading already says ("none found by sampling") is not said twice.
  const caution = check.exact !== false || reading.includes('sampling') ? [] : [check.kind === 'thin' ? 'found by sampling' : 'approximate']
  return [reading, `wanted ${wantedText(check)}`, ...caution].join(', ')
}

/** How a check stands, in the word its row says: not colour alone. */
export type Standing = 'fails' | 'not run' | 'not measured' | 'passes'

const STANDING: Record<ModelCheck['status'], Standing> = { fail: 'fails', 'not run': 'not run', error: 'not measured', pass: 'passes' }
export const standingOf = (check: ModelCheck): Standing => STANDING[check.status]

/** Fails first, then what has no value of the build (not run, not measured), then what passes. */
const ORDER: Record<Standing, number> = { fails: 0, 'not run': 1, 'not measured': 1, passes: 2 }

/** The checks in the order they are listed, each kind of standing in the order the model declares them. */
export const inOrder = (checks: readonly ModelCheck[]): ModelCheck[] => [...checks].sort((a, b) => ORDER[standingOf(a)] - ORDER[standingOf(b)])

/** The part a check is of, when it is of one the drawn layout has; undefined for a group or the whole layout. */
export function partOfCheck(check: ModelCheck, parts: readonly string[]): string | undefined {
  const a = check.args.a
  return typeof a === 'string' && parts.includes(a) ? a : undefined
}

const SAID: Record<Standing, string> = { fails: 'fails', 'not run': 'was not run', 'not measured': 'could not be measured', passes: 'passes' }

/** One check in a sentence. The name is the model's own words. */
export function checkSentence(check: ModelCheck): string {
  const text = `Model check ${check.name} ${SAID[standingOf(check)]}: ${measured(check) ? readingSentence(check) : checkDetail(check)}`
  return `${text.replace(/\.$/, '')}.`
}

function readingSentence(check: ModelCheck): string {
  const rough = check.exact === false && check.value !== null ? ' (approximate)' : ''
  return `${readingText(check)}${rough}, wanted ${wantedText(check)}`
}
