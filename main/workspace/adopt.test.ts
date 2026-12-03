import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Adopted, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { TornoCtx } from '../context'
import { DIMENSION_CHECK } from '../dimensions'
import { adopt } from './adopt'

const FIXTURE = join(__dirname, '../../test/fixtures/workspace')
const NOT_TAKEN = "History, chat, tracings, sketches, notes, reviews and sets were not brought. torno's own files are as they were."

let root: string
let project: ProjectRef
let asked: string[]
let ctx: TornoCtx

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-torno-adopt-'))
  project = { id: 'p1', dir: join(root, 'ws'), name: 'ws' }
  mkdirSync(project.dir)
  asked = []
  const item = (id: string): ItemInfo => ({ id, toolkit: 'torno', kind: 'part', dir: join(project.dir, id) })
  const host = {
    toolkit: { id: 'torno' },
    items: { get: (_project: ProjectRef, id: string) => item(id) },
    builds: { request: (_project: ProjectRef, id: string) => void asked.push(id) },
    storage: {
      dir: async (_project: ProjectRef, ...inside: string[]) => {
        const dir = join(project.dir, '.molda', 'torno', ...inside)
        mkdirSync(dir, { recursive: true })
        return dir
      }
    },
    log: () => {}
  } as unknown as MainHost
  ctx = { host, engines: undefined as never, lines: [] }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const file = (path: string, content: string | object): void => {
  mkdirSync(dirname(join(project.dir, path)), { recursive: true })
  writeFileSync(join(project.dir, path), typeof content === 'string' ? content : JSON.stringify(content))
}
const kept = (path: string): unknown => JSON.parse(readFileSync(join(project.dir, '.molda', 'torno', path), 'utf8'))
const run = (parts: string[] = ['bracket'], signal = new AbortController().signal): Promise<Adopted> => adopt(ctx, project, parts, signal)

/** Every file of the folder with the hash of its bytes, but what is under `.molda/`. */
function hashes(dir: string, under = ''): string[] {
  return readdirSync(join(dir, under))
    .filter((name) => under !== '' || name !== '.molda')
    .sort()
    .flatMap((name) => {
      const path = join(under, name)
      return statSync(join(dir, path)).isDirectory() ? hashes(dir, path) : [`${path} ${createHash('sha256').update(readFileSync(join(dir, path))).digest('hex')}`]
    })
}

const pin = (id: string, over: object = {}): object => ({ id, kind: 'pin', author: 'user', status: 'draft', note: `pin ${id}`, anchor: { point: [1, 2, 3] }, ...over })
const end = (ref?: string, part?: string): object => ({ point: [0, 0, 0], ...(ref === undefined ? {} : { ref }), ...(part === undefined ? {} : { part }) })
const dimension = (over: object): object => ({ id: 'M1', kind: 'dimension', author: 'user', status: 'sent', note: '', measure: 'radius', a: end('lid/F2', 'lid'), ...over })
const marked = (...marks: object[]): void => file('bracket/.torno/marks.json', { next: 99, marks })

describe("Review Focus 2: the fixture's workspace", () => {
  beforeEach(() => cpSync(FIXTURE, project.dir, { recursive: true }))

  test('brings the words, the pins, a requirement for the dimension with an expected value, and where the rest went', async () => {
    const adopted = await run()
    expect(adopted.entries).toEqual([
      {
        item: 'bracket',
        kind: 'words',
        by: 'person',
        text: "# bracket\n\nA bracket that holds a lamp to a shelf edge, printed in PETG. It has to take the lamp's weight without sagging."
      },
      {
        item: 'bracket',
        kind: 'requirement',
        by: 'person',
        text: 'Distance of placeholder: 20 mm, within 0.2, from torno. The shelf is this thick.',
        check: { check: DIMENSION_CHECK, params: { measure: 'distance', a: 'bracket/placeholder/F0', b: 'bracket/placeholder/F1', expected: 20, tolerance: 0.2 } }
      }
    ])
    expect(adopted.marks).toEqual([
      { item: 'bracket', by: 'person', note: 'Room for a label here.', anchor: { in: 'scene', ref: null, point: [4, -6, 10] } },
      { item: 'bracket', by: 'agent', note: 'This wall is the thinnest.', anchor: { in: 'scene', ref: null, point: [10, 0, 0] } }
    ])
    expect(adopted.frames).toEqual({})
    expect(adopted.lines).toEqual([
      "1 requirement names faces as torno's builds numbered them, so it reads as not checked: have Claude measure it on a new build and add it again.",
      '1 size torno only showed was not brought: measure it again.',
      '1 scan is not an item yet: ask Claude to bring it in (torno_scans lists it), then place it.',
      '1 shelf part is in common/parts: ask Claude to put it on the shelf.',
      'An arrow mark of bracket was not brought: "The cable goes out here."',
      '1 resolved mark was not brought.',
      'Saved views and sections (scene.json) were not brought.',
      NOT_TAKEN
    ])
    // Each line is a line the app keeps whole, and no entry names a check that is not torno's.
    for (const line of adopted.lines) expect(line.length).toBeLessThanOrEqual(300)
    expect(adopted.entries.flatMap((entry) => (entry.check ? [entry.check.check] : []))).toEqual([DIMENSION_CHECK])
  })

  test('keeps the values tried as the part’s, and builds it with them', async () => {
    await run()
    expect(kept('params/bracket.json')).toEqual({ format: 1, overrides: { wall: { value: 2.4, default: 2 } } })
    expect(asked).toEqual(['bracket'])
  })

  test("keeps what is known of a scan, which would be an item bracket-s1, with its place from the first layout's alignment", async () => {
    await run()
    expect(kept('workspace/scans.json')).toEqual({
      format: 1,
      scans: [
        {
          item: 'bracket-s1',
          part: 'bracket',
          name: 'shelf edge',
          source: '/scans/shelf-edge.ply',
          unit: 'm',
          up: 'y',
          layout: 'assembly',
          frame: { position: [5, 0, -2], rotation: [0, 0, 90] },
          scale: 1
        }
      ]
    })
    // No item is made of it, so nothing is written where one would be.
    expect(existsSync(join(project.dir, 'bracket-s1'))).toBe(false)
    expect(existsSync(join(project.dir, '.molda/torno/scans'))).toBe(false)
  })

  test('changes no byte of the folder, and writes under .molda/ alone', async () => {
    const before = hashes(project.dir)
    await run()
    expect(hashes(project.dir)).toEqual(before)
  })

  test('a marks.json that is not JSON costs what was in it, and says so', async () => {
    file('bracket/.torno/marks.json', '{ "marks": [')
    const adopted = await run()
    expect(adopted.lines[0]).toBe('bracket/.torno/marks.json could not be read (it is not JSON): nothing of it was brought.')
    expect(adopted.marks).toEqual([])
    expect(adopted.entries.map((entry) => entry.kind)).toEqual(['words'])
    expect(kept('params/bracket.json')).toMatchObject({ overrides: { wall: { value: 2.4 } } })
    expect(existsSync(join(project.dir, '.molda/torno/workspace/scans.json'))).toBe(true)
  })
})

describe('what cannot be read costs only itself', () => {
  test.each(['marks.json', 'params.json', 'scans.json'])('%s of another shape', async (name) => {
    file(`bracket/.torno/${name}`, '[1, 2]')
    file('bracket/brief.md', 'Hold the lamp.')
    const adopted = await run()
    expect(adopted.lines[0]).toBe(`bracket/.torno/${name} could not be read (it is not what torno writes): nothing of it was brought.`)
    expect(adopted.entries).toHaveLength(1)
  })

  test('a file that is a link is not followed', async () => {
    writeFileSync(join(root, 'outside.md'), 'not of this folder')
    mkdirSync(join(project.dir, 'bracket'))
    symlinkSync(join(root, 'outside.md'), join(project.dir, 'bracket/brief.md'))
    const adopted = await run()
    expect(adopted.entries).toEqual([])
    expect(adopted.lines[0]).toBe('bracket/brief.md could not be read (it is a link or no plain file): nothing of it was brought.')
  })

  test('nor is a .torno that is a link', async () => {
    mkdirSync(join(root, 'outside'))
    writeFileSync(join(root, 'outside/marks.json'), JSON.stringify({ marks: [pin('M1')] }))
    mkdirSync(join(project.dir, 'bracket'))
    symlinkSync(join(root, 'outside'), join(project.dir, 'bracket/.torno'))
    const adopted = await run()
    expect(adopted.marks).toEqual([])
    expect(adopted.lines[0]).toBe('bracket/.torno could not be read (it is a link or no folder): nothing of it was brought.')
  })

  test('a mark or a scan that is not whole is counted, and the others are brought', async () => {
    marked(pin('M1'), { id: 'M2', kind: 'pin', status: 'sent' }, 'nothing' as never, dimension({ measure: 'weight' }))
    file('bracket/.torno/scans.json', { scans: [{ id: 'S1' }, { id: 'S2', source: { path: '/s/a.stl' } }] })
    const adopted = await run()
    expect(adopted.marks).toHaveLength(1)
    expect(adopted.lines).toContain('3 marks could not be read and were not brought.')
    expect(adopted.lines).toContain('1 scan could not be read and was not brought.')
  })

  test('a folder with nothing of torno’s brings nothing, and says only what is never brought', async () => {
    file('bracket/bracket.py', '')
    expect(await run()).toEqual({ entries: [], marks: [], frames: {}, lines: [NOT_TAKEN] })
    expect(asked).toEqual([])
  })
})

describe('a dimension becomes a requirement only with a target or a tolerance', () => {
  const only = async (over: object): Promise<Adopted> => (marked(dimension(over)), run())

  test('of one end, on an edge, by Claude, with no tolerance', async () => {
    const adopted = await only({ author: 'agent', a: end('lid/E3'), expected: 4 })
    expect(adopted.entries).toEqual([
      { item: 'bracket', kind: 'requirement', by: 'agent', text: 'Radius of lid: 4 mm, from torno.', check: { check: DIMENSION_CHECK, params: { measure: 'radius', a: 'bracket/lid/E3', expected: 4 } } }
    ])
  })

  test('between two parts, whose refs last: nothing is said of numbers', async () => {
    const adopted = await only({ measure: 'distance', a: end('lid'), b: end(undefined, 'tub'), expected: 12 })
    expect(adopted.entries[0].check?.params).toEqual({ measure: 'distance', a: 'bracket/lid', b: 'bracket/tub', expected: 12 })
    expect(adopted.entries[0].text).toBe('Distance of lid and tub: 12 mm, from torno.')
    expect(adopted.lines).toEqual([NOT_TAKEN])
  })

  test('an angle is written in degrees', async () => {
    const adopted = await only({ measure: 'angle', b: end('lid/F3'), expected: 90, tolerance: 0.5 })
    expect(adopted.entries[0].text).toBe('Angle of lid: 90°, within 0.5, from torno.')
  })

  test('a tolerance alone takes what torno last measured as the target, and says so', async () => {
    const adopted = await only({ tolerance: 0.1, value: 4.02 })
    expect(adopted.entries[0].text).toBe('Radius of lid: 4.02 mm, within 0.1, from torno, as torno last measured it.')
    expect(adopted.entries[0].check?.params).toMatchObject({ expected: 4.02, tolerance: 0.1 })
  })

  test('a tolerance of nothing is not one the check takes', async () => {
    const adopted = await only({ expected: 4, tolerance: 0 })
    expect(adopted.entries[0].check?.params).toEqual({ measure: 'radius', a: 'bracket/lid/F2', expected: 4 })
  })

  test.each([
    ['a tolerance and no value', { tolerance: 0.1 }, 'Radius of lid: within 0.1, from torno.'],
    ['an end on no part', { a: end(), expected: 4 }, 'Radius: 4 mm, from torno.'],
    ['a distance with one end', { measure: 'distance', expected: 4 }, 'Distance of lid: 4 mm, from torno.'],
    ['a ref that is none', { a: end('lid/@top', 'lid'), expected: 4 }, 'Radius of lid: 4 mm, from torno.']
  ])('with %s it is a requirement with no check', async (_what, over, text) => {
    const adopted = await only(over)
    expect(adopted.entries).toEqual([{ item: 'bracket', kind: 'requirement', by: 'person', text }])
    expect(adopted.lines[0]).toBe("1 requirement has no check, since torno's mark does not say what to measure: it is words only.")
  })

  test('with neither it is a shown size, which is not brought: its faces are numbers of torno’s builds', async () => {
    const adopted = await only({ value: 4 })
    expect(adopted.entries).toEqual([])
    expect(adopted.lines[0]).toBe('1 size torno only showed was not brought: measure it again.')
    expect(existsSync(join(project.dir, '.molda/torno/dimensions'))).toBe(false)
  })

  test('a resolved one is left', async () => {
    const adopted = await only({ status: 'resolved', expected: 4 })
    expect(adopted.entries).toEqual([])
    expect(adopted.lines[0]).toBe('1 resolved mark was not brought.')
  })
})

describe('what a workspace holds besides', () => {
  test('a long brief.md becomes several entries, cut between paragraphs, and what is past ten is said', async () => {
    const paragraph = (n: number): string => `${n} ${'word '.repeat(300)}`.trim()
    file('bracket/brief.md', Array.from({ length: 12 }, (_, n) => paragraph(n)).join('\n\n'))
    const adopted = await run()
    expect(adopted.entries).toHaveLength(10)
    expect(adopted.entries.map((entry) => entry.text)).toEqual(Array.from({ length: 10 }, (_, n) => paragraph(n)))
    expect(adopted.lines[0]).toBe("The end of bracket's brief.md did not fit: the whole of it is still in the file.")
  })

  test('a paragraph longer than an entry is cut', async () => {
    file('bracket/brief.md', 'x'.repeat(4500))
    expect((await run()).entries.map((entry) => entry.text.length)).toEqual([2000, 2000, 500])
  })

  test('a brief.md of a heading alone says nothing', async () => {
    file('bracket/brief.md', '# bracket\n\n')
    expect((await run()).entries).toEqual([])
  })

  test('many marks of other kinds keep to the lines the app shows, and the last line stays', async () => {
    marked(...Array.from({ length: 40 }, (_, n) => ({ id: `M${n + 1}`, kind: 'shape', author: 'user', status: 'draft', note: `box ${n} ${'long '.repeat(100)}` })))
    const { lines } = await run()
    expect(lines).toHaveLength(20)
    expect(lines.at(-1)).toBe(NOT_TAKEN)
    expect(lines.at(-2)).toBe('22 more marks of other kinds were not brought.')
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(300)
  })

  test("a note's lines are one line", async () => {
    marked({ id: 'M1', kind: 'note', author: 'user', status: 'draft', note: 'two\nlines' }, { id: 'M2', kind: 'stroke', author: 'user', status: 'draft', note: '' })
    const { lines } = await run()
    expect(lines.slice(0, 2)).toEqual(['A note mark of bracket was not brought: "two lines"', 'A stroke mark of bracket was not brought.'])
  })

  test('the parts of common/parts are counted, and none is copied', async () => {
    for (const id of ['a', 'b', 'c']) file(`common/parts/${id}/part.py`, '')
    file('common/parts/not-one/readme.md', '')
    const { lines } = await run()
    expect(lines[0]).toBe('3 shelf parts are in common/parts: ask Claude to put them on the shelf.')
    expect(existsSync(join(project.dir, '.molda'))).toBe(false)
  })

  test('a model that imports from common/ needs no word: its build reaches there', async () => {
    file('bracket/bracket.py', 'from build123d import Box\nfrom common.parts.ec11.part import body\n')
    expect((await run()).lines).toEqual([NOT_TAKEN])
  })

  test('scans of two parts, one not aligned, are kept in one file', async () => {
    const scan = (id: string, alignments: object): object => ({ id, name: id, source: { path: `/s/${id}.stl` }, imported: { unit: 'mm', up: 'z' }, alignments })
    file('bracket/.torno/scans.json', { scans: [scan('S2', {})] })
    file('lid/.torno/scans.json', { scans: [scan('S1', { print: { transform: { t: [0, 0, 0], q: [0, 0, 0, 1], s: 2 } } })] })
    const { lines } = await run(['bracket', 'lid'])
    expect(lines[0]).toBe('2 scans are not items yet: ask Claude to bring them in (torno_scans lists them), then place them.')
    expect(kept('workspace/scans.json')).toMatchObject({
      scans: [
        { item: 'bracket-s2', layout: null, frame: null, scale: 1 },
        { item: 'lid-s1', layout: 'print', frame: { position: [0, 0, 0], rotation: [0, 0, 0] }, scale: 2 }
      ]
    })
  })

  test('a scene.json with no saved view and no section is not spoken of', async () => {
    file('bracket/.torno/scene.json', { layers: {} })
    expect((await run()).lines).toEqual([NOT_TAKEN])
  })

  test('values tried that the part has already are not written over', async () => {
    file('.molda/torno/params/bracket.json', { format: 1, overrides: { wall: { value: 9, default: 2 } } })
    file('bracket/.torno/params.json', { overrides: { wall: { value: 2.4, default: 2 } } })
    await run()
    expect(kept('params/bracket.json')).toMatchObject({ overrides: { wall: { value: 9 } } })
    expect(asked).toEqual([])
  })

  test('an aborted adoption rejects and writes nothing', async () => {
    cpSync(FIXTURE, project.dir, { recursive: true })
    await expect(run(['bracket'], AbortSignal.abort())).rejects.toThrow()
    expect(existsSync(join(project.dir, '.molda'))).toBe(false)
  })
})
