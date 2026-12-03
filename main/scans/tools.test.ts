// `torno_scans`, `torno_scan_clash` and `torno_scan_deviation`, on the stand-in engine, which tells back the scan it was
// handed: the transform is what puts the scan's mesh in the part's frame.

import { renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { applyFrame, type Frame, type Vec3 } from '@molda/sdk'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { apply, type Transform } from './align'
import { startImport } from './import'
import { writePlaced } from './kind'
import { type ScanRig, scanRig } from './scanRig'
import { scanTools } from './tools'

let one: ScanRig
beforeEach(() => {
  one = scanRig()
  for (const tool of scanTools(one.ctx)) one.host.tools.register(tool)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await one.close()
})

const AT: Frame = { position: [100, 20, -5], rotation: [10, 20, 30] }
const PART_AT: Frame = { position: [-40, 8, 12], rotation: [-15, 5, 90] }

async function ready({ place = true }: { place?: boolean } = {}): Promise<string> {
  const path = one.source('room.stl')
  one.scanJson(path)
  await startImport(one.ctx, one.project, one.scan)
  await one.jobsDone()
  await one.build()
  if (place) {
    one.frames.set('s1', AT)
    one.frames.set('box', PART_AT)
  }
  return path
}

/** The scan the engine was handed with the last query of this name. */
function handed(name: string): { id: string; path: string; transform: Transform; ignore: string[]; only: null } {
  const asked = one.asked.filter((query) => query.name === name).at(-1)!
  return (asked.args as { scan: ReturnType<typeof handed> }).scan
}

test('registers three tools, with torno’s limits in their input', () => {
  expect([...one.tools.keys()]).toEqual(['scans', 'scan_clash', 'scan_deviation'])
  const fits = (tool: string, args: object) => z.strictObject(one.tools.get(tool)!.input).safeParse(args).success
  expect(fits('scan_clash', { part: 'box/placeholder', scan: 's1', margin: 50 })).toBe(true)
  for (const margin of [-1, 51]) expect(fits('scan_clash', { part: 'box/placeholder', scan: 's1', margin })).toBe(false)
  const deviation = { part: 'box/placeholder', scan: 's1' }
  expect(fits('scan_deviation', { ...deviation, faces: ['box/placeholder/F5'], from: 'scan', within: 200, samples: 20_000 })).toBe(true)
  for (const wrong of [{ within: 0.05 }, { within: 201 }, { samples: 99 }, { samples: 20_001 }, { samples: 100.5 }, { from: 'both' }, { faces: [] }]) {
    expect(fits('scan_deviation', { ...deviation, ...wrong })).toBe(false)
  }
})

describe('a mesh by where it comes from', () => {
  const MEASURED = 'A scan is a mesh measured by a phone or a scanner: nothing from it is exact.'
  const DRAWN = "This mesh is a model, someone's drawing, which may itself be off: nothing here is a measurement of the real thing."
  const asModel = async () => {
    const path = await ready()
    one.scanJson(path, { origin: 'model' })
  }

  test.each(['scan_clash', 'scan_deviation'])('%s of a scan says it was measured, and so does one with no origin said', async (name) => {
    await ready()
    expect((await one.tool(name, { part: 'box/placeholder', scan: 's1' })).text).toContain(MEASURED)
    one.scanJson(one.source('room.stl'), { origin: 'scan' })
    expect((await one.tool(name, { part: 'box/placeholder', scan: 's1' })).text).toContain(MEASURED)
  })

  test.each(['scan_clash', 'scan_deviation'])('%s of a model says it is a drawing that may be off, and calls nothing a scan', async (name) => {
    await asModel()
    const { text } = await one.tool(name, { part: 'box/placeholder', scan: 's1' })
    expect(text).toContain(DRAWN)
    expect(text).not.toContain('measured by')
    // But for the tool's own name at the head.
    expect(text.replace(/^scan_\w+/, '')).not.toMatch(/\bscan\b/)
  })

  test('torno_scans says which each one is', async () => {
    await ready({ place: false })
    expect((await one.tool('scans')).text).toMatch(/^s1 \(scan\): source /)
    await asModel()
    expect((await one.tool('scans')).text).toMatch(/^s1 \(model, someone's drawing\): source /)
  })

  test('where scan.json cannot be read, neither is claimed', async () => {
    await ready()
    rmSync(join(one.scan.dir, 'scan.json'))
    const { text } = await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1' })
    expect(text).toContain('scan.json cannot be read, so whether this mesh was measured or drawn is not known')
    expect(text).not.toContain(MEASURED)
  })
})

describe('torno_scans', () => {
  test('says there are none, and how one is made', async () => {
    one.items.splice(one.items.indexOf(one.scan), 1)
    const { text } = await one.tool('scans')
    expect(text).toContain('This project has no meshes: the person adds one with New item on the Map')
    expect(text).toContain('input {source, origin}')
  })

  test('says of each scan its source, its state and where it stands', async () => {
    one.scanJson('room.stl')
    one.source('room.stl')
    expect((await one.tool('scans')).text).toBe('s1 (scan): source room.stl; not imported; not placed.')
    const path = await ready({ place: false })
    expect((await one.tool('scans')).text).toBe(
      `s1 (scan): source room.stl, as imported; 12 triangles, mm (assumed), Z up (assumed); not placed.`
    )
    renameSync(path, `${path}.moved`)
    one.frames.set('s1', AT)
    await writePlaced(one.ctx, one.project, one.scan, { by: 'pairs', pairs: 4, rms: 7.04, rough: true, frame: AT })
    expect((await one.tool('scans')).text).toBe(
      `s1 (scan): The source room.stl is not where it was any more; 12 triangles, mm (assumed), Z up (assumed); placed by 4 pairs, rough: ≈ 7 mm RMS, at (100, 20, -5), turned (10, 20, 30).`
    )
  })
})

describe('a check against a scan', () => {
  test.each(['scan_clash', 'scan_deviation'])('%s moves the scan into the part’s frame by the two frames', async (name) => {
    await ready()
    const reply = await one.tool(name, { part: 'box/placeholder', scan: 's1' })
    expect(reply.refused).toBeUndefined()
    const scan = handed(name)
    expect(scan).toMatchObject({ id: 's1', path: join(one.storage(), 'mesh.bin'), ignore: [], only: null })
    expect(scan.transform.s).toBe(1)
    // A point of the scan stands in the project at AT(p). The transform handed over puts it where PART_AT takes it there.
    for (const point of [[0, 0, 0], [10, 0, 0], [0, 25, 0], [3, -4, 60]] as Vec3[]) {
      const got = applyFrame(PART_AT, apply(scan.transform, point))
      applyFrame(AT, point).forEach((value, i) => expect(got[i]).toBeCloseTo(value, 6))
    }
  })

  test('scan_clash asks for the part of the build’s layout with the margin, 5 mm unless said', async () => {
    await ready()
    await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1' })
    expect(one.asked.at(-1)).toMatchObject({ name: 'scan_clash', args: { part: 'placeholder', margin: 5 } })
    await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1', margin: 0 })
    expect(one.asked.at(-1)).toMatchObject({ args: { margin: 0 } })
  })

  test('scan_clash says it in a line, with ≈ and to 0.1 mm, and how the scan is placed', async () => {
    await ready()
    const { text } = await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1' })
    expect(text).toContain('≈ 3 scan points inside the part in 1 cluster, deepest ≈ 1 mm at (-5, -5, 9) under box/placeholder/F5')
    expect(text).toContain('3 scan triangles cross its surface')
    expect(text).toContain('nearest scan point outside ≈ 2 mm from box/placeholder/F5')
    expect(text).toContain('s1 is placed by hand or with item_place')
    expect(text).toContain('nothing from it is exact')
    expect(text).toContain('3 points at (-5, -5, 9), ≈ 1 mm deep under box/placeholder/F5')
  })

  test('scan_deviation passes faces, from, within and samples, and says the spread to 0.1 mm', async () => {
    await ready()
    const { text } = await one.tool('scan_deviation', { part: 'box/placeholder', scan: 's1', faces: ['box/placeholder/F5', 'box/placeholder/F1', 'box/placeholder/F5'], from: 'scan', within: 10, samples: 500 })
    expect(one.asked.at(-1)).toMatchObject({ name: 'scan_deviation', args: { part: 'placeholder', faces: [5, 1], from: 'scan', within: 10, samples: 500 } })
    expect(text).toContain('≈ 0.5 mm at the nearest')
    expect(text).toContain('within 10 mm (further is not looked at): ≈ 0.5 mm median, 0.5 mm mean, 0.5 mm the furthest, 95 % within 0.5 mm')
    expect(text).toContain('at (0, 0, 10.5) from box/placeholder/F5')
    await one.tool('scan_deviation', { part: 'box/placeholder', scan: 's1' })
    expect(one.asked.at(-1)).toMatchObject({ args: { faces: null, from: 'part', within: 50, samples: 10_000 } })
  })

  test('a rough placement is said first', async () => {
    await ready()
    await writePlaced(one.ctx, one.project, one.scan, { by: 'pairs', pairs: 3, rms: 9, rough: true, frame: AT })
    const { text } = await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1' })
    expect(text).toMatch(/^scan_clash box\/placeholder vs s1 \(#1\): rough placement, do not rely on it: /)
  })

  test('is refused where it would say nothing true, each in words', async () => {
    const refusal = async (args: object) => {
      const reply = await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1', ...args })
      expect(reply.refused).toBe(true)
      return reply.text
    }
    one.scanJson(one.source('room.stl'))
    expect(await refusal({ scan: 's9' })).toBe('The project has no mesh "s9"; its meshes: s1.')
    expect(await refusal({ scan: 'box' })).toBe('The project has no mesh "box"; its meshes: s1.')
    expect(await refusal({})).toBe('s1 is not imported: the person presses Import again on its Mesh panel.')
    await startImport(one.ctx, one.project, one.scan)
    await one.jobsDone()
    expect(await refusal({})).toBe('box has no build to check yet.')
    await one.build()
    expect(await refusal({})).toContain('s1 is not placed')
    one.frames.set('s1', AT)
    expect(await refusal({})).toContain('box is not placed')
    one.frames.set('box', PART_AT)
    expect(await refusal({ part: 's1/placeholder' })).toContain('s1 is not a torno part')
    expect(await refusal({ part: 'box/lid' })).toBe('box has no part lid; its parts are placeholder.')
    expect(await refusal({ part: 'box/placeholder/F5' })).toContain('is a face or an edge: name a whole part')
    const faces = await one.tool('scan_deviation', { part: 'box/placeholder', scan: 's1', faces: ['box/placeholder/F6'] })
    expect(faces).toMatchObject({ refused: true, text: 'box/placeholder/F6 is not a face of box/placeholder: it has F0 to F5.' })
  })

  test('item names the part as the other tools do: item and part, or the item alone, or the whole ref as before', async () => {
    await ready()
    for (const args of [{ item: 'box', part: 'placeholder' }, { item: 'box', part: 'box/placeholder' }, { item: 'box' }, { part: 'box/placeholder' }]) {
      await one.tool('scan_clash', { ...args, scan: 's1' })
      expect(one.asked.at(-1), JSON.stringify(args)).toMatchObject({ args: { part: 'placeholder' } })
    }
    await one.tool('scan_deviation', { item: 'box', part: 'placeholder', scan: 's1', faces: ['placeholder/F5', 'box/placeholder/F1'] })
    expect(one.asked.at(-1)).toMatchObject({ args: { faces: [5, 1] } })
    expect(await one.tool('scan_clash', { scan: 's1' })).toMatchObject({ refused: true, text: 'Say which part: give item, or part as box/lid.' })
  })

  test('a part with one part is named by its item alone', async () => {
    await ready()
    await one.tool('scan_clash', { part: 'box', scan: 's1' })
    expect(one.asked.at(-1)).toMatchObject({ args: { part: 'placeholder' } })
  })

  test('a part torno moved for display is refused', async () => {
    await ready()
    const { readFileSync, writeFileSync } = await import('node:fs')
    const file = join(one.outOf(1), 'facts.json')
    const facts = JSON.parse(readFileSync(file, 'utf8'))
    facts.parts.placeholder.moved = true
    writeFileSync(file, JSON.stringify(facts))
    const reply = await one.tool('scan_clash', { part: 'box/placeholder', scan: 's1' })
    expect(reply.refused).toBe(true)
    expect(reply.text).toContain('torno moved placeholder for display')
    expect(one.asked.some((query) => query.name === 'scan_clash')).toBe(false)
  })
})
