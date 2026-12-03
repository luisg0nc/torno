import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { factsIn } from './kind'
import { registerMaking } from './making'
import { type Rig, rig } from './testHost'

let one: Rig
beforeEach(() => {
  one = rig()
  registerMaking(one.ctx)
})
afterEach(() => one.close())

const asked = () => one.asked.filter(({ name }) => name === 'laid_out').map(({ args }) => args)
const BOX = { min: [-10, -10, 0], max: [10, 10, 20] }
const making = (more: object): void => one.file('making.json', JSON.stringify({ format: 1, process: 'print', print: { down: '-x' }, ...more }))
const sized = (bed: Record<string, unknown>): string =>
  `# stand-in: plated\n# stand-in-params: ${JSON.stringify(Object.entries(bed).map(([name, value]) => ({ name, default: value })))}`

describe('the print layout of a build', () => {
  it('is an alternate of a build whose model has one beside the assembly, in a file of the build’s folder', async () => {
    const { answer, number } = await one.build('plated')
    expect(answer.alternates).toEqual([{ name: 'printables', label: 'As printed', content: { glb: join(one.outOf(number), 'printables.glb'), version: expect.stringMatching(/^[0-9a-f]{16}$/) } }])
    expect(readFileSync(join(one.outOf(number), 'printables.glb')).toString('latin1', 0, 4)).toBe('glTF')
    expect((await factsIn(one.outOf(number)))!.printed).toEqual({ bed: null, parts: [{ name: 'placeholder', bbox: BOX }] })
    expect(asked()).toEqual([{ downs: {}, bed: null }])
  })

  it('is not there for a model with one layout, whose engine is not asked', async () => {
    const { answer, number } = await one.build('fine')
    expect(answer).not.toHaveProperty('alternates')
    expect(existsSync(join(one.outOf(number), 'printables.glb'))).toBe(false)
    expect(await factsIn(one.outOf(number))).not.toHaveProperty('printed')
    expect(asked()).toEqual([])
  })

  it('lays each piece the way making.json says, a part’s own over the whole’s, and none for what is not printed', async () => {
    making({ parts: { lid: { print: { down: '+z' } }, bearing: { process: 'other' } } })
    await one.build('# stand-in: moved\n# stand-in-print')
    expect(asked()).toEqual([{ downs: { placeholder: [-1, 0, 0], lid: [0, 0, 1] }, bed: null }])
  })

  it('takes the bed from making.json, or else from bed_x and bed_y of Params', async () => {
    making({ bed: [220, 200, 250] })
    const first = await one.build(sized({ bed_x: 180, bed_y: 170 }))
    expect((await factsIn(one.outOf(first.number)))!.printed!.bed).toEqual([220, 200])
    making({})
    const second = await one.build(sized({ bed_x: 180, bed_y: 170 }))
    expect((await factsIn(one.outOf(second.number)))!.printed!.bed).toEqual([180, 170])
    const third = await one.build(sized({ bed_x: 180 }))
    expect((await factsIn(one.outOf(third.number)))!.printed!.bed).toBeNull()
    expect(asked().map((args) => (args as { bed: unknown }).bed)).toEqual([[220, 200], [180, 170], null])
  })

  it('says a bed in making.json that is no bed as an error on it', async () => {
    for (const bed of [[220], [0, 200], 'large', [220, 200, -1]]) {
      making({ bed })
      const { answer } = await one.build('plated')
      expect(answer.problems).toContainEqual({ severity: 'error', code: 'making', message: 'making.json: bed must be [x, y] or [x, y, z] in mm, numbers above 0.' })
    }
    expect(asked().every((args) => (args as { bed: unknown }).bed === null)).toBe(true)
  })

  it('fails no build where the engine cannot lay it out: a warning says so, and there is no alternate', async () => {
    const { answer } = await one.build('unlaid')
    expect(answer.ok).toBe(true)
    expect(answer).not.toHaveProperty('alternates')
    expect(answer.problems).toContainEqual({ severity: 'warning', message: 'As printed could not be drawn: the pieces would not be laid out' })
  })
})
