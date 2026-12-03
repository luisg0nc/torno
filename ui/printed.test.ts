// What torno's tools and layers do where a scene draws a part's "As printed" alternate, whose pieces are not where the
// assembly has them.

import type { LayerContext, SceneToolDef } from '@molda/sdk/ui'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAlignLayers } from './layers/align'
import { registerDimensionsLayer } from './layers/dimensions'
import { registerDrivesLayer } from './layers/drives'
import { createLooking, type Looks, registerSectionLayer } from './layers/section'
import { createExplode } from './tools/explode'
import { sectionTool } from './tools/section'
import { sectionHandleTool } from './tools/sectionHandle'
import { Element, mountContext, type UiRig, uiRig } from './uiRig'

/** The two parts as assembled, and as laid on the bed: far from one another along X. */
const WHOLE = { build: 1, parts: [{ ref: 'box/tub', bbox: { min: [-10, -10, 0], max: [10, 10, 10] } }] }
const LAID = { bed: null, parts: [{ ref: 'box/tub', bbox: { min: [-60, -10, 0], max: [60, 10, 10] } }] }

let one: UiRig
let looks: Looks
let layers: Array<(layer: Parameters<Parameters<UiRig['attach']>[0]>[0], ctx: LayerContext) => () => void>

beforeEach(() => {
  one = uiRig()
  looks = createLooking()
  layers = []
  one.answers['explode.parts'] = () => WHOLE
  one.answers.layout = () => ({ build: 1, printed: LAID })
  Object.assign(one.host.scene, { layers: { register: (_kind: string, def: { attach: (typeof layers)[number] }) => void layers.push(def.attach) } })
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const register = (tool: SceneToolDef): void => one.host.scene.tools.register('part', tool)
const front = { position: [0, -100, 0] as [number, number, number], target: [0, 0, 0] as [number, number, number] }

describe('Section on As printed', () => {
  it("cuts through the middle of the pieces as they lie, which is where the clip cuts them", async () => {
    register(sectionTool(one.host, looks))
    looks.seen({}, 'p1 box', front, 'printables')
    one.tool('section').set({ active: true })
    await settled()
    expect(one.controls.get().clip).toEqual({ at: [0, 0, 5], normal: [0, -1, 0] })
    one.controls.set({ clip: null })
    const el = new Element()
    sectionTool(one.host, looks).card!.mount(el as unknown as HTMLElement, mountContext())
    await settled()
    el.button('Cut')!.fire('click')
    el.button('X')!.fire('click')
    const field = el.field('x, mm')!
    field.value = '55'
    field.fire('change')
    // Past the assembled part, and within the pieces.
    expect(one.controls.get().clip!.at[0]).toBe(55)
  })

  it('goes by the assembly again once the scene on show draws it', async () => {
    register(sectionTool(one.host, looks))
    const scene = {}
    looks.seen(scene, 'p1 box', front, 'printables')
    looks.gone(scene)
    looks.seen({}, 'p1 box', front, null)
    const el = new Element()
    sectionTool(one.host, looks).card!.mount(el as unknown as HTMLElement, mountContext())
    await settled()
    el.button('Cut')!.fire('click')
    el.button('X')!.fire('click')
    const field = el.field('x, mm')!
    field.value = '55'
    field.fire('change')
    expect(one.controls.get().clip!.at[0]).toBe(10)
  })

  it('draws the rule beside the pieces and no cut face, which the engine measures of the assembly alone', async () => {
    register(sectionHandleTool)
    registerSectionLayer(one.host, looks)
    one.controls.set({ clip: { at: [0, 0, 5], normal: [1, 0, 0] } })
    const { group } = one.attach(layers[0]!, undefined, 'printables')
    await settled()
    await settled()
    const rule = group.children.find((child) => child.name === 'rule') as THREE.Line
    const at = rule.geometry.getAttribute('position')
    expect(Math.abs(at.getX(1) - at.getX(0))).toBeGreaterThanOrEqual(120)
    expect(group.children.filter((child) => /^(fill|outline):/.test(child.name))).toEqual([])
    expect(one.calls.map(([op]) => op)).not.toContain('section.loops')
  })
})

describe('Explode on As printed', () => {
  it('goes straight off again, where parts cannot be drawn apart', () => {
    register(createExplode(one.host, (project, item) => looks.alternate(`${project} ${item}`) !== null).tool)
    looks.seen({}, 'p1 box', front, 'printables')
    one.tool('explode').set({ active: true })
    expect(one.tool('explode').get().active).toBe(false)
    expect(one.controls.changes).toEqual([])
  })

  it('is as ever where the scene on show draws the assembly', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    register(createExplode(one.host, (project, item) => looks.alternate(`${project} ${item}`) !== null).tool)
    looks.seen({}, 'p1 box', front, null)
    one.tool('explode').set({ active: true })
    expect(one.tool('explode').get().active).toBe(true)
    vi.unstubAllGlobals()
  })
})

describe('the layers placed as the part is assembled', () => {
  it.each([
    ['dimensions', () => registerDimensionsLayer(one.host, { get: () => ({ armed: false }) } as never)],
    ['drives', () => registerDrivesLayer(one.host, {} as never)],
    ['align', () => registerAlignLayers(one.host, {} as never)]
  ])('%s draws nothing, asks nothing and listens to nothing on As printed', (_name, registered) => {
    registered()
    const { group } = one.attach(layers[0]!, undefined, 'printables')
    expect(group.children).toEqual([])
    expect(one.calls).toEqual([])
    expect(one.listening()).toBe(0)
  })
})
