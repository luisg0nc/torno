// What a part needs to be made (`KindDef.needs`). `test/fixtures/needs/` holds two models of this repository and the
// `facts.json` that the real engine's build of each wrote: `box`, the manual's box with a lid and four bought screws,
// and `clamp`, whose pieces are made in different ways.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ItemInfo, MainHost, Need, ProjectRef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TornoCtx } from './context'
import { type Facts, partKind } from './kind'
import { type Rig, rig } from './testHost'

const FIXTURES = join(__dirname, '../test/fixtures/needs')

const project: ProjectRef = { id: 'p1', dir: '/nowhere', name: 'lamp' }
/** `needs` reads the build's folder and nothing else: no host, no engine. */
const kind = partKind({ host: {} as MainHost, engines: {} as TornoCtx['engines'], lines: [] })

let root: string
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'molda-torno-needs-'))))
afterEach(() => rmSync(root, { recursive: true, force: true }))

const item = (id: string): ItemInfo => ({ id, toolkit: 'torno', kind: 'part', dir: join(root, id) })
const needsIn = (out: string, id = 'box', signal = new AbortController().signal): Promise<Need[]> =>
  kind.needs!(item(id), { project, build: { number: 1, out }, signal })

/** A build's folder whose `facts.json` is this text. */
function folder(text: string): string {
  const out = join(root, 'out')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'facts.json'), text)
  return out
}

/** A build of parts of 1000 mm³ each, with what else each says, made as `making` says. */
function built(parts: Record<string, Partial<Facts['parts'][string]>>, making?: Record<string, { process: string; material: string | null; [key: string]: unknown }>): string {
  return folder(
    JSON.stringify({
      layout: 'assembly',
      parts: Object.fromEntries(Object.entries(parts).map(([name, one]) => [name, { faces: 6, edges: 12, volume: 1000, ...one }])),
      ...(making ? { making: { parts: making } } : {})
    })
  )
}

const printed = (material: string | null) => ({ process: 'print', material })
const buys = (needs: Need[]): Need[] => needs.filter((need) => need.group === 'buy')
const CEILING = 'At most for the parts as solids. Infill uses less; supports, brim and purge are extra.'

describe('what a part needs', () => {
  it('of the box with a lid: the filament it takes at most, and a line to make each part, with nothing of the bought screws', async () => {
    const made = 'Printed in PETG. 1.2 mm walls, 0.8 mm top and bottom, 20% gyroid infill, 0.2 mm layers.'
    // (15550.3 + 8757.0) mm³ × 1.29 g/cm³ = 31.4 g
    await expect(needsIn(join(FIXTURES, 'box'))).resolves.toEqual([
      { key: 'material:petg', same: 'material:petg', group: 'buy', count: 32, unit: 'g', name: 'PETG filament', words: CEILING },
      { key: 'make:tub', ref: 'box/tub', group: 'make', count: 1, name: 'Tub', words: made },
      { key: 'make:lid', ref: 'box/lid', group: 'make', count: 1, name: 'Lid', words: made }
    ])
  })

  it('adds up a material over the printed parts, however it is cased, and buys none for what is not printed or has no density', async () => {
    const needs = await needsIn(join(FIXTURES, 'clamp'), 'clamp')
    // base and arm_left: 16000 mm³ × 1.25 = 20 g. jaw, "petg": 1600 mm³ × 1.29 = 2.06 g.
    expect(buys(needs)).toEqual([
      { key: 'material:pla', same: 'material:pla', group: 'buy', count: 20, unit: 'g', name: 'PLA filament', words: CEILING },
      { key: 'material:petg', same: 'material:petg', group: 'buy', count: 3, unit: 'g', name: 'PETG filament', words: CEILING }
    ])
    expect(needs.filter((need) => need.group === 'make').map((need) => [need.name, need.words])).toEqual([
      ['Base', 'Printed in PLA.'],
      ['Arm left', 'Printed in PLA.'],
      ['Jaw', 'Printed in petg.'],
      ['Pin', 'Machined from Steel.'],
      ['Gasket', 'Made from 1 mm sheet in Rubber.'],
      ['Knob', 'Printed in Wood filament.']
    ])
  })

  it.each([
    ['PLA', 'pla', 'PLA', 125],
    ['PETG', 'petg', 'PETG', 129],
    ['ABS', 'abs', 'ABS', 107],
    ['ASA', 'asa', 'ASA', 108],
    ['TPU', 'tpu', 'TPU', 125],
    ['Nylon', 'nylon', 'Nylon', 116],
    ['PA', 'nylon', 'Nylon', 116],
    ['PA6', 'pa6', 'PA6', 116],
    ['pa12', 'pa12', 'PA12', 103],
    [' PC ', 'pc', 'PC', 122]
  ])('knows the density of %j', async (written, slug, label, grams) => {
    const needs = await needsIn(built({ a: { volume: 100_000 } }, { a: printed(written) }))
    expect(buys(needs)).toEqual([expect.objectContaining({ same: `material:${slug}`, name: `${label} filament`, count: grams, unit: 'g' })])
  })

  it('rounds up to a whole gram, and not past a whole one for the last digit of a sum', async () => {
    expect(buys(await needsIn(built({ a: { volume: 10 } }, { a: printed('PLA') })))[0]!.count).toBe(1)
    // 100000.00000001 mm³ × 1.25 is 125.0000000125 g.
    expect(buys(await needsIn(built({ a: { volume: 100_000.00000001 } }, { a: printed('PLA') })))[0]!.count).toBe(125)
  })

  it.each([['PLA-CF'], ['resin'], ['constructor'], [null]])('buys nothing for a print in %j, whose density it does not know', async (material) => {
    const needs = await needsIn(built({ a: {} }, { a: printed(material) }))
    expect(needs.map((need) => need.group)).toEqual(['make'])
  })

  it('says no ceiling for a material one of whose parts has no volume', async () => {
    const out = built({ a: {}, b: { volume: undefined }, c: {} }, { a: printed('PLA'), b: printed('PLA'), c: printed('ABS') })
    expect(buys(await needsIn(out)).map((need) => need.name)).toEqual(['ABS filament'])
  })

  it('buys nothing of a material whose only printed parts have no volume or a volume of 0', async () => {
    const out = built({ a: { volume: undefined }, b: { volume: 0 } }, { a: printed('PLA'), b: printed('PETG') })
    expect(buys(await needsIn(out))).toEqual([])
  })

  it('says of each process what the build says of it', async () => {
    const out = built(
      { plain: {}, lines: {}, cast: {}, machined: {}, sheet: {}, other: {}, unknown: {} },
      {
        plain: printed(null),
        lines: { ...printed('PLA'), print: { down: null, walls_mm: 2, infill: { percent: 40, pattern: 'other' } } },
        cast: { process: 'cast', material: 'Bronze' },
        machined: { process: 'machined', material: null },
        sheet: { process: 'sheet', material: null },
        other: { process: 'other', material: 'Oak' },
        unknown: { process: 'other', material: null }
      }
    )
    expect((await needsIn(out)).filter((need) => need.group === 'make').map((need) => need.words)).toEqual([
      'Printed. The material is not said.',
      'Printed in PLA. 2 mm walls, 40% infill.',
      'Cast in Bronze.',
      'Machined. The material is not said.',
      'Made from sheet. The material is not said.',
      'Made of Oak.',
      'How it is made is not said.'
    ])
  })

  it('lists the parts of a build with no making.json, and buys nothing for them', async () => {
    await expect(needsIn(built({ lid: {} }))).resolves.toEqual([{ key: 'make:lid', ref: 'box/lid', group: 'make', count: 1, name: 'Lid', words: 'How it is made is not said.' }])
  })

  it('lists no bought part and no part with no solid', async () => {
    const out = built({ a: {}, board: { reference: true }, sheet: { hollow: true } }, { a: printed('PLA'), board: printed('PLA'), sheet: printed('PLA') })
    const needs = await needsIn(out)
    expect(needs.map((need) => need.key)).toEqual(['material:pla', 'make:a'])
    expect(needs[0]!.count).toBe(2)
  })

  it('gives a part whose name is no key one of its own, the same at every build, and a name in plain words', async () => {
    const names = ['top plate', 'tampa-de_cima', 'é', 'x'.repeat(120)]
    const of = async (volume: number): Promise<Need[]> => needsIn(built(Object.fromEntries(names.map((name) => [name, { volume }]))))
    const first = await of(1000)
    expect(first.map((need) => need.name)).toEqual(['Top plate', 'Tampa de cima', 'É', `X${'x'.repeat(119)}`])
    for (const { key } of first) expect(key).toMatch(/^[\x21-\x7e]{1,100}$/)
    expect(new Set(first.map((need) => need.key)).size).toBe(names.length)
    expect((await of(2000)).map((need) => need.key)).toEqual(first.map((need) => need.key))
  })

  it('refers each line only to what lasts in a part', async () => {
    const needs = await needsIn(join(FIXTURES, 'clamp'), 'clamp')
    const refs = needs.flatMap((need) => (need.ref === undefined ? [] : [need.ref]))
    expect(refs).toHaveLength(6)
    for (const ref of refs) expect(kind.lasting!(ref.slice('clamp/'.length))).toBe(true)
  })

  it('answers no line for a build with nothing in it', async () => {
    await expect(needsIn(folder(JSON.stringify({ layout: '', parts: {} })))).resolves.toEqual([])
  })

  it.each([
    ['is not JSON', '{'],
    ['has no parts', '{"layout":"assembly"}'],
    ['has a part that is no object', '{"layout":"assembly","parts":{"a":null}}'],
    ['says how parts are made in no form torno writes', '{"layout":"assembly","parts":{"a":{"faces":6,"edges":12}},"making":{}}']
  ])('throws, and answers nothing, for a build whose facts.json %s', async (_what, text) => {
    await expect(needsIn(folder(text))).rejects.toThrow("what is known of box's build #1 cannot be read")
  })

  it('throws for a build with no facts.json', async () => {
    await expect(needsIn(join(root, 'gone'))).rejects.toThrow("what is known of box's build #1 cannot be read")
  })

  it('stops where the host has given up', async () => {
    await expect(needsIn(join(FIXTURES, 'box'), 'box', AbortSignal.abort())).rejects.toThrow()
  })
})

describe("what a part needs, of the toolkit's own build", () => {
  let one: Rig
  beforeEach(() => (one = rig()))
  afterEach(() => one.close())

  it('reads what the build kept of its parts and of making.json, and nothing of the making.json that came after', async () => {
    one.file('making.json', JSON.stringify({ format: 1, process: 'print', material: 'PLA', print: { down: '-z' } }))
    const { number } = await one.build('moved')
    one.file('making.json', JSON.stringify({ format: 1, process: 'cast' }))
    const asked = one.asked.length
    const needs = await partKind(one.ctx).needs!(one.item, { project: one.project, build: { number, out: one.outOf(number) }, signal: new AbortController().signal })
    // The stand-in's cube, 8000 mm³, and its lid of as much.
    expect(needs.map((need) => [need.key, need.count])).toEqual([
      ['material:pla', 20],
      ['make:lid', 1],
      ['make:placeholder', 1]
    ])
    expect(one.asked).toHaveLength(asked)
  })
})
