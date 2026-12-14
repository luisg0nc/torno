import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { compareBuilds, Drives, nudgeOf } from './drives'
import type { FacePrint, ParamField } from './kernel'
import { setParam } from './params'
import { FIELDS, testProject, type TestProject } from './paramsHost'

const field = (over: Partial<ParamField>): ParamField => ({
  name: 'wall', type: 'float', default: 10, value: 10, literal: true, editable: 'float', choices: null, metadata: {}, unit: null, doc: null, ...over
})

describe('nudgeOf', () => {
  it.each<[string, Partial<ParamField>, unknown]>([
    ['a tenth of a number', {}, 11],
    ['at least half a millimetre', { value: 2 }, 2.5],
    ['at least the step', { value: 2, metadata: { step: 1 } }, 3],
    ['the other way past the top of its range', { value: 10, metadata: { max: 10.5 } }, 9],
    ['the end of a range too narrow for a step', { value: 10, metadata: { min: 9.8, max: 10.2 } }, 10.2],
    ['a count by one', { editable: 'int', value: 4 }, 5],
    ['a flag turned over', { editable: 'bool', value: true }, false],
    ['the next choice', { editable: 'choice', choices: ['a', 'b'], value: 'b' }, 'a'],
    ['nothing of the only choice', { editable: 'choice', choices: ['a'], value: 'a' }, null],
    ['nothing of a field that cannot be tried', { editable: null }, null],
    ['nothing where no other value is', { value: 5, metadata: { min: 5, max: 5 } }, null]
  ])('is %s', (_what, over, to) => {
    expect(nudgeOf(field(over))).toBe(to)
  })
})

describe('compareBuilds', () => {
  const face = (over: Partial<FacePrint> = {}): FacePrint => ({ type: 'plane', area: 4, center: [0, 0, 0], normal: [0, 0, 1], box: [[0, 0, 0], [2, 2, 0]], ...over })

  it('lights the faces that moved, changed size or turned, and no other', () => {
    const before = { a: [face(), face(), face(), face(), face()] }
    const after = { a: [face(), face({ center: [1, 0, 0] }), face({ area: 5 }), face({ normal: [0, 1, 0] }), face({ area: 4 + 1e-9 })] }
    expect(compareBuilds(before, after)).toEqual({ faces: ['a/F1', 'a/F2', 'a/F3'], parts: [] })
  })

  it('lights a part whole whose faces are no longer the same ones, and one that is gone', () => {
    const before = { more: [face()], other: [face()], gone: [face()] }
    const after = { more: [face(), face()], other: [face({ type: 'cylinder' })], added: [face()] }
    expect(compareBuilds(before, after)).toEqual({ faces: [], parts: ['more', 'other', 'gone'] })
  })
})

describe('what a value drives', () => {
  let at: TestProject
  let drives: Drives
  beforeEach(async () => {
    at = testProject()
    at.model(FIELDS)
    await at.build()
    at.asked.length = 0
    drives = new Drives(at.ctx)
  })
  afterEach(() => at.close())

  const of = (name: string) => drives.of(at.project, at.item, name)
  const trials = () => at.asked.filter((one) => one.op === 'trial').map((one) => one.overrides)

  it('is the faces a trial with the value nudged changes, found in a hold, with the engine asked of the build on show', async () => {
    expect(await of('wall')).toEqual({ ok: true, build: 1, nudged: 2.5, faces: ['placeholder/F1'], parts: [] })
    expect(trials()).toEqual([{ wall: 2.5 }])
    expect(at.asked.filter((one) => one.op === 'query').map((one) => one.name)).toEqual(['face_prints'])
    expect(at.asked.filter((one) => one.op === 'build')).toEqual([])
    expect(at.holds()).toBe(1)
    // The build on show is as it was, and nothing is kept or asked of the app.
    expect(at.engines.of(at.item.dir, 1)).toBeDefined()
    expect([at.file(), at.requested]).toEqual([null, []])
  })

  it('lights the part whole where its faces are no longer the same', async () => {
    expect(await of('lid')).toMatchObject({ ok: true, nudged: false, faces: [], parts: ['placeholder'] })
  })

  it("nudges from what the build on show used, with the person's other overrides standing", async () => {
    await setParam(at.ctx, at.project, at.item, 'count', 6)
    await at.build()
    at.asked.length = 0
    expect(await of('wall')).toMatchObject({ ok: true, build: 2, nudged: 2.5 })
    expect(await of('count')).toMatchObject({ ok: true, nudged: 7 })
    expect(trials()).toEqual([{ count: 6, wall: 2.5 }, { count: 7 }])
  })

  it('tries the build on show too when no engine holds it, with its own overrides', async () => {
    await at.engines.forget(at.item.dir)
    expect(await of('wall')).toMatchObject({ ok: true, faces: ['placeholder/F1'] })
    expect(trials()).toEqual([{}, { wall: 2.5 }])
  })

  it('hands its trials the newest build of each item the part reads, in a new engine too', async () => {
    at.other('lid', 4)
    at.model(FIELDS, 'fine', 'lid')
    await at.build()
    await at.engines.forget(at.item.dir)
    at.asked.length = 0
    expect(await of('wall')).toMatchObject({ ok: true })
    const solids = { lid: join(at.folder(4, 'lid'), 'solids') }
    expect(at.asked.filter((one) => one.op === 'trial').map((one) => one.reads)).toEqual([solids, solids])
  })

  it('is kept until the next build', async () => {
    const first = await of('wall')
    expect(await of('wall')).toEqual(first)
    expect(trials()).toHaveLength(1)
    await at.build()
    expect(await of('wall')).toMatchObject({ build: 2 })
    expect(trials()).toHaveLength(2)
  })

  it('says why of a field that cannot be tried, and of a part with no build', async () => {
    expect(await of('label')).toEqual({ ok: false, message: 'label cannot be tried, so there is nothing to nudge.' })
    expect(await of('nope')).toMatchObject({ ok: false })
    at.records.length = 0
    expect(await of('wall')).toEqual({ ok: false, message: 'There is no build to compare with yet.' })
    expect(trials()).toEqual([])
  })

  it('tries nothing while a build is on its way, nor when the model has changed since the build', async () => {
    at.coming.status = 'pending'
    expect(await of('wall')).toEqual({ ok: false, message: 'box is being built again.' })
    at.coming.status = null
    at.model(FIELDS, 'changed')
    expect(await of('wall')).toEqual({ ok: false, message: 'The model has changed since this build.' })
    expect(trials()).toEqual([])
  })

  it('is aborted by a build that starts, and not kept', async () => {
    // The stand-in's word is its engine's to read at each trial: this one takes 3 s.
    at.model(FIELDS, 'long')
    await at.build()
    at.asked.length = 0
    setTimeout(() => (at.coming.status = 'pending'), 300)
    const started = Date.now()
    expect(await of('wall')).toEqual({ ok: false, message: 'box is being built again.' })
    expect(Date.now() - started).toBeLessThan(2500)
    at.coming.status = null
    expect(await of('wall')).toMatchObject({ ok: true })
  }, 15_000)

  it('runs one trial at a time, and only the newest of those that wait', async () => {
    at.model(FIELDS, 'slow')
    await at.build()
    at.asked.length = 0
    const [first, passed, last] = await Promise.all([of('wall'), of('count'), of('lid')])
    expect(first).toMatchObject({ ok: true })
    expect(passed).toEqual({ ok: false, message: 'Working out what this drives…', again: true })
    expect(last).toMatchObject({ ok: true })
    expect(trials()).toHaveLength(2)
  })

  it('says it is still at it when the answer takes longer than the window waits, and has it the next time', async () => {
    at.model(FIELDS, 'slow')
    await at.build()
    at.asked.length = 0
    drives = new Drives(at.ctx, 20)
    expect(await of('wall')).toEqual({ ok: false, message: 'Working out what this drives…', again: true })
    await new Promise((done) => setTimeout(done, 500))
    expect(await of('wall')).toMatchObject({ ok: true })
    expect(trials()).toHaveLength(1)
  })

  it("keeps what the model's own error answers, until the next build", async () => {
    at.model(FIELDS, 'bad')
    const record = at.records[0]
    record.sources = Object.fromEntries(Object.keys(record.sources).map((name) => [name, 'x']))
    at.host.builds.current = async () => true
    await at.engines.forget(at.item.dir)
    const told = await of('wall')
    expect(told).toEqual({ ok: false, message: "name 'WAL' is not defined" })
    await of('wall')
    expect(trials()).toHaveLength(1)
  })
})
