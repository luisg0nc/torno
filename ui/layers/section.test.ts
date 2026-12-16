import type { SceneControls } from '@molda/sdk'
import type { LayerContext } from '@molda/sdk/ui'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type UiRig, uiRig } from '../uiRig'
import { HATCH_PX, hatch, registerSectionLayer } from './section'

const PLANE = { at: [0, 0, 5] as [number, number, number], normal: [0, 0, 1] as [number, number, number] }
const square = (x: number, side: number, turn = 1) => {
  const points = [[x, 0], [x + side, 0], [x + side, side], [x, side]] as Array<[number, number]>
  return { points: turn > 0 ? points : [...points].reverse(), closed: true, area: turn * side * side }
}
/** The cut at z = 5 of two parts: a square with a hole, and a plain one beside it. */
const answer = (z: number, parts?: object[]) => ({
  build: 1,
  plane: { origin: [0, 0, z], normal: [0, 0, 1], x: [1, 0, 0], y: [0, 1, 0] },
  parts: parts ?? [
    { part: 'tub', ref: 'box/tub', loops: [square(0, 10), square(2, 4, -1)], area: 84, areaExact: true, solid: true },
    { part: 'lid', ref: 'box/lid', loops: [square(20, 6)], area: 36, areaExact: true, solid: true }
  ]
})

let one: UiRig
let attach: Parameters<UiRig['attach']>[0]

beforeEach(() => {
  one = uiRig()
  one.answers['section.loops'] = (body) => answer((body as unknown as { plane: { at: number[] } }).plane.at[2])
  Object.assign(one.host.scene, { layers: { register: (kind: string, def: { attach: typeof attach }) => (expect(kind).toBe('part'), (attach = def.attach)) } })
  registerSectionLayer(one.host)
})

const named = (group: THREE.Group, name: string): THREE.Object3D[] => group.children.filter((child) => child.name.split(':')[0] === name)
const loopCalls = (): unknown[] => one.calls.filter(([op]) => op === 'section.loops').map(([, body]) => body)
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/** The area of a mesh of triangles. */
function areaOf(mesh: THREE.Mesh): number {
  const at = mesh.geometry.getAttribute('position')
  const index = mesh.geometry.getIndex()!
  let sum = 0
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(at, index.getX(i + k)))
    sum += new THREE.Triangle(a, b, c).getArea()
  }
  return sum
}
const heights = (object: THREE.Object3D): number[] => {
  const at = (object as THREE.Mesh).geometry.getAttribute('position')
  return [...new Set(Array.from({ length: at.count }, (_, i) => at.getZ(i)))]
}

/** A scene's own controls, which the layer is to draw from. */
function sceneWith(clip: SceneControls['clip'], rest: Partial<SceneControls> = {}) {
  let held: SceneControls = { clip, offsets: {}, hidden: [], ...rest }
  const listening = new Set<(controls: SceneControls) => void>()
  const handed: LayerContext['controls'] = { get: () => held, on: (fn) => (listening.add(fn), () => void listening.delete(fn)) }
  return { handed, change: (next: Partial<SceneControls>) => ((held = { ...held, ...next }), listening.forEach((fn) => fn(held))), listening: () => listening.size }
}

describe('the section layer', () => {
  it('draws nothing and asks nothing while the item is not cut', async () => {
    const { group } = one.attach(attach, sceneWith(null).handed)
    await settled()
    expect(group.children).toEqual([])
    expect(one.calls).toEqual([])
  })

  it("fills each loop on the plane, with its holes left out, and draws every loop's outline", async () => {
    const { group } = one.attach(attach, sceneWith(PLANE).handed)
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(2))
    expect(loopCalls()).toEqual([{ item: 'box', plane: PLANE, build: 1 }])
    expect(named(group, 'fill').map((mesh) => areaOf(mesh as THREE.Mesh))).toEqual([expect.closeTo(84, 4), expect.closeTo(36, 4)])
    for (const mesh of named(group, 'fill')) {
      expect(heights(mesh)).toEqual([5])
      expect((mesh as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.userData.hatch).toBeDefined()
    }
    expect(named(group, 'outline')).toHaveLength(3)
  })

  it('draws the faces alone: no rule, mark or handle, nothing the pointer takes hold of and nothing else asked', async () => {
    const attached = one.attach(attach, sceneWith({ at: [0, 0, 5], normal: [0, 0, 1] }).handed)
    await vi.waitFor(() => expect(named(attached.group, 'fill')).toHaveLength(2))
    expect([...new Set(attached.group.children.map((child) => child.name.split(':')[0]))].sort()).toEqual(['fill', 'outline'])
    expect([...attached.targets]).toEqual([])
    expect(one.calls.map(([op]) => op)).toEqual(['section.loops'])
  })

  it('draws only the outline of a part that is not a solid, and never fills an open one', async () => {
    one.answers['section.loops'] = () =>
      answer(5, [{ part: 'shell', ref: 'box/shell', loops: [square(0, 10), { points: [[0, 0], [5, 5]], closed: false, area: null }], area: null, areaExact: true, solid: false }])
    const { group } = one.attach(attach, sceneWith(PLANE).handed)
    await vi.waitFor(() => expect(named(group, 'outline')).toHaveLength(2))
    expect(named(group, 'fill')).toEqual([])
    expect(named(group, 'outline').map((line) => line.type)).toEqual(['LineLoop', 'Line'])
  })

  it("follows a new plane of its scene's controls, and draws nothing once the cut is gone", async () => {
    const scene = sceneWith(PLANE)
    const attached = one.attach(attach, scene.handed)
    const { group } = attached
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(2))
    scene.change({ clip: { at: [0, 0, 2], normal: [0, 0, 1] } })
    await vi.waitFor(() => expect(named(group, 'fill').map(heights)).toEqual([[2], [2]]))
    expect(loopCalls()).toHaveLength(2)
    scene.change({ clip: null })
    expect(group.children).toEqual([])
    attached.detach()
    expect(scene.listening()).toBe(0)
  })

  it('drops the answer of a plane it has since left', async () => {
    const scene = sceneWith(PLANE)
    const { group } = one.attach(attach, scene.handed)
    scene.change({ clip: null })
    await settled()
    await settled()
    expect(group.children).toEqual([])
  })

  it('lies on the plane whatever the offsets say, and draws no cut of a hidden part', async () => {
    const scene = sceneWith(PLANE, { offsets: { 'box/tub': [0, 0, 40] }, hidden: ['box/lid'] })
    const { group } = one.attach(attach, scene.handed)
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(1))
    expect(heights(named(group, 'fill')[0])).toEqual([5])
    expect(named(group, 'fill')[0].position.toArray()).toEqual([0, 0, 0])
  })

  it("keeps one project's cuts from another's part of the same name", async () => {
    one.send('section.loops', { project: 'p2', item: 'box', plane: PLANE, answer: answer(5) })
    const { group } = one.attach(attach, sceneWith(PLANE).handed)
    expect(named(group, 'fill')).toEqual([])
    await vi.waitFor(() => expect(loopCalls()).toHaveLength(1))
  })

  it('has the faces it was sent before the scene of a picture asks, since a picture waits for nothing', () => {
    one.send('section.loops', { project: 'p1', item: 'box', plane: PLANE, answer: answer(5) })
    const { group } = one.attach(attach, sceneWith(PLANE).handed)
    expect(named(group, 'fill')).toHaveLength(2)
    expect(loopCalls()).toEqual([])
  })

  it('draws the faces that are on their way, though the plane is drawn again meanwhile', async () => {
    const scene = sceneWith(PLANE)
    const { group } = one.attach(attach, scene.handed)
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(2))
    // A new plane, and another change of the controls before its faces are there.
    scene.change({ clip: { at: [0, 0, 2], normal: [0, 0, 1] } })
    scene.change({ hidden: ['box/lid'] })
    await vi.waitFor(() => expect(named(group, 'fill').map(heights)).toEqual([[2]]))
    expect(loopCalls()).toHaveLength(2)
  })

  it('asks again once the item has a new build', async () => {
    const { group } = one.attach(attach, sceneWith(PLANE).handed)
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(2))
    one.answers['section.loops'] = () => answer(5, [answer(5).parts[1]])
    one.send('section', { project: 'p1', item: 'box' })
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(1))
  })

  it('draws in each scene the faces of the build it draws, as the two sides of Compare do', async () => {
    one.answers['section.loops'] = (body) => {
      const { build } = body as unknown as { build: number }
      return { ...answer(5, [{ ...answer(5).parts[1]!, loops: [square(0, build)] }]), build }
    }
    const older = one.attach(attach, sceneWith(PLANE).handed, null, 2)
    const newer = one.attach(attach, sceneWith(PLANE).handed, null, 3)
    await vi.waitFor(() => expect([older, newer].map((side) => named(side.group, 'fill').length)).toEqual([1, 1]))
    expect(loopCalls()).toEqual([{ item: 'box', plane: PLANE, build: 2 }, { item: 'box', plane: PLANE, build: 3 }])
    expect([older, newer].map((side) => named(side.group, 'fill').map((mesh) => areaOf(mesh as THREE.Mesh)))).toEqual([[expect.closeTo(4, 4)], [expect.closeTo(9, 4)]])
    expect([older, newer].map((side) => named(side.group, 'fill').map((mesh) => mesh.userData.build))).toEqual([[2], [3]])
    // The next scene of either has its own build's at once, as a picture needs them.
    expect(named(one.attach(attach, sceneWith(PLANE).handed, null, 2).group, 'fill').map((mesh) => mesh.userData.build)).toEqual([2])
  })

  it('asks for the faces of a new build as the window draws it', async () => {
    one.answers['section.loops'] = (body) => ({ ...answer(5), build: (body as unknown as { build: number }).build })
    const layer = one.attach(attach, sceneWith(PLANE).handed)
    await vi.waitFor(() => expect(named(layer.group, 'fill')).toHaveLength(2))
    layer.built(2)
    await vi.waitFor(() => expect(named(layer.group, 'fill').map((mesh) => mesh.userData.build)).toEqual([2, 2]))
  })

  it('asks for one cut at a time: the faces of the plane it is at once the one asked for is there', async () => {
    const scene = sceneWith(PLANE)
    const { group } = one.attach(attach, scene.handed)
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(2))
    one.calls.length = 0
    const waiting: Array<() => void> = []
    const call = one.host.call
    Object.assign(one.host, {
      call: (op: string, body: unknown) => new Promise((resolve) => waiting.push(() => resolve(call(op, body))))
    })
    for (const z of [2, 4, 6]) scene.change({ clip: { at: [0, 0, z], normal: [0, 0, 1] } })
    await settled()
    expect(waiting).toHaveLength(1)
    waiting.shift()!()
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    waiting.shift()!()
    await vi.waitFor(() => expect(named(group, 'fill').map(heights)).toEqual([[6], [6]]))
    expect(loopCalls().map((body) => (body as { plane: { at: number[] } }).plane.at[2])).toEqual([2, 6])
  })

  it('hatches at 45 degrees, in the pixels of the screen', () => {
    const material = new THREE.MeshBasicMaterial()
    const { gap } = hatch(material, new THREE.Color('#000000'))
    expect(gap.value).toBe(HATCH_PX)
    const shader = { uniforms: {} as Record<string, unknown>, fragmentShader: 'void main() {\n#include <color_fragment>\n}' }
    material.onBeforeCompile(shader as never, {} as never)
    expect(shader.fragmentShader).toContain('gl_FragCoord.x + gl_FragCoord.y')
    expect(shader.uniforms.hatchGap).toBe(gap)
  })
})
