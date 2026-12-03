// The bed's outline under a part's "As printed" alternate, where its size is known (`main/printed.ts`): a rectangle
// about the origin at z = 0, which is where the engine lays the pieces. A picture waits for nothing a layer loads, so a
// scene of the assembly asks for the size too, and keeps it for a scene that comes after.

import type { Layer, LayerContext, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import type { LayoutAnswer } from '../../main/view'
import { PRINTED } from '../shared/printed'

const inkOf = (): string => (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue('--muted').trim()) || '#515b61'

export function registerBedLayer(host: UiHost): void {
  /** By project and item: the bed of the newest build asked about. */
  const beds = new Map<string, [number, number] | null>()

  function attach(layer: Layer, ctx: LayerContext): () => void {
    const { three } = host.scene
    const item = ctx.item.id
    const here = `${ctx.project.id} ${item}`
    const printed = ctx.alternate === PRINTED.name
    let live = true
    let outline: Three.LineLoop<Three.BufferGeometry, Three.LineBasicMaterial> | null = null

    const clear = (): void => {
      if (!outline) return
      layer.group.remove(outline)
      outline.geometry.dispose()
      outline.material.dispose()
      outline = null
    }

    const draw = (): void => {
      clear()
      const bed = beds.get(here)
      if (printed && bed) {
        const [x, y] = [bed[0] / 2, bed[1] / 2]
        const geometry = new three.BufferGeometry().setAttribute('position', new three.Float32BufferAttribute([-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0], 3))
        outline = new three.LineLoop(geometry, new three.LineBasicMaterial({ color: inkOf() }))
        outline.name = 'bed'
        outline.raycast = () => {}
        layer.group.add(outline)
      }
      layer.redraw()
    }

    async function read(): Promise<void> {
      const told = await host.call<LayoutAnswer | null>('layout', { item })
      beds.set(here, told?.printed?.bed ?? null)
      if (live && printed) draw()
    }
    const asked = (): void => void read().catch((e: unknown) => console.warn(`The bed under ${item} is not drawn: ${e instanceof Error ? e.message : String(e)}`))

    const theme = printed && typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
    theme?.addEventListener('change', draw)
    const stop = ctx.onBuild(asked)
    if (printed) draw()
    asked()
    return () => {
      live = false
      stop()
      theme?.removeEventListener('change', draw)
      clear()
    }
  }

  host.scene.layers.register('part', { attach })
}
