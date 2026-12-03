// The Measure tool of a part, a hold in the bar on its view: two clicks on faces (one for a radius, a diameter or a
// wall), which the layer hears, then the value torno measures. Its card has the kind of measure and what is done with the
// value, in one of two ways. "Show it" keeps a size shown on the part, which is torno's own and no requirement. "Keep
// as a requirement" adds an entry to the brief with torno's check `dimension`, and takes a target or a tolerance: with a
// tolerance alone the target is the value measured now, taken once and written down. The sizes shown are listed under
// the Checks panel.

import type { Ref } from '@molda/sdk'
import type { SceneToolDef, UiHost } from '@molda/sdk/ui'
import type { DimensionPoints } from '../main/dimensions'
import type { PanelDef } from './notBuilt'
import { elements } from './shared/elements'

export type MeasureKind = 'distance' | 'angle' | 'radius' | 'diameter' | 'thickness'

const KINDS: Record<MeasureKind, string> = {
  distance: 'Distance',
  angle: 'Angle',
  radius: 'Radius',
  diameter: 'Diameter',
  thickness: 'Wall thickness'
}

const REBUILT = 'The part was built again: click again.'

const facesOf = (measure: MeasureKind): number => (measure === 'distance' || measure === 'angle' ? 2 : 1)

export interface Picked {
  measure: MeasureKind
  a: Ref
  b?: Ref
}

/** What the tool is at, for one item. */
export interface Measuring {
  armed: boolean
  measure: MeasureKind
  picks: Ref[]
  /** What torno measured of the picks; null before it has. */
  result: DimensionPoints | null
  busy: boolean
  problem?: string
}

export interface Measure {
  get(item: string): Measuring
  on(item: string, fn: () => void): () => void
  start(item: string): void
  cancel(item: string): void
  setMeasure(item: string, measure: MeasureKind): void
  /** A click on what a ref names, or on nothing. */
  pick(item: string, ref: Ref | null): void
  show(item: string): Promise<void>
  keep(item: string, target: string, tolerance: string): Promise<void>
  /** The item has a new build to draw: faces clicked before it are of the build before. */
  rebuilt(item: string, build: number): void
}

const IDLE: Measuring = { armed: false, measure: 'distance', picks: [], result: null, busy: false }

/** A number as it is typed, with a comma or a point; undefined for an empty field, and null for what is no number. */
function typed(text: string): number | undefined | null {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const read = Number(trimmed.replace(',', '.'))
  return Number.isFinite(read) ? read : null
}

const placesOf = (n: number): number => {
  const [digits, exponent] = String(n).split('e')
  return Math.min(6, Math.max(2, (digits.split('.')[1]?.length ?? 0) - Number(exponent ?? 0)))
}

const partOf = (ref: Ref): string => ref.split('/')[1] ?? ref

/**
 * What "Keep as a requirement" adds of a measured size and its two fields: the check's params and the entry's words. Null
 * while neither field is filled, or one holds what is no number to hold to. The words name parts, which keep their names,
 * and no face, which a later build may number otherwise.
 */
export function requirementOf(
  { measure, a, b }: Picked,
  measured: Pick<DimensionPoints, 'value' | 'build'>,
  targetText: string,
  toleranceText: string
): { params: { measure: MeasureKind; a: Ref; b?: Ref; expected: number; tolerance?: number }; text: string } | null {
  const target = typed(targetText)
  const tolerance = typed(toleranceText)
  if (target === null || tolerance === null || (tolerance !== undefined && tolerance <= 0)) return null
  if (target === undefined && tolerance === undefined) return null
  const places = placesOf(tolerance ?? 0)
  const expected = target ?? Number(measured.value.toFixed(places)) + 0
  const sign = measure === 'diameter' ? '⌀ ' : measure === 'radius' ? 'R ' : ''
  const unit = measure === 'angle' ? '°' : ' mm'
  const where = b === undefined || partOf(a) === partOf(b) ? `of ${partOf(a)}` : `from ${partOf(a)} to ${partOf(b)}`
  const size = `${sign}${target === undefined ? expected.toFixed(places) : String(expected)}${unit}`
  const within = tolerance === undefined ? '' : `, within ${tolerance.toFixed(places)}`
  const when = target === undefined ? `, as measured in #${measured.build}` : ''
  return {
    params: { measure, a, ...(b === undefined ? {} : { b }), expected, ...(tolerance === undefined ? {} : { tolerance }) },
    text: `${KINDS[measure]} ${where}: ${size}${within}${when}`
  }
}

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const pickedOf = ({ measure, picks: [a, b] }: Measuring): Picked => ({ measure, a, ...(b === undefined ? {} : { b }) })

export function createMeasure(host: UiHost): Measure {
  const states = new Map<string, Measuring>()
  const listeners = new Map<string, Set<() => void>>()
  const get = (item: string): Measuring => states.get(item) ?? IDLE

  const put = (item: string, state: Measuring): void => {
    states.set(item, state)
    for (const fn of [...(listeners.get(item) ?? [])]) fn()
  }
  /** Armed again, with nothing picked. */
  const cleared = (item: string, problem?: string): Measuring => ({ ...IDLE, armed: true, measure: get(item).measure, ...(problem === undefined ? {} : { problem }) })

  async function value(item: string): Promise<void> {
    const asked: Measuring = { ...get(item), busy: true }
    put(item, asked)
    let next: () => Measuring
    try {
      const result = await host.call<DimensionPoints>('dimensions.measure', { item, ...pickedOf(asked) })
      next = () => ({ ...asked, result, busy: false })
    } catch (e) {
      next = () => cleared(item, whyOf(e))
    }
    // Cancelled, or started again, meanwhile.
    if (get(item) === asked) put(item, next())
  }

  /** One of the two ways of keeping what was measured. It is let go once it is kept. */
  async function keeping(item: string, keep: (picked: Picked, result: DimensionPoints) => Promise<unknown>): Promise<void> {
    const held = get(item)
    if (!held.result || held.busy) return
    const asked: Measuring = { ...held, busy: true, problem: undefined }
    put(item, asked)
    try {
      await keep(pickedOf(held), held.result)
      if (get(item) === asked) put(item, { ...IDLE, measure: held.measure })
    } catch (e) {
      if (get(item) === asked) put(item, { ...held, problem: whyOf(e) })
    }
  }

  return {
    get,
    on(item, fn) {
      let set = listeners.get(item)
      if (!set) listeners.set(item, (set = new Set()))
      set.add(fn)
      return () => void set.delete(fn)
    },
    start: (item) => put(item, cleared(item)),
    cancel: (item) => put(item, { ...IDLE, measure: get(item).measure }),
    setMeasure: (item, measure) => put(item, { ...(get(item).armed ? cleared(item) : IDLE), measure }),
    pick(item, ref) {
      const state = get(item)
      if (!state.armed || state.busy || state.picks.length >= facesOf(state.measure)) return
      const [of, part, face, ...rest] = ref?.split('/') ?? []
      if (of !== item || !part || !/^F\d+$/.test(face ?? '') || rest.length > 0 || state.picks.includes(ref!)) return
      put(item, { ...state, picks: [...state.picks, ref!], problem: undefined })
      if (get(item).picks.length === facesOf(state.measure)) void value(item)
    },
    show: (item) => keeping(item, (picked, result) => host.call('dimensions.show', { item, ...picked, of: result.build })),
    async keep(item, target, tolerance) {
      const { result } = get(item)
      if (!result || !requirementOf(pickedOf(get(item)), result, target, tolerance)) return
      await keeping(item, (picked, measured) => {
        const { params, text } = requirementOf(picked, measured, target, tolerance)!
        return host.brief.add({ item, kind: 'requirement', text, check: { check: 'dimension', params } })
      })
    },
    rebuilt(item, build) {
      const state = get(item)
      if (!state.armed || state.picks.length === 0 || state.result?.build === build) return
      put(item, cleared(item, REBUILT))
    }
  }
}

/** A size as the list names it: `Distance, tub F2 to tub F3`. */
const named = ({ measure, a, b }: Picked): string => {
  const face = (ref: Ref): string => ref.split('/').slice(1).join(' ')
  return `${KINDS[measure]}, ${face(a)}${b === undefined ? '' : ` to ${face(b)}`}`
}

interface Listed {
  shown: Array<Picked & { id: string }>
  lost: string | false
  problem?: string
}

/** The Measure tool's card for one item, drawn into `el`. Answers what takes it away. */
function mountMeasure(measure: Measure, el: HTMLElement, item: string): () => void {
  const { make, button, line, box, labelled } = elements(el.ownerDocument)
  const tool = box('column')
  const kind = make('select', '', 'molda-field')
  for (const [value, words] of Object.entries(KINDS)) {
    const option = make('option', words)
    option.value = value
    kind.append(option)
  }
  kind.addEventListener('change', () => measure.setMeasure(item, kind.value as MeasureKind))
  const hint = line()
  const size = line()
  size.style.fontFamily = 'var(--font-mono)'
  const show = button('Show it', () => void measure.show(item))
  const input = (): HTMLInputElement => {
    const made = make('input', '', 'molda-field')
    made.type = 'text'
    made.setAttribute('inputmode', 'decimal')
    made.addEventListener('input', () => ready())
    return made
  }
  const target = input()
  const tolerance = input()
  const keep = button('Keep as a requirement', () => void measure.keep(item, target.value, tolerance.value))
  const keeping = box('column')
  keeping.append(show, labelled('Target', target), labelled('Tolerance', tolerance), keep)
  // Hidden by a box with no `display` of its own, which would win over `hidden`.
  const kept = make('div')
  kept.append(keeping)
  const problem = line()
  problem.style.color = 'var(--fail)'
  tool.append(labelled('Measure', kind), hint, size, kept, problem)
  el.append(tool)

  /** "Keep as a requirement" is for a size with a target or a tolerance. */
  function ready(): void {
    const { result, picks, measure: of, busy } = measure.get(item)
    keep.disabled = busy || !result || !requirementOf({ measure: of, a: picks[0], b: picks[1] }, result, target.value, tolerance.value)
  }

  function draw(): void {
    const state = measure.get(item)
    kind.value = state.measure
    const clicked = state.picks.length
    hint.hidden = state.result !== null
    hint.textContent = state.busy
      ? 'Measuring…'
      : clicked === 0
        ? 'Click a face on the part.'
        : 'Click the second face.'
    size.hidden = kept.hidden = state.result === null
    size.textContent = state.result?.text ?? ''
    if (!state.result) target.value = tolerance.value = ''
    show.disabled = state.busy
    problem.hidden = state.problem === undefined
    problem.textContent = state.problem ?? ''
    ready()
  }

  const off = measure.on(item, draw)
  draw()
  return () => {
    off()
    tool.remove()
  }
}

/**
 * The Measure tool of a part, a hold in the bar on its view. It measures from when it is taken up until it is let go,
 * and is put down once what it measured is shown or kept.
 */
export function measureTool(host: UiHost, measure: Measure): SceneToolDef {
  /** By item: what stops hearing its measuring, while the tool is held for it. */
  const listening = new Map<string, () => void>()
  return {
    id: 'measure',
    name: 'Measure',
    icon: 'dist/icons/measure.svg',
    key: 'm',
    type: 'hold',
    card: { mount: (el, ctx) => mountMeasure(measure, el, ctx.item.id) },
    changed({ active }, { item }) {
      listening.get(item.id)?.()
      listening.delete(item.id)
      if (!active) return measure.cancel(item.id)
      measure.start(item.id)
      const over = (): void => {
        if (!measure.get(item.id).armed) host.scene.tools.state(item.id, 'measure').set({ active: false })
      }
      listening.set(item.id, measure.on(item.id, over))
    }
  }
}

const NONE_SHOWN = 'No size is shown. The Measure tool, beside the view, measures one.'

/** The shown sizes of one item, drawn into `el`. */
function mountSizes(host: UiHost, el: HTMLElement, item: string): { refresh(): void; unmount(): void } {
  const { make, button, line, box } = elements(el.ownerDocument)
  const section = box('column')
  const heading = make('h3', 'Dimensions')
  heading.style.margin = '0'
  const none = line(NONE_SHOWN)
  none.style.color = 'var(--muted)'
  none.hidden = true
  const lost = line()
  lost.style.color = 'var(--warn)'
  lost.hidden = true
  const list = box('column')
  section.append(heading, none, lost, list)
  el.append(section)

  let asked = 0
  async function read(): Promise<void> {
    const turn = ++asked
    let listed: Listed
    let sizes: string[]
    try {
      listed = (await host.call<Listed>('dimensions.list', { item })) ?? { shown: [], lost: false }
      sizes = await Promise.all(
        listed.shown.map(async (one) => {
          const told = await host.call<DimensionPoints | null>('dimensions.points', { item, shown: one.id })
          return `${named(one)}: ${told ? told.text : 'not measured'}`
        })
      )
    } catch (e) {
      listed = { shown: [], lost: false, problem: whyOf(e) }
      sizes = []
    }
    if (turn !== asked) return
    const words = listed.problem ?? (listed.lost || '')
    lost.hidden = words === ''
    lost.textContent = words
    none.hidden = listed.shown.length > 0 || words !== ''
    list.replaceChildren(
      ...listed.shown.map((one, i) => {
        const row = make('div')
        row.style.display = 'flex'
        row.style.gap = '8px'
        row.style.alignItems = 'center'
        row.append(
          make('span', sizes[i]),
          button('Remove', () => void host.call('dimensions.hide', { item, shown: one.id }).catch((e: unknown) => console.warn(whyOf(e))), 'molda-button-quiet')
        )
        return row
      })
    )
  }

  const off = host.on('dimensions', (body) => {
    if ((body as { item?: unknown })?.item === item) void read()
  })
  void read()
  return {
    refresh: () => void read(),
    unmount() {
      asked++
      off()
      section.remove()
    }
  }
}

/** A panel with the shown sizes under it. */
export function withShownSizes(host: UiHost, panel: PanelDef): PanelDef {
  return {
    mount(el, ctx) {
      const above = el.ownerDocument.createElement('div')
      el.append(above)
      const unmount = panel.mount(above, ctx)
      const own = mountSizes(host, el, ctx.item.id)
      const stop = ctx.onBuild(() => own.refresh())
      return () => {
        stop()
        own.unmount()
        unmount()
        above.remove()
      }
    }
  }
}
