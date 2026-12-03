// Finding among a model's many fields, for the Parameters panel: the find box, the counts over the list, which are its
// filters, and which rows the two leave. After torno's `paramFind.ts`.

import type { Counted, ParamRow } from '../../main/paramRows'

/** The key that goes to the find box while the keys are in the panel. It is heard on the panel alone. */
export const FIND_KEY = '/'

type Filter = 'all' | Counted

const FILTERS: ReadonlyArray<[Filter, string]> = [
  ['all', 'all'],
  ['assumed', 'assumed'],
  ['brief', 'brief'],
  ['none', 'no source']
]

const counts = (row: ParamRow, filter: Filter): boolean => filter === 'all' || row.counted === filter

export interface Find {
  /** The box and the counts, which stay as they are while the list is drawn again. */
  parts: HTMLElement[]
  box: HTMLInputElement
  /** Counts the rows that are drawn now, and leaves of them what is found. */
  over(rows: ReadonlyArray<{ row: ParamRow; el: HTMLElement }>, list: HTMLElement, after: HTMLElement): void
}

/** What is typed and pressed is kept for as long as the panel is mounted. `leave` is given the keys on Escape and Enter. */
export function createFind(doc: Document, leave: () => void): Find {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, classes = '', text?: string): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag)
    if (classes !== '') made.className = classes
    if (text !== undefined) made.textContent = text
    return made
  }
  let filter: Filter = 'all'
  let drawn: ReadonlyArray<{ row: ParamRow; el: HTMLElement }> = []
  let held: { list: HTMLElement; after: HTMLElement } | null = null
  const match = make('p', 'torno-params-match torno-param-note')
  match.setAttribute('role', 'status')

  const box = make('input', 'molda-field')
  box.type = 'text'
  box.placeholder = 'Find a value'
  box.setAttribute('aria-label', 'Find a value')
  box.setAttribute('aria-keyshortcuts', FIND_KEY)
  box.setAttribute('autocomplete', 'off')
  box.setAttribute('spellcheck', 'false')
  const key = make('kbd', '', FIND_KEY)
  key.setAttribute('aria-hidden', 'true')
  key.setAttribute('title', `Press ${FIND_KEY} while the keys are in this panel`)
  const find = make('div', 'torno-params-find')
  find.append(box, key)

  const tally = make('div', 'torno-params-tally')
  tally.setAttribute('role', 'group')
  tally.setAttribute('aria-label', 'Show')
  const buttons = FILTERS.map(([id, label]) => {
    const press = make('button', 'molda-button molda-button-quiet torno-params-count')
    press.type = 'button'
    press.setAttribute('data-filter', id)
    const number = make('b')
    press.append(number, make('span', '', label))
    press.addEventListener('click', () => {
      filter = id
      apply()
    })
    tally.append(press)
    return { id, label, press, number }
  })

  function apply(): void {
    const words = box.value.toLowerCase().split(/\s+/).filter(Boolean)
    let shown = 0
    for (const { row, el } of drawn) {
      const said = `${row.name} ${row.doc ?? ''}`.toLowerCase()
      el.hidden = !(counts(row, filter) && words.every((word) => said.includes(word)))
      if (!el.hidden) shown++
    }
    for (const { id, label, press, number } of buttons) {
      const held = drawn.filter(({ row }) => counts(row, id)).length
      number.textContent = String(held)
      press.setAttribute('aria-label', `${held} ${label}`)
      press.setAttribute('aria-pressed', String(filter === id))
    }
    if (!held) return
    // Each comment shows under its line while words are looked for, so that the person sees why a field matched.
    if (words.length > 0) held.list.setAttribute('data-finding', '')
    else held.list.removeAttribute('data-finding')
    if (words.length === 0 && filter === 'all') return match.remove()
    match.textContent = shown === 0 ? 'No field matches.' : `${shown} of ${drawn.length} match`
    held.after.append(match)
  }

  box.addEventListener('input', apply)
  box.addEventListener('keydown', (event) => {
    const { key: pressed } = event as KeyboardEvent
    if (pressed !== 'Escape' && pressed !== 'Enter') return
    event.preventDefault()
    event.stopPropagation()
    if (pressed === 'Escape') {
      box.value = ''
      apply()
    }
    leave()
  })

  return {
    parts: [find, tally],
    box,
    over(rows, list, after) {
      drawn = rows
      held = { list, after }
      apply()
    }
  }
}
