import { NO_CONTROLS, type SceneControls, type Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, UiHost } from '@molda/sdk/ui'
import * as THREE from 'three'
import { beforeEach, describe, expect, test } from 'vitest'
import { uiRig, type UiRig } from '../uiRig'
import { type Align, createAlign, registerAlignLayers } from './align'

type Attach = Parameters<UiHost['scene']['layers']['register']>[1]['attach']

let rig: UiRig
let align: Align
let layers: Map<string, Attach>
let shown: string[]

beforeEach(() => {
  rig = uiRig()
  layers = new Map()
  shown = []
  Object.assign(rig.host.scene, { layers: { register: (kind: string, { attach }: { attach: Attach }) => void layers.set(kind, attach) } })
  Object.assign(rig.host, { show: async ({ view }: { view: string }) => void shown.push(view) })
  align = createAlign(rig.host)
  registerAlignLayers(rig.host, align)
  rig.answers['scans.floor'] = () => ({ words: 'placed by its floor' })
  rig.answers['scans.point'] = ({ ref }) => ({ part: ref.split('/').slice(0, 2).join('/') })
  rig.answers['scans.pairs'] = () => ({ words: 'placed by 3 pairs', rms: 0.1, rough: false })
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/** The layer of one item, as a scene attaches it. */
function attach(kind: 'part' | 'scan', id: string, controls: SceneControls = NO_CONTROLS as SceneControls, project = 'p1') {
  const group = new THREE.Group()
  const pointers = new Set<(e: LayerPointer) => void>()
  const layer: Layer = { group, onPointer: (fn) => (pointers.add(fn), () => void pointers.delete(fn)), targets: { add: () => {}, remove: () => {} }, redraw: () => {} }
  const context: LayerContext = {
    project: { id: project, dir: '/p', name: 'lamp' },
    item: { id, toolkit: 'torno', kind },
    controls: { get: () => controls, on: () => () => {} },
    alternate: null,
    build: null,
    onBuild: () => () => {}
  }
  const detach = layers.get(kind)!(layer, context)
  const tell = (e: Pick<LayerPointer, 'type' | 'ref' | 'point'>) => pointers.forEach((fn) => fn(e as LayerPointer))
  return {
    group,
    detach,
    pointers,
    click(point: Vec3, ref: string | null = null, moves = 0) {
      tell({ type: 'down', ref, point })
      for (let i = 0; i < moves; i++) tell({ type: 'move', ref, point })
      tell({ type: 'up', ref, point })
    }
  }
}

test('a layer is registered on a part and on a scan', () => {
  expect([...layers.keys()]).toEqual(['part', 'scan'])
})

describe('Floor', () => {
  test('takes three clicks on its scan, hands them to the main side and is done', async () => {
    const scan = attach('scan', 's1')
    align.start('p1', 's1', 'floor')
    scan.click([0, 0, 0])
    scan.click([1, 0, 0])
    expect(align.get()!.floor).toHaveLength(2)
    expect(scan.group.children).toHaveLength(2)
    scan.click([0, 1, 0])
    await settled()
    expect(rig.calls).toEqual([['scans.floor', { item: 's1', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] }]])
    expect(align.get()).toBeNull()
    expect(scan.group.children).toHaveLength(0)
  })

  test('hears no drag, no other scan, no part, and nothing of another project', () => {
    align.start('p1', 's1', 'floor')
    attach('scan', 's1').click([0, 0, 0], null, 9)
    attach('scan', 's2').click([0, 0, 0])
    attach('part', 'box').click([0, 0, 0], 'box/lid/F1')
    attach('scan', 's1', NO_CONTROLS as SceneControls, 'p2').click([0, 0, 0])
    expect(align.get()!.floor).toEqual([])
  })

  test('says why the main side refused, and starts the three again', async () => {
    rig.answers['scans.floor'] = () => {
      throw new Error('The scan was not placed: the three points are in a line.')
    }
    const scan = attach('scan', 's1')
    align.start('p1', 's1', 'floor')
    for (const x of [0, 1, 2]) scan.click([x, 0, 0])
    await settled()
    expect(align.get()).toMatchObject({ mode: 'floor', floor: [], busy: false, problem: 'The scan was not placed: the three points are in a line.' })
  })
})

describe('Pairs', () => {
  const points: Vec3[] = [[0, 0, 0], [100, 0, 0], [0, 80, 0]]

  async function pair(scan: ReturnType<typeof attach>, part: ReturnType<typeof attach>, n: number) {
    scan.click(points[n % 3])
    part.click([n, n, n], `box/lid/F${n}`)
    await settled()
  }

  test('takes a point on the scan, then one on a part, and fits what there is when asked', async () => {
    const [scan, part] = [attach('scan', 's1'), attach('part', 'box')]
    align.start('p1', 's1', 'pairs')
    part.click([9, 9, 9], 'box/lid/F1')
    await settled()
    expect(align.get()).toMatchObject({ pairs: [], problem: 'Click the point on the mesh first.' })
    scan.click([5, 5, 5])
    // Clicked again, the point on the scan is the new one.
    await pair(scan, part, 0)
    expect(align.get()!.pairs).toEqual([{ scan: [0, 0, 0], ref: 'box/lid/F0', point: [0, 0, 0], part: 'box/lid' }])
    expect(align.get()!.pending).toBeNull()
    await pair(scan, part, 1)
    await align.fit()
    expect(rig.calls.some(([op]) => op === 'scans.pairs')).toBe(false)
    await pair(scan, part, 2)
    await align.fit()
    expect(rig.calls.at(-1)).toEqual([
      'scans.pairs',
      { item: 's1', pairs: [0, 1, 2].map((n) => ({ scan: points[n], ref: `box/lid/F${n}`, point: [n, n, n] })) }
    ])
    expect(align.get()).toBeNull()
  })

  test('draws each pair on the scan and on its part', async () => {
    const [scan, part, other] = [attach('scan', 's1'), attach('part', 'box'), attach('part', 'lid')]
    align.start('p1', 's1', 'pairs')
    await pair(scan, part, 0)
    scan.click([1, 2, 3])
    expect(scan.group.children).toHaveLength(2)
    expect(part.group.children).toHaveLength(1)
    expect(part.group.children[0].position.toArray()).toEqual([0, 0, 0])
    expect(other.group.children).toHaveLength(0)
    align.cancel()
    expect([scan.group.children.length, part.group.children.length]).toEqual([0, 0])
  })

  test('fits by itself at the eighth pair, and removes the last when asked', async () => {
    rig.answers['scans.pairs'] = () => {
      throw new Error('The scan was not placed: the points are almost in a line: add one well off it.')
    }
    const [scan, part] = [attach('scan', 's1'), attach('part', 'box')]
    align.start('p1', 's1', 'pairs')
    for (let n = 0; n < 8; n++) await pair(scan, part, n)
    expect(rig.calls.filter(([op]) => op === 'scans.pairs')).toHaveLength(1)
    expect(align.get()).toMatchObject({ pairs: expect.any(Array), problem: expect.stringContaining('almost in a line') })
    expect(align.get()!.pairs).toHaveLength(8)
    align.undo()
    expect(align.get()!.pairs).toHaveLength(7)
  })

  test('goes back to the scan after a click on the part the panel went to, and not otherwise', async () => {
    const [scan, part] = [attach('scan', 's1'), attach('part', 'box')]
    align.start('p1', 's1', 'pairs')
    await pair(scan, part, 0)
    expect(shown).toEqual([])
    scan.click([1, 1, 1])
    await align.goTo('box')
    part.click([1, 1, 1], 'box/lid/F1')
    await settled()
    expect(shown).toEqual(['box', 's1'])
  })

  test('says why a part is refused, and goes back to the scan to say it', async () => {
    rig.answers['scans.point'] = () => {
      throw new Error('box is not placed')
    }
    const [scan, part] = [attach('scan', 's1'), attach('part', 'box')]
    align.start('p1', 's1', 'pairs')
    scan.click([1, 1, 1])
    await align.goTo('box')
    part.click([1, 1, 1], 'box/lid/F1')
    await settled()
    expect(align.get()).toMatchObject({ pairs: [], pending: [1, 1, 1], problem: 'box is not placed' })
    expect(shown).toEqual(['box', 's1'])
  })

  test('takes no point of a part drawn moved apart', async () => {
    const apart = attach('part', 'box', { clip: null, offsets: { 'box/lid': [0, 0, 20] }, hidden: [] })
    align.start('p1', 's1', 'pairs')
    attach('scan', 's1').click([1, 1, 1])
    apart.click([1, 1, 1], 'box/lid/F1')
    await settled()
    expect(rig.calls).toEqual([])
    expect(align.get()!.problem).toBe('The parts are drawn moved apart: clear that, then click again.')
  })
})

test('a layer that goes hears nothing more and takes its dots away', () => {
  const scan = attach('scan', 's1')
  align.start('p1', 's1', 'floor')
  scan.click([0, 0, 0])
  scan.detach()
  expect(scan.group.children).toHaveLength(0)
  expect(scan.pointers.size).toBe(0)
})
