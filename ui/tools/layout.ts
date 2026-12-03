// The Layout choice of a part, in the bar on its view: which layout of the model the part's own view draws. The first
// layout is what the build draws, with refs; each layout after it is an alternate of the build, to look at and no more
// (`main/layouts.ts`, `main/printed.ts`). The choice has no options of its own: they are the build's, offered to the
// app for each item (`state(...).offer`) by a layer that listens to the item's builds, and a part with one layout is
// offered none, so the app does not show the choice there. The choice is the app's (`UiHost.scene.alternates`), which
// this follows both ways, so what it shows taken is what is drawn.

import type { Layer, LayerContext, SceneToolDef, UiHost } from '@molda/sdk/ui'
import type { LayoutAnswer } from '../../main/view'

/** The id of the first layout among the options: an alternate's is its name, which is never this one. */
export const FIRST = 'main'

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The Layout choice of a part: see above. */
export function layoutTool(host: UiHost): SceneToolDef {
  return {
    id: 'layout',
    name: 'Layout',
    icon: 'dist/icons/layout.svg',
    key: 'y',
    type: 'choice',
    changed({ choice }, { item }) {
      if (choice === undefined) return
      const name = choice === FIRST ? null : choice
      if (host.scene.alternates.get(item.id) === name) return
      try {
        host.scene.alternates.show(item.id, name)
      } catch (e) {
        // The build has none any more: the layer's next answer takes it out of the offer.
        console.warn(whyOf(e))
        return
      }
      // Parts are not drawn apart in another layout, so the switch for that goes off.
      if (name !== null) host.scene.tools.state(item.id, 'explode').set({ active: false })
    }
  }
}

/** What the person may choose among for a part, from what the main side says of its newest good build. */
export function offerOf(answer: LayoutAnswer | null): { shown: false } | { options: Array<{ id: string; name: string }> } {
  if (!answer || answer.alternates.length === 0) return { shown: false }
  return { options: [{ id: FIRST, name: answer.first.label }, ...answer.alternates.map(({ name, label }) => ({ id: name, name: label }))] }
}

/**
 * The layer of each part that keeps the offer of its Layout choice: asked for in each scene that draws the part, as the
 * build changes, which makes it idempotent, and it follows the app's choice of the content into the choice.
 */
export function layoutAttach(host: UiHost): (layer: Layer, ctx: LayerContext) => () => void {
  return (_layer, ctx) => {
    const item = ctx.item.id
    const state = host.scene.tools.state(item, 'layout')
    let live = true
    let asked = 0

    async function read(): Promise<void> {
      const turn = ++asked
      let answer: LayoutAnswer | null
      try {
        answer = await host.call<LayoutAnswer | null>('layout', { item })
      } catch (e) {
        console.warn(`The layouts of ${item} are not offered: ${whyOf(e)}`)
        return
      }
      // An older answer that comes late is not the build's now.
      if (!live || turn !== asked) return
      try {
        state.offer(offerOf(answer))
      } catch (e) {
        console.warn(whyOf(e))
      }
    }

    const follow = (name: string | null): void => {
      try {
        if (state.get().choice !== (name ?? FIRST)) state.set({ choice: name ?? FIRST })
      } catch {
        // Not offered for this item now: there is no choice to follow.
      }
    }
    const stops = [host.scene.alternates.on(item, follow), ctx.onBuild(() => void read())]
    void read()
    return () => {
      live = false
      asked++
      for (const stop of stops) stop()
    }
  }
}
