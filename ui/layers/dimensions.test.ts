import type { BriefEntry, Verdict } from '@molda/sdk'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMeasure, type Measure } from '../measureTool'
import { type UiRig, uiRig } from '../uiRig'
import { DOT_PX, LEADER_PX, mmPerPx, registerDimensionsLayer, TICK_PX } from './dimensions'

const A = 'box/tub/F2'
const B = 'box/tub/F3'
const POINTS = [[0, 0, 0], [40, 0, 0]]

const verdict = (state: Verdict['state']): Verdict => ({ state, words: state, checkedAt: '', builds: { box: 1 } })
const entry = (id: string, state: Verdict['state'] | null, check: Partial<Record<'toolkit' | 'check', string>> = {}, params: object = { measure: 'distance', a: A, b: B, expected: 40 }): BriefEntry => ({
  id, kind: 'requirement', scope: { on: 'item', item: 'box' }, text: '', by: 'person', madeAt: '',
  check: { test: 'toolkit', toolkit: 'torno', check: 'dimension', params: params as Record<string, unknown>, ...check },
  ...(state ? { verdict: verdict(state) } : {})
})

let one: UiRig
let measure: Measure
let attach: Parameters<UiRig['attach']>[0]
let shown: unknown[]
beforeEach(() => {
  one = uiRig()
  shown = []
  one.answers['dimensions.list'] = () => ({ shown, lost: false })
  one.answers['dimensions.points'] = () => ({ build: 1, current: true, points: POINTS, value: 40, text: '40 mm' })
  measure = createMeasure(one.host)
  Object.assign(one.host.scene, { layers: { register: (kind: string, def: { attach: typeof attach }) => (expect(kind).toBe('part'), (attach = def.attach)) } })
  registerDimensionsLayer(one.host, measure)
})

const drawn = (group: THREE.Group): THREE.Object3D[] => group.children.filter((child) => child.name.startsWith('dimension:'))
const named = (of: THREE.Object3D, name: string): THREE.Object3D[] => of.children.filter((child) => child.name === name)
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const colourOf = (object: THREE.Object3D): string => ((object as THREE.Line).material as THREE.LineBasicMaterial).color.getHexString()

describe('the dimensions layer', () => {
  it('draws one line for each dimension entry of the item and each shown size, and none for another check', async () => {
    one.entries.push(entry('E1', 'passing'), entry('E2', 'passing', { toolkit: 'pino' }), entry('E3', 'passing', { check: 'fits' }))
    one.entries.push({ ...entry('E4', 'passing'), scope: { on: 'link', link: 'a-b' } })
    shown.push({ id: 's1', measure: 'distance', a: A, b: B, of: 1 })
    const layer = one.attach(attach)
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(2))
    expect(drawn(layer.group).map((child) => child.name)).toEqual(['dimension:E1', 'dimension:s1'])
    for (const child of drawn(layer.group)) {
      expect(named(child, 'line')).toHaveLength(1)
      expect(named(child, 'tick')).toHaveLength(2)
      expect(named(child, 'chip').map((chip) => chip.userData.text)).toEqual(['40 mm'])
      const line = named(child, 'line')[0] as THREE.Line
      expect([...line.geometry.getAttribute('position').array]).toEqual(POINTS.flat())
    }
    expect(one.calls.filter(([op]) => op === 'dimensions.points').map(([, body]) => body)).toEqual([
      { item: 'box', entry: 'E1', build: 1 },
      { item: 'box', shown: 's1', build: 1 }
    ])
  })

  it('draws a failing one in the colour of a failure, and gives a shown size no colour of state', async () => {
    one.entries.push(entry('E1', 'failing'), entry('E2', 'passing'))
    shown.push({ id: 's1', measure: 'distance', a: A, b: B, of: 1 })
    const layer = one.attach(attach)
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(3))
    const [failing, passing, size] = drawn(layer.group)
    expect([failing, passing, size].map((child) => child.userData.state)).toEqual(['failing', 'passing', null])
    expect(colourOf(named(failing, 'line')[0])).not.toBe(colourOf(named(passing, 'line')[0]))
    expect(colourOf(named(size, 'line')[0])).toBe(colourOf(named(passing, 'line')[0]))
  })

  it('dims a value of an earlier build, and keeps what it last drew of one that is not checked, dimmed', async () => {
    one.entries.push(entry('E1', 'passing'), entry('E2', null))
    const layer = one.attach(attach)
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(1))
    expect(drawn(layer.group)[0].userData.dimmed).toBe(false)
    one.entries[0] = entry('E1', 'unchecked')
    one.calls.length = 0
    one.briefChanged()
    await vi.waitFor(() => expect(drawn(layer.group)[0].userData.dimmed).toBe(true))
    // Nothing is measured for it: its refs may name another face in the newest build.
    expect(one.calls.filter(([op]) => op === 'dimensions.points')).toEqual([])
    expect(drawn(layer.group)[0].userData.state).toBeNull()
    one.entries[0] = entry('E1', 'passing')
    one.answers['dimensions.points'] = () => ({ build: 1, current: false, points: POINTS, value: 40, text: '40 mm' })
    one.briefChanged()
    await settled()
    expect(drawn(layer.group)[0].userData.dimmed).toBe(true)
  })

  it('draws at once, in a new scene of the item, what was last drawn: a picture is read before anything is measured', async () => {
    one.entries.push(entry('E1', 'passing'))
    shown.push({ id: 's1', measure: 'distance', a: A, b: B, of: 1 })
    const first = one.attach(attach)
    await vi.waitFor(() => expect(drawn(first.group)).toHaveLength(2))
    const second = one.attach(attach)
    expect(drawn(second.group).map((child) => child.name)).toEqual(['dimension:E1', 'dimension:s1'])
    // What has been taken away since is not drawn by the next one.
    shown.length = 0
    one.send('dimensions', { item: 'box' })
    await vi.waitFor(() => expect(drawn(first.group)).toHaveLength(1))
    expect(drawn(one.attach(attach).group).map((child) => child.name)).toEqual(['dimension:E1'])
  })

  it('draws in each scene the dimensions of the build it draws, as the two sides of Compare do', async () => {
    one.entries.push({ ...entry('E1', 'passing'), verdict: { ...verdict('passing'), builds: { box: 3 } } })
    one.answers['dimensions.points'] = (body) => {
      const build = Number(body.build)
      return { build, current: build === 3, points: [[0, 0, 0], [build, 0, 0]], value: build, text: `${build} mm` }
    }
    const older = one.attach(attach, undefined, null, 2)
    const newer = one.attach(attach, undefined, null, 3)
    const chips = (side: { group: THREE.Group }) => drawn(side.group).flatMap((child) => named(child, 'chip').map((chip) => chip.userData.text))
    await vi.waitFor(() => expect([older, newer].map(chips)).toEqual([['2 mm'], ['3 mm']]))
    expect(one.calls.filter(([op]) => op === 'dimensions.points').map(([, body]) => body)).toEqual([
      { item: 'box', entry: 'E1', build: 2 },
      { item: 'box', entry: 'E1', build: 3 }
    ])
    // The verdict is of #3: it colours nothing of #2.
    expect([older, newer].map((side) => drawn(side.group)[0].userData)).toEqual([
      { build: 2, state: null, dimmed: true },
      { build: 3, state: 'passing', dimmed: false }
    ])
    // The next scene of either starts with its own build's, not with what was drawn last.
    expect(chips(one.attach(attach, undefined, null, 2))).toEqual(['2 mm'])
    expect(chips(one.attach(attach, undefined, null, 3))).toEqual(['3 mm'])
  })

  it('starts a scene of a new build with what was drawn of an earlier one, dimmed, and one of an earlier build with nothing of a later', async () => {
    one.entries.push(entry('E1', 'passing'))
    const first = one.attach(attach, undefined, null, 2)
    await vi.waitFor(() => expect(drawn(first.group)).toHaveLength(1))
    expect(drawn(one.attach(attach, undefined, null, 1).group)).toEqual([])
    expect(drawn(one.attach(attach, undefined, null, 3).group).map((child) => [child.userData.state, child.userData.dimmed])).toEqual([[null, true]])
  })

  it('takes away what is no longer an entry or a shown size', async () => {
    one.entries.push(entry('E1', 'passing'))
    shown.push({ id: 's1', measure: 'distance', a: A, b: B, of: 1 })
    const layer = one.attach(attach)
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(2))
    shown.length = 0
    one.send('dimensions', { item: 'box' })
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(1))
    one.entries.length = 0
    one.briefChanged()
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(0))
    layer.detach()
    expect(one.listening()).toBe(0)
  })

  it('draws a radius from its centre, with a dot there, a tick on the rim and a leader off it; a diameter with two ticks', async () => {
    one.entries.push(entry('E1', 'passing', {}, { measure: 'radius', a: A, expected: 40 }), entry('E2', 'passing', {}, { measure: 'diameter', a: A, expected: 80 }))
    const layer = one.attach(attach)
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(2))
    const [radius, diameter] = drawn(layer.group)
    expect(['dot', 'tick', 'leader'].map((name) => named(radius, name).length)).toEqual([1, 1, 1])
    expect(['dot', 'tick', 'leader'].map((name) => named(diameter, name).length)).toEqual([0, 2, 1])
  })

  it("is sized in pixels: a dot of 3, a tick of 4.5 each way and a leader of 20, whatever the camera's distance", async () => {
    expect([DOT_PX, LEADER_PX, TICK_PX]).toEqual([3, 20, 4.5])
    const camera = new THREE.PerspectiveCamera(90, 1)
    camera.position.set(0, 0, 100)
    camera.updateMatrixWorld()
    // 90 degrees at 100 mm shows 200 mm in 400 pixels.
    expect(mmPerPx(camera, new THREE.Vector3(), 400)).toBeCloseTo(0.5)
    one.entries.push(entry('E1', 'passing', {}, { measure: 'radius', a: A, expected: 40 }))
    const layer = one.attach(attach)
    await vi.waitFor(() => expect(drawn(layer.group)).toHaveLength(1))
    const renderer = { getSize: (into: THREE.Vector2) => into.set(400, 400) }
    for (const object of drawn(layer.group)[0].children) {
      object.onBeforeRender(renderer as never, null as never, camera, null as never, null as never, null as never)
    }
    const dot = named(drawn(layer.group)[0], 'dot')[0]
    expect(dot.scale.x).toBeCloseTo(DOT_PX * mmPerPx(camera, dot.getWorldPosition(new THREE.Vector3()), 400))
    const tick = named(drawn(layer.group)[0], 'tick')[0]
    // Across the line, which runs along X, as this camera sees it.
    expect(Math.abs(new THREE.Vector3(1, 0, 0).applyQuaternion(tick.quaternion).x)).toBeCloseTo(0)
  })

  it('draws the size the Measure tool has measured, before it is kept', async () => {
    one.answers['dimensions.measure'] = () => ({ build: 1, current: true, points: POINTS, value: 40, text: '40 mm' })
    const layer = one.attach(attach)
    await settled()
    measure.start('box')
    const click = (ref: string) => {
      layer.pointer({ type: 'down', ref, point: [0, 0, 0] })
      layer.pointer({ type: 'up', ref, point: [0, 0, 0] })
    }
    click(A)
    click(B)
    await vi.waitFor(() => expect(drawn(layer.group).map((child) => child.name)).toEqual(['dimension:measured']))
    measure.cancel('box')
    expect(drawn(layer.group)).toEqual([])
  })

  it('takes a press and a release on one face for a click, and neither a drag nor a release elsewhere', () => {
    const layer = one.attach(attach)
    measure.start('box')
    layer.pointer({ type: 'down', ref: A, point: [0, 0, 0] })
    for (let i = 0; i < 8; i++) layer.pointer({ type: 'move', ref: A, point: [i, 0, 0] })
    layer.pointer({ type: 'up', ref: A, point: [8, 0, 0] })
    layer.pointer({ type: 'down', ref: A, point: [0, 0, 0] })
    layer.pointer({ type: 'up', ref: B, point: [1, 0, 0] })
    layer.pointer({ type: 'up', ref: B, point: [1, 0, 0] })
    expect(measure.get('box').picks).toEqual([])
    layer.pointer({ type: 'down', ref: A, point: [0, 0, 0] })
    layer.pointer({ type: 'move', ref: A, point: [0, 0, 0] })
    layer.pointer({ type: 'up', ref: A, point: [0, 0, 0] })
    expect(measure.get('box').picks).toEqual([A])
  })

  it('has the Measure tool start again when the part is built again', () => {
    const layer = one.attach(attach)
    measure.start('box')
    measure.pick('box', A)
    layer.built(7)
    expect(measure.get('box')).toMatchObject({ armed: true, picks: [], problem: 'The part was built again: click again.' })
  })
})
