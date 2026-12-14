import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolReply } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { setParam } from '../params'
import { FIELDS, testProject, type TestProject } from '../paramsHost'
import { type TryInput, tryParamsTool } from './tryParams'

let at: TestProject
beforeEach(async () => {
  at = testProject()
  at.model(FIELDS)
  await at.build()
  at.asked.length = 0
})
afterEach(() => at.close())

const run = async (input: TryInput, signal = new AbortController().signal): Promise<ToolReply> => tryParamsTool(at.ctx).run(input, { project: at.project, signal })
const refused = (text: string | RegExp) => ({ refused: true, text: expect.stringMatching(text) })

describe('try_params', () => {
  it('takes an item, the values to set, and what to measure and check', () => {
    const shape = z.strictObject(tryParamsTool(at.ctx).input)
    expect(shape.safeParse({ item: 'box', set: { wall: 3, lid: false, corner: 'square' } }).success).toBe(true)
    expect(shape.safeParse({ item: 'box', set: { wall: [3] } }).success).toBe(false)
    expect(shape.safeParse({ item: 'box', set: {}, measure: Array(11).fill({ kind: 'bbox', a: 'x' }) }).success).toBe(false)
    expect(tryParamsTool(at.ctx).name).toBe('try_params')
  })

  it('answers the values tried and what was measured and checked of the trial', async () => {
    const told = await run({
      item: 'box',
      set: { wall: 3 },
      measure: [{ kind: 'volume', a: 'placeholder' }, { kind: 'distance', a: 'placeholder', b: 'placeholder' }],
      check: [{ kind: 'clearance', a: 'placeholder', b: 'placeholder' }, { kind: 'mesh', a: 'placeholder' }, { kind: 'bed', size: [256, 256, 256] }, { kind: 'thin', a: 'placeholder', min: 1 }]
    })
    expect(told.refused).toBeUndefined()
    expect(told.text.split('\n')).toEqual([
      'Tried wall=3.0 (file 2.0) on box and threw it away: nothing is changed or kept, and these are of the trial, not of any build.',
      'No part was added or removed, and none has other face or edge counts or another volume.',
      'volume 8000 mm³ of the solid, placeholder',
      '20 mm between planes, placeholder to placeholder',
      'clearance 0.2 mm between placeholder and placeholder',
      'mesh of placeholder: closed, 12 triangles',
      'assembly layout fits a bed of 256 × 256 × 256 mm: it is 20 × 20 × 20 mm',
      'no wall of placeholder under 1 mm where sampled, thinnest ≈ 20 mm, approximate: sampled at points of each face'
    ])
    const [trial] = at.asked
    expect(trial).toMatchObject({ op: 'trial', overrides: { wall: 3 } })
    expect(trial.queries).toEqual([
      { name: 'measure', args: { kind: 'volume', a: { ref: 'assembly:placeholder' } } },
      { name: 'measure', args: { kind: 'distance', a: { ref: 'assembly:placeholder' }, b: { ref: 'assembly:placeholder' } } },
      { name: 'check', args: { kind: 'clearance', layout: 'assembly', a: 'placeholder', b: 'placeholder' } },
      { name: 'check', args: { kind: 'mesh', layout: 'assembly', a: 'placeholder' } },
      { name: 'check', args: { kind: 'bed', layout: 'assembly', size: [256, 256, 256] } },
      { name: 'check', args: { kind: 'thin', layout: 'assembly', a: 'placeholder', min: 1 } }
    ])
  })

  it('keeps nothing: not the values, no build, and the build on show as it was', async () => {
    const landed = at.engines.landed(at.item.dir)
    const before = readFileSync(join(at.item.dir, 'box.py'), 'utf8')
    await run({ item: 'box', set: { wall: 3 } })
    expect([at.file(), at.requested, at.records.length]).toEqual([null, [], 1])
    expect(at.asked.map((one) => one.op)).toEqual(['trial'])
    expect(at.engines.landed(at.item.dir)).toBe(landed)
    expect(at.engines.of(at.item.dir, 1)).toBeDefined()
    expect(readFileSync(join(at.item.dir, 'box.py'), 'utf8')).toBe(before)
    expect(at.holds()).toBe(1)
  })

  it("tries on top of the person's own tries, and says so", async () => {
    await setParam(at.ctx, at.project, at.item, 'count', 6)
    at.requested.length = 0
    const told = await run({ item: 'box', set: { wall: 3 } })
    expect(told.text).toContain("The person's own tries stand with it: count=6 (file 4).")
    expect(at.asked.at(-1)!.overrides).toEqual({ count: 6, wall: 3 })
    expect(at.file()).toEqual({ format: 1, overrides: { count: { value: 6, default: 4 } } })
  })

  it('refuses what the engine does not take of the values set, in its words', async () => {
    expect(await run({ item: 'box', set: { wal: 3 } })).toEqual(refused("wal: the model's Params has no such field.*wall, count, lid, corner"))
    expect(await run({ item: 'box', set: { lid: 3 } })).toEqual(refused('lid is a bool'))
  })

  it.each<[string, TryInput, RegExp]>([
    ['nothing to set', { item: 'box', set: {} }, /needs set/],
    ['no such item', { item: 'nope', set: { wall: 3 } }, /no item "nope"/],
    ['no torno part', { item: 'todo', set: { wall: 3 } }, /not a torno part/],
    ['a face', { item: 'box', set: { wall: 3 }, measure: [{ kind: 'area', a: 'placeholder/F1' }] }, /whole parts by name/],
    ['a distance with one end', { item: 'box', set: { wall: 3 }, measure: [{ kind: 'distance', a: 'placeholder' }] }, /give b/],
    ['a volume with two', { item: 'box', set: { wall: 3 }, measure: [{ kind: 'volume', a: 'placeholder', b: 'placeholder' }] }, /leave b out/],
    ['a clearance of one part', { item: 'box', set: { wall: 3 }, check: [{ kind: 'clearance', a: 'placeholder' }] }, /give b/],
    ['a mesh of no part', { item: 'box', set: { wall: 3 }, check: [{ kind: 'mesh' }] }, /give a/],
    ['a bed with no size', { item: 'box', set: { wall: 3 }, check: [{ kind: 'bed' }] }, /bed needs size/],
    ['a thin wall with no least', { item: 'box', set: { wall: 3 }, check: [{ kind: 'thin', a: 'placeholder' }] }, /thin needs min/]
  ])('refuses %s, before anything is built', async (_what, input, words) => {
    expect(await run(input)).toEqual(refused(words))
    expect(at.asked).toEqual([])
  })

  it('refuses a part with no good build', async () => {
    at.records.length = 0
    expect(await run({ item: 'box', set: { wall: 3 } })).toEqual(refused('no good build'))
  })

  it('says a trial that fails or cannot be made now', async () => {
    at.model(FIELDS, 'bad')
    expect(await run({ item: 'box', set: { wall: 3 } })).toEqual(refused("Tried wall=3\\.0.*did not build: name 'WAL' is not defined"))
    at.model(FIELDS, 'no_room')
    expect(await run({ item: 'box', set: { wall: 3 } })).toEqual(refused('could not be tried: there is not memory'))
  })

  it('ends when the call is cancelled', async () => {
    at.model(FIELDS, 'long')
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 100)
    expect(await run({ item: 'box', set: { wall: 3 } }, stop.signal)).toEqual(refused('cancelled'))
  })
})

describe('try_params of a part that reads another item', () => {
  beforeEach(async () => {
    at.other('lid', 4)
    at.model(FIELDS, 'fine', 'lid')
    await at.build()
    at.asked.length = 0
  })
  const solidsOf = (number: number) => ({ lid: join(at.folder(number, 'lid'), 'solids') })

  it('is handed what it reads in an engine that is new, as after the app was reopened', async () => {
    await at.engines.forget(at.item.dir)
    expect((await run({ item: 'box', set: { wall: 3 } })).refused).toBeUndefined()
    expect(at.asked.at(-1)!.reads).toEqual(solidsOf(4))
  })

  it('is handed the newest build of what it reads, not what the engine’s last build was', async () => {
    at.other('lid', 5)
    expect((await run({ item: 'box', set: { wall: 3 } })).refused).toBeUndefined()
    expect(at.asked.at(-1)!.reads).toEqual(solidsOf(5))
  })

  it('is refused in words, and tries nothing, where an item it reads has no build to read', async () => {
    rmSync(at.folder(4, 'lid'), { recursive: true })
    expect(await run({ item: 'box', set: { wall: 3 } })).toEqual({ refused: true, text: 'box reads lid, which has no build to read: build lid first' })
    expect(at.asked).toEqual([])
  })
})
