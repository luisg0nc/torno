import type { LayerContext } from '@molda/sdk/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Element, mountContext, type UiRig, uiRig } from '../uiRig'
import { createExplode, type Explode } from './explode'

const box = (name: string, z: number) => ({ ref: `box/${name}`, bbox: { min: [-10, -10, z], max: [10, 10, z + 10] } })
const PARTS = { build: 1, parts: [box('tub', 0), box('lid', 10)] }
/** Half the diagonal of the two parts' box. */
const R = Math.hypot(20, 20, 20) / 2
const HALF = (R + 5) * 0.5

let one: UiRig
let el: Element
let explode: Explode
/** The layer of the scene that draws the part: the bar, and so the switch, are there only while one does. */
let layer: ReturnType<UiRig['attach']>
let rebuild: () => void
let unmount: () => void
/** The frames asked for and not yet drawn. */
let frames: Array<(now: number) => void>

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => frames.push(fn))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void (frames[id - 1] = () => {}))
  one = uiRig()
  el = new Element()
  one.answers['explode.parts'] = () => PARTS
  explode = createExplode(one.host)
  one.host.scene.tools.register('part', explode.tool)
})
afterEach(() => vi.unstubAllGlobals())

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const draw = (now: number): void => frames.splice(0).forEach((fn) => fn(now))
/** The frames of a whole move. */
const finish = (): void => {
  draw(1000)
  draw(1220)
}
const tool = () => one.tool('explode')
const attach = (scene?: LayerContext['controls']) => one.attach((on, ctx) => explode.attach(on, ctx), scene)
/** The part drawn by a scene, and its parts known. */
async function drawnPart(): Promise<void> {
  layer = attach()
  await settled()
}
/** The tool's card, as the host mounts it. */
function mountCard(): void {
  unmount = explode.tool.card!.mount(el as unknown as HTMLElement, mountContext({ on: (fn) => (rebuild = fn) }))
}
/** The switch turned, and the move over. */
async function turned(active: boolean): Promise<void> {
  tool().set({ active })
  await settled()
  finish()
}
/** A part drawn, the switch on with its parts apart, and the card. */
async function apart(): Promise<void> {
  await drawnPart()
  await turned(true)
  mountCard()
  await settled()
}
/** A build the window tells of: the scene's layer and the card both hear it. */
async function built(number = 2): Promise<void> {
  layer.built(number)
  rebuild?.()
  await settled()
}
const slide = (percent: number): void => {
  const field = el.field('Apart')!
  field.value = String(percent)
  field.fire('input')
}
const offsets = () => one.controls.get().offsets
const lift = (): number | undefined => offsets()['box/lid']?.[2]

describe('the explode switch', () => {
  it('is a switch, with the key E and an icon of the toolkit', () => {
    expect(explode.tool).toMatchObject({ id: 'explode', name: 'Explode', type: 'switch', key: 'e', icon: 'dist/icons/explode.svg' })
  })

  it('moves a group of parts as one body: the offset is of the group’s ref, which the scene applies to all under it, and its parts have none', async () => {
    // The body of a group is what the main side tells of it: its own ref and the box round its parts.
    one.answers['explode.parts'] = () => ({ build: 1, parts: [{ ref: 'box/shell/*', bbox: { min: [-10, -10, 0], max: [10, 10, 20] } }, box('key', 40)] })
    await drawnPart()
    tool().set({ active: true })
    finish()
    expect(Object.keys(offsets()).sort()).toEqual(['box/key', 'box/shell/*'])
    // From the centre, away from the middle of both bodies' box: the group down, the key up.
    expect(offsets()['box/shell/*'][2]).toBeLessThan(0)
    expect(offsets()['box/key'][2]).toBeGreaterThan(0)
    expect(offsets()['box/shell/*'][0]).toBe(0)
  })

  it('draws the parts apart over 220 ms as it is turned on, half the first time, and together as it is turned off', async () => {
    await drawnPart()
    tool().set({ active: true })
    draw(1000)
    draw(1110)
    expect(lift()).toBeCloseTo(HALF / 2, 9)
    draw(1220)
    expect(lift()).toBeCloseTo(HALF, 9)
    expect(frames).toEqual([])
    await turned(false)
    expect(offsets()).toEqual({})
    expect(tool().get().active).toBe(false)
  })

  it('is not made to jump by what the card reads while they are on the way, as it does when it comes up', async () => {
    await drawnPart()
    tool().set({ active: true })
    draw(1000)
    draw(1110)
    mountCard()
    await settled()
    expect(lift()).toBeCloseTo(HALF / 2, 9)
    draw(1220)
    expect(lift()).toBeCloseTo(HALF, 9)
    expect(tool().get().active).toBe(true)
  })

  it('ends a move under way where a new build’s boxes put the parts', async () => {
    await drawnPart()
    tool().set({ active: true })
    draw(1000)
    draw(1110)
    one.answers['explode.parts'] = () => ({ build: 2, parts: [box('tub', 0), box('lid', 30)] })
    layer.built(2)
    await settled()
    finish()
    expect(lift()).toBeCloseTo((Math.hypot(20, 20, 40) / 2 + 15) * 0.5, 9)
    expect(frames).toEqual([])
  })

  it('goes back to the amount they last were apart by', async () => {
    await apart()
    slide(80)
    await turned(false)
    await turned(true)
    expect(lift()).toBeCloseTo((R + 5) * 0.8, 9)
  })

  it('turns back when it is turned off on the way', async () => {
    await drawnPart()
    tool().set({ active: true })
    draw(0)
    draw(110)
    tool().set({ active: false })
    finish()
    expect(offsets()).toEqual({})
    expect(frames).toEqual([])
  })

  it('asks for the parts first when they are not known yet, and moves nothing once it is off again', async () => {
    layer = attach()
    tool().set({ active: true })
    tool().set({ active: false })
    await settled()
    finish()
    expect(offsets()).toEqual({})
  })

  it('has the amount, the direction and the distance in its card', async () => {
    await apart()
    expect(el.field('Apart')!.value).toBe('50')
    slide(50)
    expect(offsets()).toEqual({ 'box/tub': [0, 0, -HALF], 'box/lid': [0, 0, HALF] })
    el.button('Z')!.fire('click')
    // Along z upward from the lowest, which stays and is left out.
    expect(offsets()).toEqual({ 'box/lid': [0, 0, R] })
    el.button('×2')!.fire('click')
    expect(lift()).toBe(2 * R)
    expect(el.button('Z')!.attributes['aria-pressed']).toBe('true')
    expect(el.button('×2')!.attributes['aria-pressed']).toBe('true')
    expect(el.words()).toContain('For display only.')
  })

  it('stays on with the slider at 0, and off and on again goes back to the amount above 0', async () => {
    await apart()
    slide(30)
    slide(0)
    expect(offsets()).toEqual({})
    expect(tool().get().active).toBe(true)
    await turned(false)
    await turned(true)
    expect(lift()).toBeCloseTo((R + 5) * 0.3, 9)
  })

  it('is turned off by a cut, which puts the parts together', async () => {
    await apart()
    one.controls.set({ clip: { at: [0, 0, 5], normal: [0, 0, 1] }, offsets: {} })
    expect(tool().get().active).toBe(false)
    expect(frames).toEqual([])
    expect(offsets()).toEqual({})
  })

  it('keeps nothing apart when it is turned on while the part is cut, says why, and moves them once the cut is gone', async () => {
    await drawnPart()
    one.controls.set({ clip: { at: [0, 0, 5], normal: [0, 0, 1] } })
    await turned(true)
    mountCard()
    await settled()
    expect(offsets()).toEqual({})
    expect(tool().get().active).toBe(true)
    expect(el.words()).toContain('Take the section away to draw the parts apart')
    expect(el.field('Apart')!.disabled).toBe(true)
    expect(el.field('Apart')!.value).toBe('0')
    one.controls.set({ clip: null })
    finish()
    expect(lift()).toBeCloseTo(HALF, 9)
    expect(el.field('Apart')!.disabled).toBe(false)
  })

  it('has nothing to draw apart of one part, or of none, and moves them once there are two', async () => {
    one.answers['explode.parts'] = () => ({ build: 2, parts: [box('tub', 0)] })
    await apart()
    expect(el.words()).toContain('One part: nothing to draw apart')
    expect(one.controls.changes).toEqual([])
    one.answers['explode.parts'] = () => null
    await built()
    expect(el.words()).toContain('Nothing built yet')
    // A new part's model builds well, to nothing.
    one.answers['explode.parts'] = () => ({ build: 1, parts: [] })
    await built()
    expect(el.words()).toContain('Nothing built yet')
    one.answers['explode.parts'] = () => PARTS
    await built()
    finish()
    expect(lift()).toBeCloseTo(HALF, 9)
  })

  it('says why the parts cannot be known', async () => {
    one.answers['explode.parts'] = () => {
      throw new Error('torno is switched off')
    }
    await apart()
    expect(el.words()).toContain('torno is switched off')
    expect(offsets()).toEqual({})
  })

  it('says that parts that share a centre need an axis, and lets one be chosen', async () => {
    one.answers['explode.parts'] = () => ({ build: 2, parts: [box('tub', 0), box('pin', 0)] })
    await apart()
    expect(offsets()).toEqual({})
    expect(el.words()).toContain('These parts share a centre: choose an axis')
    expect(el.field('Apart')!.value).toBe('50')
    el.button('X')!.fire('click')
    expect(Object.keys(offsets()).sort()).toEqual(['box/pin', 'box/tub'])
  })

  it('moves the parts of a new build by its own boxes, with no card on show', async () => {
    await drawnPart()
    await turned(true)
    one.answers['explode.parts'] = () => ({ build: 2, parts: [box('tub', 0), box('lid', 30)] })
    layer.built(2)
    await settled()
    expect(lift()).toBeCloseTo((Math.hypot(20, 20, 40) / 2 + 15) * 0.5, 9)
  })

  it("is turned on by a show of the parts apart, leaves them as shown at a new build, and puts them together when it is turned off", async () => {
    await drawnPart()
    one.controls.set({ offsets: { 'box/lid': [0, 0, 3] } })
    expect(tool().get().active).toBe(true)
    mountCard()
    await settled()
    expect(el.words()).toContain('Drawn apart as Claude showed it')
    expect(el.field('Apart')!.value).toBe('0')
    await built()
    finish()
    expect(lift()).toBe(3)
    await turned(false)
    expect(offsets()).toEqual({})
  })

  it('is turned off when a show puts the parts together', async () => {
    await apart()
    one.controls.set({ offsets: {} })
    expect(tool().get().active).toBe(false)
  })

  it('is on in a scene that starts to draw a part shown apart, and off in one whose part was put together unseen', async () => {
    one.controls.set({ offsets: { 'box/lid': [0, 0, 3] } })
    await drawnPart()
    expect(tool().get().active).toBe(true)
    expect(lift()).toBe(3)
    layer.detach()
    one.controls.set({ offsets: {} })
    await drawnPart()
    expect(tool().get().active).toBe(false)
  })

  it('moves the parts apart once a cut is gone however many scenes draw the part, and one that leaves stops nothing', async () => {
    // As in Compare, or while a picture is made: two layers of one part, each told of the window's controls.
    const first = attach()
    layer = attach()
    await settled()
    one.controls.set({ clip: { at: [0, 0, 5], normal: [0, 0, 1] } })
    await turned(true)
    one.controls.set({ clip: null })
    finish()
    expect(lift()).toBeCloseTo(HALF, 9)
    expect(tool().get().active).toBe(true)
    // With one of the two gone, the other still watches.
    first.detach()
    one.controls.set({ offsets: {} })
    expect(tool().get().active).toBe(false)
    layer.detach()
    expect(one.listening()).toBe(0)
  })

  it('stops a move under way when the controls are changed elsewhere', async () => {
    await drawnPart()
    tool().set({ active: true })
    draw(0)
    one.controls.set({ offsets: {} })
    draw(220)
    expect(offsets()).toEqual({})
  })

  it('remembers how the parts were apart, and leaves nothing behind', async () => {
    await apart()
    slide(30)
    unmount()
    expect(el.children).toEqual([])
    mountCard()
    await settled()
    expect(el.field('Apart')!.value).toBe('30')
    unmount()
    layer.detach()
    expect(one.listening()).toBe(0)
  })
})
