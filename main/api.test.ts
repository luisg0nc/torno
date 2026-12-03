import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TornoApi, tornoApi } from './api'
import { type Rig, rig } from './testHost'

let one: Rig
let api: TornoApi
beforeEach(() => {
  one = rig()
  api = tornoApi(one.ctx)
})
afterEach(() => one.close())

const never = (): AbortSignal => new AbortController().signal
const printed = () => one.file('making.json', JSON.stringify({ format: 1, process: 'print', material: 'PETG', print: { down: '-z' } }))
const asked = (name: string) => one.asked.filter((q) => q.name === name)
const stored = (...inside: string[]): string => join(one.root, '.molda', 'torno', 'api', 'box', ...inside)
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

describe("torno's api", () => {
  it('is version 1', () => {
    expect(api.api).toBe(1)
  })

  it('says the newest good build of a part and its parts, and null where there is none', async () => {
    expect(api.latest(one.project, 'box')).toBeNull()
    await one.build('moved')
    await one.build('bad')
    expect(api.latest(one.project, 'box')).toEqual({ build: 1, parts: ['lid', 'placeholder'] })
    await one.build('# nothing yet')
    expect(api.latest(one.project, 'box')).toEqual({ build: 3, parts: [] })
    expect(api.latest(one.project, 'lamp')).toBeNull()
    one.item.toolkit = 'pino'
    expect(api.latest(one.project, 'box')).toBeNull()
  })

  it('says how a part is made as a build read it, the face on the bed by its ref, with what was wrong with the file', async () => {
    printed()
    await one.build()
    one.file('making.json', JSON.stringify({ format: 1, process: 'print', print: { down: [0, 1, 1] } }))
    await one.build()
    const first = await api.making(one.project, 'box', { build: 1 })
    expect(first).toEqual({
      build: 1,
      parts: { placeholder: { process: 'print', material: 'PETG', print: { down: [0, 0, -1] }, bed: { face: 'box/placeholder/F4' } } },
      problems: []
    })
    const why = 'No flat face of placeholder lies on the bed with (0, 0.707, 0.707) down'
    await expect(api.making(one.project, 'box')).resolves.toMatchObject({ build: 2, parts: { placeholder: { bed: { face: null, why } } }, problems: [why] })
    expect(plain(first)).toEqual(first)
  })

  it('says null of a build that read no making.json, of one that is gone and of what is not a part', async () => {
    await one.build()
    await expect(api.making(one.project, 'box')).resolves.toBeNull()
    printed()
    await one.build()
    rmSync(one.outOf(2), { recursive: true })
    await expect(api.making(one.project, 'box')).resolves.toBeNull()
    await expect(api.making(one.project, 'box', { build: 7 })).resolves.toBeNull()
    await expect(api.making(one.project, 'lamp')).resolves.toBeNull()
  })

  it("says a face's geometry in its build", async () => {
    await one.build()
    const face = await api.face(one.project, 'box/placeholder/F5', { signal: never() })
    expect(face).toEqual({
      ref: 'box/placeholder/F5', build: 1, type: 'plane', area: 400, centre: [0, 0, 10], normal: [0, 0, 1],
      box: { min: [-10, -10, 10], max: [10, 10, 10] },
      outline: [[-10, -10, 10], [10, -10, 10], [10, 10, 10], [-10, 10, 10]],
      mesh: { positions: [-10, -10, 10, 10, -10, 10, 10, 10, 10, -10, 10, 10], triangles: [0, 1, 2, 0, 2, 3] }
    })
    expect(asked('face').at(-1)!.args).toEqual({ layout: 'assembly', ref: 'placeholder/F5' })
  })

  it('says a tag as the face it names, under the ref that was asked', async () => {
    await one.build('fine\n# stand-in-tags')
    await one.build('fine\n# stand-in-tags\n# stand-in-faces: [0,1,2,3,5]')
    const face = await api.face(one.project, 'box/placeholder/@top', { build: 2, signal: never() })
    expect(face).toMatchObject({ ref: 'box/placeholder/@top', build: 2, type: 'plane' })
    expect(asked('face').at(-1)!.args).toEqual({ layout: 'assembly', ref: 'placeholder/F4' })
    // A tag of several faces, or of an edge, or one the build lacks, is no one face.
    for (const ref of ['box/placeholder/@ends', 'box/placeholder/@rim', 'box/placeholder/@nope']) await expect(api.face(one.project, ref, { signal: never() }), ref).resolves.toBeNull()
  })

  it('says a cylinder with its axis and radius', async () => {
    await one.build('round')
    await expect(api.face(one.project, 'box/placeholder/F4', { signal: never() })).resolves.toMatchObject({ type: 'cylinder', axis: { at: [0, 0, 0], direction: [0, 0, 1] }, radius: 10 })
  })

  it.each(['box', 'box/placeholder', 'box/placeholder/E1', 'box/placeholder/F6', 'box/cap/F0', 'lamp/placeholder/F0', 'nonsense/'])('has no face for %s', async (ref) => {
    await one.build()
    await expect(api.face(one.project, ref, { signal: never() })).resolves.toBeNull()
    expect(asked('face')).toEqual([])
  })

  it('has no face of a build that is not there', async () => {
    await one.build()
    await expect(api.face(one.project, 'box/placeholder/F0', { build: 4, signal: never() })).resolves.toBeNull()
  })

  it('refuses a face of a part torno moved for display, as the link checks do', async () => {
    await one.build('moved')
    await expect(api.face(one.project, 'box/lid/F0', { signal: never() })).rejects.toThrow(/moved lid for display/)
  })

  it('makes a STEP file of a build once, however often and however it is asked', async () => {
    await one.build('moved')
    one.asked.length = 0
    const [a, b] = await Promise.all([
      api.step(one.project, 'box', { signal: never() }),
      api.step(one.project, 'box', { parts: ['placeholder', 'lid', 'lid'], signal: never() })
    ])
    expect(a).toEqual(b)
    expect(a.build).toBe(1)
    expect(a.file).toMatch(new RegExp(`^${stored('1')}/[0-9a-f]{16}\\.step$`))
    expect(readFileSync(a.file, 'utf8')).toBe('stand-in step of lid, placeholder\n')
    await expect(api.step(one.project, 'box', { signal: never() })).resolves.toEqual(a)
    expect(asked('export')).toHaveLength(1)
    expect(asked('export')[0].args).toEqual({ layout: 'assembly', format: 'step', parts: ['lid', 'placeholder'] })
    expect(readdirSync(stored('1'))).toHaveLength(1)
  })

  it('makes another file for other parts', async () => {
    await one.build('moved')
    const all = await api.step(one.project, 'box', { signal: never() })
    const lid = await api.step(one.project, 'box', { parts: ['lid'], signal: never() })
    expect(lid.file).not.toBe(all.file)
    expect(readFileSync(lid.file, 'utf8')).toBe('stand-in step of lid\n')
  })

  it('builds a build held by no engine again to export it', async () => {
    await one.build()
    await one.reopen()
    api = tornoApi(one.ctx)
    await api.step(one.project, 'box', { signal: never() })
    expect(one.holds()).toBe(1)
    expect(one.asked.map((q) => q.name ?? q.op)).toEqual(['build', 'export'])
  })

  it('deletes the files of builds whose folder is gone, at each call', async () => {
    await one.build()
    const first = await api.step(one.project, 'box', { signal: never() })
    await one.build()
    rmSync(one.outOf(1), { recursive: true })
    const second = await api.step(one.project, 'box', { signal: never() })
    expect(existsSync(first.file)).toBe(false)
    expect(existsSync(stored('1'))).toBe(false)
    expect(existsSync(second.file)).toBe(true)
    await expect(api.step(one.project, 'box', { build: 1, signal: never() })).rejects.toThrow('box #1 is no longer kept')
  })

  it('refuses in words what it cannot export', async () => {
    await expect(api.step(one.project, 'box', { signal: never() })).rejects.toThrow('box has no good build')
    await expect(api.step(one.project, 'lamp', { signal: never() })).rejects.toThrow('lamp is not a torno part')
    await one.build()
    await expect(api.step(one.project, 'box', { parts: ['cap'], signal: never() })).rejects.toThrow('box #1 has no part cap; its parts are placeholder')
    await expect(api.step(one.project, 'box', { parts: [], signal: never() })).rejects.toThrow('name at least one part')
    await expect(api.step(one.project, 'box', { signal: AbortSignal.abort() })).rejects.toThrow()
  })

  it('carries refs as the kind does, from one build to another', async () => {
    await one.build()
    await one.build()
    await expect(api.carry(one.project, ['box/placeholder/F1', 'box/placeholder'], 1, 2, { signal: never() })).resolves.toEqual({
      'box/placeholder/F1': 'box/placeholder/F1',
      'box/placeholder': 'box/placeholder'
    })
  })

  it('carries nothing from or to a build whose folder is gone, nor of what is not a part', async () => {
    await one.build()
    await one.build()
    one.asked.length = 0
    await expect(api.carry(one.project, ['box/placeholder/F1'], 1, 5, { signal: never() })).resolves.toEqual({ 'box/placeholder/F1': null })
    await expect(api.carry(one.project, ['lamp/placeholder/F1'], 1, 2, { signal: never() })).resolves.toEqual({ 'lamp/placeholder/F1': null })
    rmSync(one.outOf(1), { recursive: true })
    await expect(api.carry(one.project, ['box/placeholder/F1'], 1, 2, { signal: never() })).resolves.toEqual({ 'box/placeholder/F1': null })
    await expect(api.carry(one.project, [], 1, 2, { signal: never() })).resolves.toEqual({})
    expect(one.asked).toEqual([])
  })

  it('refuses refs of two items at once, whose build numbers are not the same ones', async () => {
    await expect(api.carry(one.project, ['box/a/F1', 'lid/a/F1'], 1, 2, { signal: never() })).rejects.toThrow('carry takes the refs of one item')
  })
})
