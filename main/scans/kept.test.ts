// The scans an adoption kept, and which of them are still to be made items.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { registerScans } from './index'
import { keptScans } from './kept'
import { type ScanRig, scanRig } from './scanRig'

let one: ScanRig
beforeEach(() => {
  one = scanRig()
  // The rig's own scan is not one of these.
  one.items.splice(one.items.indexOf(one.scan), 1)
  registerScans(one.ctx)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await one.close()
})

const kept = (item: string, source: string, more: object = {}): object => ({
  item,
  part: 'box',
  name: 'shelf edge',
  source,
  unit: 'm',
  up: 'y',
  layout: null,
  frame: null,
  scale: 1,
  ...more
})

function keeps(scans: unknown, format = 1): void {
  const dir = join(one.root, '.molda/torno/workspace')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'scans.json'), typeof scans === 'string' ? scans : JSON.stringify({ format, scans }))
}

/** A scan item of torno's, as the app would have made it. */
function isItem(id: string, source: string): void {
  const dir = join(one.root, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'scan.json'), JSON.stringify({ format: 1, source }))
  one.items.push({ id, toolkit: 'torno', kind: 'scan', dir })
}

const listed = () => keptScans(one.ctx, one.project)

describe('torno_scans, where the person is no longer offered them', () => {
  test('says there are none, and that New item on the Map takes a mesh file, when nothing is kept either', async () => {
    const { text } = await one.tool('scans')
    expect(text).toBe("This project has no meshes: the person adds one with New item on the Map, which asks for the file, or make one with item_new, kind scan of toolkit torno, input {source, origin}.")
  })

  test('names each kept scan that is not an item yet, with how it is made, and why one cannot be', async () => {
    const source = one.source('edge.ply')
    keeps([kept('box-s1', source), kept('box-s2', join(one.root, 'gone.ply'), { name: 'lost' })])
    const { text } = await one.tool('scans')
    expect(text).toContain('Kept from the old workspace, not items yet. Make one with item_new, kind scan of toolkit torno, with the id and input given: the app asks the person about each.')
    expect(text).toContain(`- box-s1 (shelf edge, of box): input {"source":${JSON.stringify(source)},"unit":"m","up":"y"}`)
    expect(text).toMatch(/- box-s2 \(lost, of box\): cannot be made now: There is no file at /)
  })

  test('says so when the old workspace’s file cannot be read, and still lists the items', async () => {
    one.items.push(one.scan)
    one.scanJson(one.source('room.stl'))
    keeps('not json')
    const { text } = await one.tool('scans')
    expect(text).toContain('s1 (scan): source room.stl')
    expect(text).toContain('The kept meshes of the old workspace could not be read: ')
  })

  test('lists them after the items there are', async () => {
    one.items.push(one.scan)
    one.scanJson(one.source('room.stl'))
    keeps([kept('box-s1', one.source('edge.ply'))])
    const { text } = await one.tool('scans')
    expect(text.indexOf('s1 (scan): source')).toBeLessThan(text.indexOf('Kept from the old workspace'))
  })
})

test('a project with no kept scans has none to offer', async () => {
  expect(await listed()).toEqual([])
})

test('each kept scan is offered with the id it would be and what it is made with', async () => {
  const source = one.source('edge.ply')
  keeps([kept('box-s1', source)])
  expect(await listed()).toEqual([{ id: 'box-s1', part: 'box', name: 'shelf edge', input: { source, unit: 'm', up: 'y' }, refused: null }])
})

test('a unit and an up that were not kept are left to be guessed', async () => {
  const source = one.source('edge.ply')
  keeps([kept('box-s1', source, { unit: null, up: null })])
  expect(await listed()).toMatchObject([{ input: { source } }])
  expect(Object.keys(((await listed())[0] as { input: object }).input)).toEqual(['source'])
})

test('one whose source cannot be read is offered with why, by the file’s name, before anyone is asked', async () => {
  keeps([kept('box-s1', '/nowhere/gone.ply')])
  expect(await listed()).toMatchObject([{ refused: 'There is no file at gone.ply' }])
})

describe('one whose mesh was copied into its item’s folder is not offered again', () => {
  /** An item as an import that copies makes it. */
  const isCopy = (id: string, name: string): void => {
    isItem(id, name)
    writeFileSync(join(one.root, id, name), 'solid thing')
  }

  test('under its own id, or under another', async () => {
    keeps([kept('box-s1', one.source('edge.ply'))])
    isCopy('box-s1', 'edge.ply')
    expect(await listed()).toEqual([])
    one.items.splice(0, one.items.length, ...one.items.filter((item) => item.kind !== 'scan'))
    isCopy('scan-1', 'edge.ply')
    expect(await listed()).toEqual([])
  })

  test('a copy of a file of another name stands for none', async () => {
    keeps([kept('box-s1', one.source('edge.ply'))])
    isCopy('box-s1', 'other.ply')
    expect(await listed()).toHaveLength(1)
  })
})

describe('one that is an item already is not offered again', () => {
  test('under its own id', async () => {
    const source = one.source('edge.ply')
    keeps([kept('box-s1', source)])
    isItem('box-s1', source)
    expect(await listed()).toEqual([])
  })

  test('or under another, by its source', async () => {
    const source = one.source('edge.ply')
    keeps([kept('box-s1', source)])
    isItem('scan-1', source)
    expect(await listed()).toEqual([])
  })

  test('two of one source take two items', async () => {
    const source = one.source('edge.ply')
    keeps([kept('box-s1', source), kept('box-s2', source)])
    isItem('box-s2', source)
    expect(await listed()).toMatchObject([{ id: 'box-s1' }])
  })
})

describe('the id', () => {
  test('of a long part is cut so that the number fits in 40', async () => {
    const part = `a${'b'.repeat(38)}`
    keeps([kept(`${part}-s12`, one.source('edge.ply'), { part })])
    expect(await listed()).toMatchObject([{ id: `a${'b'.repeat(35)}-s12` }])
  })

  test('is left to the app where an item has it, or a folder with something in it stands there', async () => {
    const source = one.source('edge.ply')
    keeps([kept('box', source), kept('box-s2', source)])
    mkdirSync(join(one.root, 'box-s2'))
    writeFileSync(join(one.root, 'box-s2', 'notes.txt'), 'mine')
    expect(await listed()).toMatchObject([{ id: null }, { id: null }])
  })

  // The app makes an item in such a folder: macOS's Finder leaves these in a folder it has shown.
  test("is kept where its folder holds nothing but Finder's own files", async () => {
    const source = one.source('edge.ply')
    keeps([kept('box-s1', source), kept('box-s2', source)])
    for (const id of ['box-s1', 'box-s2']) {
      mkdirSync(join(one.root, id))
      for (const name of ['.DS_Store', '._notes.txt']) writeFileSync(join(one.root, id, name), 'Finder')
    }
    writeFileSync(join(one.root, 'box-s2', '.hidden'), 'mine')
    expect(await listed()).toMatchObject([{ id: 'box-s1' }, { id: null }])
  })

  test('is not given twice, nor one that is no id', async () => {
    const source = one.source('edge.ply')
    keeps([kept('box-s1', source), kept('box-s1', source), kept('../up', source)])
    expect(await listed()).toMatchObject([{ id: 'box-s1' }, { id: null }, { id: null }])
  })
})

test.each([
  ['not JSON', '{ "scans": ['],
  ['of another shape', JSON.stringify({ format: 1, scans: 'no' })],
  ['of another format', JSON.stringify({ format: 2, scans: [] })]
])('a file that is %s is said', async (_what, text) => {
  keeps(text)
  await expect(listed()).rejects.toThrow('.molda/torno/workspace/scans.json cannot be read')
})

test('a scan of it that cannot be read costs only itself', async () => {
  keeps([{ item: 'box-s1' }, kept('box-s2', one.source('edge.ply'))])
  expect(await listed()).toMatchObject([{ id: 'box-s2' }])
})
