// The sizes shown of a part, listed under the Checks panel, each with a button that removes it. A shown size is torno's
// own and no requirement: it is kept in the project, drawn on the part by the dimensions layer, and added by the agent
// (`torno_dimension_show`). Measuring by hand is the viewer's own tool, which torno has no part in.

import type { Ref } from '@molda/sdk'
import type { UiHost } from '@molda/sdk/ui'
import type { DimensionMeasure, DimensionPoints } from '../main/dimensions'
import type { PanelDef } from './notBuilt'
import { elements } from './shared/elements'

const KINDS: Record<DimensionMeasure, string> = {
  distance: 'Distance',
  angle: 'Angle',
  radius: 'Radius',
  diameter: 'Diameter',
  thickness: 'Wall thickness'
}

const NONE_SHOWN = 'No size is shown here. Ask Claude to show one, or measure with Measure (M) on the view.'

interface Listed {
  shown: Array<{ id: string; measure: DimensionMeasure; a: Ref; b?: Ref }>
  lost: string | false
  problem?: string
}

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** A size as the list names it: `Distance, tub F2 to tub F3`. */
const named = ({ measure, a, b }: Listed['shown'][number]): string => {
  const face = (ref: Ref): string => ref.split('/').slice(1).join(' ')
  return `${KINDS[measure]}, ${face(a)}${b === undefined ? '' : ` to ${face(b)}`}`
}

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
