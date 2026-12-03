import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildProblems, registerChecks } from './checks'
import type { EngineScene, ModelCheck } from './kernel'
import { type Rig, rig } from './testHost'

const ITEM = { id: 'box', toolkit: 'torno', kind: 'part', dir: '/p/box' }

const check = (over: Partial<ModelCheck>): ModelCheck => ({
  name: 'walls',
  kind: 'thin',
  args: { a: 'lid', min: 1.2 },
  value: 0.8,
  unit: 'mm',
  bounds: { min: 1.2, max: null },
  pass: false,
  status: 'fail',
  exact: false,
  ...over
})
const passing = check({ name: 'one solid', kind: 'solids', args: { a: 'lid', equals: 1 }, value: 1, unit: 'solids', bounds: { min: 1, max: 1 }, pass: true, status: 'pass', exact: true })
const sceneWith = (checks: ModelCheck[], parts = ['lid']): EngineScene =>
  ({ layout: 'assembly', layouts: ['assembly'], parts: parts.map((name) => ({ name, layout: 'assembly' })), checks }) as unknown as EngineScene
const problemsOf = (checks: ModelCheck[], parts?: string[]) => buildProblems({} as never, ITEM, sceneWith(checks, parts), null)

describe('the model checks of a build', () => {
  it('makes a warning of one that fails, on its part, and one note of all that pass', () => {
    expect(problemsOf([passing, check({}), check({ name: 'gap', status: 'pass', pass: true })])).toEqual([
      { severity: 'warning', code: 'check:thin', ref: 'box/lid', message: 'Model check walls fails: 0.8 mm (approximate), wanted at least 1.2 mm.' },
      { severity: 'info', code: 'checks-pass', message: '2 model checks pass: one solid, gap' }
    ])
  })

  it('says one passing check in the singular, and no note where none passes', () => {
    expect(problemsOf([passing])).toEqual([{ severity: 'info', code: 'checks-pass', message: '1 model check passes: one solid' }])
    expect(problemsOf([check({})]).map((one) => one.severity)).toEqual(['warning'])
  })

  it('names the passing checks while they fit the line the app tells a problem in, each whole, and counts the rest', () => {
    const many = Array.from({ length: 20 }, (_, i) => check({ name: `the wall\nnumber ${i} of the tub`, status: 'pass', pass: true }))
    const [{ message }] = problemsOf(many)
    expect(message).toBe(
      '20 model checks pass: the wall number 0 of the tub, the wall number 1 of the tub, the wall number 2 of the tub, the wall number 3 of the tub, and 16 more'
    )
    // The app cuts a line at 200 characters, its own head of up to 23 with it.
    expect(message.length).toBeLessThanOrEqual(175)
  })

  it('names none where not even the first fits', () => {
    expect(problemsOf([check({ name: 'x'.repeat(300), status: 'pass', pass: true }), passing])[0].message).toBe('2 model checks pass')
  })

  it('warns of one that could not be measured or was not run, with why, failing ones first', () => {
    const told = problemsOf([
      passing,
      check({ name: 'late', status: 'not run', value: null, reason: 'the 10 s for checks ran out' }),
      check({ name: 'odd', status: 'error', value: null, reason: 'lid is not a solid' }),
      check({})
    ])
    expect(told.map((one) => [one.severity, one.message])).toEqual([
      ['warning', 'Model check walls fails: 0.8 mm (approximate), wanted at least 1.2 mm.'],
      ['warning', 'Model check late was not run: the 10 s for checks ran out.'],
      ['warning', 'Model check odd could not be measured: lid is not a solid.'],
      ['info', '1 model check passes: one solid']
    ])
  })

  it('gives no ref for a group, a part the drawn layout lacks, or a check of the whole layout', () => {
    const told = problemsOf([check({ args: { a: 'shells', min: 1 } }), check({ name: 'bed', kind: 'bed', args: { size: [200, 200, 200] } })])
    expect(told.map((one) => one.ref)).toEqual([undefined, undefined])
  })

  it('says a thin check that found no wall in words, and of a build with no checks nothing', () => {
    expect(problemsOf([check({ status: 'fail', value: null })])[0].message).toBe('Model check walls fails: none found by sampling, wanted at least 1.2 mm.')
    expect(problemsOf([])).toEqual([])
    expect(buildProblems({} as never, ITEM, {} as EngineScene, null)).toEqual([])
  })
})

describe('through a build on the stand-in', () => {
  let one: Rig
  beforeEach(() => (one = rig()))
  afterEach(() => one.close())

  const facts = (number: number): { checks?: Array<{ name: string }> } => JSON.parse(readFileSync(join(one.outOf(number), 'facts.json'), 'utf8')) as { checks?: Array<{ name: string }> }

  it('keeps each check in facts.json, and lists the note of the passing ones after every other problem', async () => {
    const { answer, number } = await one.build('checked')
    expect(answer.ok).toBe(true)
    expect(facts(number).checks!.map((c) => c.name)).toEqual(['one solid', 'walls'])
    expect(answer.problems!.map((p) => [p.severity, p.code])).toEqual([
      ['warning', 'check:thin'],
      // No making.json: its warning comes before the pass, which says nothing to do.
      ['warning', 'making'],
      ['info', 'checks-pass']
    ])
    expect(answer.problems![0].ref).toBe('box/placeholder')
  })

  it("gives a failed build the diagnosis in the engine's words, with no ref", async () => {
    const { answer } = await one.build('fillet')
    expect(answer.ok).toBe(false)
    expect(answer.problems).toHaveLength(2)
    expect(answer.problems![0]).toEqual({ message: 'ValueError: Failed creating a fillet with radius of 30' })
    expect(answer.problems![1]).toMatchObject({ code: 'diagnosis' })
    expect(answer.problems![1].ref).toBeUndefined()
    expect(answer.problems![1].message).toBe(
      'Why: fillet R30 of 1 edge: the edge works up to R19.999 (fail at R20, bisected to 0.001 mm).\n' +
        'Edges (local: numbered by their place in the fillet call, from 0; ends in the frame of the shape filleted):\n' +
        '0: line, 20 mm, along Z, between 2 planes, (-10, -10, -10) to (-10, -10, 10)'
    )
  })

  it('says in each prompt which checks of a part fail, by kind', async () => {
    const ctx = { ...one.ctx, lines: [] as typeof one.ctx.lines, host: { ...one.host, tools: { register: () => {} } } as unknown as typeof one.host }
    registerChecks(ctx)
    const said = async () => (await Promise.all(ctx.lines.map((line) => line(one.project)))).flat()
    expect(await said()).toEqual([])
    await one.build('checked')
    expect(await said()).toEqual(['box: 1 model check fails (thin).'])
    await one.build('fine')
    expect(await said()).toEqual([])
  })
})
