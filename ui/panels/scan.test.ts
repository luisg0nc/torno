import type { ViewContext } from '@molda/sdk/ui'
import { beforeEach, describe, expect, test } from 'vitest'
import { type Align, createAlign } from '../layers/align'
import { Element, uiRig, type UiRig } from '../uiRig'
import { scanPanel } from './scan'

let rig: UiRig
let align: Align
let shown: string[]
let state: Record<string, unknown>

const ctx = { project: { id: 'p1', dir: '/p', name: 'lamp' }, item: { id: 's1', toolkit: 'torno', kind: 'scan' } } as unknown as ViewContext

beforeEach(() => {
  rig = uiRig()
  shown = []
  Object.assign(rig.host, { show: async ({ view }: { view: string }) => void shown.push(view) })
  align = createAlign(rig.host)
  state = {
    source: { path: 's1/room.ply', outside: false, state: 'same', words: null },
    imported: { unit: 'mm', up: 'z', assumed: { unit: true, up: false }, triangles: 1_200_000, reduced: { from: 3_000_000, cell: 1 } },
    importing: false,
    failed: null,
    standing: { frame: null, words: 'not placed', rough: false },
    parts: ['box', 'lid']
  }
  rig.answers['scans.state'] = () => state
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

async function mounted(panel = scanPanel(rig.host, align)) {
  const el = new Element()
  const unmount = panel.mount(el as unknown as HTMLElement, ctx)
  await settled()
  return { el, unmount, words: () => el.words().join('\n') }
}

test('says the source, how it was read with what is assumed, the triangles and where it stands', async () => {
  const { words, el } = await mounted()
  expect(words()).toContain('s1/room.ply')
  expect(words()).not.toContain('outside the project')
  expect(words()).toContain('1,200,000 triangles, reduced from 3,000,000')
  expect(words()).toContain('Not placed.')
  expect(el.field('Unit (assumed)')!.value).toBe('mm')
  expect(el.field('Up axis')!.value).toBe('z')
})

test('says of a mesh left outside the project that the project depends on it', async () => {
  state.source = { path: 'room.ply', outside: true, state: 'same', words: null }
  const { words } = await mounted()
  expect(words()).toContain('The mesh is outside the project, which depends on that file.')
})

test('says what was not beside the mesh when it was imported', async () => {
  state.imported = { ...(state.imported as object), missing: ['room.mtl', 'wood.png'] }
  const { words } = await mounted()
  expect(words()).toContain('Not beside it: room.mtl, wood.png.')
})

test('says a source that is gone or changed, in the main side’s words', async () => {
  state.source = { path: '/scans/room.ply', state: 'missing', words: 'The source is not at /scans/room.ply any more' }
  const { words, el } = await mounted()
  expect(words()).toContain('The source is not at /scans/room.ply any more')
  expect(el.button('Import again')!.disabled).toBe(true)
  state.source = { path: '/scans/room.ply', state: 'changed', words: 'The source has changed since it was imported: it is read again only on Import again' }
  rig.send('scans', { item: 's1' })
  await settled()
  expect(words()).toContain('it is read again only on Import again')
  expect(el.button('Import again')!.disabled).toBe(false)
})

test('Import again asks for an import, and the unit chosen is set', async () => {
  const { el } = await mounted()
  el.button('Import again')!.fire('click')
  const unit = el.field('Unit (assumed)')!
  unit.value = 'cm'
  unit.fire('change')
  const up = el.field('Up axis')!
  up.value = 'y'
  up.fire('change')
  await settled()
  expect(rig.calls.filter(([op]) => op !== 'scans.state')).toEqual([
    ['scans.import', { item: 's1' }],
    ['scans.set', { item: 's1', unit: 'cm' }],
    ['scans.set', { item: 's1', up: 'y' }]
  ])
})

test('says why the main side refused', async () => {
  rig.answers['scans.import'] = () => {
    throw new Error('huge.ply is 2.5 GiB: more than the 2 GiB torno reads')
  }
  const { el, words } = await mounted()
  el.button('Import again')!.fire('click')
  await settled()
  expect(words()).toContain('more than the 2 GiB torno reads')
})

test('a scan not imported has no unit to choose and nothing to place, and says why the last import failed', async () => {
  state.imported = null
  state.failed = 'cloud.ply has no triangles'
  const { el, words } = await mounted()
  expect(words()).toContain('Not imported')
  expect(words()).toContain('The last import failed: cloud.ply has no triangles')
  expect(el.field('Unit')).toBeUndefined()
  expect(el.button('Floor')!.disabled).toBe(true)
  expect(el.button('Pairs')!.disabled).toBe(true)
})

describe('placing', () => {
  test('Floor says what to click and can be given up', async () => {
    const { el, words } = await mounted()
    el.button('Floor')!.fire('click')
    expect(align.get()).toMatchObject({ item: 's1', mode: 'floor' })
    expect(words()).toContain('Click three points on the mesh’s floor, well apart: 0 of 3.')
    el.button('Cancel')!.fire('click')
    expect(align.get()).toBeNull()
  })

  test('Pairs says each step, offers the parts once the scan has its point, and fits from three', async () => {
    const { el, words } = await mounted()
    el.button('Pairs')!.fire('click')
    expect(words()).toContain('Pair 1: click a point on the mesh.')
    expect(el.button('Pick on box')).toBeUndefined()
    expect(el.button('Fit')!.disabled).toBe(true)
    align.scanClick('s1', [1, 2, 3])
    expect(words()).toContain('Now click the same spot on a part.')
    el.button('Pick on lid')!.fire('click')
    await settled()
    expect(shown).toEqual(['lid'])
  })

  test('a pick under way is there when the panel is mounted again', async () => {
    const first = await mounted()
    first.el.button('Pairs')!.fire('click')
    align.scanClick('s1', [1, 2, 3])
    first.unmount()
    expect(first.el.children).toEqual([])
    const again = await mounted()
    expect(again.words()).toContain('Now click the same spot on a part.')
    expect(rig.listening()).toBe(1)
  })
})

test('does not draw the heading the app already draws over it', async () => {
  const { el } = await mounted()
  expect(el.all().filter((one) => /^h\d$/.test(one.tag) && ['Mesh', 'Scan'].includes(one.textContent))).toEqual([])
})

test.each([
  ['scan', 'A scan of the real thing.'],
  ['model', 'A model someone drew: it may itself be off.'],
  [null, undefined]
])('says what a mesh of origin %s is', async (origin, said) => {
  state.origin = origin
  const { words } = await mounted()
  if (said) expect(words()).toContain(said)
  else expect(words()).not.toMatch(/A scan of the real thing|A model someone drew/)
})

describe('what the mesh is', () => {
  test('is chosen here, where the person made it a scan without being asked: the choice is set, with no import', async () => {
    state.origin = 'scan'
    const { el } = await mounted()
    const what = el.field('What it is')!
    expect(what.value).toBe('scan')
    what.value = 'model'
    what.fire('change')
    await settled()
    expect(rig.calls.filter(([op]) => op === 'scans.set')).toEqual([['scans.set', { item: 's1', origin: 'model' }]])
  })

  test('is not offered where scan.json cannot be read, since nothing could be told of it', async () => {
    state.origin = null
    const { el } = await mounted()
    expect(el.field('What it is')).toBeUndefined()
  })

  test('says why the main side refused', async () => {
    state.origin = 'scan'
    rig.answers['scans.set'] = () => {
      throw new Error('The mesh is gone.')
    }
    const { el, words } = await mounted()
    const what = el.field('What it is')!
    what.value = 'model'
    what.fire('change')
    await settled()
    expect(words()).toContain('The mesh is gone.')
  })
})

describe('what is not on a mesh’s panel any more', () => {
  test('it brings no mesh in, and offers no meshes kept from an old workspace: New item on the Map does the first, and the adoption’s notice and torno_scans tell of the second', async () => {
    const { el } = await mounted()
    expect(el.button('Import another mesh…')).toBeUndefined()
    expect(el.button('Import the kept meshes')).toBeUndefined()
    expect(rig.calls.map(([op]) => op).filter((op) => op !== 'scans.state')).toEqual([])
  })

  test('the module has no panel for a part', async () => {
    expect(Object.keys(await import('./scan'))).toEqual(['scanPanel'])
  })
})
