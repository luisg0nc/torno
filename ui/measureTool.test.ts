import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMeasure, type Measure, measureTool, requirementOf, withShownSizes } from './measureTool'
import { Element, mountContext, type UiRig, uiRig } from './uiRig'

const A = 'box/tub/F2'
const B = 'box/tub/F3'
const measured = { build: 12, current: true, points: [[0, 0, 0], [42, 0, 0]], value: 42.0004, text: '42 mm' }

let one: UiRig
let measure: Measure
beforeEach(() => {
  one = uiRig()
  one.answers['dimensions.measure'] = () => measured
  one.answers['dimensions.list'] = () => ({ shown: [], lost: false })
  measure = createMeasure(one.host)
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Two faces clicked, and the value back. */
async function measuredOnce(): Promise<void> {
  measure.start('box')
  measure.pick('box', A)
  measure.pick('box', B)
  await settled()
}

describe('what "Keep as a requirement" makes of its two fields', () => {
  const of = (target: string, tolerance: string, kind = 'distance' as const) => requirementOf({ measure: kind, a: A, b: B }, measured, target, tolerance)

  it('is nothing with neither, nor with one that is not a number it can hold to', () => {
    expect(of('', '')).toBeNull()
    expect(of('  ', ' ')).toBeNull()
    expect(of('forty', '')).toBeNull()
    expect(of('40', '0')).toBeNull()
    expect(of('', '-0.1')).toBeNull()
    expect(of('', 'Infinity')).toBeNull()
  })

  it('takes the value measured now as the target for a tolerance alone, and says so, with the build', () => {
    expect(of('', '0.1')).toEqual({
      params: { measure: 'distance', a: A, b: B, expected: 42, tolerance: 0.1 },
      text: 'Distance of tub: 42.00 mm, within 0.10, as measured in #12'
    })
    expect(of('', '0.0001')!.params.expected).toBe(42.0004)
    expect(of('', '0.0001')!.text).toBe('Distance of tub: 42.0004 mm, within 0.0001, as measured in #12')
  })

  it('keeps a target as it was typed, with the tolerance or with none', () => {
    expect(of('40', '')).toEqual({ params: { measure: 'distance', a: A, b: B, expected: 40 }, text: 'Distance of tub: 40 mm' })
    expect(of(' 40.5 ', '0.25')).toEqual({ params: { measure: 'distance', a: A, b: B, expected: 40.5, tolerance: 0.25 }, text: 'Distance of tub: 40.5 mm, within 0.25' })
    // A comma is the decimal mark of many a keyboard.
    expect(of('40,5', '')!.params.expected).toBe(40.5)
  })

  it('names both parts of a size between two, and writes each kind with its sign', () => {
    expect(requirementOf({ measure: 'distance', a: A, b: 'box/lid/F1' }, measured, '40', '')!.text).toBe('Distance from tub to lid: 40 mm')
    expect(requirementOf({ measure: 'angle', a: A, b: B }, measured, '45', '0.5')!.text).toBe('Angle of tub: 45°, within 0.50')
    expect(requirementOf({ measure: 'radius', a: A }, measured, '4', '')!.text).toBe('Radius of tub: R 4 mm')
    expect(requirementOf({ measure: 'diameter', a: A }, measured, '8', '')!.text).toBe('Diameter of tub: ⌀ 8 mm')
    expect(requirementOf({ measure: 'thickness', a: A }, measured, '2', '')!.text).toBe('Wall thickness of tub: 2 mm')
  })
})

describe('the Measure tool', () => {
  it('takes two faces for a distance, and then asks torno for the value', async () => {
    measure.start('box')
    expect(measure.get('box')).toMatchObject({ armed: true, measure: 'distance', picks: [] })
    measure.pick('box', A)
    expect(one.calls).toEqual([])
    measure.pick('box', B)
    await settled()
    expect(one.calls).toEqual([['dimensions.measure', { item: 'box', measure: 'distance', a: A, b: B }]])
    expect(measure.get('box').result).toEqual(measured)
  })

  it('takes no face twice: there is no size from a face to itself', async () => {
    measure.start('box')
    measure.pick('box', A)
    measure.pick('box', A)
    await settled()
    expect(measure.get('box').picks).toEqual([A])
    expect(one.calls).toEqual([])
  })

  it('takes one face for a radius', async () => {
    measure.start('box')
    measure.setMeasure('box', 'radius')
    measure.pick('box', A)
    await settled()
    expect(one.calls).toEqual([['dimensions.measure', { item: 'box', measure: 'radius', a: A }]])
  })

  it('takes faces alone, and nothing before it is started or after two', async () => {
    measure.pick('box', A)
    expect(measure.get('box').picks).toEqual([])
    measure.start('box')
    for (const ref of ['box/tub', 'box/tub/E1', null, 'lid/tub/F1']) measure.pick('box', ref)
    expect(measure.get('box').picks).toEqual([])
    await measuredOnce()
    measure.pick('box', 'box/tub/F9')
    expect(measure.get('box').picks).toEqual([A, B])
  })

  it('says why a size could not be measured, and takes the next two', async () => {
    one.answers['dimensions.measure'] = () => {
      throw new Error('radius is measured of a cylinder')
    }
    await measuredOnce()
    expect(measure.get('box')).toMatchObject({ problem: 'radius is measured of a cylinder', picks: [], result: null, armed: true })
  })

  it('"Show it" keeps a shown size of the build it was measured on, and adds nothing to the brief', async () => {
    one.answers['dimensions.show'] = () => ({ id: 's1' })
    await measuredOnce()
    await measure.show('box')
    expect(one.calls.at(-1)).toEqual(['dimensions.show', { item: 'box', measure: 'distance', a: A, b: B, of: 12 }])
    expect(one.added).toEqual([])
    expect(measure.get('box')).toMatchObject({ armed: false, result: null })
  })

  it('"Keep as a requirement" adds an entry with the check dimension', async () => {
    await measuredOnce()
    await measure.keep('box', '', '0.1')
    expect(one.added).toEqual([
      {
        item: 'box', kind: 'requirement', text: 'Distance of tub: 42.00 mm, within 0.10, as measured in #12',
        check: { check: 'dimension', params: { measure: 'distance', a: A, b: B, expected: 42, tolerance: 0.1 } }
      }
    ])
    expect(one.calls.map(([op]) => op)).toEqual(['dimensions.measure'])
    expect(measure.get('box').armed).toBe(false)
  })

  it('keeps nothing with neither field', async () => {
    await measuredOnce()
    await measure.keep('box', '', '')
    expect(one.added).toEqual([])
  })

  it('starts again when the part is built again: the faces clicked are of the build before', async () => {
    await measuredOnce()
    measure.rebuilt('box', 13)
    expect(measure.get('box')).toMatchObject({ armed: true, picks: [], result: null, problem: 'The part was built again: click again.' })
  })

  it('lets go of a value that comes back after it was cancelled', async () => {
    measure.start('box')
    measure.pick('box', A)
    measure.pick('box', B)
    measure.cancel('box')
    await settled()
    expect(measure.get('box')).toMatchObject({ armed: false, result: null })
  })
})

describe('the Measure tool in the bar', () => {
  let el: Element
  let unmount: () => void
  beforeEach(() => {
    one.host.scene.tools.register('part', measureTool(one.host, measure))
  })

  /** The tool taken up, and its card as the host mounts it. */
  function held(): void {
    one.tool('measure').set({ active: true })
    el = new Element()
    unmount = one.tools.get('measure')!.card!.mount(el as unknown as HTMLElement, mountContext())
  }

  it('is a hold, with the key M and an icon of the toolkit', () => {
    expect(one.tools.get('measure')).toMatchObject({ name: 'Measure', type: 'hold', key: 'm', icon: 'dist/icons/measure.svg' })
  })

  it('measures from when it is taken up until it is let go', () => {
    expect(measure.get('box').armed).toBe(false)
    one.tool('measure').set({ active: true })
    expect(measure.get('box').armed).toBe(true)
    measure.pick('box', A)
    one.tool('measure').set({ active: false })
    expect(measure.get('box')).toMatchObject({ armed: false, picks: [] })
  })

  it('has its kind and what to click next in its card, and no button of its own to let go: the card lies over the part', () => {
    held()
    expect(el.words()).toContain('Click a face on the part.')
    // Nothing is kept before there is a value: the card stays small over the part, which is clicked beside it.
    expect(el.button('Show it')).toBeUndefined()
    expect(el.field('Tolerance')).toBeUndefined()
    measure.pick('box', A)
    expect(el.words()).toContain('Click the second face.')
    const kind = el.field('Measure')!
    kind.value = 'radius'
    kind.fire('change')
    expect(measure.get('box')).toMatchObject({ armed: true, measure: 'radius', picks: [] })
    expect(el.all().filter((made) => made.tag === 'button')).toEqual([])
  })

  it('keeps what it has while its card is not shown: the host decides which cards are', () => {
    held()
    measure.pick('box', A)
    unmount()
    expect(measure.get('box')).toMatchObject({ armed: true, picks: [A] })
    expect(el.children).toEqual([])
    expect(one.listening()).toBe(0)
  })

  it('"Keep as a requirement" is disabled until a field is filled', async () => {
    held()
    await measuredOnce()
    expect(el.words()).toContain('42 mm')
    const keep = el.button('Keep as a requirement')!
    expect(keep.disabled).toBe(true)
    const tolerance = el.field('Tolerance')!
    tolerance.value = '0.1'
    tolerance.fire('input')
    expect(keep.disabled).toBe(false)
    keep.fire('click')
    await settled()
    expect(one.added).toHaveLength(1)
    expect((one.added[0] as { check: { params: { expected: number } } }).check.params.expected).toBe(42)
    // Kept, the tool is put down.
    expect(one.tool('measure').get().active).toBe(false)
  })

  it('says why a requirement was not kept', async () => {
    one.host.brief.add = async () => {
      throw new Error('torno is switched off')
    }
    held()
    await measuredOnce()
    el.field('Target')!.value = '40'
    el.field('Target')!.fire('input')
    el.button('Keep as a requirement')!.fire('click')
    await settled()
    expect(el.words()).toContain('torno is switched off')
    expect(el.field('Target')!.value).toBe('40')
  })

  it('"Show it" calls torno and not the brief', async () => {
    one.answers['dimensions.show'] = () => ({ id: 's1' })
    held()
    await measuredOnce()
    el.button('Show it')!.fire('click')
    await settled()
    expect(one.calls.map(([op]) => op)).toContain('dimensions.show')
    expect(one.added).toEqual([])
    expect(one.tool('measure').get().active).toBe(false)
  })
})

describe('the shown sizes in the Checks panel', () => {
  let el: Element
  let rebuild: () => void
  let unmounted: boolean
  let unmount: () => void
  beforeEach(() => {
    el = new Element()
    unmounted = false
    const panel = {
      mount(into: HTMLElement) {
        const words = (into as unknown as Element).ownerDocument.createElement('p')
        words.textContent = 'the checks'
        ;(into as unknown as Element).append(words)
        return () => void (unmounted = true)
      }
    }
    unmount = withShownSizes(one.host, panel).mount(el as unknown as HTMLElement, mountContext({ on: (fn) => (rebuild = fn) }))
  })

  it('stand under the panel, with no Measure tool of their own, and say where one is while there are none', async () => {
    await settled()
    expect(el.words()).toEqual(expect.arrayContaining(['the checks', 'Dimensions', 'No size is shown. The Measure tool, beside the view, measures one.']))
    expect(el.button('Measure')).toBeUndefined()
    expect(el.field('Measure')).toBeUndefined()
  })

  it('list the shown sizes, each with a button that removes it, and say when one was lost', async () => {
    one.answers['dimensions.list'] = () => ({ shown: [{ id: 's1', measure: 'distance', a: A, b: B, of: 1 }], lost: 'A shown size was on a face this build no longer has' })
    one.answers['dimensions.points'] = () => measured
    rebuild()
    await vi.waitFor(() => expect(el.words()).toContain('Distance, tub F2 to tub F3: 42 mm'))
    expect(el.words()).toContain('A shown size was on a face this build no longer has')
    expect(el.words()).not.toContain('No size is shown. The Measure tool, beside the view, measures one.')
    el.button('Remove')!.fire('click')
    expect(one.calls.at(-1)).toEqual(['dimensions.hide', { item: 'box', shown: 's1' }])
  })

  it('asks for the list again when torno says it changed, and takes everything away when it is closed', async () => {
    await settled()
    one.calls.length = 0
    one.send('dimensions', { item: 'box' })
    one.send('dimensions', { item: 'lid' })
    await settled()
    expect(one.calls).toEqual([['dimensions.list', { item: 'box' }]])
    unmount()
    expect([el.children, unmounted, one.listening()]).toEqual([[], true, 0])
  })
})
