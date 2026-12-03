import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rig, rig } from '../testHost'
import { type CheckInput, checkReading, checkTool } from './check'

let one: Rig
beforeEach(() => (one = rig()))
afterEach(() => one.close())

const run = (args: Partial<CheckInput>, signal = new AbortController().signal) =>
  Promise.resolve(checkTool(one.host, one.engines).run({ item: 'box', kind: 'mesh', ...args }, { project: one.project, signal }))
const said = async (args: Partial<CheckInput>) => (await run(args)).text
/** What the engine was last asked to check. */
const sent = () => one.asked.filter((a) => a.name === 'check').at(-1)?.args

const making = (print: object = {}, parts?: object) =>
  one.file('making.json', JSON.stringify({ format: 1, process: 'print', print: { down: '-z', ...print }, ...(parts ? { parts } : {}) }))

describe('torno_check', () => {
  it('refuses an unknown kind in words, asking the engine nothing', async () => {
    await one.build()
    one.asked.length = 0
    expect(await run({ kind: 'strength' })).toEqual({
      text: 'torno_check has no kind "strength": it is one of overlap, clearance, interference, mesh, overhang, thin, bed, model.',
      refused: true
    })
    expect(one.asked).toEqual([])
  })

  it("answers the model's own checks with what was measured, passing ones too, from what the build kept", async () => {
    await one.build('checked')
    one.asked.length = 0
    const { text, refused } = await run({ kind: 'model' })
    expect(refused).toBeUndefined()
    const [head, ...lines] = text.split('\n')
    expect(head).toBe("On #1, the model's own checks, as that build measured them:")
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^Model check walls fails: 20 mm.*, wanted at least 25 mm\.$/)
    expect(lines[1]).toMatch(/^Model check one solid passes: 1 solids, wanted exactly 1 solids\.$/)
    // Nothing is asked of the engine: it is what that build measured.
    expect(one.asked).toEqual([])
  })

  it('says of a model with no checks that it declares none', async () => {
    await one.build()
    expect(await said({ kind: 'model' })).toBe('On #1: the model declares no checks. A checks(p) in the model declares them.')
  })

  it.each([
    [{ kind: 'clearance', a: 'placeholder' }, 'clearance is of two parts: give b.'],
    [{ kind: 'mesh', a: 'placeholder', b: 'placeholder' }, 'mesh is of the part a alone: leave b out.'],
    [{ kind: 'interference', a: 'placeholder' }, 'interference is of the whole layout: leave a and b out.'],
    [{ kind: 'thin' }, 'thin is of the part a: give a.'],
    [{ kind: 'model', a: 'placeholder' }, "model is all of the model's own checks: leave a and b out."],
    [{ kind: 'mesh', a: 'placeholder', angle: 30 }, 'angle is for overhang: leave it out.'],
    [{ kind: 'mesh', a: 'placeholder', min: 1 }, 'min is for thin: leave it out.'],
    [{ kind: 'mesh', a: 'placeholder', size: [1, 1, 1] }, 'size is for bed: leave it out.'],
    [{ kind: 'bed' }, 'bed needs size, the bed in mm, such as {"item": "box", "kind": "bed", "size": [256, 256, 256]}: MOLDA keeps no printer, so a part is checked against a bed only when you give its size.']
  ])('refuses %j', async (args, words) => {
    await one.build()
    expect(await run(args)).toEqual({ text: words, refused: true })
  })

  it("takes thin's least wall from the part's walls_mm in making.json", async () => {
    making({ walls_mm: 1.2 })
    await one.build()
    const text = await said({ kind: 'thin', a: 'placeholder' })
    expect(sent()).toEqual({ kind: 'thin', layout: 'assembly', a: 'placeholder', min: 1.2 })
    expect(text).toBe('On #1: no wall of box/placeholder under 1.2 mm where sampled, thinnest ≈ 20 mm, approximate: sampled at points of each face. The least wall, 1.2 mm, is walls_mm in making.json.')
  })

  it('takes 0.8 mm for thin when making.json names no wall, and says so', async () => {
    await one.build()
    expect(await said({ kind: 'thin', a: 'box/placeholder' })).toContain("The least wall, 0.8 mm, is torno's default: making.json names no walls_mm.")
    expect(sent()).toMatchObject({ a: 'placeholder', min: 0.8 })
  })

  it('takes the least it is given over making.json', async () => {
    making({ walls_mm: 1.2 })
    await one.build()
    const text = await said({ kind: 'thin', a: 'placeholder', min: 2 })
    expect(sent()).toMatchObject({ min: 2 })
    expect(text).not.toContain('least wall,')
  })

  it('takes 45° for an overhang unless it is given an angle', async () => {
    await one.build()
    expect(await said({ kind: 'overhang', a: 'placeholder' })).toBe("On #1: no overhang of box/placeholder beyond 45° from vertical. The angle, 45°, is torno's default for a print.")
    await said({ kind: 'overhang', a: 'placeholder', angle: 60 })
    expect(sent()).toMatchObject({ angle: 60 })
  })

  it('says when an overhang is measured another way up than making.json prints the part', async () => {
    making({ down: '+x' })
    await one.build()
    expect(await said({ kind: 'overhang', a: 'placeholder' })).toContain(
      'Measured with -z down in the assembly layout, but making.json prints placeholder another way up: give the model a printables(p) that lays it out as printed.'
    )
  })

  it('asks the print layout of whether it prints, where the model has one, and the drawn one of the rest', async () => {
    await one.build('plated')
    expect(await said({ kind: 'bed', size: [10, 30, 30] })).toBe('On #1, print layout: print layout does NOT fit a bed of 10 × 30 × 30 mm: it is 20 × 20 × 20 mm, over by 10 mm along x.')
    expect(sent()).toEqual({ kind: 'bed', layout: 'print', size: [10, 30, 30] })
    await said({ kind: 'mesh', a: 'placeholder' })
    expect(sent()).toMatchObject({ layout: 'print' })
    await said({ kind: 'interference' })
    expect(sent()).toEqual({ kind: 'interference', layout: 'assembly' })
  })

  it('gives no face of the print layout as a ref: its numbers are not those of the build that is drawn', async () => {
    await one.build('plated')
    expect(await said({ kind: 'thin', a: 'placeholder' })).toContain('thinnest ≈ 20 mm')
    const thinnest = { value: 0.5, ref: 'tub/F3' }
    expect(checkReading({ kind: 'thin', a: 'box/tub' }, { min: 1, faces: [{ ref: 'tub/F3' }], count: 1, thinnest }, 'box', 'print')).toBe(
      'walls of box/tub under 1 mm: 1 face, thinnest ≈ 0.5 mm at tub/F3 of the print layout (tub/F3 of the print layout), approximate: sampled at points of each face'
    )
  })

  it('says two parts, a mesh and a whole layout in a line each', async () => {
    await one.build('moved')
    expect(await said({ kind: 'mesh', a: 'placeholder' })).toBe('On #1: mesh of box/placeholder: closed, 12 triangles.')
    await one.build()
    expect(await said({ kind: 'interference' })).toBe('On #2: assembly: 1 solid part: no pair shares volume; 0 pairs clear.')
  })

  it('takes a group for its parts: a pair for each part of a and of b, a reading for each, and the engine asked of parts', async () => {
    await one.build('grouped')
    one.asked.length = 0
    const text = await said({ kind: 'clearance', a: 'shell', b: 'box/key' })
    const checks = one.asked.filter((a) => a.name === 'check').map((a) => a.args)
    expect(checks).toEqual([
      { kind: 'clearance', layout: 'assembly', a: 'placeholder', b: 'key' },
      { kind: 'clearance', layout: 'assembly', a: 'lid', b: 'key' }
    ])
    const lines = text.split('\n')
    expect(lines[0]).toBe('shell/* stands for placeholder and lid: 2 readings.')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toBe('On #1: clearance 0.2 mm between box/placeholder and box/key.')
    expect(lines[2]).toBe('On #1: clearance 0.2 mm between box/lid and box/key.')
  })

  it('takes a group of a one-part check by each of its parts, and a group of itself by the pairs of its parts', async () => {
    await one.build('grouped')
    one.asked.length = 0
    const mesh = await said({ kind: 'mesh', a: 'box/shell/*' })
    expect(one.asked.filter((a) => a.name === 'check').map((a) => a.args)).toEqual([
      { kind: 'mesh', layout: 'assembly', a: 'placeholder' },
      { kind: 'mesh', layout: 'assembly', a: 'lid' }
    ])
    expect(mesh.split('\n')).toHaveLength(3)
    one.asked.length = 0
    await said({ kind: 'overlap', a: 'shell', b: 'shell' })
    // A part is not asked against itself, and a pair is asked once each way round it was given.
    expect(one.asked.filter((a) => a.name === 'check').map((a) => [(a.args as { a: string }).a, (a.args as { b: string }).b])).toEqual([['placeholder', 'lid'], ['lid', 'placeholder']])
  })

  it('names a part by its own name whether or not it is in a group, and says what a name is when it is none', async () => {
    await one.build('grouped')
    expect(await said({ kind: 'mesh', a: 'lid' })).toBe('On #1: mesh of box/lid: closed, 12 triangles.')
    expect(await said({ kind: 'mesh', a: 'nut' })).toBe('box has no part nut; its parts are lid, key, placeholder; its groups are shell/*.')
  })

  it('refuses what would be of where torno moved a part for display', async () => {
    await one.build('moved')
    const reply = await run({ kind: 'clearance', a: 'placeholder', b: 'lid' })
    expect(reply.refused).toBe(true)
    expect(reply.text).toContain('torno moved lid for display')
    expect((await run({ kind: 'interference' })).refused).toBe(true)
  })

  it('refuses a part the build has not, and an item that is not there or not built', async () => {
    expect(await run({ a: 'placeholder' })).toEqual({ text: 'box has no good build to check yet.', refused: true })
    await one.build()
    expect(await said({ a: 'nut' })).toBe('box has no part nut; its parts are placeholder.')
    expect(await said({ a: 'other/placeholder' })).toBe('other/placeholder is not a part of box: name a part of it.')
    expect(await said({ item: 'ghost', a: 'x' })).toBe('The project has no item "ghost".')
  })

  it('builds the part again quietly when no engine holds it', async () => {
    await one.build()
    await one.reopen()
    expect(await said({ a: 'placeholder' })).toBe('On #1: mesh of box/placeholder: closed, 12 triangles.')
    expect(one.holds()).toBe(1)
  })

  it('answers a cancelled call in words', async () => {
    await one.build()
    expect((await run({ a: 'placeholder' }, AbortSignal.abort())).refused).toBe(true)
  })
})

describe('the words of a check', () => {
  const named = { kind: 'thin' as const, a: 'box/lid' }

  it('names thin walls with their refs', () => {
    expect(
      checkReading(named, { min: 1, faces: [{ ref: 'lid/F3' }], count: 1, thinnest: { value: 0.6, ref: 'lid/F3' }, sampling: { complete: false } }, 'box')
    ).toBe('walls of box/lid under 1 mm: 1 face, thinnest ≈ 0.6 mm at box/lid/F3 (box/lid/F3), approximate: sampled at points of each face; the time ran out before every face was')
  })

  it('says an overlap, a clearance and an open mesh', () => {
    expect(checkReading({ kind: 'overlap', a: 'a', b: 'b' }, { volume: 12.5, volumeExact: true, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, bboxExact: true }, 'box')).toBe(
      'overlap 12.5 mm³ between a and b, within (0, 0, 0) to (1, 1, 1)'
    )
    expect(checkReading({ kind: 'clearance', a: 'a', b: 'b' }, { distance: 0, overlapping: false }, 'box')).toBe('clearance 0 mm between a and b: the parts touch')
    expect(checkReading({ kind: 'mesh', a: 'a' }, { watertight: false, openEdges: 3, where: [[1, 2, 3]], triangles: 90 }, 'box')).toBe('mesh of a: OPEN, 3 open edges, first at (1, 2, 3)')
  })

  it('answers null for what is no check', () => {
    expect(checkReading({ kind: 'mesh', a: 'a' }, {}, 'box')).toBeNull()
  })
})
