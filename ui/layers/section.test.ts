import type { SceneControls } from '@molda/sdk'
import type { LayerContext, LayerRay } from '@molda/sdk/ui'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type Pointed, type UiRig, uiRig } from '../uiRig'
import { sectionHandleTool } from '../tools/sectionHandle'
import { createLooking, HATCH_PX, hatch, type Looks, registerSectionLayer } from './section'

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
let looks: Looks
let attach: Parameters<UiRig['attach']>[0]

beforeEach(() => {
  one = uiRig()
  looks = createLooking()
  one.answers['explode.parts'] = () => ({ build: 1, parts: [{ ref: 'box/tub', bbox: { min: [-20, -20, 0], max: [20, 20, 10] } }] })
  one.answers['section.loops'] = (body) => answer((body as unknown as { plane: { at: number[] } }).plane.at[2])
  Object.assign(one.host.scene, { layers: { register: (kind: string, def: { attach: typeof attach }) => (expect(kind).toBe('part'), (attach = def.attach)) } })
  one.host.scene.tools.register('part', sectionHandleTool)
  registerSectionLayer(one.host, looks)
})

/** A renderer whose canvas is in the page, and one whose canvas is not, as a picture's. */
const ON_SCREEN = { domElement: { isConnected: true } } as unknown as THREE.WebGLRenderer
const OFF_SCREEN = { domElement: { isConnected: false } } as unknown as THREE.WebGLRenderer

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
    expect(group.children.map((child) => child.name)).toEqual(['camera'])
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

  it('draws only the outline of a part that is not a solid, and never fills an open one', async () => {
    one.answers['section.loops'] = () =>
      answer(5, [{ part: 'shell', ref: 'box/shell', loops: [square(0, 10), { points: [[0, 0], [5, 5]], closed: false, area: null }], area: null, areaExact: true, solid: false }])
    const { group } = one.attach(attach, sceneWith(PLANE).handed)
    await vi.waitFor(() => expect(named(group, 'outline')).toHaveLength(2))
    expect(named(group, 'fill')).toEqual([])
    expect(named(group, 'outline').map((line) => line.type)).toEqual(['LineLoop', 'Line'])
  })

  it('has the rule beside the parts, with a tick each 5 mm, a label each 20 mm and a handle where the plane is', async () => {
    one.answers['explode.parts'] = () => ({ build: 1, parts: [{ ref: 'box/tub', bbox: { min: [-23, -20, 0], max: [23, 20, 10] } }] })
    const { group } = one.attach(attach, sceneWith({ at: [10, 0, 0], normal: [1, 0, 0] }).handed)
    await vi.waitFor(() => expect(named(group, 'handle')).toHaveLength(1))
    expect(named(group, 'rule')).toHaveLength(1)
    expect(named(group, 'tick')).toHaveLength(9)
    expect(named(group, 'label').map((label) => label.userData.text)).toEqual(['-20', '0', '20'])
    expect(named(group, 'handle')[0].position.x).toBeCloseTo(10, 9)
    expect(named(group, 'position')).toEqual([])
  })

  it("follows a new plane of its scene's controls, and draws nothing once the cut is gone", async () => {
    const scene = sceneWith(PLANE)
    const { group } = one.attach(attach, scene.handed)
    await vi.waitFor(() => expect(named(group, 'fill')).toHaveLength(2))
    scene.change({ clip: { at: [0, 0, 2], normal: [0, 0, 1] } })
    await vi.waitFor(() => expect(named(group, 'fill').map(heights)).toEqual([[2], [2]]))
    expect(loopCalls()).toHaveLength(2)
    scene.change({ clip: null })
    expect(group.children.map((child) => child.name)).toEqual(['camera'])
  })

  it('drops the answer of a plane it has since left', async () => {
    const scene = sceneWith(PLANE)
    const { group } = one.attach(attach, scene.handed)
    scene.change({ clip: null })
    await settled()
    await settled()
    expect(group.children.map((child) => child.name)).toEqual(['camera'])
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
    // A new plane, and another change of the controls before its faces are there. The parts' box is known by now.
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

  it('says to the Section tool where the camera of a scene looks from, in the frame of the item, while it is attached', () => {
    const world = new THREE.Group()
    const scene = sceneWith(null)
    const attached = one.attach(attach, scene.handed)
    world.add(attached.group)
    // The item is turned a quarter about Z: what looks along the project's X looks along the item's -Y.
    world.rotation.z = Math.PI / 2
    world.updateMatrixWorld()
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(100, 0, 0)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const sensor = attached.group.getObjectByName('camera')!
    sensor.onBeforeRender(ON_SCREEN, {} as never, camera, {} as never, {} as never, {} as never)
    const seen = looks.of('p1 box')!
    expect(seen.position.map((n) => Math.round(n * 1000) / 1000 + 0)).toEqual([0, -1, 0])
    attached.detach()
    expect(looks.of('p1 box')).toBeNull()
    expect(scene.listening()).toBe(0)
  })

  it('never takes a scene that is not on the screen, such as the one a picture is drawn in, for the one drawn last', () => {
    const seeing = (attached: { group: THREE.Group }, from: [number, number, number], renderer: THREE.WebGLRenderer): void => {
      const camera = new THREE.PerspectiveCamera()
      camera.position.set(...from)
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld()
      attached.group.getObjectByName('camera')!.onBeforeRender(renderer, {} as never, camera, {} as never, {} as never, {} as never)
    }
    const position = () => looks.of('p1 box')?.position.map((n) => Math.round(n * 1000) / 1000 + 0)
    const picture = one.attach(attach, sceneWith(null).handed, 'print')
    // A picture drawn before any scene of the window says nothing.
    seeing(picture, [0, 0, 100], OFF_SCREEN)
    expect(looks.of('p1 box')).toBeNull()
    const shown = one.attach(attach, sceneWith(null).handed)
    seeing(shown, [100, 0, 0], ON_SCREEN)
    seeing(picture, [0, 0, 100], OFF_SCREEN)
    expect(position()).toEqual([1, 0, 0])
    expect(looks.alternate('p1 box')).toBeNull()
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

  describe("the rule's handle", () => {
    /** Parts from -23 to 23 along X, cut across X; the window's controls are what the layer's scene has. */
    async function cutAcross(at = 0, normal: [number, number, number] = [1, 0, 0]) {
      one.answers['explode.parts'] = () => ({ build: 1, parts: [{ ref: 'box/tub', bbox: { min: [-23, -20, 0], max: [23, 20, 10] } }] })
      one.controls.set({ clip: { at: [at, 1, 2], normal } })
      const attached = one.attach(attach)
      await vi.waitFor(() => expect(named(attached.group, 'rule')).toHaveLength(1))
      const handle = (): THREE.Object3D | undefined => named(attached.group, 'handle')[0]
      const taken = vi.fn()
      /** A line straight down through the point of the rule that is `along` mm along X from where the handle is now. */
      let from = [0, 0, 0]
      const down = (along: number): LayerRay => ({ origin: [from[0]! + along, from[1]!, from[2]! + 100], direction: [0, 0, -1] })
      const event = (type: Pointed['type'], ray: LayerRay, more: Partial<Pointed> = {}): void => attached.pointer({ type, ref: null, point: null, target: null, ray, ...more })
      const press = (target = handle()!): void => {
        from = handle()!.position.toArray()
        event('down', down(0), { target, capture: taken })
      }
      const move = (along: number): void => event('move', down(along))
      const clip = () => one.controls.get().clip
      return { ...attached, handle, taken, press, move, down, event, clip }
    }

    it('is the one target of the layer, where the plane is on the rule, and the pointer can hit it', async () => {
      const cut = await cutAcross(10)
      const handle = cut.handle()!
      expect([...cut.targets]).toEqual([handle])
      handle.scale.setScalar(1)
      handle.updateMatrixWorld(true)
      const { x, y, z } = handle.position
      const caster = new THREE.Raycaster(new THREE.Vector3(x, y, z + 100), new THREE.Vector3(0, 0, -1))
      expect(caster.intersectObject(handle, true).length).toBeGreaterThan(0)
      one.controls.set({ clip: null })
      expect([...cut.targets]).toEqual([])
    })

    it('is not there on a cut at an angle, which no field of the card moves: a plain mark is', async () => {
      const cut = await cutAcross(0, [1, 1, 0])
      expect(cut.handle()).toBeUndefined()
      expect([...cut.targets]).toEqual([])
      expect(named(cut.group, 'position')).toHaveLength(1)
    })

    it('is shown by a switch in the bar, with the key H and an icon of the toolkit, which is on from the start', async () => {
      expect(sectionHandleTool).toMatchObject({ id: 'handle', name: 'Section handle', type: 'switch', key: 'h', icon: 'dist/icons/handle.svg' })
      expect(one.tool('handle').get().active).toBe(false)
      const cut = await cutAcross(10)
      expect(one.tool('handle').get().active).toBe(true)
      expect(cut.handle()).toBeDefined()
    })

    it('is taken away while the switch is off, with a plain mark where the plane is, and comes back with it', async () => {
      const cut = await cutAcross(10)
      one.tool('handle').set({ active: false })
      expect(cut.handle()).toBeUndefined()
      expect([...cut.targets]).toEqual([])
      expect(named(cut.group, 'position')).toHaveLength(1)
      one.tool('handle').set({ active: true })
      expect(cut.handle()).toBeDefined()
      expect([...cut.targets]).toEqual([cut.handle()])
      expect(named(cut.group, 'position')).toEqual([])
    })

    it('stays off in the next scene of the part, once the person has switched it off', async () => {
      const first = await cutAcross(10)
      one.tool('handle').set({ active: false })
      first.detach()
      const next = one.attach(attach)
      await vi.waitFor(() => expect(named(next.group, 'rule')).toHaveLength(1))
      expect(named(next.group, 'handle')).toEqual([])
      expect(one.tool('handle').get().active).toBe(false)
    })

    it('captures a press on it alone, and each move takes the plane as far along the rule, to a tenth of a millimetre', async () => {
      const cut = await cutAcross()
      cut.event('down', cut.down(0), { target: null, capture: cut.taken })
      cut.move(5)
      expect(cut.taken).not.toHaveBeenCalled()
      expect(one.controls.changes).toEqual([])
      cut.press()
      expect(cut.taken).toHaveBeenCalledTimes(1)
      cut.move(7.34)
      expect(cut.clip()).toEqual({ at: [7.3, 1, 2], normal: [1, 0, 0] })
      expect(one.controls.changes).toEqual([{ clip: { at: [7.3, 1, 2], normal: [1, 0, 0] } }])
      // The handle goes with it, and is still the one target.
      expect(cut.handle()!.position.x).toBeCloseTo(7.3, 9)
      expect([...cut.targets]).toEqual([cut.handle()])
      cut.move(-4)
      cut.event('up', cut.down(-4))
      expect(cut.clip()!.at).toEqual([-4, 1, 2])
      cut.move(9)
      expect(cut.clip()!.at).toEqual([-4, 1, 2])
    })

    it('goes the way the pointer goes where the cut is open the other way', async () => {
      const cut = await cutAcross(0, [-1, 0, 0])
      cut.press()
      cut.move(5)
      expect(cut.clip()).toEqual({ at: [5, 1, 2], normal: [-1, 0, 0] })
    })

    it('is held within the parts', async () => {
      const cut = await cutAcross()
      cut.press()
      cut.move(80)
      expect(cut.clip()!.at).toEqual([23, 1, 2])
      cut.move(-80)
      expect(cut.clip()!.at).toEqual([-23, 1, 2])
    })

    it('changes nothing for a press that goes nowhere, even of a plane that is past the parts', async () => {
      const cut = await cutAcross(40)
      cut.press()
      cut.move(0)
      cut.event('up', cut.down(0))
      expect(one.controls.changes).toEqual([])
    })

    it('puts the plane back on a cancel, and takes no more of that drag', async () => {
      const cut = await cutAcross(3)
      cut.press()
      cut.move(8)
      cut.event('cancel', cut.down(8))
      expect(cut.clip()).toEqual({ at: [3, 1, 2], normal: [1, 0, 0] })
      cut.move(12)
      expect(cut.clip()!.at).toEqual([3, 1, 2])
    })

    it('drops a drag under which the cut is changed from elsewhere, and puts nothing over that', async () => {
      const cut = await cutAcross()
      cut.press()
      cut.move(5)
      one.controls.set({ clip: { at: [-9, 0, 0], normal: [1, 0, 0] } })
      cut.move(8)
      cut.event('cancel', cut.down(8))
      expect(cut.clip()!.at).toEqual([-9, 0, 0])
      cut.press()
      cut.move(2)
      one.controls.set({ clip: null })
      cut.move(6)
      expect(cut.clip()).toBeNull()
    })

    it('stays where it is while the view looks along the rule, which says nothing of how far along it the pointer is', async () => {
      const cut = await cutAcross()
      cut.press()
      cut.event('move', { origin: [-100, 0, 0], direction: [1, 0, 0] })
      expect(one.controls.changes).toEqual([])
      cut.move(5)
      expect(cut.clip()!.at).toEqual([5, 1, 2])
    })

    it('asks for one cut at a time: the faces of the plane it is at once the one asked for is there', async () => {
      const cut = await cutAcross()
      // The faces of this fake engine stand as high as the plane is along X, to tell one cut from another.
      one.answers['section.loops'] = (body) => answer((body as unknown as { plane: { at: number[] } }).plane.at[0]!)
      await vi.waitFor(() => expect(named(cut.group, 'fill')).toHaveLength(2))
      one.calls.length = 0
      const waiting: Array<() => void> = []
      const call = one.host.call
      Object.assign(one.host, {
        call: (op: string, body: unknown) => new Promise((resolve) => waiting.push(() => resolve(call(op, body))))
      })
      cut.press()
      cut.move(2)
      cut.move(4)
      cut.move(6)
      await settled()
      expect(waiting).toHaveLength(1)
      waiting.shift()!()
      await vi.waitFor(() => expect(waiting).toHaveLength(1))
      waiting.shift()!()
      await vi.waitFor(() => expect(named(cut.group, 'fill').map(heights)).toEqual([[6], [6]]))
      expect(loopCalls().map((body) => (body as { plane: { at: number[] } }).plane.at[0])).toEqual([2, 6])
    })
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
