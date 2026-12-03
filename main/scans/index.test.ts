// What the scans register, and what their panels ask of the main side.

import { renameSync, utimesSync, writeFileSync } from 'node:fs'
import { applyFrame, type Frame, type Vec3 } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { registerScans } from './index'
import { readPlaced, readSettings } from './kind'
import { type ScanRig, scanRig } from './scanRig'

let one: ScanRig
beforeEach(() => {
  one = scanRig()
  registerScans(one.ctx)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await one.close()
})

async function imported(text = 'solid thing'): Promise<string> {
  const path = one.source('room.stl', text)
  one.scanJson(path)
  await one.op('scans.import', { item: 's1' })
  await one.jobsDone()
  return path
}

const PART_AT: Frame = { position: [30, -10, 4], rotation: [0, 0, 90] }
const WHERE: Frame = { position: [40, -12, 8], rotation: [5, -8, 66] }
const SCAN_POINTS: Vec3[] = [[0, 0, 0], [120, 0, 0], [0, 90, 0], [10, 20, 45]]

/** Pairs whose part points are where `WHERE` takes the scan points, told in the part's own frame. */
function pairs(count = 4) {
  const back = (project: Vec3): Vec3 => {
    // PART_AT turns a quarter about Z and moves.
    const [x, y, z] = project.map((n, i) => n - PART_AT.position[i]) as Vec3
    return [y, -x, z]
  }
  return SCAN_POINTS.slice(0, count).map((scan) => ({ scan, ref: 'box/placeholder/F5', point: back(applyFrame(WHERE, scan)) }))
}

test('registers the kind `scan`, its three tools and the panels’ calls', () => {
  expect(one.kinds.map((kind) => kind.kind)).toEqual(['scan'])
  expect([...one.tools.keys()]).toEqual(['scans', 'scan_clash', 'scan_deviation'])
  expect([...one.ops.keys()].sort()).toEqual(['scans.floor', 'scans.import', 'scans.pairs', 'scans.point', 'scans.set', 'scans.state'])
})

describe('the panel’s state', () => {
  test('says the source and whether it is there and the same, how it was read, and the parts to pair with', async () => {
    await imported()
    expect(await one.op('scans.state', { item: 's1' })).toMatchObject({
      source: { path: 'room.stl', outside: false, state: 'same', words: null },
      imported: { unit: 'mm', up: 'z', assumed: { unit: true, up: true }, triangles: 12, reduced: null },
      importing: false,
      standing: { words: 'not placed', frame: null },
      parts: ['box']
    })
  })

  test('says `The source <file> is not where it was any more` for one moved, and keeps how it was read', async () => {
    const path = await imported()
    renameSync(path, `${path}.moved`)
    expect(await one.op('scans.state', { item: 's1' })).toMatchObject({
      source: { state: 'missing', words: 'The source room.stl is not where it was any more' },
      imported: { triangles: 12 }
    })
    await expect(one.op('scans.import', { item: 's1' })).rejects.toThrow('The source room.stl is not where it was any more')
    expect(one.started).toHaveLength(1)
  })

  test('says a source with other bytes has changed, and reads it only on Import again', async () => {
    const path = await imported()
    writeFileSync(path, 'solid other')
    utimesSync(path, new Date(), new Date(Date.now() + 5000))
    const state = () => one.op<{ source: { state: string; words: string } }>('scans.state', { item: 's1' })
    expect((await state()).source).toMatchObject({ state: 'changed', words: 'The source has changed since it was imported: it is read again only on Import again' })
    expect(one.started).toHaveLength(1)
    await expect(one.op('scans.set', { item: 's1', unit: 'cm' })).rejects.toThrow('press Import again first')
    expect(await readSettings(one.ctx, one.project, one.scan)).toEqual({})
    await one.op('scans.import', { item: 's1' })
    await one.jobsDone()
    expect((await state()).source.state).toBe('same')
  })

  test('says why the last import failed, until one is started again', async () => {
    one.scanJson(one.source('cloud.ply', 'stand-in: cloud'))
    await one.op('scans.import', { item: 's1' })
    await one.jobsDone()
    await vi.waitFor(async () => expect(await one.op('scans.state', { item: 's1' })).toMatchObject({ failed: expect.stringContaining('has no triangles'), imported: null }))
  })

  test('is of a scan alone', async () => {
    await expect(one.op('scans.state', { item: 'box' })).rejects.toThrow('box is not a mesh of torno’s')
  })

  test('has no list for a part’s page: the meshes are items, which the Map lists', () => {
    expect(one.ops.has('scans.list')).toBe(false)
    expect(one.ops.has('scans.kept')).toBe(false)
  })
})

describe('what the mesh is, chosen on its own panel', () => {
  test('is kept in settings.json, tells the panel, and imports nothing again', async () => {
    await imported()
    one.sent.length = 0
    await one.op('scans.set', { item: 's1', origin: 'model' })
    expect(await readSettings(one.ctx, one.project, one.scan)).toEqual({ origin: 'model' })
    expect(one.sent).toContainEqual(['scans', { item: 's1' }])
    expect(one.started).toHaveLength(1)
    expect(await one.op('scans.state', { item: 's1' })).toMatchObject({ origin: 'model' })
    // Over what scan.json said, and back again.
    await one.op('scans.set', { item: 's1', origin: 'scan' })
    expect(await one.op('scans.state', { item: 's1' })).toMatchObject({ origin: 'scan' })
  })

  test('is changed with the source gone or changed, which only a new unit or up axis refuses', async () => {
    const path = await imported()
    writeFileSync(path, 'solid other')
    utimesSync(path, new Date(), new Date(Date.now() + 5000))
    await one.op('scans.set', { item: 's1', origin: 'model' })
    renameSync(path, `${path}.moved`)
    await one.op('scans.set', { item: 's1', origin: 'scan' })
    expect(await readSettings(one.ctx, one.project, one.scan)).toEqual({ origin: 'scan' })
  })

  test('keeps the unit and up axis beside it, and they keep it', async () => {
    await imported()
    await one.op('scans.set', { item: 's1', origin: 'model' })
    await one.op('scans.set', { item: 's1', unit: 'cm' })
    await one.jobsDone()
    expect(await readSettings(one.ctx, one.project, one.scan)).toEqual({ origin: 'model', unit: 'cm' })
  })

  test('is refused for anything but a scan or a model', async () => {
    await imported()
    await expect(one.op('scans.set', { item: 's1', origin: 'drawing' })).rejects.toThrow()
  })
})

describe('the unit and up of the panel', () => {
  test('are kept in settings.json, one at a time, and import again', async () => {
    await imported()
    await one.op('scans.set', { item: 's1', unit: 'cm' })
    await one.jobsDone()
    await one.op('scans.set', { item: 's1', up: 'y' })
    await one.jobsDone()
    expect(await readSettings(one.ctx, one.project, one.scan)).toEqual({ unit: 'cm', up: 'y' })
    expect(one.read()).toMatchObject({ unit: 'cm', up: 'y', assumed: { unit: false, up: false } })
    expect(one.started).toHaveLength(3)
  })
})

describe('Floor', () => {
  test('places the scan with the three points level on z 0, through items.place', async () => {
    await imported()
    const place = vi.spyOn(one.host.items, 'place')
    // The stand-in's mesh is round the origin: a floor at z -10 has it above.
    const points: Vec3[] = [[-10, -10, -10], [10, -10, -10], [10, 10, -10]]
    const said = await one.op<{ words: string }>('scans.floor', { item: 's1', points })
    expect(place).toHaveBeenCalledWith(one.project, 's1', { position: [0, 0, 10], rotation: [0, 0, 0] })
    expect(said.words).toBe('placed by its floor, level on z 0, at (0, 0, 10), turned (0, 0, 0)')
    expect((await readPlaced(one.ctx, one.project, one.scan))!.by).toBe('floor')
  })

  test('refuses points in a line, and a scan that is not imported, and places nothing', async () => {
    one.scanJson(one.source('room.stl'))
    const line = { item: 's1', points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]] }
    await expect(one.op('scans.floor', line)).rejects.toThrow('s1 is not imported')
    await imported()
    await expect(one.op('scans.floor', line)).rejects.toThrow('in a line')
    await expect(one.op('scans.floor', { item: 's1', points: line.points.slice(0, 2) })).rejects.toThrow()
    expect(one.frames.size).toBe(0)
  })
})

describe('Pairs', () => {
  beforeEach(async () => {
    await imported()
    await one.build()
    one.frames.set('box', PART_AT)
  })

  test('places the scan by the fitted frame, through items.place', async () => {
    const place = vi.spyOn(one.host.items, 'place')
    const said = await one.op<{ words: string; rms: number; rough: boolean }>('scans.pairs', { item: 's1', pairs: pairs() })
    expect(place).toHaveBeenCalledTimes(1)
    const frame = place.mock.calls[0][2]
    for (const point of SCAN_POINTS) {
      const got = applyFrame(frame, point)
      applyFrame(WHERE, point).forEach((value, i) => expect(got[i]).toBeCloseTo(value, 2))
    }
    expect(said.rough).toBe(false)
    expect(said.words).toContain('placed by 4 pairs, ≈ 0 mm RMS')
  })

  test('says rough when the fit leaves the pairs more than 5 mm apart', async () => {
    const off = pairs().map((pair, i) => (i === 3 ? { ...pair, point: [pair.point[0], pair.point[1], pair.point[2] + 40] } : pair))
    expect(await one.op('scans.pairs', { item: 's1', pairs: off })).toMatchObject({ rough: true, words: expect.stringContaining('rough: ≈') })
  })

  test('takes 3 to 8 pairs', async () => {
    await expect(one.op('scans.pairs', { item: 's1', pairs: pairs(2) })).rejects.toThrow('3 to 8')
    await expect(one.op('scans.pairs', { item: 's1', pairs: [...pairs(), ...pairs(), pairs()[0]] })).rejects.toThrow('3 to 8')
    await expect(one.op('scans.pairs', { item: 's1', pairs: pairs(3) })).resolves.toBeTruthy()
  })

  test('says at the click whether a part may be paired with', async () => {
    const at = (ref: string) => one.op('scans.point', { ref })
    expect(await at('box/placeholder/F5')).toEqual({ part: 'box/placeholder' })
    await expect(at('s1')).rejects.toThrow('s1 is not a torno part')
    await expect(at('box/lid/F0')).rejects.toThrow('box has no part lid')
    one.frames.delete('box')
    await expect(at('box/placeholder/F5')).rejects.toThrow('box is not placed')
  })

  test('refuses a part torno moved for display, at the click and at the fit', async () => {
    const { readFileSync } = await import('node:fs')
    const file = `${one.outOf(1)}/facts.json`
    const facts = JSON.parse(readFileSync(file, 'utf8'))
    facts.parts.placeholder.moved = true
    writeFileSync(file, JSON.stringify(facts))
    await expect(one.op('scans.point', { ref: 'box/placeholder/F5' })).rejects.toThrow('torno moved placeholder for display')
    await expect(one.op('scans.pairs', { item: 's1', pairs: pairs() })).rejects.toThrow('torno moved placeholder for display')
    expect(one.frames.has('s1')).toBe(false)
  })
})
