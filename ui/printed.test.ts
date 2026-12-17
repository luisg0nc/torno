// What torno's layers do where a scene draws a part's "As printed" alternate, whose pieces are not where the assembly has
// them.

import type { LayerContext } from '@molda/sdk/ui'
import { beforeEach, describe, expect, it } from 'vitest'
import { registerAlignLayers } from './layers/align'
import { registerDimensionsLayer } from './layers/dimensions'
import { registerDrivesLayer } from './layers/drives'
import { registerSectionLayer } from './layers/section'
import { type UiRig, uiRig } from './uiRig'

let one: UiRig
let layers: Array<(layer: Parameters<Parameters<UiRig['attach']>[0]>[0], ctx: LayerContext) => () => void>

beforeEach(() => {
  one = uiRig()
  layers = []
  Object.assign(one.host.scene, { layers: { register: (_kind: string, def: { attach: (typeof layers)[number] }) => void layers.push(def.attach) } })
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the layers placed as the part is assembled', () => {
  it.each([
    ['dimensions', () => registerDimensionsLayer(one.host)],
    ['drives', () => registerDrivesLayer(one.host, {} as never)],
    ['align', () => registerAlignLayers(one.host, {} as never)]
  ])('%s draws nothing, asks nothing and listens to nothing on As printed', (_name, registered) => {
    registered()
    const { group } = one.attach(layers[0]!, undefined, 'printables')
    expect(group.children).toEqual([])
    expect(one.calls).toEqual([])
    expect(one.listening()).toBe(0)
  })

  // Its cut faces come from the main side as they are sent, so it listens for them before any scene is there.
  it('section draws nothing and asks nothing on As printed: the engine measures the faces of the assembly alone', async () => {
    registerSectionLayer(one.host)
    const before = one.listening()
    one.controls.set({ clip: { at: [0, 0, 5], normal: [1, 0, 0] } })
    const { group } = one.attach(layers[0]!, undefined, 'printables')
    await settled()
    expect(group.children).toEqual([])
    expect(one.calls).toEqual([])
    expect(one.listening()).toBe(before)
  })
})
