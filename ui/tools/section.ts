// The Section tool of a part, a hold in the bar on its view: one plane that cuts it, set as the app's clip of the item,
// which the section layer draws the faces of (`layers/section.ts`). Taken up on a whole part, it cuts: through the
// middle of the parts, across the axis the camera looks most along, open towards the viewer (`newCut`). The cut stays
// when the tool is let go, until "Off" in the tool's card. Cutting puts the parts together. The card's number is the
// plane's coordinate across its axis; one made at an angle, as the agent may show, has none.

import type { Plane, ProjectRef } from '@molda/sdk'
import type { SceneToolDef, UiHost, ViewContext } from '@molda/sdk/ui'
import type { LayoutAnswer, PartsAnswer } from '../../main/view'
import { PRINTED } from '../shared/printed'
import type { Looks } from '../layers/section'
import { type Axis, axisForm, type Box, CUT_AXES, facingAxis, type Looking, newCut } from '../shared/cut'
import { elements } from '../shared/elements'
import { boxOf } from '../shared/parts'

const NOT_BUILT = 'Nothing built yet'
const AT_AN_ANGLE = 'Cut at an angle'
/** Where the app's scene first looks from, for when no layer has seen a camera. */
const FIRST_FROM: Looking = { position: [0.6, -0.8, 0.65], target: [0, 0, 0] }

const written = (n: number): string => String(Math.round(n * 1000) / 1000 + 0)
const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Cuts the item by a plane, which puts its parts together, or takes the cut away. */
const setCut = (host: UiHost, item: string, plane: Plane | null): void => host.scene.controls.set(item, plane ? { clip: plane, offsets: {} } : { clip: null })

/** The parts' boxes of the item's newest good build, as assembled and as printed; each null where there is none. */
interface Boxes {
  whole: Box | null
  printed: Box | null
}

async function partsBoxes(host: UiHost, item: string): Promise<Boxes> {
  const [told, layout] = await Promise.all([host.call<PartsAnswer | null>('explode.parts', { item }), host.call<LayoutAnswer | null>('layout', { item })])
  const of = (parts: PartsAnswer['parts'] | undefined): Box | null => (parts && parts.length > 0 ? boxOf(parts) : null)
  return { whole: of(told?.parts), printed: of(layout?.printed?.parts) }
}

/** The box of what the scene on show draws, which is what a cut cuts. */
const shownBox = (boxes: Boxes, looks: Looks, project: ProjectRef, item: string): Box | null =>
  looks.alternate(`${project.id} ${item}`) === PRINTED.name ? boxes.printed : boxes.whole

/** A new cut through the parts, across an axis: the one the camera looks most along when none is asked for. */
function cutThrough(host: UiHost, looks: Looks, project: ProjectRef, item: string, parts: Box, axis?: Axis): void {
  const camera = looks.of(`${project.id} ${item}`) ?? FIRST_FROM
  setCut(host, item, newCut(parts, camera, axis ?? facingAxis(camera)))
}

/** The tool's card for one item, drawn into `el`. Answers what takes it away. */
function mountCard(host: UiHost, looks: Looks, el: HTMLElement, ctx: ViewContext): () => void {
  const item = ctx.item.id
  const { make, button, line, box, labelled, choice } = elements(el.ownerDocument)
  /** The parts' boxes; none before a build, and until the main side has said. */
  let boxes: Boxes = { whole: null, printed: null }
  const parts = (): Box | null => shownBox(boxes, looks, ctx.project, item)
  let problem = ''

  const clip = (): Plane | null => host.scene.controls.get(item).clip
  const cut = (axis?: Axis): void => {
    const box = parts()
    if (box) cutThrough(host, looks, ctx.project, item, box, axis)
  }

  const section = box('column')
  const start = button('Cut', () => cut())
  const tool = box('column')
  const axes = choice(
    'Axis',
    CUT_AXES.map((axis) => [axis, axis.toUpperCase()] as [Axis, string]),
    (axis) => cut(axis)
  )
  const place = box('column')
  const field = make('input', '', 'molda-field')
  field.type = 'text'
  field.setAttribute('inputmode', 'decimal')
  const label = labelled('', field)
  /** Puts the plane at the coordinate `to` answers, given the one it is at. */
  const moveTo = (to: (at: number) => number): void => {
    const plane = clip()
    const along = plane && axisForm(plane)
    const box = parts()
    if (!plane || !along || !box) return draw()
    const value = to(along.at)
    if (!Number.isFinite(value)) return draw()
    const i = CUT_AXES.indexOf(along.axis)
    const at: Plane['at'] = [...plane.at]
    // Held within the parts: past them there is nothing left to cut.
    at[i] = Math.min(Math.max(value, box.min[i]), box.max[i])
    setCut(host, item, { at, normal: plane.normal })
    draw()
  }
  field.addEventListener('change', () => {
    const typed = field.value.trim()
    moveTo(() => (typed === '' ? Number.NaN : Number(typed.replace(',', '.'))))
  })
  // The arrows nudge it, 1 mm, or 10 with Shift.
  field.addEventListener('keydown', (e) => {
    const way = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0
    if (way === 0 || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    // To the millionth of a millimetre: what adding leaves is not a place anyone asked for.
    moveTo((at) => Math.round((at + way * (e.shiftKey ? 10 : 1)) * 1e6) / 1e6)
  })
  place.append(label)
  const angled = line(AT_AN_ANGLE)
  /** Takes away the other side of the plane. */
  const flip = button(
    'Flip',
    () => {
      const plane = clip()
      if (plane) setCut(host, item, { at: plane.at, normal: plane.normal.map((c) => 0 - c) as Plane['normal'] })
    },
    'molda-button-line'
  )
  const off = button('Off', () => setCut(host, item, null), 'molda-button-quiet')
  const last = box('row')
  last.append(flip, off)
  const hint = line()
  hint.style.color = 'var(--muted)'
  el.append(section)

  /** What the card holds now. It is rebuilt only when that changes, so that the field keeps the keys. */
  let holds = ''
  function draw(): void {
    const plane = clip()
    const along = plane && axisForm(plane)
    const next = !plane ? 'start' : along ? along.axis : 'angle'
    if (next !== holds) {
      holds = next
      if (along) {
        // Writing a label's words takes its field out, which goes back in.
        label.textContent = `${along.axis}, mm`
        label.append(field)
      }
      tool.replaceChildren(axes.row, along ? place : angled, last)
      section.replaceChildren(plane ? tool : start, hint)
    }
    // Either box will do to offer a cut: which is cut is asked as it is made.
    const built = boxes.whole !== null
    start.disabled = !built
    axes.show(along?.axis ?? null, !built)
    if (along) field.value = written(along.at)
    hint.textContent = problem
    hint.hidden = problem === ''
  }

  let asked = 0
  async function read(): Promise<void> {
    const turn = ++asked
    try {
      const told = await partsBoxes(host, item)
      if (turn !== asked) return
      boxes = told
      problem = boxes.whole ? '' : NOT_BUILT
    } catch (e) {
      if (turn !== asked) return
      boxes = { whole: null, printed: null }
      problem = whyOf(e)
    }
    draw()
  }

  const stops = [host.scene.controls.on(item, draw), ctx.onBuild(() => void read())]
  draw()
  void read()
  return () => {
    asked++
    for (const stop of stops) stop()
    section.remove()
  }
}

/** The Section tool of a part: see above. */
export function sectionTool(host: UiHost, looks: Looks): SceneToolDef {
  /** By item: counted up each time the tool is taken up or let go, so that what an earlier hold asked for is let be. */
  const turns = new Map<string, number>()
  return {
    id: 'section',
    name: 'Section',
    icon: 'dist/icons/section.svg',
    key: 's',
    type: 'hold',
    card: { mount: (el, ctx) => mountCard(host, looks, el, ctx) },
    changed({ active }, { project, item }) {
      const turn = (turns.get(item.id) ?? 0) + 1
      turns.set(item.id, turn)
      if (!active || host.scene.controls.get(item.id).clip) return
      void partsBoxes(host, item.id)
        .then((boxes) => {
          const parts = shownBox(boxes, looks, project, item.id)
          if (turns.get(item.id) !== turn || !parts || host.scene.controls.get(item.id).clip) return
          cutThrough(host, looks, project, item.id, parts)
        })
        // The card asks the same, and says why not.
        .catch((e: unknown) => console.warn(`${item.id} is not cut: ${whyOf(e)}`))
    }
  }
}
