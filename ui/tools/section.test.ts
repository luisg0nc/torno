import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createLooking, type Looks } from '../layers/section'
import { Element, mountContext, type UiRig, uiRig } from '../uiRig'
import { sectionTool } from './section'

const PARTS = { build: 1, parts: [{ ref: 'box/tub', bbox: { min: [-20, -15, 0], max: [20.011, 15, 10] } }] }

let one: UiRig
let looks: Looks
let el: Element
let rebuild: () => void
let unmount: () => void

beforeEach(() => {
  one = uiRig()
  looks = createLooking()
  el = new Element()
  one.answers['explode.parts'] = () => PARTS
  one.host.scene.tools.register('part', sectionTool(one.host, looks))
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const click = async (name: string): Promise<void> => {
  await settled()
  el.button(name)!.fire('click')
}
const tool = () => one.tools.get('section')!
/** The tool's card, as the host mounts it. */
function mount(): void {
  unmount = tool().card!.mount(el as unknown as HTMLElement, mountContext({ on: (fn) => (rebuild = fn) }))
}
/** The tool taken up, with its card, once what that asks for is there. */
async function held(): Promise<void> {
  one.tool('section').set({ active: true })
  mount()
  await settled()
}

describe('the section tool', () => {
  it('is a hold, with the key S and an icon of the toolkit', () => {
    expect(tool()).toMatchObject({ id: 'section', name: 'Section', type: 'hold', key: 's', icon: 'dist/icons/section.svg' })
  })

  it('cuts as it is taken up: through the middle of the parts, across the axis most along the camera, with the parts put together', async () => {
    one.controls.set({ offsets: { 'box/tub': [0, 0, 5] } })
    looks.seen({}, 'p1 box', { position: [10, -200, 40], target: [0, 0, 0] })
    await held()
    expect(one.controls.changes).toEqual([{ clip: { at: [0.01, 0, 5], normal: [0, -1, 0] }, offsets: {} }])
    expect(el.field('y, mm')!.value).toBe('0')
    expect(el.button('Cut')).toBeUndefined()
  })

  it('goes by where the scene first looks from while no layer has seen a camera', async () => {
    await held()
    expect(one.controls.get().clip).toEqual({ at: [0.01, 0, 5], normal: [0, -1, 0] })
  })

  it('leaves a cut there is as it is when it is taken up, and leaves the cut when it is let go', async () => {
    const shown = { at: [3, 0, 0] as [number, number, number], normal: [1, 0, 0] as [number, number, number] }
    one.controls.set({ clip: shown })
    await held()
    expect(one.controls.changes).toEqual([])
    one.tool('section').set({ active: false })
    await settled()
    expect(one.controls.get().clip).toEqual(shown)
  })

  it('cuts nothing when it is let go before the parts are known', async () => {
    one.tool('section').set({ active: true })
    one.tool('section').set({ active: false })
    await settled()
    expect(one.controls.changes).toEqual([])
  })

  it('cuts across another axis anew, from X, Y and Z', async () => {
    looks.seen({}, 'p1 box', { position: [300, -200, -400], target: [0, 0, 0] })
    await held()
    await click('X')
    expect(one.controls.get().clip).toEqual({ at: [0.01, 0, 5], normal: [1, 0, 0] })
    expect(el.button('X')!.attributes['aria-pressed']).toBe('true')
    expect(el.button('Z')!.attributes['aria-pressed']).toBe('false')
  })

  it('flips which side is cut away, where the plane is, on a cut across an axis or at an angle, and back', async () => {
    await held()
    await click('Flip')
    expect(one.controls.get().clip).toEqual({ at: [0.01, 0, 5], normal: [0, 1, 0] })
    expect(el.field('y, mm')!.value).toBe('0')
    await click('Flip')
    expect(one.controls.get().clip).toEqual({ at: [0.01, 0, 5], normal: [0, -1, 0] })
    one.controls.set({ clip: { at: [1, 2, 3], normal: [1, 1, 0] } })
    await click('Flip')
    expect(one.controls.get().clip).toEqual({ at: [1, 2, 3], normal: [-1, -1, 0] })
  })

  it('moves the plane to the coordinate typed, with a comma or a point, held within the parts', async () => {
    await held()
    await click('X')
    const type = (words: string): void => {
      const field = el.field('x, mm')!
      field.value = words
      field.fire('change')
    }
    type('7,5')
    expect(one.controls.get().clip!.at[0]).toBe(7.5)
    type('900')
    expect(one.controls.get().clip!.at[0]).toBe(20.011)
    type('some')
    expect(one.controls.get().clip!.at[0]).toBe(20.011)
    expect(el.field('x, mm')!.value).toBe('20.011')
  })

  it('nudges the coordinate with the arrow keys, 1 mm, or 10 with Shift, up and down, held within the parts', async () => {
    await held()
    await click('X')
    const press = (key: string, extra: object = {}) => {
      const preventDefault = vi.fn()
      el.field('x, mm')!.fire('keydown', { key, preventDefault, ...extra })
      return preventDefault
    }
    const at = (): number => one.controls.get().clip!.at[0]
    expect(press('ArrowUp')).toHaveBeenCalled()
    expect(at()).toBe(1.01)
    expect(el.field('x, mm')!.value).toBe('1.01')
    press('ArrowDown')
    press('ArrowDown')
    expect(at()).toBe(-0.99)
    press('ArrowUp', { shiftKey: true })
    expect(at()).toBe(9.01)
    press('ArrowUp', { shiftKey: true })
    press('ArrowUp', { shiftKey: true })
    expect(at()).toBe(20.011)
    // Other keys, and the arrows with another modifier, are the field's.
    expect(press('ArrowLeft')).not.toHaveBeenCalled()
    expect(press('ArrowDown', { ctrlKey: true })).not.toHaveBeenCalled()
    expect(at()).toBe(20.011)
  })

  it('clears it with Off, leaves the rest of the controls, stays held, and cuts again with Cut', async () => {
    one.controls.set({ hidden: ['box/tub'] })
    await held()
    await click('Off')
    expect(one.controls.get()).toEqual({ clip: null, offsets: {}, hidden: ['box/tub'] })
    expect(one.tool('section').get().active).toBe(true)
    expect(el.button('Off')).toBeUndefined()
    await click('Cut')
    expect(one.controls.get().clip).not.toBeNull()
  })

  it('follows a cut made elsewhere: its coordinate across an axis, or that it is at an angle', async () => {
    mount()
    await settled()
    one.controls.set({ clip: { at: [0, 3, 0], normal: [0, 1, 0] } })
    expect(el.field('y, mm')!.value).toBe('3')
    one.controls.set({ clip: { at: [0, 0, 0], normal: [1, 1, 0] } })
    expect(el.field('y, mm')).toBeUndefined()
    expect(el.words()).toContain('Cut at an angle')
  })

  it('says there is nothing to cut before a build, and cuts once there is one', async () => {
    mount()
    await settled()
    one.answers['explode.parts'] = () => null
    rebuild()
    await settled()
    expect(el.button('Cut')!.disabled).toBe(true)
    expect(el.words()).toContain('Nothing built yet')
    one.answers['explode.parts'] = () => PARTS
    rebuild()
    await settled()
    expect(el.button('Cut')!.disabled).toBe(false)
  })

  it('stops listening and leaves nothing behind', async () => {
    mount()
    await settled()
    unmount()
    await vi.waitFor(() => expect(el.children).toEqual([]))
    expect(one.listening()).toBe(0)
  })
})
