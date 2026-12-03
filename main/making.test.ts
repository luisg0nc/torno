import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildProblem } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TornoCtx } from './context'
import { MAKING_MAX_BYTES, readMaking, registerMaking, unknownParts } from './making'
import { type Rig, rig } from './testHost'

const FILE = {
  format: 1,
  process: 'print',
  material: 'PETG',
  print: { down: '-z', walls_mm: 1.2, top_bottom_mm: 0.8, infill: { percent: 20, pattern: 'gyroid' }, layer_mm: 0.2 },
  parts: { lid: { print: { down: '+z' } } },
  note: "Printed on the lid's top face, so the snap lip has no overhang."
}

const read = (value: unknown) => readMaking(typeof value === 'string' ? value : JSON.stringify(value), 'box')
const errors = (...messages: string[]) => messages.map((message) => ({ severity: 'error', code: 'making', message }))
const warnings = (...messages: string[]) => messages.map((message) => ({ severity: 'warning', code: 'making', message }))
const said = (problems: BuildProblem[]) => problems.map(({ severity, message }) => `${severity}: ${message}`)

describe('reading making.json', () => {
  it('reads the whole and each part named, filled from the whole, with down as a unit vector', () => {
    const { making, problems } = read(FILE)
    expect(problems).toEqual([])
    const print = { down: [0, 0, -1], walls_mm: 1.2, top_bottom_mm: 0.8, infill: { percent: 20, pattern: 'gyroid' }, layer_mm: 0.2 }
    expect(making!.whole).toEqual({ process: 'print', material: 'PETG', print, note: FILE.note })
    expect(making!.parts).toEqual({ lid: { process: 'print', material: 'PETG', print: { ...print, down: [0, 0, 1] }, note: FILE.note } })
  })

  it('takes three numbers for down, of any length', () => {
    expect(read({ format: 1, process: 'print', print: { down: [0, 3, -4] } }).making!.whole.print!.down).toEqual([0, 0.6, -0.8])
    expect(read({ format: 1, process: 'print', print: { down: [1e308, 1e308, 0] } }).making!.whole.print!.down![0]).toBeCloseTo(Math.SQRT1_2)
  })

  it('says one warning of no file, naming the item, and reads none', () => {
    expect(readMaking(null, 'box')).toEqual({ making: null, problems: warnings('No making.json: how box is made is not said.') })
  })

  it('refuses what is not JSON, what is no object and what is over 64 KiB, as errors', () => {
    for (const text of ['{ format: 1', '[1]', 'null', JSON.stringify({ format: 1, process: 'other', note: 'x'.repeat(MAKING_MAX_BYTES) })]) {
      const { making, problems } = read(text)
      expect(making, text.slice(0, 20)).toBeNull()
      expect(problems).toHaveLength(1)
      expect(problems[0]).toMatchObject({ severity: 'error', code: 'making' })
      expect(problems[0].message).toContain('making.json')
    }
    // The limit is of bytes, and a file of just that is read.
    const edge = JSON.stringify({ format: 1, process: 'other' }).padEnd(MAKING_MAX_BYTES, ' ')
    expect(read(edge).making).not.toBeNull()
    expect(read(`${edge} `).making).toBeNull()
  })

  it('reads a format above 1 as none, with a warning', () => {
    expect(read({ ...FILE, format: 2 })).toEqual({ making: null, problems: warnings('making.json was written by a newer torno (format 2)') })
  })

  it('says a format that is missing or is not 1, and reads the rest', () => {
    const { making, problems } = read({ process: 'cast' })
    expect(problems).toEqual(errors('making.json: format must be 1.'))
    expect(making!.whole.process).toBe('cast')
  })

  it('says a process that is not one of the five as an error on it, reads the rest, and says nothing else of it', () => {
    const { making, problems } = read({ ...FILE, process: 'printed', parts: undefined })
    expect(problems).toEqual(errors('making.json: process must be one of print, machined, sheet, cast, other.'))
    expect(making!.whole).toEqual({ process: 'other', material: 'PETG', note: FILE.note })
  })

  it('says a process that is not said', () => {
    expect(read({ format: 1 }).problems).toEqual(errors('making.json: process must be one of print, machined, sheet, cast, other.'))
  })

  it.each([[''], ['  '], ['x'.repeat(61)], ['PE\nTG'], [7]])('says the material %j as an error on it and reads none', (material) => {
    const { making, problems } = read({ format: 1, process: 'cast', material })
    expect(problems).toEqual(errors('making.json: material must be 1 to 60 characters on one line.'))
    expect(making!.whole).toEqual({ process: 'cast', material: null })
  })

  it('takes a material of 60 characters, and none as not said', () => {
    expect(read({ format: 1, process: 'cast', material: 'x'.repeat(60) }).problems).toEqual([])
    expect(read({ format: 1, process: 'cast', material: null })).toMatchObject({ problems: [], making: { whole: { material: null } } })
  })

  it('warns of print with another process, and leaves it out', () => {
    const { making, problems } = read({ format: 1, process: 'machined', print: { down: '-z' } })
    expect(problems).toEqual(warnings('making.json: print is not used, since the process is machined.'))
    expect(making!.whole).not.toHaveProperty('print')
  })

  it('warns of a print with no down, once for the whole, and of a part that is the only print', () => {
    expect(read({ format: 1, process: 'print' })).toMatchObject({
      problems: warnings('making.json: print.down is not said, so no face is looked for on the bed.'),
      making: { whole: { print: { down: null } } }
    })
    expect(said(read({ format: 1, process: 'print', parts: { lid: { material: 'PLA' } } }).problems)).toHaveLength(1)
    expect(read({ format: 1, process: 'machined', parts: { lid: { process: 'print' } } }).problems).toEqual(
      warnings('making.json: parts.lid.print.down is not said, so no face is looked for on the bed.')
    )
  })

  it.each([['down'], ['-w'], [[0, 0, 0]], [[0, 1]], [[0, 'a', 1]], [[0, 0, null]]])('says down %j as an error, and has none', (down) => {
    const { making, problems } = read({ format: 1, process: 'print', print: { down } })
    expect(problems).toEqual(errors('making.json: print.down must be +x, -x, +y, -y, +z or -z, or three numbers not all zero.'))
    expect(making!.whole.print).toEqual({ down: null })
  })

  it.each([
    ['walls_mm', 0.09, 0.1, 20, 20.1, 'print.walls_mm must be a number from 0.1 to 20.'],
    ['top_bottom_mm', -0.1, 0, 20, 21, 'print.top_bottom_mm must be a number from 0 to 20.'],
    ['layer_mm', 0.009, 0.01, 2, 2.1, 'print.layer_mm must be a number from 0.01 to 2.']
  ])('holds print.%s to its range', (key, under, least, most, over, words) => {
    for (const value of [under, over, '1']) {
      const { making, problems } = read({ format: 1, process: 'print', print: { down: '-z', [key]: value } })
      expect(problems).toEqual(errors(`making.json: ${words}`))
      expect(making!.whole.print).toEqual({ down: [0, 0, -1] })
    }
    for (const value of [least, most]) {
      expect(read({ format: 1, process: 'print', print: { down: '-z', [key]: value } })).toMatchObject({ problems: [], making: { whole: { print: { [key]: value } } } })
    }
  })

  it('holds the infill to a percent from 0 to 100 and one of the patterns, and leaves out one that is not whole', () => {
    const infill = (value: unknown) => read({ format: 1, process: 'print', print: { down: '-z', infill: value } })
    expect(infill({ percent: 101, pattern: 'grid' }).problems).toEqual(errors('making.json: print.infill.percent must be a number from 0 to 100.'))
    expect(said(infill({ percent: 10, pattern: 'wavy' }).problems)).toEqual([
      'error: making.json: print.infill.pattern must be one of grid, lines, triangles, cubic, gyroid, honeycomb, concentric, other.'
    ])
    expect(infill({ percent: 10 }).making!.whole.print).not.toHaveProperty('infill')
    expect(infill(20).problems).toEqual(errors('making.json: print.infill must be an object with percent and pattern.'))
    expect(infill({ percent: 0, pattern: 'other' }).problems).toEqual([])
  })

  it('holds a sheet to a thickness from 0.1 to 50, and warns of one with another process', () => {
    expect(read({ format: 1, process: 'sheet', sheet: { thickness_mm: 1.5 } })).toMatchObject({ problems: [], making: { whole: { sheet: { thickness_mm: 1.5 } } } })
    for (const thickness_mm of [0.05, 51, undefined]) {
      const { making, problems } = read({ format: 1, process: 'sheet', sheet: { thickness_mm } })
      expect(problems).toEqual(errors('making.json: sheet.thickness_mm must be a number from 0.1 to 50.'))
      expect(making!.whole).not.toHaveProperty('sheet')
    }
    expect(read({ format: 1, process: 'cast', sheet: { thickness_mm: 2 } }).problems).toEqual(warnings('making.json: sheet is not used, since the process is cast.'))
  })

  it('says a field of a part by its name, and leaves the part what the whole says', () => {
    const { making, problems } = read({ ...FILE, parts: { lid: { process: 'printed', material: '' } } })
    expect(problems).toEqual(
      errors(
        'making.json: parts.lid.process must be one of print, machined, sheet, cast, other.',
        'making.json: parts.lid.material must be 1 to 60 characters on one line.'
      )
    )
    expect(making!.parts.lid).toMatchObject({ process: 'print', material: 'PETG' })
  })

  it('has no way down for a part whose own is wrong, rather than the one of the whole', () => {
    expect(read({ ...FILE, parts: { lid: { print: { down: 'up' } } } }).making!.parts.lid.print!.down).toBeNull()
  })

  it('says what is not an object where one is meant', () => {
    expect(said(read({ format: 1, process: 'print', print: '-z', parts: { lid: 3 }, note: 4 }).problems)).toEqual([
      'error: making.json: print must be an object.',
      'error: making.json: note must be text.',
      'error: making.json: parts.lid must be an object.',
      'warning: making.json: print.down is not said, so no face is looked for on the bed.'
    ])
    expect(read({ format: 1, process: 'cast', parts: [] }).problems).toEqual(errors('making.json: parts must be an object, by part name.'))
  })

  it('warns of a key it does not know, and keeps it', () => {
    const { making, problems } = read({
      format: 1, process: 'print', colour: 'red',
      print: { down: '-z', brim: true, infill: { percent: 5, pattern: 'grid', angle: 45 } },
      parts: { lid: { finish: 'matte' } }
    })
    expect(problems).toEqual(
      warnings(
        'making.json: colour is not a key torno knows.',
        'making.json: print.brim is not a key torno knows.',
        'making.json: print.infill.angle is not a key torno knows.',
        'making.json: parts.lid.finish is not a key torno knows.'
      )
    )
    expect(making!.whole).toMatchObject({ colour: 'red', print: { brim: true, infill: { angle: 45 } } })
    expect(making!.parts.lid).toMatchObject({ colour: 'red', finish: 'matte' })
  })

  it('warns of a part the build has none of', () => {
    const { making } = read({ ...FILE, parts: { lid: {}, constructor: {} } })
    expect(unknownParts(making, ['tub', 'lid'])).toEqual(warnings('making.json: parts.constructor: the build has no part constructor.'))
    expect(unknownParts(null, ['tub'])).toEqual([])
  })
})

describe('making in a build', () => {
  let one: Rig
  beforeEach(() => {
    one = rig()
  })
  afterEach(() => one.close())

  const making = (value: unknown) => one.file('making.json', typeof value === 'string' ? value : JSON.stringify(value))

  it('is ok and drawn with one warning where there is no making.json, and writes the prints of the faces', async () => {
    const { answer, number } = await one.build()
    expect(answer).toMatchObject({ ok: true, scene: { version: expect.any(String) }, problems: warnings('No making.json: how box is made is not said.') })
    expect(one.json(number, 'prints.json')).toMatchObject({ layout: 'assembly', parts: { placeholder: expect.any(Array) } })
    expect((one.json(number, 'prints.json') as { parts: { placeholder: unknown[] } }).parts.placeholder).toHaveLength(6)
    expect(one.json(number, 'facts.json')).not.toHaveProperty('making')
    expect(one.asked.filter((q) => q.name === 'bed')).toEqual([])
  })

  it.each([
    ['not JSON', '{'],
    ['with a process that is not one', { format: 1, process: 'printed' }],
    ['of a newer torno', { format: 2 }],
    ['over 64 KiB', ' '.repeat(MAKING_MAX_BYTES + 1)]
  ])('is ok and drawn with a making.json %s', async (_what, value) => {
    making(value)
    const { answer } = await one.build()
    expect(answer).toMatchObject({ ok: true, scene: { version: expect.any(String) } })
    expect(answer.problems).toHaveLength(1)
    expect(answer.problems![0].code).toBe('making')
  })

  it('keeps in facts.json how each part drawn is made, with the face the engine says lies on the bed', async () => {
    making({ format: 1, process: 'print', material: 'PLA', print: { down: '-z' } })
    const { answer, number } = await one.build('moved')
    expect(answer.problems).toEqual([])
    const made = { process: 'print', material: 'PLA', print: { down: [0, 0, -1] }, bed: { face: 4 } }
    expect(one.json(number, 'facts.json')).toMatchObject({ making: { parts: { placeholder: made, lid: made } } })
    expect(one.asked.filter((q) => q.name === 'bed').map((q) => q.args)).toEqual([
      { layout: 'assembly', part: 'lid', down: [0, 0, -1] },
      { layout: 'assembly', part: 'placeholder', down: [0, 0, -1] }
    ])
    // Where the engine moved a part for display is kept with the prints, to be taken out again when they are carried.
    expect(one.json(number, 'prints.json')).toMatchObject({ arranged: { lid: [30, 0, 0] } })
  })

  it("warns, in the engine's words, of a down with no flat face on the bed", async () => {
    making({ format: 1, process: 'print', print: { down: [0, 1, 1] } })
    const { answer, number } = await one.build()
    expect(answer).toMatchObject({ ok: true, scene: { version: expect.any(String) } })
    const why = 'No flat face of placeholder lies on the bed with (0, 0.707, 0.707) down'
    expect(answer.problems).toEqual([{ severity: 'warning', code: 'making', ref: 'box/placeholder', message: why }])
    expect(one.json(number, 'facts.json')).toMatchObject({ making: { parts: { placeholder: { bed: { face: null, why } } } } })
  })

  it('asks for no bed of a part that is not printed, and warns of one making.json names that is not there', async () => {
    making({ format: 1, process: 'print', print: { down: '-z' }, parts: { placeholder: { process: 'machined' }, lid: {} } })
    const { answer, number } = await one.build()
    expect(answer.problems).toEqual(warnings('making.json: parts.lid: the build has no part lid.'))
    expect(one.asked.filter((q) => q.name === 'bed')).toEqual([])
    expect(one.json(number, 'facts.json')).toMatchObject({ making: { parts: { placeholder: { process: 'machined' } } } })
  })

  it('does not follow a making.json the app did not read', async () => {
    one.file('real.json', JSON.stringify({ format: 1, process: 'cast' }))
    symlinkSync(join(one.item.dir, 'real.json'), join(one.item.dir, 'making.json'))
    const { answer, number } = await one.build('fine', { skipped: [{ path: 'making.json', why: 'it is a link out' }] })
    expect(answer.problems).toEqual(errors('making.json is not a source of this build: it is a link out'))
    expect(one.json(number, 'facts.json')).not.toHaveProperty('making')
  })

  it("does not take a skipped shared file at making.json's path for the item's", async () => {
    const shared = { path: 'making.json', why: 'a shared file that is a link', shared: true as const }
    const { answer } = await one.build('fine', { skipped: [shared] })
    expect(answer.problems).toEqual(warnings('No making.json: how box is made is not said.'))
    const both = await one.build('fine', { skipped: [shared, { path: 'making.json', why: 'it is a link out' }] })
    expect(both.answer.problems).toEqual(errors('making.json is not a source of this build: it is a link out'))
  })

  it('says one warning of a new part, which builds to nothing and has no prints', async () => {
    const { answer, number } = await one.build('# nothing yet')
    expect(answer).toMatchObject({ ok: true, problems: warnings('No making.json: how box is made is not said.') })
    expect(answer).not.toHaveProperty('scene')
    expect(one.files(number)).toEqual(['facts.json', 'params.json'])
  })
})

describe('the line of a prompt', () => {
  let one: Rig
  beforeEach(() => {
    one = rig()
  })
  afterEach(() => one.close())

  const lines = async (): Promise<string[]> => {
    const ctx: TornoCtx = { host: one.host, engines: one.engines, lines: [] }
    registerMaking(ctx)
    return (await Promise.all(ctx.lines.map((area) => area(one.project)))).flat()
  }

  it('names each part with no making.json, until it is written', async () => {
    expect(await lines()).toEqual(['box: no making.json; settle how it is made before designing (torno-making).'])
    one.file('making.json', '{')
    expect(await lines()).toEqual([])
  })

  it("names at most 5, and only torno's parts", async () => {
    for (const [id, toolkit, kind] of [['a', 'torno', 'part'], ['b', 'pino', 'part'], ['c', 'torno', 'scan'], ['d', 'torno', 'part'], ['e', 'torno', 'part'], ['f', 'torno', 'part'], ['g', 'torno', 'part'], ['h', 'torno', 'part']]) {
      const dir = join(one.root, id)
      mkdirSync(dir)
      one.items.push({ id, toolkit, kind, dir })
    }
    writeFileSync(join(one.root, 'a', 'making.json'), '{}')
    rmSync(join(one.root, 'h'), { recursive: true })
    expect((await lines()).map((line) => line.split(':')[0])).toEqual(['box', 'd', 'e', 'f', 'g'])
  })
})
