import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rig, rig } from './testHost'

let one: Rig
beforeEach(() => {
  one = rig()
})
afterEach(() => one.close())

const model = (...layouts: string[]): string => `# stand-in: fine\n# stand-in-layouts: ${layouts.join(', ')}`

describe('the other layouts of a build', () => {
  it('answer an alternate each, after the first layout: a model with three layouts answers two', async () => {
    const { answer, number } = await one.build(model('sections', 'exploded'))
    expect(answer.alternates).toEqual([
      { name: 'sections', label: 'Sections', content: { glb: join(one.outOf(number), 'layout-sections.glb'), version: expect.stringMatching(/^[0-9a-f]{16}$/) } },
      { name: 'exploded', label: 'Exploded', content: { glb: join(one.outOf(number), 'layout-exploded.glb'), version: expect.stringMatching(/^[0-9a-f]{16}$/) } }
    ])
    for (const name of ['sections', 'exploded']) {
      expect(readFileSync(join(one.outOf(number), `layout-${name}.glb`)).toString('latin1', 0, 4)).toBe('glTF')
    }
    // Drawn with the build: the engine is asked of nothing more.
    expect(one.asked.filter(({ name }) => name === 'laid_out')).toEqual([])
  })

  it('keep the order of the layouts, As printed where the print layout is', async () => {
    const { answer } = await one.build('# stand-in: plated\n# stand-in-layouts: sections')
    expect((answer.alternates ?? []).map(({ name }) => name)).toEqual(['printables', 'sections'])
  })

  it('are none for a model with one layout, whose engine is not asked', async () => {
    const { answer, number } = await one.build('fine')
    expect(answer).not.toHaveProperty('alternates')
    expect(existsSync(join(one.outOf(number), 'layout-sections.glb'))).toBe(false)
  })

  it('give a label of the layout’s name, words apart', async () => {
    const { answer } = await one.build(model('cut-away'))
    expect(answer.alternates![0]).toMatchObject({ name: 'cut-away', label: 'Cut away' })
  })

  it('fail no build where one cannot be drawn: a warning says so and the rest are there', async () => {
    const { answer } = await one.build(model('sections', 'unmeshed', 'exploded'))
    expect(answer.ok).toBe(true)
    expect((answer.alternates ?? []).map(({ name }) => name)).toEqual(['sections', 'exploded'])
    expect(answer.problems).toContainEqual({ severity: 'warning', message: 'Unmeshed could not be drawn: the layout would not be drawn' })
  })

  it('are kept in the facts of the build, with the names of the model', async () => {
    const { number } = await one.build(model('sections'))
    const { factsIn } = await import('./kind')
    expect((await factsIn(one.outOf(number)))!.layouts).toEqual(['assembly', 'sections'])
  })
})
