// A part cut open or drawn apart, on the stand-in engine: what the window asks, and the agent's two tools. The stand-in's
// part is a cube from -10 to 10, and the word `moved` gives it a second part, `lid`, beside it.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Frame, ItemInfo, ProjectRef, ToolDef, ToolReply } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type Rig, rig } from './testHost'
import { registerView } from './view'

const BOX = { min: [-10, -10, -10], max: [10, 10, 10] }
const LID = { min: [20, -10, -10], max: [40, 10, 10] }
const ORIGIN: Frame = { position: [0, 0, 0], rotation: [0, 0, 0] }
const PNG = { data: new Uint8Array([1, 2, 3]), mimeType: 'image/png' as const, width: 1280, height: 800 }

let one: Rig
let tools: ToolDef[]
/** What was done to the window, in order: what was sent to the UI, and each look and show. */
let done: Array<[string, unknown]>
let frames: Record<string, Frame | null>
let running: boolean
/** Whether an import of the scan runs. */
let importing: boolean
let ui: (op: string, body: unknown) => Promise<unknown>

beforeEach(() => {
  one = rig()
  tools = []
  // This test's own list, held by its host: torno tells the window of a build a moment after it, which may be once the
  // test that built is over, and what an earlier test's host sends then is no part of this one's.
  const mine: typeof done = []
  done = mine
  frames = { box: ORIGIN }
  running = false
  importing = false
  const handlers = new Map<string, (body: unknown, ctx: { project: ProjectRef | null }) => unknown>()
  Object.assign(one.host, {
    ui: {
      handle: (op: string, fn: (body: unknown, ctx: { project: ProjectRef | null }) => unknown) => void handlers.set(op, fn),
      send: (event: string, body: unknown) => void mine.push([`send ${event}`, body])
    },
    tools: { register: (def: ToolDef) => void tools.push(def) },
    jobs: { state: () => (importing ? {} : null) },
    scene: {
      look: async (_project: ProjectRef, spec: unknown) => (mine.push(['look', spec]), PNG),
      // As the app has it: a show is made from inside a running call of one of the toolkit's tools alone.
      show: async (_project: ProjectRef, spec: unknown) => {
        if (!running) throw new Error('scene.show is for a tool call of the session: torno has none running.')
        mine.push(['show', spec])
      }
    }
  })
  Object.assign(one.host.items, { frame: (_project: ProjectRef, id: string) => frames[id] ?? null })
  registerView(one.ctx)
  ui = async (op, body) => handlers.get(op)!(body, { project: one.project })
})
afterEach(() => one.close())

async function tool(name: 'view' | 'section', args: object): Promise<ToolReply> {
  running = true
  try {
    return await tools.find((def) => def.name === name)!.run(args as never, { project: one.project, signal: new AbortController().signal })
  } finally {
    running = false
  }
}
const asked = (name: string): unknown[] => one.asked.filter((entry) => entry.name === name).map((entry) => entry.args)
const seen = (what: string): unknown[] => done.filter(([name]) => name === what).map(([, body]) => body)
const PLANE = { at: [3, 0, 0], normal: [1, 0, 0] }

describe('what the window asks', () => {
  test("explode.parts answers the newest good build's parts by ref, each with its box", async () => {
    await expect(ui('explode.parts', { item: 'box' })).resolves.toBeNull()
    await one.build('moved')
    await expect(ui('explode.parts', { item: 'box' })).resolves.toEqual({ build: 1, parts: [{ ref: 'box/lid', bbox: LID }, { ref: 'box/placeholder', bbox: BOX }] })
  })

  test("explode.parts answers a group of parts as one body, by the group's ref, with the box round its parts", async () => {
    await one.build('grouped')
    // The cube and the lid are in the group shell, whose body stands where its first part does; the key is in none.
    await expect(ui('explode.parts', { item: 'box' })).resolves.toEqual({
      build: 1,
      parts: [
        { ref: 'box/shell/*', bbox: { min: [-10, -10, -10], max: [40, 10, 10] } },
        { ref: 'box/key', bbox: { min: [60, -10, -10], max: [80, 10, 10] } }
      ]
    })
  })

  test('an explode of a model with groups moves a group as one body: the group has an offset and its parts none', async () => {
    await one.build('grouped')
    await tool('view', { view: 'box', explode: { amount: 1, axis: 'x' } })
    const [{ controls }] = seen('look') as Array<{ controls: { box: { offsets: Record<string, number[]> } } }>
    expect(Object.keys(controls.box.offsets).sort()).toEqual(['box/key', 'box/shell/*'])
    expect(controls.box.offsets['box/shell/*'][0]).toBeLessThan(0)
    expect(controls.box.offsets['box/key'][0]).toBeGreaterThan(0)
  })

  test("section.loops answers the engine's loops with the plane's own axes, of each part of the build", async () => {
    await one.build('moved')
    const answer = await ui('section.loops', { item: 'box', plane: PLANE })
    expect(asked('section')).toEqual([{ layout: 'assembly', plane: { origin: [3, 0, 0], normal: [1, 0, 0] }, parts: ['lid', 'placeholder'] }])
    const loop = { points: [[10, 10], [-10, 10], [-10, -10], [10, -10]], closed: true, area: 400 }
    const part = (name: string) => ({ part: name, ref: `box/${name}`, loops: [loop], area: 400, areaExact: true, solid: true })
    expect(answer).toEqual({ build: 1, plane: { origin: [3, 0, 0], normal: [1, 0, 0], x: [1, 0, 0], y: [0, 1, 0] }, parts: [part('lid'), part('placeholder')] })
  })

  test('section.loops of an earlier build is cut from the solids it kept, once the sources are others', async () => {
    await one.build('fine')
    await one.build('moved')
    one.asked.length = 0
    await expect(ui('section.loops', { item: 'box', plane: PLANE, build: 1 })).resolves.toMatchObject({ build: 1, parts: [{ ref: 'box/placeholder' }] })
    expect(asked('section')).toEqual([{ layout: 'assembly', plane: { origin: [3, 0, 0], normal: [1, 0, 0] }, parts: ['placeholder'], solidsIn: join(one.outOf(1), 'solids') }])
    // The newest is asked of the engine that holds it, as ever.
    await expect(ui('section.loops', { item: 'box', plane: PLANE, build: 2 })).resolves.toMatchObject({ build: 2, parts: [{ ref: 'box/lid' }, { ref: 'box/placeholder' }] })
    expect(asked('section')[1]).not.toHaveProperty('solidsIn')
    expect(one.holds()).toBe(0)
  })

  test('section.loops of a build with no solids kept, or whose folder has gone, says why, and is never of the newest', async () => {
    await one.build('# stand-in: fine\n# stand-in-nosolids')
    await one.build('moved')
    await expect(ui('section.loops', { item: 'box', plane: PLANE, build: 1 })).rejects.toThrow('box changed since its build #1')
    await expect(ui('section.loops', { item: 'box', plane: PLANE, build: 9 })).rejects.toThrow("box's build #9 is no longer kept")
  })

  test("layout answers the newest good build's print layout: its bed, and each piece's box where it lies", async () => {
    await expect(ui('layout', { item: 'box' })).resolves.toBeNull()
    one.file('making.json', JSON.stringify({ format: 1, process: 'other', bed: [220, 220] }))
    await one.build('plated')
    await expect(ui('layout', { item: 'box' })).resolves.toEqual({
      build: 1,
      first: { name: 'assembly', label: 'Assembly' },
      alternates: [{ name: 'printables', label: 'As printed' }],
      printed: { bed: [220, 220], parts: [{ ref: 'box/placeholder', bbox: { min: [-10, -10, 0], max: [10, 10, 20] } }] }
    })
    await one.build('fine')
    await expect(ui('layout', { item: 'box' })).resolves.toEqual({ build: 2, first: { name: 'assembly', label: 'Assembly' }, alternates: [], printed: null })
  })

  test("layout names the first layout and each alternate the newest good build answered, in order", async () => {
    await one.build('# stand-in: plated\n# stand-in-layouts: cut-away, exploded')
    const told = (await ui('layout', { item: 'box' })) as { first: unknown; alternates: unknown }
    expect(told.first).toEqual({ name: 'assembly', label: 'Assembly' })
    expect(told.alternates).toEqual([
      { name: 'printables', label: 'As printed' },
      { name: 'cut-away', label: 'Cut away' },
      { name: 'exploded', label: 'Exploded' }
    ])
  })

  test('refuses what is no torno part, and a plane that is none', async () => {
    await one.build()
    await expect(ui('section.loops', { item: 'lamp', plane: PLANE })).rejects.toThrow('lamp is not a torno part')
    await expect(ui('section.loops', { item: 'box', plane: { at: [0, 0, 0], normal: [0, 0, 0] } })).rejects.toThrow()
  })

  test('tells the window once a build is recorded, so that its cut is asked for again', async () => {
    await one.build()
    await vi.waitFor(() => expect(seen('send section')).toEqual([{ project: 'p1', item: 'box' }]))
  })
})

describe('torno_view', () => {
  beforeEach(async () => {
    await one.build('moved')
  })

  test('is the tool view, beside section', () => {
    expect(tools.map((def) => def.name)).toEqual(['view', 'section'])
  })

  test('refuses a section and an explode together, and asks nothing', async () => {
    await expect(tool('view', { view: 'box', section: { axis: 'x', at: 3 }, explode: 0.5 })).resolves.toEqual({
      text: 'A part cut and drawn apart reads wrong: ask for one',
      refused: true
    })
    expect(done.filter(([name]) => name === 'look' || name === 'show')).toEqual([])
  })

  test("a section is pictured with its clip in the item's frame, and the window has its cut faces first", async () => {
    frames.box = { position: [100, 0, 0], rotation: [0, 0, 90] }
    const reply = await tool('view', { view: 'box', section: { axis: 'x', at: 3 } })
    expect(seen('look')).toEqual([{ view: 'box', controls: { box: { clip: PLANE } } }])
    expect(reply).toEqual({ text: 'box: cut at x = 3 mm, the +X side removed.', images: [{ data: PNG.data, mimeType: 'image/png' }] })
    const order = done.map(([name]) => name).filter((name) => name !== 'send section')
    expect(order).toEqual(['send section.loops', 'look'])
    expect(seen('send section.loops')).toEqual([{ project: 'p1', item: 'box', plane: PLANE, answer: expect.objectContaining({ build: 1 }) }])
    expect(seen('show')).toEqual([])
  })

  test('takes item for the part, with a ref as a name in it, and a view left out is the part', async () => {
    await tool('view', { item: 'box', section: { axis: 'x', at: 3 } })
    expect(seen('look')).toEqual([{ view: 'box', controls: { box: { clip: PLANE } } }])
    await tool('view', { item: 'box', view: 'assembly', ref: 'lid', section: PLANE })
    expect(seen('look').at(-1)).toEqual({ view: 'assembly', ref: 'box/lid', controls: { box: { clip: PLANE } } })
    await tool('view', { item: 'box', view: 'assembly', ref: 'box/lid' })
    expect(seen('look').at(-1)).toEqual({ view: 'assembly', ref: 'box/lid' })
    expect((await tool('view', { section: PLANE })).refused).toBe(true)
  })

  test('takes a plane of its own too, and a ref', async () => {
    const plane = { at: [0, 0, 1], normal: [0, 1, 1] }
    await tool('view', { view: 'assembly', ref: 'box/lid', section: plane })
    expect(seen('look')).toEqual([{ view: 'assembly', ref: 'box/lid', controls: { box: { clip: plane } } }])
  })

  test('says so when the cut faces cannot be had, and pictures all the same', async () => {
    const reply = await tool('view', { view: 'box', section: { at: [0, 0, 0], normal: [0, 0, 0] } })
    expect(reply.refused).toBe(true)
    await one.build('fine')
    one.file('box.py', '# changed since\n')
    await one.reopen()
    const other = await tool('view', { view: 'box', section: { axis: 'z', at: 0 } })
    expect(other.text).toMatch(/The cut faces are not drawn: box changed since its build #2/)
    expect(other.images).toHaveLength(1)
  })

  test('an explode is pictured as offsets, with the note that nothing was moved', async () => {
    const reply = await tool('view', { view: 'box', explode: { amount: 1, axis: 'x' } })
    const [{ controls }] = seen('look') as Array<{ controls: { box: { offsets: Record<string, number[]> } } }>
    // By its centre along x the cube comes before the lid: to both sides of the middle, 2R apart.
    const reach = Math.hypot(50, 20, 20) / 2
    expect(controls).toEqual({ box: { offsets: { 'box/placeholder': [-reach, 0, 0], 'box/lid': [reach, 0, 0] } } })
    expect(reply.text).toContain('box: exploded 100 % along x.')
    expect(reply.text).toContain('as assembled')
  })

  test('with show: true takes the person there from inside its own call, and pictures nothing', async () => {
    const reply = await tool('view', { view: 'box', explode: 0.5, show: true })
    expect(seen('show')).toEqual([{ view: 'box', controls: { box: { offsets: expect.any(Object) } } }])
    expect(seen('look')).toEqual([])
    // The app does not say which it did: while the person is busy it offers the show.
    expect(reply).toEqual({ text: expect.stringContaining('Shown to the person, or offered to them if they are busy. box: exploded 50 % from the centre.') })
    expect(reply.images).toBeUndefined()
  })

  test('with a section shown, sends the cut faces and then shows; with null, shows the part whole', async () => {
    await tool('view', { view: 'box', section: { axis: 'y', at: 0 }, show: true })
    await tool('view', { view: 'box', section: null, show: true })
    expect(seen('show')).toEqual([
      { view: 'box', controls: { box: { clip: { at: [0, 0, 0], normal: [0, 1, 0] } } } },
      { view: 'box', controls: { box: {} } }
    ])
    expect(seen('send section.loops')).toHaveLength(1)
  })

  // A tag is an alias in the ref map, which the 3D view lights where the map names its faces. What it cannot light is said
  // in the answer, with the tag called good: the picture may show less than the tag names, and that is no stale tag.
  test('with a ref that is a tag, says what of it the picture lacks, picturing or showing', async () => {
    await one.build('fine\n# stand-in-tags\n# stand-in-unnamed: ends')
    const lacks = 'Not drawn in the 3D view:'
    for (const ref of ['placeholder/@rim', 'box/placeholder/@ends']) {
      const looked = await tool('view', { item: 'box', ref })
      expect(looked.text, ref).toContain(lacks)
      expect(looked.text, ref).toContain('The tag is good as a ref')
      expect(looked.images).toHaveLength(1)
      expect((await tool('view', { item: 'box', ref, show: true })).text, ref).toContain(lacks)
    }
    expect((await tool('view', { item: 'box', ref: 'placeholder/@top' })).text).toBe('A picture of box.')
    expect((await tool('view', { item: 'box', ref: 'placeholder/F2' })).text).toBe('A picture of box.')
  })

  test('with neither, is the view as it is built', async () => {
    await tool('view', { view: 'box' })
    expect(seen('look')).toEqual([{ view: 'box' }])
  })

  test.each([
    [{ view: 'assembly', explode: 1 }, 'Say which part: give a ref of it with the assembly'],
    [{ view: 'lamp', explode: 1 }, 'lamp is not a torno part'],
    [{ view: 'box', explode: { amount: 2 } }, undefined],
    [{ view: 'box', section: { axis: 'w', at: 0 } }, undefined]
  ])('refuses %o', async (args, text) => {
    const registered = tools.find((def) => def.name === 'view')!
    if (text === undefined) {
      const { z } = await import('zod')
      expect(z.strictObject(registered.input).safeParse(args).success).toBe(false)
    } else await expect(tool('view', args)).resolves.toEqual({ text, refused: true })
  })

  test('says why nothing can be drawn apart: one part', async () => {
    await one.build('fine')
    await expect(tool('view', { view: 'box', explode: 1 })).resolves.toEqual({ text: 'Nothing of box can be drawn apart: it has fewer than two parts.', refused: true })
  })

  test("the app's refusal of a view is said as it is", async () => {
    one.host.scene.look = async () => {
      throw new Error('box/lid cannot be pictured')
    }
    await expect(tool('view', { view: 'box/lid' })).resolves.toEqual({ text: 'box/lid cannot be pictured', refused: true })
  })
})

describe('torno_section', () => {
  /** A scan item `desk`, listed as a project's. */
  const scanItem = (): ItemInfo => {
    const scan = { id: 'desk', toolkit: 'torno', kind: 'scan', dir: join(one.root, 'desk') }
    one.items.push(scan)
    mkdirSync(scan.dir, { recursive: true })
    writeFileSync(join(scan.dir, 'scan.json'), JSON.stringify({ format: 1, source: '/s/desk.ply' }))
    return scan
  }
  /** What an import that ended well keeps of how it read the source. */
  const imported = (): void => {
    const dir = join(one.root, '.molda', 'torno', 'scans', 'desk')
    mkdirSync(dir, { recursive: true })
    const read = {
      unit: 'mm', up: 'z', assumed: { unit: false, up: false }, triangles: 12, reduced: null,
      source: { path: '/s/desk.ply', bytes: 1, sha256: 'a' }, sourceMtimeMs: 0, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, version: 'v'
    }
    writeFileSync(join(dir, 'read.json'), JSON.stringify(read))
  }
  beforeEach(async () => {
    await one.build('fine')
  })

  test('answers the loops in words: each part, how many, and the area', async () => {
    await one.build('moved')
    await expect(tool('section', { item: 'box', plane: { axis: 'x', at: 3 } })).resolves.toEqual({
      text: ['box #2, cut at x = 3 mm, the +X side removed:', 'lid: 1 loop, 400 mm²', 'placeholder: 1 loop, 400 mm²'].join('\n')
    })
  })

  test("with a scan, crosses it in the part's frame: the scan's place seen from the part's", async () => {
    scanItem()
    imported()
    frames = { box: { position: [10, 0, 0], rotation: [0, 0, 90] }, desk: { position: [10, 5, 0], rotation: [0, 0, 90] } }
    const reply = await tool('section', { item: 'box', plane: { axis: 'z', at: 0 }, scan: 'desk' })
    const [args] = asked('scan_section') as Array<{ layout: string; plane: unknown; scan: { id: string; path: string; transform: { t: number[]; q: number[]; s: number } } }>
    expect(args.layout).toBe('assembly')
    expect(args.plane).toEqual({ origin: [0, 0, 0], normal: [0, 0, 1] })
    expect(args.scan.id).toBe('desk')
    expect(args.scan.path).toBe(join(one.root, '.molda', 'torno', 'scans', 'desk', 'mesh.bin'))
    expect(args.scan.transform.t).toEqual([expect.closeTo(5, 9), expect.closeTo(0, 9), expect.closeTo(0, 9)])
    expect(args.scan.transform.q).toEqual([0, 0, 0, 1].map((n) => expect.closeTo(n, 9)))
    expect(args.scan.transform.s).toBe(1)
    expect(reply.text).toContain('scan desk: 1 line (1 closed), from ≈ (-4, -4) to (4, 4) mm.')
    expect(reply.text).toContain('u is along (1, 0, 0) and v along (0, 1, 0)')
    // As every answer about a scan: how it stands, and that nothing of it is exact.
    expect(reply.text).toMatch(/\ndesk is placed by hand or with item_place, at \(10, 5, 0\), turned \(0, 0, 90\)\. A scan is a mesh measured by a phone or a scanner: nothing from it is exact\.$/)
  })

  test.each([
    ['is no scan', () => {}, 'The project has no mesh "box".', 'box'],
    [
      'is not placed',
      () => (scanItem(), imported(), (frames.desk = null)),
      'desk is not placed, so nothing says where it is against box: the person places it with Floor or Pairs on its Mesh panel, or use item_place.',
      'desk'
    ],
    ['has not been imported', () => (scanItem(), (frames.desk = ORIGIN)), 'desk is not imported: the person presses Import again on its Mesh panel.', 'desk'],
    ['is being imported', () => (scanItem(), imported(), (importing = true)), 'desk is being imported: ask again when that is done.', 'desk']
  ])('says what stands in the way of a scan that %s', async (_what, arrange, text, scan) => {
    arrange()
    await expect(tool('section', { item: 'box', plane: { axis: 'z', at: 0 }, scan })).resolves.toEqual({ text, refused: true })
    expect(asked('scan_section')).toEqual([])
  })

  test('crosses no scan with a build that has a part torno moved for display', async () => {
    scanItem()
    imported()
    frames.desk = ORIGIN
    await one.build('moved')
    const reply = await tool('section', { item: 'box', plane: { axis: 'z', at: 0 }, scan: 'desk' })
    expect(reply).toEqual({ text: expect.stringMatching(/^torno moved lid for display .* so where the mesh is against it there is torno's/), refused: true })
    expect(asked('scan_section')).toEqual([])
  })
})
