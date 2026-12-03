import { beforeEach, describe, expect, it } from 'vitest'
import { type UiRig, uiRig } from '../uiRig'
import { createExplode } from './explode'
import { layoutAttach, layoutTool } from './layout'

let one: UiRig
let seen: ReturnType<UiRig['attach']>
/** What the main side says of the newest good build. */
let told: object | null

const FIRST = { name: 'assembly', label: 'Assembly' }
const PRINTED = { bed: [220, 220], parts: [] }
const answer = (alternates: Array<{ name: string; label: string }>, printed: object | null = null): object => ({ build: 1, first: FIRST, alternates, printed })
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const choice = () => one.tool('layout').get().choice
const names = () => one.offered('layout').options?.map(({ name }) => name)
/** A newer good build, answered as `next`, with the names the app has of its alternates. */
async function built(next: object | null, alternates: string[]): Promise<void> {
  told = next
  one.alternates.built(alternates)
  seen.built(2)
  await settled()
}

beforeEach(async () => {
  one = uiRig()
  told = answer([{ name: 'sections', label: 'Sections' }, { name: 'exploded', label: 'Exploded' }])
  one.alternates.built(['sections', 'exploded'])
  one.answers.layout = () => told
  one.host.scene.tools.register('part', createExplode(one.host).tool)
  one.host.scene.tools.register('part', layoutTool(one.host))
  seen = one.attach((layer, ctx) => layoutAttach(one.host)(layer, ctx))
  await settled()
})

describe('the layout choice', () => {
  it('is a choice with a key and an icon of the toolkit, and no options of its own', () => {
    expect(one.tools.get('layout')).toMatchObject({ id: 'layout', name: 'Layout', type: 'choice', key: 'y', icon: 'dist/icons/layout.svg' })
    expect(one.tools.get('layout')!.options).toBeUndefined()
    expect(one.tools.get('layout')!.card).toBeUndefined()
  })

  it('offers the first layout and each alternate of the build: a model with three layouts offers three', () => {
    expect(one.offered('layout')).toEqual({ shown: true, options: [{ id: 'main', name: 'Assembly' }, { id: 'sections', name: 'Sections' }, { id: 'exploded', name: 'Exploded' }] })
    expect(choice()).toBe('main')
  })

  it('is not shown for a part with one layout', async () => {
    await built(answer([]), [])
    expect(one.offered('layout').shown).toBe(false)
  })

  it('is not shown before the build is known, and for nothing built', async () => {
    const fresh = uiRig()
    fresh.host.scene.tools.register('part', layoutTool(fresh.host))
    fresh.answers.layout = () => null
    fresh.attach((layer, ctx) => layoutAttach(fresh.host)(layer, ctx))
    await settled()
    expect(fresh.offered('layout').shown).toBe(false)
  })

  it('draws the alternate that is taken, and the first layout again when that is', async () => {
    one.tool('layout').set({ choice: 'sections' })
    expect(one.alternates.shown()).toBe('sections')
    one.tool('layout').set({ choice: 'exploded' })
    expect(one.alternates.shown()).toBe('exploded')
    one.tool('layout').set({ choice: 'main' })
    expect(one.alternates.shown()).toBeNull()
  })

  it('follows the app’s own way back to the first layout, and a choice made elsewhere', async () => {
    one.tool('layout').set({ choice: 'sections' })
    one.host.scene.alternates.show('box', null)
    expect(choice()).toBe('main')
    one.host.scene.alternates.show('box', 'exploded')
    expect(choice()).toBe('exploded')
  })

  it('takes the parts of the model back together when an alternate is drawn: they are not drawn apart there', async () => {
    one.tool('explode').set({ active: true })
    one.tool('layout').set({ choice: 'sections' })
    expect(one.tool('explode').get().active).toBe(false)
  })

  it('goes back to the first layout where a newer build has no such alternate, and offers what it has', async () => {
    one.tool('layout').set({ choice: 'exploded' })
    await built(answer([{ name: 'sections', label: 'Sections' }]), ['sections'])
    expect(names()).toEqual(['Assembly', 'Sections'])
    expect(choice()).toBe('main')
    expect(one.alternates.shown()).toBeNull()
  })

  it('offers As printed in its place among the others, as the build names it', async () => {
    await built(answer([{ name: 'printables', label: 'As printed' }, { name: 'sections', label: 'Sections' }], PRINTED), ['printables', 'sections'])
    expect(names()).toEqual(['Assembly', 'As printed', 'Sections'])
    one.tool('layout').set({ choice: 'printables' })
    expect(one.alternates.shown()).toBe('printables')
  })

  it('says nothing of a print layout the part has not: no card, no words of it', async () => {
    await built(answer([]), [])
    expect(one.tools.get('layout')!.card).toBeUndefined()
    expect(JSON.stringify(one.offered('layout'))).not.toContain('print layout yet')
  })

  it('stops listening when the layer is taken away', async () => {
    const listening = one.listening()
    seen.detach()
    one.alternates.built(['sections'])
    seen.built(3)
    await settled()
    expect(one.listening()).toBeLessThanOrEqual(listening)
    expect(one.calls.filter(([op]) => op === 'layout').length).toBe(1)
  })
})
