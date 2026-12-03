import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExportDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { registerExports } from './exports'
import { type Rig, rig } from './testHost'

let t: Rig
let defs: Map<string, ExportDef>

beforeEach(() => {
  t = rig()
  defs = new Map()
  // The context itself, whose engines a reopen replaces.
  t.ctx.host = { ...t.host, exports: { register: (def: ExportDef) => void defs.set(def.id, def) } }
  registerExports(t.ctx)
})
afterEach(() => t.close())

/** By its format: the 3MF's id is `plate-3mf`, since an export's id starts with a letter. */
const of = (id: string): ExportDef => defs.get(id === '3mf' ? 'plate-3mf' : id)!
const PRINTED = { format: 1, process: 'print', material: 'PETG', print: { down: '+x' } }

/** Builds a part, and says what an export is asked with of that build. */
async function built(word = 'fine', making?: object) {
  if (making) t.file('making.json', JSON.stringify(making))
  const { number } = await t.build(word)
  t.asked.length = 0
  return { number, out: t.outOf(number) }
}

const contextOf = (build: { number: number; out: string }, signal = new AbortController().signal) => ({ project: t.project, build, signal })

async function make(id: string, build: { number: number; out: string }, pieces: string[], given: Record<string, unknown> = {}, signal?: AbortSignal) {
  const out = join(t.root, 'set', `${id}-${t.asked.length}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(out, { recursive: true })
  const said: string[] = []
  const options = z.strictObject(of(id).options).parse(given)
  const answer = await of(id).make(t.item, options, { ...contextOf(build, signal), out, pieces, say: (line) => void said.push(line) })
  return { ...answer, out, said, written: readdirSync(out).sort(), read: (name: string) => readFileSync(join(out, name), 'utf8') }
}

const queries = (name: string) => t.asked.filter((one) => one.name === name).map((one) => one.args as Record<string, unknown>)

describe("what torno's parts export as", () => {
  it('registers step, stl and 3mf on parts', () => {
    expect([...defs.values()].map(({ id, kind, name }) => [id, kind, name])).toEqual([
      ['step', 'part', 'STEP'],
      ['stl', 'part', 'STL'],
      ['plate-3mf', 'part', '3MF']
    ])
  })

  it('has one option of STEP, all or each, and the tolerance and angle of a mesh with their limits', () => {
    const read = (id: string, given: object) => z.strictObject(of(id).options).safeParse(given)
    expect(read('step', {}).data).toEqual({ parts: 'all' })
    expect(read('step', { parts: 'each' }).success).toBe(true)
    expect(read('step', { parts: 'some' }).success).toBe(false)
    for (const id of ['stl', '3mf']) {
      expect(read(id, {}).data).toEqual({ tolerance: 0.01, angle: 5 })
      for (const good of [{ tolerance: 0.001 }, { tolerance: 1 }, { angle: 0.5 }, { angle: 45 }]) expect(read(id, good).success).toBe(true)
      for (const bad of [{ tolerance: 0.0009 }, { tolerance: 1.1 }, { angle: 0.4 }, { angle: 46 }]) expect(read(id, bad).success).toBe(false)
    }
  })
})

describe('pieces', () => {
  it("are the parts the build draws", async () => {
    const build = await built('moved')
    for (const id of ['step', 'stl', '3mf']) {
      expect(await of(id).pieces!(t.item, contextOf(build))).toEqual([
        { id: 'lid', name: 'lid' },
        { id: 'placeholder', name: 'placeholder' }
      ])
    }
  })

  it('leave a bought part and one with no solid out of a mesh, and keep them in a STEP', async () => {
    const build = await built('moved')
    const path = join(build.out, 'facts.json')
    const facts = JSON.parse(readFileSync(path, 'utf8')) as { parts: Record<string, object> }
    facts.parts.placeholder = { ...facts.parts.placeholder, reference: true }
    facts.parts.lid = { ...facts.parts.lid, hollow: true }
    writeFileSync(path, JSON.stringify(facts))
    expect(await of('stl').pieces!(t.item, contextOf(build))).toEqual([])
    expect(await of('3mf').pieces!(t.item, contextOf(build))).toEqual([])
    expect((await of('step').pieces!(t.item, contextOf(build))).map((one) => one.id)).toEqual(['lid', 'placeholder'])
  })

  it('say that a build cannot be read', async () => {
    await expect(of('step').pieces!(t.item, contextOf({ number: 9, out: join(t.root, 'nowhere') }))).rejects.toThrow("what is known of box's build #9 cannot be read")
  })
})

describe('make', () => {
  it('writes one STEP of the parts, as the engine made it, and has it checked', async () => {
    const build = await built('moved', PRINTED)
    const made = await make('step', build, ['placeholder', 'lid'])
    expect(made.files).toEqual(['box.step'])
    expect(made.written).toEqual(['box.step'])
    expect(made.read('box.step')).toBe('stand-in step of placeholder, lid\n')
    expect(made.verdict).toBe('STEP: 1 file, read back and checked.')
    // A STEP is of the parts where the layout has them: nothing is turned.
    expect(queries('export')).toEqual([{ layout: 'assembly', format: 'step', parts: ['placeholder', 'lid'], name: 'box' }])
    expect(queries('export_check')).toEqual([{ ...queries('export')[0], path: join(made.out, 'box.step') }])
    expect(made.said).toEqual(['Writing box.step'])
  })

  it('writes a STEP for each part when asked, of the pieces alone', async () => {
    const build = await built('moved')
    expect((await make('step', build, ['placeholder', 'lid'], { parts: 'each' })).files).toEqual(['box-placeholder.step', 'box-lid.step'])
    const one = await make('step', build, ['lid'], { parts: 'each' })
    expect(one.written).toEqual(['box-lid.step'])
    expect(one.read('box-lid.step')).toBe('stand-in step of lid\n')
  })

  it('writes one STL for each part, with the tolerance and angle', async () => {
    const build = await built('moved')
    const made = await make('stl', build, ['placeholder', 'lid'], { tolerance: 0.05, angle: 10 })
    expect(made.files).toEqual(['box-placeholder.stl', 'box-lid.stl'])
    expect(made.verdict).toBe('STL: 2 files, read back and checked.')
    expect(queries('export')).toEqual([
      { layout: 'assembly', format: 'stl', parts: ['placeholder'], tolerance: 0.05, angle: 10 },
      { layout: 'assembly', format: 'stl', parts: ['lid'], tolerance: 0.05, angle: 10 }
    ])
    expect(queries('export_check')).toHaveLength(2)
  })

  it('turns an STL of a printed part so that its down is -Z, and checks it so', async () => {
    const build = await built('moved', { ...PRINTED, parts: { lid: { process: 'machined' } } })
    const made = await make('stl', build, ['placeholder', 'lid'])
    const [turned, drawn] = queries('export')
    expect(turned).toMatchObject({ parts: ['placeholder'], down: { placeholder: [1, 0, 0] } })
    // A machined part is written as it is drawn.
    expect(drawn).not.toHaveProperty('down')
    expect(queries('export_check')[0]).toMatchObject({ down: { placeholder: [1, 0, 0] } })
    expect(made.read('box-placeholder.stl')).toContain('down placeholder=1,0,0')
    expect(made.verdict).toBe('STL: 2 files, read back and checked. As it lies on the bed: placeholder.')
  })

  it('writes a printed part with no down as it is drawn', async () => {
    const build = await built('fine', { format: 1, process: 'print', material: 'PLA' })
    await make('stl', build, ['placeholder'])
    expect(queries('export')[0]).not.toHaveProperty('down')
  })

  it('writes all the parts into one 3MF, each printed one turned', async () => {
    const build = await built('moved', { ...PRINTED, parts: { lid: { print: { down: '+z' } } } })
    const made = await make('3mf', build, ['placeholder', 'lid'])
    expect(made.files).toEqual(['box.3mf'])
    expect(queries('export')).toEqual([
      { layout: 'assembly', format: '3mf', parts: ['placeholder', 'lid'], tolerance: 0.01, angle: 5, down: { placeholder: [1, 0, 0], lid: [0, 0, 1] } }
    ])
    expect(made.verdict).toBe('3MF: 1 file, read back and checked. As they lie on the bed: placeholder and lid.')
  })

  it('names its files the same from build to build', async () => {
    const first = await make('stl', await built('moved'), ['placeholder', 'lid'])
    const second = await make('stl', await built('moved'), ['placeholder', 'lid'])
    expect(second.files).toEqual(first.files)
  })

  it('makes names a file can have, and two parts never one file', async () => {
    const build = await built()
    const path = join(build.out, 'facts.json')
    const facts = JSON.parse(readFileSync(path, 'utf8')) as { parts: Record<string, object> }
    facts.parts = { 'a\\b': facts.parts.placeholder, 'a-b': facts.parts.placeholder, ['é'.repeat(200)]: facts.parts.placeholder }
    writeFileSync(path, JSON.stringify(facts))
    const made = await make('step', build, Object.keys(facts.parts), { parts: 'each' })
    expect(made.files.slice(0, 2)).toEqual(['box-a-b.step', 'box-a-b-2.step'])
    expect(Buffer.byteLength(made.files[2])).toBeLessThanOrEqual(255)
  })

  it('throws, naming the file and why, when a file fails its check', async () => {
    const build = await built('misfiled')
    await expect(make('stl', build, ['placeholder'])).rejects.toThrow('box-placeholder.stl failed its check: the file is not the one that was made')
  })

  it("says the engine's refusal without its layout or folders", async () => {
    const build = await built('unfusable')
    await expect(make('stl', build, ['placeholder'])).rejects.toThrow('placeholder is 2 solids that touch: fuse them in the model, or export 3MF')
  })

  it('builds the part again quietly when no engine holds the build, as after the app was reopened', async () => {
    const build = await built()
    await t.reopen()
    expect((await make('step', build, ['placeholder'])).written).toEqual(['box.step'])
    expect(t.asked.filter((one) => one.op === 'build')).toHaveLength(1)
  })

  it('writes nothing once cancelled', async () => {
    const build = await built()
    const stop = new AbortController()
    stop.abort()
    await expect(make('stl', build, ['placeholder'], {}, stop.signal)).rejects.toThrow()
    expect(queries('export')).toEqual([])
  })
})

describe('advice', () => {
  const advice = async (build: { number: number; out: string }) =>
    Object.fromEntries(await Promise.all(['step', 'stl', '3mf'].map(async (id) => [id, await of(id).advice!(t.item, contextOf(build))] as const)))

  it('says a part with no making.json is written as drawn, and suggests nothing', async () => {
    const as = { line: 'No making.json: the files are as drawn.' }
    expect(await advice(await built())).toEqual({ step: as, stl: as, '3mf': as })
  })

  it('names 3MF for a printed part, with its material', async () => {
    expect(await advice(await built('fine', PRINTED))).toEqual({
      step: null,
      stl: null,
      '3mf': { line: 'Printed in PETG: 3MF carries each part as it lies on the bed.', suggest: { options: { tolerance: 0.01, angle: 5 }, pieces: 'all' } }
    })
  })

  it('names no material where none is said, or the printed parts have several', async () => {
    const line = 'Printed: 3MF carries each part as it lies on the bed.'
    expect((await advice(await built('fine', { format: 1, process: 'print', print: { down: '-z' } })))['3mf']).toMatchObject({ line })
    const two = await built('moved', { ...PRINTED, parts: { lid: { material: 'TPU' } } })
    expect((await advice(two))['3mf']).toMatchObject({ line })
  })

  it('names STEP for a machined part', async () => {
    expect(await advice(await built('fine', { format: 1, process: 'machined' }))).toEqual({
      step: { line: 'Machined: STEP is what a shop takes.', suggest: { options: { parts: 'all' }, pieces: 'all' } },
      stl: null,
      '3mf': null
    })
  })

  it('suggests nothing where one piece is printed and another machined, and each export says why', async () => {
    const as = { line: 'Printed and machined pieces: choose them in the export.' }
    expect(await advice(await built('moved', { ...PRINTED, parts: { lid: { process: 'machined' } } }))).toEqual({ step: as, stl: as, '3mf': as })
  })

  it('suggests nothing where any other two ways meet', async () => {
    const as = { line: 'Pieces made in different ways: choose them in the export.' }
    expect(await advice(await built('moved', { ...PRINTED, parts: { lid: { process: 'cast' } } }))).toEqual({ step: as, stl: as, '3mf': as })
    expect(await advice(await built('moved', { format: 1, process: 'machined', parts: { lid: { process: 'sheet' } } }))).toEqual({ step: as, stl: as, '3mf': as })
  })

  it('names STEP where every piece is machined', async () => {
    const said = await advice(await built('moved', { format: 1, process: 'machined' }))
    expect(said.step).toHaveProperty('suggest')
    expect(said['3mf']).toBeNull()
  })

  it('counts only the pieces that are made: a bought one mixes nothing', async () => {
    const build = await built('moved', { ...PRINTED, parts: { lid: { process: 'machined' } } })
    const path = join(build.out, 'facts.json')
    const facts = JSON.parse(readFileSync(path, 'utf8')) as { parts: Record<string, object> }
    facts.parts.lid = { ...facts.parts.lid, reference: true }
    writeFileSync(path, JSON.stringify(facts))
    const said = await advice(build)
    expect(said['3mf']).toHaveProperty('suggest')
    expect(said.step).toBeNull()
  })

  it('says nothing of a part that is made another way', async () => {
    expect(await advice(await built('fine', { format: 1, process: 'cast' }))).toEqual({ step: null, stl: null, '3mf': null })
  })
})
