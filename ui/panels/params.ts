// The Parameters panel of a part: a line for each field of the model's `Params`, as its newest good build read them,
// in a fixed grid (`paramsCss.ts`): its name, the source its comment says, and its value in a box that is the control to
// try another where one can be tried. A try builds the part with it and never writes the model. A row opens in place
// while its value is tried, or its field or slider has the keys: the comment whole, a slider over the field's range,
// and for a try the file's value and Reset. A try that was dropped says why on its row. A pointer, or the keys, resting
// on a row that can be tried tints what that value drives (`layers/drives.ts`). Over the list are the find box and the
// counts that filter it (`paramFind.ts`), and the tried values with "Reset all". After torno's `ParamsPanel.tsx`.

import type { UiHost, ViewContext } from '@molda/sdk/ui'
import type { DrivesAnswer } from '../../main/drives'
import type { ParamsList } from '../../main/params'
import type { ParamRow } from '../../main/paramRows'
import type { Driven } from '../layers/drives'
import type { PanelDef } from '../notBuilt'
import { createFind, FIND_KEY } from './paramFind'
import { CSS } from './paramsCss'

/** How long the pointer rests on a row before what its value drives is asked for. */
export const REST_MS = 500
/** How long before an answer that is not there yet is asked for again. */
const AGAIN_MS = 1000
const WORKING = 'Working out what this drives…'
const NOTHING = 'No face changes with this value.'

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** A unit stands against its number where it is a sign of degrees or a percent. */
const withUnit = (text: string, unit: string): string => (unit === '' ? text : `${text}${unit === '°' || unit === '%' ? '' : ' '}${unit}`)

function mount(host: UiHost, driven: Driven, el: HTMLElement, ctx: ViewContext): () => void {
  const doc = el.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, classes = '', text?: string): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag)
    if (classes !== '') made.className = classes
    if (text !== undefined) made.textContent = text
    return made
  }
  const line = (text: string, classes = 'torno-param-note'): HTMLParagraphElement => make('p', classes, text)
  const button = (text: string, label: string, kind: string, press: () => void): HTMLButtonElement => {
    const made = make('button', `molda-button ${kind}`, text)
    made.type = 'button'
    made.setAttribute('aria-label', label)
    made.addEventListener('click', press)
    return made
  }

  const style = make('style', '', CSS)
  const root = make('div', 'torno-params')
  el.append(style, root)
  const takeAway = (): void => {
    style.remove()
    root.remove()
  }
  if (ctx.compare) {
    root.append(line('Parameters are not compared.'))
    return takeAway
  }
  const alert = line('', 'torno-param-note')
  alert.setAttribute('style', 'color: var(--fail)')
  alert.setAttribute('role', 'alert')
  const top = make('div', 'torno-params-top')
  const band = make('div', 'torno-params-slot')
  const body = make('div', 'torno-params-body')
  root.append(top, body)
  // A press anywhere in the panel gives it the keys, and Escape in the find box leaves them with it.
  root.tabIndex = -1
  const find = createFind(doc, () => root.focus({ preventScroll: true }))
  // Heard on the panel alone: MOLDA has no key of this name, and nothing is heard while the keys are elsewhere.
  root.addEventListener('keydown', (event) => {
    const { key, ctrlKey, altKey, metaKey, target } = event as KeyboardEvent
    if (key !== FIND_KEY || ctrlKey || altKey || metaKey || target === find.box || !top.contains(find.box)) return
    event.preventDefault()
    event.stopPropagation()
    find.box.focus()
  })

  let gone = false
  const failed = (e: unknown): void => {
    if (gone) return
    alert.textContent = words(e)
    root.append(alert)
  }

  // What a row's value drives.

  let resting: { name: string; note: HTMLElement; row: HTMLElement } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Which rest an answer is of: one that comes after the pointer moved on, or after a build, is dropped. */
  let turn = 0

  const leave = (): void => {
    clearTimeout(timer)
    turn++
    resting?.note.remove()
    resting = null
    driven.set(null)
  }

  const say = (text: string): void => {
    if (!resting) return
    resting.note.textContent = text
    if (text === '') resting.note.remove()
    else resting.row.append(resting.note)
  }

  const ask = async (name: string, mine: number): Promise<void> => {
    say(WORKING)
    let answer: DrivesAnswer
    try {
      answer = await host.call<DrivesAnswer>('params.drives', { item: ctx.item.id, name })
    } catch (e) {
      answer = { ok: false, message: words(e) }
    }
    if (mine !== turn) return
    if (answer.ok) {
      const { build, faces, parts } = answer
      driven.set({ project: ctx.project.id, item: ctx.item.id, build, faces, parts })
      return say(faces.length + parts.length === 0 ? NOTHING : '')
    }
    say(answer.message)
    if (answer.again) timer = setTimeout(() => void ask(name, mine), AGAIN_MS)
  }

  const rest = (name: string, row: HTMLElement): void => {
    if (resting?.name === name) return
    leave()
    const note = line('')
    note.setAttribute('role', 'status')
    resting = { name, note, row }
    const mine = turn
    timer = setTimeout(() => void ask(name, mine), REST_MS)
  }

  // The rows.

  /** A change the person asks for; what stands afterwards is read again, so a refused one is put back. */
  const change = async (op: 'params.set' | 'params.reset', asked: object): Promise<void> => {
    leave()
    alert.remove()
    try {
      await host.call(op, { item: ctx.item.id, ...asked })
    } catch (e) {
      failed(e)
    }
    await load(true)
  }

  /** Words for the chat's box, from the handler of a press: the app refuses any other time, and why is said here. */
  const insert = (text: string): void => {
    alert.remove()
    try {
      host.chat.insert(text)
    } catch (e) {
      failed(e)
    }
  }

  /** The comment of the field each name is of. */
  const comments = new WeakMap<Element, string | null>()
  /** A name that is cut says itself whole on a rest, above its comment. Only the page can say whether it is cut. */
  const retitle = ({ target }: ResizeObserverEntry): void => {
    const comment = comments.get(target) ?? null
    const cut = target.scrollWidth > target.clientWidth
    const title = cut ? [target.textContent, comment].filter(Boolean).join('\n') : comment
    if (title) target.setAttribute('title', title)
    else target.removeAttribute('title')
  }
  const Observer = doc.defaultView?.ResizeObserver
  const widths = Observer ? new Observer((seen) => seen.forEach(retitle)) : null

  /** The controls drawn, and the sliders, by the name of their field, to give the keys back to. */
  const fields = new Map<string, HTMLElement>()
  const sliders = new Map<string, HTMLElement>()

  // A press moves the keys before its click is dealt. A row that closed at that moment would move the rows below it
  // from under the pointer, so while a press is down a row waits to close.
  let pressing = false
  const toClose = new Set<() => void>()
  const closeWhenFree = (close: () => void): void => (pressing ? void toClose.add(close) : close())
  const released = (): void => {
    if (!pressing) return
    pressing = false
    setTimeout(() => {
      for (const close of toClose) close()
      toClose.clear()
    }, 0)
  }
  root.addEventListener('pointerdown', () => (pressing = true))
  doc.addEventListener('pointerup', released)
  doc.addEventListener('pointercancel', released)
  /** While the list is drawn again: the keys leaving an element that is taken away close nothing. */
  let drawing = false

  /** A slider for a field with a range, with the file's value marked on it while another is tried. */
  const sliderOf = (param: ParamRow, field: HTMLInputElement): HTMLElement | null => {
    const { name, editable, value, file, unit, min, max, step } = param
    if ((editable !== 'float' && editable !== 'int') || min === undefined || max === undefined || !(min < max)) return null
    const along = (at: number): number => Math.min(1, Math.max(0, (at - min) / (max - min)))
    const said = (at: number | string): string => withUnit(String(at), unit)
    const slider = make('input', 'torno-param-slider')
    slider.type = 'range'
    slider.min = String(min)
    slider.max = String(max)
    slider.step = String(step ?? (editable === 'int' ? 1 : (max - min) / 100))
    slider.value = String(value)
    slider.setAttribute('aria-label', `Try ${name} (slider)`)
    slider.setAttribute('aria-valuetext', said(String(value)))
    slider.setAttribute('data-slider', name)
    sliders.set(name, slider)
    /** The slider's value, without the tail that counting in floats leaves. */
    const at = (): number => Number(Number(slider.value).toPrecision(12))
    slider.addEventListener('input', () => {
      field.value = String(at())
      slider.setAttribute('aria-valuetext', said(at()))
    })
    // When it is let go, and at each press of an arrow.
    slider.addEventListener('change', () => {
      if (at() !== value) void change('params.set', { name, value: at() })
    })
    const track = make('span', 'torno-param-track')
    if (file !== null && Number.isFinite(Number(file))) {
      const was = make('span', 'torno-param-was')
      was.setAttribute('style', `--torno-at: ${along(Number(file))}`)
      was.setAttribute('title', `The file's ${said(file)}`)
      track.append(was)
    }
    track.append(slider)
    const range = make('div', 'torno-param-range')
    range.append(make('span', '', said(min)), track, make('span', '', said(max)))
    return range
  }

  /** What an open row says under its line: its comment whole, its slider, and what is tried of it. Null for nothing. */
  const openOf = (param: ParamRow, box: HTMLElement): HTMLElement | null => {
    const { name, doc: comment, file, unit } = param
    const open = make('div', 'torno-param-open')
    if (comment) open.append(make('p', 'torno-param-said', comment))
    const field = box.children[0] as HTMLInputElement | undefined
    const slider = field ? sliderOf(param, field) : null
    if (slider) open.append(slider)
    if (file !== null) {
      const kept = make('div', 'torno-param-kept')
      kept.append(
        make('span', '', `Kept by torno, not in the model file yet. The file has ${withUnit(file, unit)}.`),
        button('Reset', `Reset ${name}`, 'molda-button-line', () => void change('params.reset', { name }))
      )
      // The sentence is torno's, and the person sends it: Claude changes the file, and the try is then no different.
      kept.append(button('Bake in', `Bake in ${name}`, 'molda-button-line', () => insert(`Bake in my tried value: change the default of ${name} in Params to ${withUnit(String(param.value), unit)}.`)))
      open.append(kept)
    }
    return open.children.length === 0 ? null : open
  }

  /** The control a value is tried with, or the value as text. */
  const control = ({ name, editable, value, choices, min, max, step }: ParamRow & { editable: NonNullable<ParamRow['editable']> }): HTMLElement => {
    const label = `Try ${name}`
    const tryIt = (next: unknown): void => void change('params.set', { name, value: next })
    const named = <T extends HTMLElement>(made: T): T => {
      made.setAttribute('aria-label', label)
      made.setAttribute('data-field', name)
      fields.set(name, made)
      return made
    }
    if (editable === 'bool') {
      const toggle = button(String(value), label, 'molda-button-line', () => tryIt(value !== true))
      toggle.setAttribute('aria-pressed', String(value === true))
      return named(toggle)
    }
    if (editable === 'choice') {
      const select = make('select', 'molda-field')
      choices.forEach((choice, i) => {
        const option = make('option', '', String(choice))
        option.value = String(i)
        option.selected = choice === value
        select.append(option)
      })
      select.addEventListener('change', () => tryIt(choices[Number(select.value)]))
      return named(select)
    }
    const field = make('input', 'molda-field')
    field.type = 'number'
    if (min !== undefined) field.min = String(min)
    if (max !== undefined) field.max = String(max)
    field.step = step === undefined ? (editable === 'int' ? '1' : 'any') : String(step)
    field.value = String(value)
    // On Enter, and when the field is left.
    field.addEventListener('change', () => {
      const typed = Number(field.value)
      if (field.value.trim() === '' || !Number.isFinite(typed) || typed === value) field.value = String(value)
      else tryIt(typed)
    })
    return named(field)
  }

  /** The box of a value: the field another is tried in, or, where none can be, the value as it is read. */
  const valueBox = (param: ParamRow): HTMLElement => {
    const { editable, worked, text, unit, value } = param
    const box = make('span', `torno-param-value${editable !== null ? ' torno-param-field' : worked ? ' torno-param-worked' : ''}`)
    const sign = unit === '' || text === '' ? null : make('span', 'torno-param-unit', unit)
    if (sign && (unit === '°' || unit === '%')) sign.setAttribute('data-tight', '')
    if (editable !== null) {
      const field = control({ ...param, editable })
      if (editable === 'float' || editable === 'int') field.setAttribute('title', withUnit(String(value), unit))
      // The unit stands inside the field's box, never in what is typed; a press on it is a press on the field.
      sign?.addEventListener('mousedown', (event) => {
        event.preventDefault()
        field.focus()
      })
      box.append(field)
    } else {
      const said = text === '' ? '' : withUnit(text, unit)
      if (worked) {
        box.append(make('span', 'torno-param-equals', '='))
        box.setAttribute('title', `Worked out in the model${said === '' ? '' : `: ${said}`}`)
      } else box.setAttribute('title', said)
      if (text !== '') box.append(make('span', 'torno-param-text', text))
    }
    if (sign) box.append(sign)
    return box
  }

  const rowOf = (param: ParamRow): HTMLElement => {
    const { name, doc: comment, source, assumed, editable, file, why } = param
    const row = make('div', 'torno-param')
    row.setAttribute('data-param', name)
    if (assumed) row.setAttribute('data-assumed', '')
    // One line of one grid for every row, whatever it says: a name with no room is cut, and never moves the rest.
    const top = make('div', 'torno-param-line')
    // The name is a button: a press puts `Params.<name>` in the chat's box, for the person to write the rest of a prompt.
    const named = button(name, `Insert Params.${name} in the chat`, 'torno-param-name', () => insert(`Params.${name}`))
    named.className = 'torno-param-name'
    if (comment) named.setAttribute('title', comment)
    comments.set(named, comment)
    widths?.observe(named)
    const from = make('span', 'torno-param-source', source)
    if (source !== '') from.setAttribute('title', source)
    // The comment is shown only where the panel is wide (`paramsCss.ts`).
    const box = valueBox(param)
    top.append(named, make('span', 'torno-param-doc', comment ?? ''), from, box)
    row.append(top)

    // A row opens in place while its value is tried, and while its field or its slider has the keys.
    let open: HTMLElement | null = null
    const show = (): void => {
      if (open) return
      open = openOf(param, box)
      if (!open) return
      row.setAttribute('data-open', '')
      row.append(open)
    }
    const close = (): void => {
      if (!open || file !== null || row.contains(doc.activeElement)) return
      open.remove()
      open = null
      row.removeAttribute('data-open')
    }
    if (file !== null) {
      row.setAttribute('data-tried', '')
      show()
    }
    if (why !== null) row.append(line(why, 'torno-param-note torno-params-warn'))
    if (editable !== null) {
      row.addEventListener('pointerenter', () => rest(name, row))
      row.addEventListener('pointerleave', leave)
      row.addEventListener('focusin', () => {
        show()
        rest(name, row)
      })
      row.addEventListener('focusout', (event) => {
        if (drawing || row.contains((event as FocusEvent).relatedTarget as Node | null)) return
        leave()
        closeWhenFree(close)
      })
    }
    return row
  }

  /** The tried values, gathered over the list: how many there are, and the way back to the file's for all. */
  const bandOf = (tried: number): HTMLElement[] => {
    if (tried === 0) return []
    const one = make('div', 'torno-params-band')
    one.setAttribute('role', 'group')
    one.setAttribute('aria-label', 'Values you are trying')
    one.setAttribute('title', 'The model file says otherwise, and the file wins: ask Claude to change it to keep them')
    one.append(make('b', '', `${tried} ${tried === 1 ? 'value' : 'values'} tried, kept by torno`), button('Reset all', 'Reset all values', 'molda-button-line', () => void change('params.reset', {})))
    return [one]
  }

  /** What is drawn, as it was answered: it is drawn again only when that changes, so that a field keeps the keys. */
  let drawn = ''
  const draw = (list: ParamsList): void => {
    const had = doc.activeElement as HTMLElement | null
    const focused = had?.getAttribute?.('data-field')
    const slid = had?.getAttribute?.('data-slider')
    leave()
    fields.clear()
    sliders.clear()
    toClose.clear()
    widths?.disconnect()
    if (list.build === null) {
      top.replaceChildren()
      return body.replaceChildren(line('No build yet.'))
    }
    const rows = make('div', 'torno-params-rows')
    const each = list.rows.map((row) => ({ row, el: rowOf(row) }))
    rows.append(...each.map((one) => one.el))
    const matched = make('div', 'torno-params-slot')
    const dropped = list.dropped.map((one) => line(one.why, 'torno-param-note torno-params-warn'))
    const empty = list.rows.length === 0
    drawing = true
    body.replaceChildren(...(empty ? [line('This model has no Params.')] : [rows, matched]), ...dropped)
    drawing = false
    if (empty) top.replaceChildren()
    else {
      // The box and the counts stay in the page while the list is drawn again, so that the box keeps the keys.
      if (!top.contains(find.box)) top.replaceChildren(...find.parts, band)
      band.replaceChildren(...bandOf(list.rows.filter((one) => one.file !== null).length))
      find.over(each, rows, matched)
    }
    // The keys go back to where they were: a slider that is no longer drawn gives them to its field.
    if (slid) (sliders.get(slid) ?? fields.get(slid))?.focus()
    else if (focused) fields.get(focused)?.focus()
  }

  let reading = 0
  /** Reads the list and draws it; `anew` draws it even when it is the one drawn, to put a field back. */
  const load = async (anew = false): Promise<void> => {
    const mine = ++reading
    try {
      const list = await host.call<ParamsList>('params.list', { item: ctx.item.id })
      if (gone || mine !== reading) return
      const said = JSON.stringify(list)
      if (!anew && said === drawn) return
      drawn = said
      draw(list)
    } catch (e) {
      failed(e)
    }
  }

  const stop = ctx.onBuild(() => {
    leave()
    void load()
  })
  void load()
  return () => {
    gone = true
    leave()
    widths?.disconnect()
    doc.removeEventListener('pointerup', released)
    doc.removeEventListener('pointercancel', released)
    stop()
    takeAway()
  }
}

export const paramsPanel = (host: UiHost, driven: Driven): PanelDef => ({ mount: (el, ctx) => mount(host, driven, el, ctx) })
