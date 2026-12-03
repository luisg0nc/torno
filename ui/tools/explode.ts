// The Explode switch of a part, in the bar on its view: its parts drawn apart for display, by an amount, from the centre
// or along an axis, at a scale, set as the app's offsets of the item (`explodeOffsets`). Turned on or off, they move
// apart or together over 220 ms; the tool's card has the amount, the direction and the distance. The switch says what is
// on show: a show of the parts apart turns it on, and a cut, which puts them together, turns it off. Turned on while
// there is nothing it can draw apart (a cut, one part, nothing built), the card says why, and they move once that is
// gone. How a part was drawn apart is kept for the run. On "As printed" the switch is off: the app moves nothing there.
//
// The move outlives the card, which is on show only while the switch is on and the app has room for it. So the moving,
// and the offsets of a new build, are here, and a layer of each part, which draws nothing, watches while a scene draws it.

import type { Ref, SceneControls, Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, SceneToolDef, UiHost, ViewContext } from '@molda/sdk/ui'
import type { PartsAnswer } from '../../main/view'
import { elements } from '../shared/elements'
import { explodeOffsets, type ExplodePart, type ExplodeState, NO_EXPLODE, nothingApart, ONE_PART, SECTION_FIRST, SHARED_CENTRE } from '../shared/explode'

export const EXPLODE_MS = 220
/** How far apart the switch draws parts that have not been drawn apart before. */
const FIRST_AMOUNT = 0.5
/** The most refs the app lets an item's offsets name. */
const MOST_MOVED = 500
const NOT_BUILT = 'Nothing built yet'
const OF_A_SHOW = 'Drawn apart as Claude showed it'
const FOR_DISPLAY = 'For display only.'

type Offsets = SceneControls['offsets']
const STILL: Vec3 = [0, 0, 0]
const SCALES = [0.5, 1, 2, 4]
const AXES: Array<[ExplodeState['axis'], string]> = [
  ['centre', 'From centre'],
  ['x', 'X'],
  ['y', 'Y'],
  ['z', 'Z']
]

/** What is held of one part of a project, for the run. */
interface Kept {
  item: string
  state: ExplodeState
  /** The last amount above 0: what the switch goes back to. */
  last: number
  /** The offsets set from here last, as words: others were set by someone else. */
  ours: string
  /** The parts of the newest good build; null before the main side has said, and with nothing built. */
  parts: ExplodePart[] | null
  problem: string
  /** A move under way, a step a frame. */
  moving: { frame: number; to: Offsets } | null
  /** The controls are being set from here: what is heard of them meanwhile is its own doing. */
  setting: boolean
  /** Whether the parts were apart, and the part cut, when the controls were last looked at. */
  apart: boolean
  cut: boolean
  /** Each read counts it up: an answer to an earlier one is let be. */
  asked: number
  /** The cards on show. */
  cards: Set<() => void>
  /** The one listener to the window's controls, and the layers it is there for; null while there is no layer. */
  watching: { layers: number; stop: () => void } | null
}

export interface Explode {
  tool: SceneToolDef
  /** A part's layer. */
  attach(layer: Layer, ctx: LayerContext): () => void
}

/** The same words for the same offsets, whatever the order of their refs. */
const wordsOf = (offsets: Offsets): string => JSON.stringify(Object.keys(offsets).sort().map((ref) => [ref, offsets[ref]]))
const isApart = (offsets: Offsets): boolean => Object.keys(offsets).length > 0
const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** `printed` says whether the scene on show draws a part's "As printed", on which nothing is drawn apart. */
export function createExplode(host: UiHost, printed: (project: string, item: string) => boolean = () => false): Explode {
  /** By project and item. */
  const kept = new Map<string, Kept>()
  function of(project: string, item: string): Kept {
    const key = `${project} ${item}`
    let mine = kept.get(key)
    if (!mine) {
      mine = { item, state: NO_EXPLODE, last: FIRST_AMOUNT, ours: wordsOf({}), parts: null, problem: '', moving: null, setting: false, apart: false, cut: false, asked: 0, cards: new Set(), watching: null }
      kept.set(key, mine)
    }
    return mine
  }

  const now = (mine: Kept): SceneControls => host.scene.controls.get(mine.item)
  const switchOf = (mine: Kept) => host.scene.tools.state(mine.item, 'explode')
  /** Whether the parts are apart, or on their way there. */
  const goingApart = (mine: Kept): boolean => isApart(mine.moving ? mine.moving.to : now(mine).offsets)
  const redraw = (mine: Kept): void => [...mine.cards].forEach((draw) => draw())

  /** Why the parts cannot be drawn apart as things are; null when they can. */
  function why(mine: Kept, state: ExplodeState): string | null {
    // None with no good build, and none in one of a model with nothing in it.
    if (!mine.parts?.length) return mine.problem || NOT_BUILT
    if (mine.parts.length < 2) return ONE_PART
    if (now(mine).clip) return SECTION_FIRST
    return nothingApart({ ...state, amount: 1 }, mine.parts) === 'shared centre' ? SHARED_CENTRE : null
  }

  function offsetsOf(mine: Kept, state: ExplodeState): Offsets {
    const all = explodeOffsets(mine.parts ?? [], state)
    return Object.fromEntries(Object.entries(all).filter(([, by]) => by.some((n) => n !== 0)))
  }

  function set(mine: Kept, offsets: Offsets): void {
    mine.ours = wordsOf(offsets)
    mine.setting = true
    try {
      host.scene.controls.set(mine.item, { offsets })
    } catch (e) {
      console.warn(whyOf(e))
    } finally {
      mine.setting = false
    }
  }

  function halt(mine: Kept): void {
    if (mine.moving) cancelAnimationFrame(mine.moving.frame)
    mine.moving = null
  }

  function move(mine: Kept, to: Offsets): void {
    halt(mine)
    const from = now(mine).offsets
    const refs: Ref[] = [...new Set([...Object.keys(from), ...Object.keys(to)])]
    let start: number | null = null
    const step = (time: number): void => {
      start ??= time
      const done = Math.min(1, (time - start) / EXPLODE_MS)
      if (done >= 1) {
        mine.moving = null
        set(mine, to)
        return
      }
      if (done > 0) {
        set(
          mine,
          Object.fromEntries(
            refs.map((ref) => {
              const [a, b] = [from[ref] ?? STILL, to[ref] ?? STILL]
              return [ref, a.map((c, i) => c + (b[i] - c) * done) as Vec3]
            })
          )
        )
      }
      if (mine.moving) mine.moving.frame = requestAnimationFrame(step)
    }
    mine.moving = { to, frame: 0 }
    mine.moving.frame = requestAnimationFrame(step)
  }

  /** Moves the parts apart where the switch is on and they are together though nothing stands in the way. */
  function settle(mine: Kept): void {
    if (!switchOf(mine).get().active || goingApart(mine) || !mine.parts || now(mine).clip) return
    const to = offsetsOf(mine, mine.state)
    if (isApart(to)) move(mine, to)
  }

  /**
   * Looks at the controls, and has the switch say what they show where someone else made them show another thing: apart
   * or together. A cut that is gone lets a switch that is on move the parts.
   */
  function follow(mine: Kept): void {
    const { offsets, clip } = now(mine)
    const was = { apart: mine.apart, cut: mine.cut }
    mine.apart = isApart(offsets)
    mine.cut = clip !== null
    if (mine.setting) return
    if (mine.apart !== was.apart) switchOf(mine).set({ active: mine.apart })
    else if (was.cut && !mine.cut) settle(mine)
  }

  async function read(mine: Kept): Promise<void> {
    const turn = ++mine.asked
    let told: PartsAnswer | null = null
    let failed = ''
    try {
      told = await host.call<PartsAnswer | null>('explode.parts', { item: mine.item })
    } catch (e) {
      failed = whyOf(e)
    }
    if (turn !== mine.asked) return
    mine.parts = told?.parts ?? null
    mine.problem = failed
    const { offsets } = now(mine)
    if (mine.moving) {
      // On the way apart, the move goes on. One whose end is elsewhere by these boxes begins again from where it is.
      if (mine.parts && isApart(mine.moving.to)) {
        const next = offsetsOf(mine, mine.state)
        if (wordsOf(next) !== wordsOf(mine.moving.to)) move(mine, next)
      }
    } else if (mine.parts && isApart(offsets) && wordsOf(offsets) === mine.ours) {
      // What was set from here is of the new build's boxes from now.
      const next = offsetsOf(mine, mine.state)
      if (Object.keys(next).length <= MOST_MOVED) set(mine, next)
    } else settle(mine)
    redraw(mine)
  }

  /**
   * Watches the window's controls of the part while any layer of it is attached, once however many are: two listeners
   * would each take the other's move for a change from elsewhere, and end it. Answers what takes one layer away.
   */
  function watch(mine: Kept): () => void {
    mine.watching ??= {
      layers: 0,
      stop: host.scene.controls.on(mine.item, () => {
        // Changed by someone else while on the way: the move ends there.
        if (!mine.setting) halt(mine)
        follow(mine)
      })
    }
    mine.watching.layers++
    return () => {
      if (!mine.watching || --mine.watching.layers > 0) return
      mine.watching.stop()
      mine.watching = null
    }
  }

  /** Changes how the parts are apart, at once. */
  function apply(mine: Kept, change: Partial<ExplodeState>): void {
    mine.state = { ...mine.state, ...change }
    if (mine.state.amount > 0) mine.last = mine.state.amount
    // Cut or not built, the controls are left as they are: there is nothing of the switch's in them.
    if (mine.parts && !now(mine).clip) {
      halt(mine)
      set(mine, offsetsOf(mine, mine.state))
    }
    redraw(mine)
  }

  /** The switch was turned, by whoever. Where the parts are going counts: turned on the way, they turn back. */
  function turned(mine: Kept, active: boolean): void {
    if (!active) {
      if (goingApart(mine)) move(mine, {})
      else halt(mine)
    } else if (!goingApart(mine)) {
      mine.state = { ...mine.state, amount: mine.last }
      if (mine.parts) settle(mine)
      else void read(mine)
    }
    redraw(mine)
  }

  /** The tool's card for one part, drawn into `el`. Answers what takes it away. */
  function mountCard(el: HTMLElement, ctx: ViewContext): () => void {
    const mine = of(ctx.project.id, ctx.item.id)
    const { make, line, box, labelled, choice } = elements(el.ownerDocument)
    const section = box('column')
    const amount = make('input', '', 'molda-field')
    amount.type = 'range'
    amount.setAttribute('min', '0')
    amount.setAttribute('max', '100')
    amount.setAttribute('step', '1')
    amount.addEventListener('input', () => apply(mine, { amount: Number(amount.value) / 100 }))
    const axes = choice('Direction', AXES, (axis) => apply(mine, { axis }))
    const scales = choice(
      'Distance',
      SCALES.map((scale) => [scale, `×${scale}`] as [number, string]),
      (scale) => apply(mine, { scale })
    )
    const note = line()
    note.style.color = 'var(--muted)'
    note.setAttribute('role', 'status')
    section.append(labelled('Apart', amount), axes.row, scales.row, note)
    el.append(section)

    function draw(): void {
      const { offsets } = now(mine)
      const apart = isApart(offsets)
      const shown = apart && wordsOf(offsets) === mine.ours
      const blocked = why(mine, mine.state)
      const nothing = blocked !== null && blocked !== SHARED_CENTRE
      amount.disabled = nothing
      // At rest the slider says how far apart they are; shared centres leave it where it was put, to be chosen from.
      amount.value = String(shown || (!apart && blocked === SHARED_CENTRE) ? Math.round(mine.state.amount * 100) : 0)
      axes.show(mine.state.axis, nothing)
      scales.show(mine.state.scale, nothing)
      note.textContent = blocked ?? (apart && !shown ? OF_A_SHOW : FOR_DISPLAY)
    }

    mine.cards.add(draw)
    const stops = [host.scene.controls.on(mine.item, draw), ctx.onBuild(() => void read(mine))]
    draw()
    void read(mine)
    return () => {
      mine.cards.delete(draw)
      for (const stop of stops) stop()
      section.remove()
    }
  }

  return {
    tool: {
      id: 'explode',
      name: 'Explode',
      icon: 'dist/icons/explode.svg',
      key: 'e',
      type: 'switch',
      card: { mount: mountCard },
      changed: ({ active }, { project, item }) => {
        // The app draws no offsets on an alternate, so the switch does not stay on over one.
        if (active && printed(project.id, item.id)) host.scene.tools.state(item.id, 'explode').set({ active: false })
        else turned(of(project.id, item.id), active)
      }
    },
    attach(_layer, ctx) {
      const mine = of(ctx.project.id, ctx.item.id)
      // The window's controls, whatever scene this is: the switch is the window's.
      const stops = [watch(mine), ctx.onBuild(() => void read(mine))]
      follow(mine)
      void read(mine)
      return () => {
        for (const stop of stops) stop()
      }
    }
  }
}
