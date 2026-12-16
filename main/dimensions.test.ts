import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MeasuredSize } from '@molda/sdk'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addShown, judge, MOST_SHOWN, SHOWN_LOST } from './dimensions'
import { dimensionsRig, type DimensionsRig } from './dimensionsRig'
import { PRINTS_FILE } from './making'

let one: DimensionsRig
beforeEach(() => {
  one = dimensionsRig()
})
afterEach(() => one.close())

const PART = 'box/placeholder'
const F = (i: number): string => `${PART}/F${i}`
const across = { measure: 'distance', a: F(0), b: F(1) } as const
const file = (): string => join(one.root, '.molda', 'torno', 'dimensions', 'box.json')
const kept = (): unknown => JSON.parse(readFileSync(file(), 'utf8'))

/** Moves a face of a build's prints far from anything, as a build whose model lost that face would find it. */
function unfindable(number: number, face: number): void {
  const path = join(one.outOf(number), PRINTS_FILE)
  const prints = JSON.parse(readFileSync(path, 'utf8')) as { parts: { placeholder: Array<Record<string, unknown>> } }
  prints.parts.placeholder[face] = { ...prints.parts.placeholder[face], area: 3, at: [200, 200, 200], center: [200, 200, 200] }
  writeFileSync(path, JSON.stringify(prints))
}

describe('what a dimension is judged by', () => {
  it('passes within the tolerance, its bound included, and says the value against what is expected', () => {
    expect(judge('distance', 40.02, 40, undefined, true)).toEqual({ state: 'passing', words: 'Passing, 40.02 mm (40 ± 0.05)', value: 40.02 })
    expect(judge('distance', 40.31, 40, undefined, true)).toEqual({ state: 'failing', words: 'Failing, 40.31 mm (40 ± 0.05)', value: 40.31 })
    expect(judge('distance', 40.05, 40, 0.05, true).state).toBe('passing')
    expect(judge('thickness', 2.5, 2, 0.5, true).words).toBe('Passing, 2.5 mm (2 ± 0.5)')
  })

  it('takes 0.1 degrees for an angle with none said, and writes each kind with its sign and unit', () => {
    expect(judge('angle', 45.08, 45, undefined, true).words).toBe('Passing, 45.08° (45 ± 0.1)')
    expect(judge('radius', 4, 4, undefined, true).words).toBe('Passing, R 4 mm (4 ± 0.05)')
    expect(judge('diameter', 8.4, 8, undefined, true).words).toBe('Failing, ⌀ 8.4 mm (8 ± 0.05)')
  })

  it('keeps as many places as the tolerance has, and marks a value that is not exact', () => {
    expect(judge('distance', 8.0123, 8, 0.005, true).words).toBe('Failing, 8.012 mm (8 ± 0.005)')
    expect(judge('distance', 400.02, 400, 0.05, false).words).toBe('Passing, ≈ 400.02 mm (400 ± 0.05)')
  })
})

describe('the check `dimension`', () => {
  it("is torno's, for a part, with the refs the app carries to each new build", () => {
    one.register()
    expect(one.checks).toHaveLength(1)
    expect(one.checks[0]).toMatchObject({ id: 'dimension', kind: 'part', refs: ['a', 'b'] })
    const input = z.strictObject(one.checks[0].input as z.ZodRawShape)
    expect(input.parse({ measure: 'radius', a: F(0), expected: 3 })).toEqual({ measure: 'radius', a: F(0), expected: 3 })
    expect(input.safeParse({ measure: 'volume', a: F(0), expected: 3 }).success).toBe(false)
    expect(input.safeParse({ measure: 'distance', a: F(0), b: F(1), expected: 3, tolerance: 0 }).success).toBe(false)
    expect(input.safeParse({ measure: 'distance', a: F(0), b: F(1) }).success).toBe(false)
  })

  it('measures on the build it is handed, passing or failing', async () => {
    await one.build()
    one.register()
    await expect(one.run({ ...across, expected: 20.02 }, 1)).resolves.toEqual({ state: 'passing', words: 'Passing, 20 mm (20.02 ± 0.05)', value: 20 })
    await expect(one.run({ ...across, expected: 19.7 }, 1)).resolves.toEqual({ state: 'failing', words: 'Failing, 20 mm (19.7 ± 0.05)', value: 20 })
    expect(one.holds()).toBe(0)
  })

  it('builds the build again quietly, in a hold, when no engine holds it', async () => {
    await one.build()
    await one.reopen()
    one.register()
    await expect(one.run({ ...across, expected: 20 }, 1)).resolves.toMatchObject({ state: 'passing' })
    expect(one.holds()).toBe(1)
  })

  it.each([
    ['a face the build lacks', { measure: 'distance', a: F(0), b: F(9), expected: 20 }, 'Not checked: box has no face box/placeholder/F9 in #1'],
    ['an edge the build lacks', { measure: 'radius', a: `${PART}/E40`, expected: 2 }, 'Not checked: box has no edge box/placeholder/E40 in #1'],
    ['a part the build lacks', { measure: 'distance', a: 'box/lid/F0', b: F(0), expected: 2 }, 'Not checked: box has no part box/lid in #1'],
    ['a ref of another item', { measure: 'distance', a: 'cap/placeholder/F0', b: F(0), expected: 2 }, 'Not checked: cap/placeholder/F0 is not a part, a face or an edge of box'],
    ['a distance with one end', { measure: 'distance', a: F(0), expected: 2 }, 'Not checked: distance is between two ends: it needs b'],
    ['a radius with two', { measure: 'radius', a: F(0), b: F(1), expected: 2 }, 'Not checked: radius is of a alone: it takes no b']
  ])('is unchecked of %s, with why', async (_what, params, words) => {
    await one.build()
    one.register()
    await expect(one.run(params, 1)).resolves.toEqual({ state: 'unchecked', words })
  })

  it("is unchecked, in the engine's words, of what the engine will not measure", async () => {
    await one.build('garbled')
    one.register()
    await expect(one.run({ ...across, expected: 20 }, 1)).resolves.toEqual({ state: 'unchecked', words: 'Not checked: the engine did not answer with a measurement' })
  })
})

describe('the check for a size the person measured in the viewer (`fromSize`)', () => {
  const held = { target: 20, tolerance: 0.2 }
  const one_ = { ref: F(0) }
  const two = { ref: F(1) }
  const axis = { ref: F(4), axis: true } as const
  const size = (measure: MeasuredSize['measure'], rest: Partial<MeasuredSize> = {}): MeasuredSize => ({ measure, a: one_, value: 20, exact: true, ...rest })

  const fromSize = (given: MeasuredSize, to: { target: number; tolerance?: number } = held) => {
    one.register()
    const def = one.checks.at(-1)!
    const params = def.fromSize!(given, to)
    // What it answers is what its check takes.
    if (params !== null) z.strictObject(def.input as z.ZodRawShape).parse(params)
    return params
  }

  it.each([
    ['a distance between two flat faces', size('distance', { b: two }), { measure: 'distance', a: F(0), b: F(1) }],
    ['a distance between two axes', size('distance', { a: axis, b: { ref: F(5), axis: true } }), { measure: 'distance', a: F(4), b: F(5) }],
    ['an angle between two flat faces', size('angle', { b: two }), { measure: 'angle', a: F(0), b: F(1) }],
    ['an angle of an axis and a face', size('angle', { a: axis, b: two }), { measure: 'angle', a: F(4), b: F(1) }],
    ['a diameter', size('diameter'), { measure: 'diameter', a: F(0) }],
    ['a radius', size('radius'), { measure: 'radius', a: F(0) }],
    ['a wall, at the point pressed', size('wall', { at: [10, 1, 2] }), { measure: 'thickness', a: F(0), point: [10, 1, 2] }]
  ])('holds %s', (_what, given, params) => {
    expect(fromSize(given)).toEqual({ ...params, expected: 20, tolerance: 0.2 })
  })

  it('leaves the tolerance to its own where none is given', () => {
    expect(fromSize(size('radius'), { target: 3 })).toEqual({ measure: 'radius', a: F(0), expected: 3 })
  })

  it.each([
    ['from an axis to a flat face, which torno measures between the surfaces', size('distance', { a: axis, b: two })],
    ['from a flat face to an axis', size('distance', { b: axis })],
    ['a distance with one end', size('distance')],
    ['a wall with no point', size('wall')],
    ['a measure it does not know', size('chord' as MeasuredSize['measure'])]
  ])('has no check %s', (_what, given) => {
    expect(fromSize(given)).toBeNull()
  })

  it('is measured where the person pressed', async () => {
    await one.build()
    one.register()
    await expect(one.run({ measure: 'thickness', a: F(1), point: [10, 1, 2], expected: 20 }, 1)).resolves.toMatchObject({ state: 'passing' })
    expect(one.asked.filter((q) => q.name === 'measure').at(-1)?.args).toMatchObject({ a: { ref: 'assembly:placeholder/F1', point: [10, 1, 2] } })
    // With a point there is nothing to ask of the face's middle.
    expect(one.asked.some((q) => q.name === 'describe')).toBe(false)
  })

  it("follows a flat face that has moved: the point is taken onto the face's plane", async () => {
    await one.build()
    one.register()
    await one.run({ measure: 'thickness', a: F(1), point: [7, 1, 2], expected: 20 }, 1)
    expect(one.asked.filter((q) => q.name === 'measure').at(-1)?.args).toMatchObject({ a: { point: [10, 1, 2] } })
  })

  it('takes a point of thickness alone', async () => {
    await one.build()
    one.register()
    await expect(one.run({ measure: 'radius', a: F(1), point: [10, 1, 2], expected: 3 }, 1)).resolves.toEqual({ state: 'unchecked', words: 'Not checked: a point is for thickness alone' })
  })

  it('is drawn where it was measured', async () => {
    await one.build()
    one.register()
    one.entries.push({
      id: 'E1', kind: 'requirement', scope: { on: 'item', item: 'box' }, text: 'Wall', by: 'person', at: '',
      check: { test: 'toolkit', toolkit: 'torno', check: 'dimension', params: { measure: 'thickness', a: F(1), point: [10, 1, 2], expected: 20 } },
      verdict: { state: 'passing', words: 'Passing', checkedAt: '', builds: { box: 1 } }
    })
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1' })).resolves.toMatchObject({ points: [[10, 1, 2], [10, 1, 2]] })
  })
})

describe('a dimension on a tag', () => {
  const across = (a: string, b: string) => ({ measure: 'distance', a, b, expected: 20 }) as const

  it('measures the face the tag names in the build it is handed, whatever number that build gave the face', async () => {
    await one.build('fine\n# stand-in-tags')
    one.register()
    await expect(one.run(across(`${PART}/@top`, F(1)), 1)).resolves.toMatchObject({ state: 'passing' })
    expect(one.asked.filter((q) => q.name === 'measure').at(-1)?.args).toMatchObject({ a: { ref: 'assembly:placeholder/F5' }, b: { ref: 'assembly:placeholder/F1' } })
    await one.build('fine\n# stand-in-tags\n# stand-in-faces: [0,1,2,3,5]')
    await expect(one.run(across(`${PART}/@top`, F(1)), 2)).resolves.toMatchObject({ state: 'passing' })
    expect(one.asked.filter((q) => q.name === 'measure').at(-1)?.args).toMatchObject({ a: { ref: 'assembly:placeholder/F4' } })
  })

  it('is not checked, in words, for a tag the build lacks, or one that names several faces', async () => {
    await one.build('fine\n# stand-in-tags')
    one.register()
    await expect(one.run(across(`${PART}/@nope`, F(1)), 1)).resolves.toMatchObject({ state: 'unchecked', words: expect.stringContaining('placeholder has no tag @nope in this build') })
    await expect(one.run(across(F(1), `${PART}/@ends`), 1)).resolves.toMatchObject({ state: 'unchecked', words: expect.stringContaining('placeholder/@ends names 2 faces and edges (F0, F1)') })
  })
})

describe('shown sizes', () => {
  beforeEach(async () => {
    await one.build()
    one.register()
  })

  it('are kept in dimensions/<item>.json with the build their refs are of, and add nothing to the brief', async () => {
    await expect(one.ui('dimensions.show', { item: 'box', ...across })).resolves.toEqual({ id: 's1' })
    await expect(one.ui('dimensions.show', { item: 'box', measure: 'radius', a: `${PART}/E1`, of: 1 })).resolves.toEqual({ id: 's2' })
    expect(kept()).toEqual({ format: 1, shown: [{ id: 's1', ...across, of: 1 }, { id: 's2', measure: 'radius', a: `${PART}/E1`, of: 1 }] })
    expect(one.added).toEqual([])
    expect(one.sent).toContainEqual(['dimensions', { item: 'box' }])
    await expect(one.ui('dimensions.list', { item: 'box' })).resolves.toMatchObject({ shown: [{ id: 's1' }, { id: 's2' }], lost: false })
  })

  it('are one for the same size asked twice, and gone when removed', async () => {
    await one.ui('dimensions.show', { item: 'box', ...across })
    await expect(one.ui('dimensions.show', { item: 'box', ...across })).resolves.toEqual({ id: 's1' })
    await one.ui('dimensions.hide', { item: 'box', shown: 's1' })
    expect(kept()).toEqual({ format: 1, shown: [] })
  })

  it('are 100 at most to an item', async () => {
    const shown = Array.from({ length: MOST_SHOWN }, (_, i) => ({ id: `s${i + 1}`, measure: 'radius', a: `${PART}/E${i}`, of: 1 }))
    mkdirSync(join(one.root, '.molda', 'torno', 'dimensions'), { recursive: true })
    writeFileSync(file(), JSON.stringify({ format: 1, shown }))
    await expect(one.ui('dimensions.show', { item: 'box', ...across })).rejects.toThrow('box shows 100 sizes already: remove one first')
  })

  it('refuse a ref the build lacks, and an item that is not a part of torno', async () => {
    await expect(one.ui('dimensions.show', { item: 'box', measure: 'radius', a: F(9) })).rejects.toThrow('box has no face box/placeholder/F9 in #1')
    await expect(one.ui('dimensions.show', { item: 'lid', ...across })).rejects.toThrow('lid is not a torno part')
  })

  it('are not written over a file that cannot be read', async () => {
    mkdirSync(join(one.root, '.molda', 'torno', 'dimensions'), { recursive: true })
    writeFileSync(file(), '{"format":2,"shown":[]}')
    await expect(one.ui('dimensions.show', { item: 'box', ...across })).rejects.toThrow('dimensions/box.json cannot be read, so it is not written over')
    await expect(one.ui('dimensions.list', { item: 'box' })).resolves.toMatchObject({ shown: [], problem: 'dimensions/box.json cannot be read, so it is not written over' })
    expect(readFileSync(file(), 'utf8')).toBe('{"format":2,"shown":[]}')
  })

  it("are carried by torno itself after a good build, which the window is told of", async () => {
    await one.ui('dimensions.show', { item: 'box', ...across })
    one.sent.length = 0
    await one.build()
    // The window is told last, after the file is in its place, so that is what is waited for.
    await vi.waitFor(() => expect(one.sent).toContainEqual(['dimensions', { item: 'box' }]), { timeout: 8000 })
    expect(kept()).toEqual({ format: 1, shown: [{ id: 's1', ...across, of: 2 }] })
    expect(one.added).toEqual([])
  })

  it('drop one whose face the build no longer has, and say so while that build is the newest', async () => {
    await one.ui('dimensions.show', { item: 'box', ...across })
    await one.ui('dimensions.show', { item: 'box', measure: 'diameter', a: F(3) })
    unfindable(1, 0)
    await one.build()
    await vi.waitFor(() => expect(kept()).toEqual({ format: 1, shown: [{ id: 's2', measure: 'diameter', a: F(3), of: 2 }] }))
    await expect(one.ui('dimensions.list', { item: 'box' })).resolves.toMatchObject({ lost: SHOWN_LOST })
    expect(SHOWN_LOST).toBe('A shown size was on a face this build no longer has')
    await one.build()
    await expect(one.ui('dimensions.list', { item: 'box' })).resolves.toMatchObject({ lost: false, shown: [{ id: 's2', of: 3 }] })
  })

  it('are carried when they are next asked for, if no build of this run did it', async () => {
    mkdirSync(join(one.root, '.molda', 'torno', 'dimensions'), { recursive: true })
    await one.build()
    writeFileSync(file(), JSON.stringify({ format: 1, shown: [{ id: 's1', ...across, of: 1 }] }))
    await expect(one.ui('dimensions.list', { item: 'box' })).resolves.toMatchObject({ shown: [{ id: 's1', of: 2 }] })
  })

  it('keep one whose build could not be asked, to carry later, and drop one whose build is no longer kept', async () => {
    await one.ui('dimensions.show', { item: 'box', ...across })
    await one.build()
    await one.build('deaf')
    await vi.waitFor(() => expect(kept()).toMatchObject({ shown: [{ of: 3 }] }))
    rmSync(one.outOf(3), { recursive: true })
    await one.build()
    await expect(one.ui('dimensions.list', { item: 'box' })).resolves.toMatchObject({ shown: [], lost: SHOWN_LOST })
  })

  it('are what addShown keeps too, of any build', async () => {
    await addShown(one.ctx, one.project, 'box', { ...across }, 1)
    expect(kept()).toEqual({ format: 1, shown: [{ id: 's1', ...across, of: 1 }] })
  })
})

describe('where a dimension is drawn', () => {
  beforeEach(async () => {
    await one.build()
    one.register()
  })

  const entry = (verdict: unknown, params: object = { ...across, expected: 20 }) => ({
    id: 'E1', kind: 'requirement', scope: { on: 'item', item: 'box' }, text: 'Distance', by: 'person', at: '',
    check: { test: 'toolkit', toolkit: 'torno', check: 'dimension', params }, ...(verdict ? { verdict } : {})
  })
  const POINTS = [[-10, 0, 0], [10, 0, 0]]
  const passed = (number: number) => ({ state: 'passing', words: 'Passing, 20 mm (20 ± 0.05)', checkedAt: '', builds: { box: number } })

  it('is between the two points the engine measured, on the build its verdict is of', async () => {
    one.entries.push(entry(passed(1)))
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1' })).resolves.toEqual({ build: 1, current: true, points: POINTS, value: 20, text: '20 mm' })
  })

  it('is nowhere for an entry that is not checked, whose refs may name another face in the newest build', async () => {
    one.entries.push(entry({ state: 'unchecked', words: 'Not checked: box/placeholder/F0 of #1 has no like in #2', checkedAt: '', builds: { box: 1 } }))
    one.asked.length = 0
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1' })).resolves.toBeNull()
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E7' })).resolves.toBeNull()
    expect(one.asked).toEqual([])
  })

  it("is nowhere for another toolkit's check, or another check of torno's", async () => {
    one.entries.push({ ...entry(passed(1)), check: { test: 'toolkit', toolkit: 'pino', check: 'dimension', params: {} } })
    one.asked.length = 0
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1' })).resolves.toBeNull()
    expect(one.asked).toEqual([])
  })

  it('of a verdict of an earlier build is not current, and is nowhere once that build cannot be read again', async () => {
    await one.build()
    one.entries.push(entry(passed(1)))
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1' })).resolves.toMatchObject({ build: 1, current: false })
    await one.build('round')
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1' })).resolves.toBeNull()
  })

  it('for a scene of an earlier build is measured on that one, from the solids it kept, with its refs found there', async () => {
    await one.build('# stand-in: fine\n# changed')
    one.entries.push(entry(passed(2)))
    one.asked.length = 0
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1', build: 1 })).resolves.toEqual({ build: 1, current: false, points: POINTS, value: 20, text: '20 mm' })
    const kept = join(one.outOf(1), 'solids')
    expect(one.asked.map(({ name, args }) => [name, (args as { solidsIn?: string }).solidsIn])).toEqual([['refind', kept], ['measure', kept]])
    // For the scene of the newest, and of one past the verdict's, it is as ever.
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1', build: 2 })).resolves.toMatchObject({ build: 2, current: true })
    one.entries[0] = entry(passed(1))
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1', build: 2 })).resolves.toMatchObject({ build: 1, current: false })
  })

  it('for a scene of an earlier build is nowhere where a face it names has no like there', async () => {
    await one.build('# stand-in: fine\n# changed')
    unfindable(2, 0)
    one.entries.push(entry(passed(2)))
    await expect(one.ui('dimensions.points', { item: 'box', entry: 'E1', build: 1 })).resolves.toBeNull()
  })

  it('of a shown size is measured on the build of the scene that asks, wherever its refs are carried to', async () => {
    await one.ui('dimensions.show', { item: 'box', ...across })
    await one.build('# stand-in: fine\n# changed')
    await expect(one.ui('dimensions.points', { item: 'box', shown: 's1', build: 1 })).resolves.toMatchObject({ build: 1, current: false, points: POINTS })
    await expect(one.ui('dimensions.points', { item: 'box', shown: 's1', build: 2 })).resolves.toMatchObject({ build: 2, current: true })
  })

  it('of a shown size is measured on the build its refs are of', async () => {
    await one.ui('dimensions.show', { item: 'box', ...across })
    await expect(one.ui('dimensions.points', { item: 'box', shown: 's1' })).resolves.toEqual({ build: 1, current: true, points: POINTS, value: 20, text: '20 mm' })
    await expect(one.ui('dimensions.points', { item: 'box', shown: 's9' })).resolves.toBeNull()
  })

  it('is measured for the Measure tool on the newest good build, with the words of why it is not', async () => {
    await expect(one.ui('dimensions.measure', { item: 'box', ...across })).resolves.toEqual({ build: 1, current: true, points: POINTS, value: 20, text: '20 mm' })
    await expect(one.ui('dimensions.measure', { item: 'box', measure: 'radius', a: F(9) })).rejects.toThrow('box has no face box/placeholder/F9 in #1')
  })
})
