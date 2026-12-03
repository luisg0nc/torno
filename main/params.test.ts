import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { MainHost } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { partFeatures } from './features'
import { partKind } from './kind'
import { measure } from './measure'
import { listParams, overridesFor, paramLines, registerParams, resetParams, setParam } from './params'
import { FIELDS, type StandInField, testProject, type TestProject } from './paramsHost'

let at: TestProject
beforeEach(() => {
  at = testProject()
  at.model(FIELDS)
})
afterEach(() => at.close())

const set = (name: string, value: unknown) => setParam(at.ctx, at.project, at.item, name, value)
const reset = (name?: string) => resetParams(at.ctx, at.project, at.item, name)
const list = () => listParams(at.ctx, at.project, at.item)
const row = async (name: string) => (await list()).rows.find((one) => one.name === name)!
const kept = (overrides: object) => ({ format: 1, overrides })
const data = () => at.records[0].data as { overrides: unknown; dropped: unknown }
const builds = () => at.asked.filter((one) => one.op === 'build').map((one) => one.overrides)
const keep = (text: string): void => {
  mkdirSync(dirname(at.stored), { recursive: true })
  writeFileSync(at.stored, text)
}
/** The model with one field changed, added or (null) taken out. */
const fields = (name: string, change: Partial<StandInField> | null): StandInField[] =>
  FIELDS.flatMap((one) => (one.name !== name ? [one] : change === null ? [] : [{ ...one, ...change }]))

describe('params.list', () => {
  it('answers nothing of a part with no good build', async () => {
    expect(await list()).toEqual({ build: null, rows: [], dropped: [] })
  })

  it("answers a row for each field of the newest good build, with its unit and its source as the comment says", async () => {
    await at.build()
    const told = await list()
    expect(told.build).toBe(1)
    expect(told.rows.map((one) => [one.name, one.editable, one.value, one.unit, one.source, one.file, one.why])).toEqual([
      ['wall', 'float', 2, 'mm', 'you', null, null],
      ['count', 'int', 4, '', 'assumed', null, null],
      ['lid', 'bool', true, '', '', null, null],
      ['corner', 'choice', 'round', '', 'brief', null, null],
      ['label', null, 'tray', '', '', null, null]
    ])
    expect(told.rows[0]).toMatchObject({ min: 1, max: 6, doc: 'person: the wall' })
    expect(told.rows[3].choices).toEqual(['round', 'square'])
  })

  it('says no source of a size whose comment names none, and takes the unit the field declares', async () => {
    at.model([{ name: 'draft', default: 3, unit: 'deg', doc: 'the draft' }, { name: 'pins', default: 9, type: 'int', editable: 'int', unit: 'count' }])
    await at.build()
    expect((await list()).rows.map((one) => [one.unit, one.source])).toEqual([['°', 'no source'], ['', 'no source']])
  })
})

describe('set and reset', () => {
  beforeEach(() => at.build())

  it("keeps the value with the file's default, asks a build, and shows both on the row", async () => {
    await set('wall', 2.4)
    expect(at.file()).toEqual(kept({ wall: { value: 2.4, default: 2 } }))
    expect(at.requested).toEqual(['box'])
    expect(at.notes).toEqual(['wall set to 2.4'])
    expect(await row('wall')).toMatchObject({ value: 2.4, file: '2', why: null })
    expect(await overridesFor(at.ctx, at.project, at.item)).toEqual({ wall: 2.4 })
    // The model file is never written.
    expect(readFileSync(join(at.item.dir, 'box.py'), 'utf8')).toContain('"default":2')
  })

  it('takes each kind of value', async () => {
    await set('count', 6)
    await set('lid', false)
    await set('corner', 'square')
    expect(await overridesFor(at.ctx, at.project, at.item)).toEqual({ count: 6, lid: false, corner: 'square' })
  })

  it.each<[string, unknown, string]>([
    ['nope', 1, 'nope is not a field of Params'],
    ['label', 'x', 'label cannot be tried'],
    ['wall', '3', 'wall is a float: give a number'],
    ['wall', Number.NaN, 'wall is a float: give a number'],
    ['wall', 7, 'wall is 1 to 6'],
    ['wall', 0.5, 'wall is 1 to 6'],
    ['count', 2.5, 'count is an int: give a whole number'],
    ['lid', 1, 'lid is a bool: give true or false'],
    ['corner', 'oval', 'corner is one of ["round","square"]'],
    ['9lives', 1, 'is not a field of Params']
  ])('refuses %s = %s, in words, and keeps nothing', async (name, value, words) => {
    await expect(set(name, value)).rejects.toThrow(words)
    expect(at.file()).toBeNull()
    expect(at.requested).toEqual([])
  })

  it("lets go of the override when the value is the file's, and asks no build when nothing changes", async () => {
    await set('wall', 2)
    expect(at.requested).toEqual([])
    await set('wall', 3)
    await set('wall', 3)
    expect(at.requested).toEqual(['box'])
    await set('wall', 2)
    expect(at.file()).toEqual(kept({}))
    expect(at.requested).toEqual(['box', 'box'])
  })

  it('resets one field, or all of them, each with a build', async () => {
    await set('wall', 3)
    await set('lid', false)
    at.requested.length = 0
    await reset('wall')
    expect(at.file()).toEqual(kept({ lid: { value: false, default: true } }))
    await set('wall', 3)
    await reset()
    expect(at.file()).toEqual(kept({}))
    expect(at.requested).toEqual(['box', 'box', 'box'])
    await reset()
    await reset('wall')
    expect(at.requested).toHaveLength(3)
  })

  it('keeps two changes made at once', async () => {
    await Promise.all([set('wall', 3), set('count', 5), set('lid', false)])
    expect(await overridesFor(at.ctx, at.project, at.item)).toEqual({ wall: 3, count: 5, lid: false })
  })
})

describe('the file of overrides', () => {
  it('holds at most 200 fields, of names and values an override can be', async () => {
    const overrides: Record<string, unknown> = {
      'no good': { value: 1, default: 1 },
      ['n'.repeat(101)]: { value: 1, default: 1 },
      long: { value: 'x'.repeat(201), default: '' },
      list: { value: [1], default: [] },
      bare: 4
    }
    for (let i = 0; i < 250; i++) overrides[`f${i}`] = { value: i, default: 0 }
    keep(JSON.stringify(kept(overrides)))
    const told = await overridesFor(at.ctx, at.project, at.item)
    expect(Object.keys(told)).toHaveLength(200)
    expect(Object.keys(told)[0]).toBe('f0')
  })

  it.each(['nonsense', 'null', '[]', '{"format": 1, "overrides": 3}'])('holds none when it is %s', async (text) => {
    keep(text)
    expect(await overridesFor(at.ctx, at.project, at.item)).toEqual({})
  })

  it('is not written over when its format is one this torno does not know', async () => {
    const newer = '{"format": 2, "overrides": {}}'
    keep(newer)
    await at.build()
    await expect(set('wall', 3)).rejects.toThrow('format')
    await reset().catch(() => {})
    expect(readFileSync(at.stored, 'utf8')).toBe(newer)
    expect(await overridesFor(at.ctx, at.project, at.item)).toEqual({})
  })
})

describe('builds', () => {
  beforeEach(() => at.build())

  it('are made with the overrides, and the record says which were applied', async () => {
    await set('wall', 2.4)
    await at.build()
    expect(builds()).toEqual([{}, { wall: 2.4 }])
    expect(data()).toMatchObject({ overrides: { wall: { value: 2.4, default: 2 } }, dropped: [] })
    expect(at.records[0].data).toMatchObject({ layout: 'assembly', parts: 1 })
  })

  it('drop the override of a field renamed in the model, with why', async () => {
    await set('wall', 2.4)
    at.model(fields('wall', { name: 'shell' }))
    await at.build()
    expect(at.file()).toEqual(kept({}))
    expect(data()).toEqual(expect.objectContaining({ overrides: {}, dropped: [{ name: 'wall', why: 'wall is not in Params any more' }] }))
    expect((await list()).dropped).toEqual([{ name: 'wall', why: 'wall is not in Params any more' }])
    // The build was of the file already: it is not made again.
    expect(builds()).toHaveLength(2)
  })

  it("drop an override whose default is no longer the file's, and are made again without it: the file wins", async () => {
    await set('wall', 2.4)
    await set('count', 6)
    at.model(fields('wall', { default: 3 }))
    await at.build()
    expect(builds().slice(1)).toEqual([{ wall: 2.4, count: 6 }, { count: 6 }])
    expect(at.file()).toEqual(kept({ count: { value: 6, default: 4 } }))
    expect(data().overrides).toEqual({ count: { value: 6, default: 4 } })
    expect(await row('wall')).toMatchObject({ value: 3, file: null, why: "the file's default of wall is now 3, not 2: the file wins" })
  })

  it('drop an override the engine refuses, with its reason', async () => {
    await set('wall', 2.4)
    at.model(fields('wall', { type: 'bool', editable: 'bool', default: 2 }))
    await at.build()
    expect(at.file()).toEqual(kept({}))
    expect(data().dropped).toEqual([{ name: 'wall', why: 'wall is a bool; 2.4 is not' }])
  })

  it("drop with no word an override that has become the file's value", async () => {
    await set('wall', 3)
    at.model(fields('wall', { default: 3 }))
    // The default changed, to the very value tried: nothing is lost, so nothing is said of it.
    await at.build()
    expect(at.file()).toEqual(kept({}))
    expect(data()).toMatchObject({ overrides: {}, dropped: [] })
  })

  it('drop nothing when they fail or are cancelled', async () => {
    await set('wall', 2.4)
    at.model(fields('wall', null), 'bad')
    await at.build()
    const stop = new AbortController()
    stop.abort()
    await at.build(stop.signal)
    expect(at.file()).toEqual(kept({ wall: { value: 2.4, default: 2 } }))
  })

  it('leave alone what the person tried while they ran', async () => {
    at.model(fields('wall', { default: 2 }), 'slow')
    const running = at.build()
    await new Promise((done) => setTimeout(done, 60))
    await set('wall', 5)
    await running
    expect(at.file()).toEqual(kept({ wall: { value: 5, default: 2 } }))
    expect(data().overrides).toEqual({})
  })

  it('say why a field was dropped until the person says something of it, after a reopen too', async () => {
    await set('wall', 2.4)
    at.model(fields('wall', { default: 3 }))
    await at.build()
    await at.build()
    expect(data().dropped).toHaveLength(1)
    // A reopen: the same project, and a torno that remembers nothing.
    const again = { ...at.ctx, host: { ...at.host } }
    expect((await listParams(again, at.project, at.item)).rows[0].why).toContain('the file wins')
    await set('wall', 4)
    expect((await row('wall')).why).toBeNull()
    await reset('wall')
    await at.build()
    expect(data().dropped).toEqual([])
  })
})

describe('what asks the engine about a build', () => {
  beforeEach(async () => {
    await at.build()
    await set('wall', 2.4)
    await at.build()
    // The person has tried another since: what is asked about is the build on show.
    await set('wall', 5)
    await at.engines.dispose()
    at.ctx.engines = new (at.engines.constructor as typeof import('./engines').Engines)(
      (at.engines as unknown as { start: () => import('./kernel').Kernel }).start
    )
    at.asked.length = 0
  })
  afterEach(() => at.ctx.engines.dispose())

  it('a measurement builds it quietly with the overrides that build was made with', async () => {
    const told = await measure(at.host, at.ctx.engines, at.project, { kind: 'volume', a: 'box/placeholder' })
    expect(told.refused).toBeUndefined()
    expect(builds()).toEqual([{ wall: 2.4 }])
  })

  it('so does what reads its features', async () => {
    const { number } = at.records[0]
    await partFeatures(at.host, at.ctx.engines, 'box/placeholder', at.item, { project: at.project, build: { number, out: at.folder(number) }, signal: new AbortController().signal })
    expect(builds()).toEqual([{ wall: 2.4 }])
  })
})

describe('wentBack', () => {
  const wentBack = (data: unknown) =>
    partKind(at.ctx).wentBack!(at.item, { project: at.project, to: { ...at.records.at(-1)!, data }, signal: new AbortController().signal })

  beforeEach(async () => {
    await at.build()
    await set('count', 6)
  })

  it('makes the overrides those the build gone back to was made with', async () => {
    await wentBack({ layout: 'assembly', parts: 1, overrides: { wall: { value: 3, default: 2 } }, dropped: [] })
    expect(at.file()).toEqual(kept({ wall: { value: 3, default: 2 } }))
  })

  it('leaves none for a build that says of none', async () => {
    await wentBack(undefined)
    expect(at.file()).toEqual(kept({}))
  })

  it("takes only what an override can be of a record's word", async () => {
    await wentBack({ overrides: { 'no good': { value: 1 }, wall: { value: {}, default: 1 }, lid: { value: false, default: true } } })
    expect(at.file()).toEqual(kept({ lid: { value: false, default: true } }))
  })
})

describe('the prompt', () => {
  const lines = () => paramLines(at.ctx, at.project)

  it('says what a part tries, a float as Python writes it', async () => {
    await at.build()
    expect(await lines()).toEqual([])
    await set('wall', 2.4)
    expect(await lines()).toEqual(['box tries Params: wall=2.4 (file 2.0).'])
    await set('count', 6)
    await set('lid', false)
    await set('corner', 'square')
    expect(await lines()).toEqual(['box tries Params: wall=2.4 (file 2.0), count=6 (file 4), lid=false (file true), corner="square" (file "round").'])
  })

  it('cuts the line at 500 characters', async () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`field_number_${i}`, { value: i, default: 0 }]))
    keep(JSON.stringify(kept(many)))
    const [line] = await lines()
    expect(line).toHaveLength(500)
    expect(line.endsWith('…')).toBe(true)
  })
})

describe('registerParams', () => {
  it('answers the window, adds its lines to the prompt and its tool, and asks nothing of a project that is not open', async () => {
    const handled = new Map<string, (body: unknown, ctx: { project: typeof at.project | null }) => unknown>()
    const tools: string[] = []
    const host = {
      ...at.host,
      ui: { handle: (op: string, fn: never) => void handled.set(op, fn), send: () => {} },
      tools: { register: (tool: { name: string }) => void tools.push(tool.name) }
    } as unknown as MainHost
    const ctx = { ...at.ctx, host }
    registerParams(ctx)
    expect([...handled.keys()]).toEqual(['params.list', 'params.set', 'params.reset', 'params.drives'])
    expect(tools).toEqual(['try_params'])
    expect(ctx.lines).toHaveLength(1)
    await at.build()
    const ask = (op: string, body: unknown) => handled.get(op)!(body, { project: at.project }) as Promise<unknown>
    await ask('params.set', { item: 'box', name: 'wall', value: 3 })
    expect(await ask('params.list', { item: 'box' })).toMatchObject({ build: 1 })
    await ask('params.reset', { item: 'box' })
    expect(at.file()).toEqual(kept({}))
    await expect(ask('params.list', { item: 'todo' })).rejects.toThrow('not a torno part')
    await expect(ask('params.list', { item: '../box' })).rejects.toThrow('no item')
    await expect(ask('params.set', null)).rejects.toThrow()
    await expect(async () => handled.get('params.list')!({ item: 'box' }, { project: null })).rejects.toThrow('No project')
  })
})
