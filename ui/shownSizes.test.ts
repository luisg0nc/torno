import { beforeEach, describe, expect, it, vi } from 'vitest'
import { withShownSizes } from './shownSizes'
import { Element, mountContext, type UiRig, uiRig } from './uiRig'

const A = 'box/tub/F2'
const B = 'box/tub/F3'
const measured = { build: 12, current: true, points: [[0, 0, 0], [42, 0, 0]], value: 42.0004, text: '42 mm' }
const NONE = 'No size is shown here. Ask Claude to show one, or measure with Measure (M) on the view.'

let one: UiRig
beforeEach(() => {
  one = uiRig()
  one.answers['dimensions.list'] = () => ({ shown: [], lost: false })
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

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

  it('stand under the panel, with nothing to measure with, and say where to measure while there are none', async () => {
    await settled()
    expect(el.words()).toEqual(expect.arrayContaining(['the checks', 'Dimensions', NONE]))
    expect(el.all().filter((made) => made.tag === 'button' || made.tag === 'input' || made.tag === 'select')).toEqual([])
  })

  it('list the shown sizes, each with a button that removes it, and say when one was lost', async () => {
    one.answers['dimensions.list'] = () => ({ shown: [{ id: 's1', measure: 'distance', a: A, b: B, of: 1 }], lost: 'A shown size was on a face this build no longer has' })
    one.answers['dimensions.points'] = () => measured
    rebuild()
    await vi.waitFor(() => expect(el.words()).toContain('Distance, tub F2 to tub F3: 42 mm'))
    expect(el.words()).toContain('A shown size was on a face this build no longer has')
    expect(el.words()).not.toContain(NONE)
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
