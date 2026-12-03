// A mesh copied into its item's folder as one of its first files, with what it needs beside it, or left where it is.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { registerScans } from './index'
import { startImport } from './import'
import { scanKind } from './kind'
import { type ScanRig, scanRig } from './scanRig'

let one: ScanRig
/** A folder outside the project, where the person's files are. */
let away: string
beforeEach(() => {
  one = scanRig()
  away = mkdtempSync(join(tmpdir(), 'molda-away-'))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  rmSync(away, { recursive: true, force: true })
  await one.close()
})

const there = (name: string, content: string | Buffer = 'solid thing'): string => {
  const path = join(away, name)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
  return path
}

const make = (input: Record<string, unknown>) => scanKind(one.ctx).create!(one.scan, { project: one.project, input }) as Promise<Record<string, string | Uint8Array>>
const makePicked = (input: Record<string, unknown>) =>
  scanKind(one.ctx).create!(one.scan, { project: one.project, input, picked: true }) as Promise<Record<string, string | Uint8Array>>
const sourceIn =(files: Record<string, string | Uint8Array>): string => (JSON.parse(files['scan.json'] as string) as { source: string }).source
const text = (content: string | Uint8Array | undefined): string => Buffer.from(content as Uint8Array).toString('utf8')

/** The item as the app makes it: its first files written into its folder. */
async function made(input: Record<string, unknown>): Promise<void> {
  for (const [name, content] of Object.entries(await make(input))) {
    mkdirSync(join(one.scan.dir, name, '..'), { recursive: true })
    writeFileSync(join(one.scan.dir, name), content)
  }
  await vi.waitFor(() => expect(one.ends).toHaveLength(1))
}

test('takes copy in or leave, or neither', () => {
  const shape = z.strictObject(scanKind(one.ctx).createInput!)
  for (const copy of ['in', 'leave', undefined]) expect(shape.safeParse({ source: 'r.ply', copy }).success).toBe(true)
  expect(shape.safeParse({ source: 'r.ply', copy: 'move' }).success).toBe(false)
})

test('a mesh is copied into the item’s folder as one of its first files, and scan.json names it there', async () => {
  const path = there('room.stl', 'solid room')
  const files = await make({ source: path })
  expect(Object.keys(files)).toEqual(['room.stl', 'scan.json'])
  expect(text(files['room.stl'])).toBe('solid room')
  expect(sourceIn(files)).toBe('room.stl')
  expect(files['scan.json']).not.toContain(away)
})

test('left where it is, only scan.json is written, with the source as it was given', async () => {
  const path = there('room.stl')
  const files = await make({ source: path, copy: 'leave' })
  expect(Object.keys(files)).toEqual(['scan.json'])
  expect(sourceIn(files)).toBe(path)
})

describe('over 64 MiB', () => {
  const LARGE = 64 * 1024 * 1024 + 1

  test('with nothing said, nothing is made: the person is to be asked which', async () => {
    const path = there('big.obj')
    truncateSync(path, LARGE)
    await expect(make({ source: path })).rejects.toThrow(
      'big.obj is 64.0 MiB, over the 64 MiB torno copies without a word. Ask the person which they want, and say it: copy "in" copies it into the project; copy "leave" leaves it where it is, and the project then depends on a file outside it.'
    )
    await expect(make({ source: path })).rejects.not.toThrow(away)
  })

  test('one the person chose in the host’s dialog is copied in whatever copy says, or nothing', async () => {
    const path = there('big.obj')
    truncateSync(path, LARGE)
    for (const copy of [undefined, 'in', 'leave'] as const) {
      const files = await makePicked({ source: path, ...(copy === undefined ? {} : { copy }) })
      expect(Object.keys(files)).toEqual(['big.obj', 'scan.json'])
      expect(sourceIn(files)).toBe('big.obj')
    }
  })

  test('what comes beside a chosen one is copied too, at any size', async () => {
    const path = there('room.obj', 'mtllib room.mtl\n')
    there('room.mtl', 'map_Kd wood.png\n')
    there('wood.png', '')
    truncateSync(join(away, 'wood.png'), LARGE)
    expect(Object.keys(await makePicked({ source: path }))).toEqual(['room.obj', 'room.mtl', 'wood.png', 'scan.json'])
  })

  test('a chosen one is still held to the limit torno reads', async () => {
    const path = there('huge.stl')
    truncateSync(path, 2 * 2 ** 30 + 1)
    await expect(makePicked({ source: path })).rejects.toThrow('more than the 2 GiB torno reads')
  })

  test('without `picked`, the agent’s same path and copy are held to the rule as before', async () => {
    const path = there('big.obj')
    truncateSync(path, LARGE)
    await expect(make({ source: path, copy: undefined })).rejects.toThrow('torno copies without a word')
    expect(Object.keys(await make({ source: path, copy: 'leave' }))).toEqual(['scan.json'])
  })

  test('copy in copies it, and at 64 MiB nothing needs saying', async () => {
    const path = there('big.obj')
    truncateSync(path, LARGE)
    expect(Object.keys(await make({ source: path, copy: 'in' }))).toEqual(['big.obj', 'scan.json'])
    truncateSync(path, LARGE - 1)
    expect(Object.keys(await make({ source: path }))).toEqual(['big.obj', 'scan.json'])
  })

  test('what comes beside it counts', async () => {
    const path = there('room.obj', 'mtllib room.mtl\n')
    there('room.mtl', 'map_Kd wood.png\n')
    there('wood.png', '')
    truncateSync(join(away, 'wood.png'), LARGE)
    await expect(make({ source: path })).rejects.toThrow('room.obj and the 2 files beside it are 64.0 MiB')
  })
})

describe('what a mesh needs beside it comes with it', () => {
  test('an OBJ’s materials and their textures', async () => {
    const path = there('room.obj', '# a room\nmtllib room.mtl\nv 0 0 0\n')
    there('room.mtl', 'newmtl wood\nmap_Kd -s 1 1 1 textures/wood.png\n  map_Bump bumps.jpg\n')
    there('textures/wood.png', 'png')
    there('bumps.jpg', 'jpg')
    there('other.png', 'not named by it')
    const files = await make({ source: path })
    expect(Object.keys(files).sort()).toEqual(['bumps.jpg', 'room.mtl', 'room.obj', 'scan.json', 'textures/wood.png'])
  })

  test('a glTF’s buffers and images, but not what is written into it', async () => {
    const gltf = { buffers: [{ uri: 'room%20data.bin' }, { uri: 'data:application/octet-stream;base64,AA==' }], images: [{ uri: 'wood.png' }, { bufferView: 0 }] }
    const path = there('room.gltf', JSON.stringify(gltf))
    there('room data.bin', 'bin')
    there('wood.png', 'png')
    expect(Object.keys(await make({ source: path })).sort()).toEqual(['room data.bin', 'room.gltf', 'scan.json', 'wood.png'])
  })

  test('a PLY’s texture', async () => {
    const path = there('room.ply', 'ply\nformat ascii 1.0\ncomment TextureFile wood.png\nelement face 1\nend_header\n')
    there('wood.png', 'png')
    expect(Object.keys(await make({ source: path })).sort()).toEqual(['room.ply', 'scan.json', 'wood.png'])
  })

  test('a glTF whose buffer cannot be brought makes nothing, since it could not be read', async () => {
    const path = there('room.gltf', JSON.stringify({ buffers: [{ uri: 'room.bin' }] }))
    await expect(make({ source: path })).rejects.toThrow('room.gltf needs room.bin, which is not a file beside it that torno can copy')
  })

  test.each<[string, string, () => void]>([
    ['a file of another kind, such as a secret', 'mtllib .env', () => void there('.env', 'KEY=1')],
    ['a path that leads out of the mesh’s folder', 'mtllib ../out.mtl', () => writeFileSync(join(away, '..', 'out.mtl'), '')],
    ['a whole path', `mtllib /etc/hosts.mtl`, () => {}],
    ['a link', 'mtllib linked.mtl', () => (there('real.txt', 'x'), symlinkSync(join(away, 'real.txt'), join(away, 'linked.mtl')))],
    ['scan.json itself', 'mtllib scan.json', () => void there('scan.json', '{}')]
  ])('never %s: it is left out', async (_what, line, arrange) => {
    arrange()
    const files = await make({ source: there('room.obj', `${line}\n`) })
    expect(Object.keys(files)).toEqual(['room.obj', 'scan.json'])
    rmSync(join(away, '..', 'out.mtl'), { force: true })
  })

  test('what is left out is said when the mesh is imported, in the verdict and of the scan', async () => {
    await made({ source: there('room.obj', 'mtllib room.mtl\n') })
    expect(await one.jobsDone()).toContain('Not beside it, so it may be drawn without its colours: room.mtl.')
    registerScans(one.ctx)
    expect((await one.tool('scans')).text).toContain('not beside it: room.mtl')
  })
})

describe('where the source is, and what is shown of it', () => {
  const status = async () => {
    registerScans(one.ctx)
    return one.op<{ source: { path: string; outside: boolean; words: string | null } }>('scans.state', { item: 's1' })
  }

  test('a copy is read from the item’s folder, and shown by its path in the project', async () => {
    await made({ source: there('room.stl') })
    expect(await one.jobsDone()).toMatch(/^Imported room\.stl: .*\.$/)
    expect(await one.jobsDone()).not.toContain('outside the project')
    rmSync(away, { recursive: true, force: true })
    expect((await status()).source).toEqual({ path: 's1/room.stl', outside: false, state: 'same', words: null })
  })

  test('one left outside is shown by its name, and the verdict and the tool say the project depends on it', async () => {
    const path = there('room.stl')
    await made({ source: path, copy: 'leave' })
    expect(await one.jobsDone()).toContain('The mesh is outside the project, so the project depends on a file outside it.')
    expect((await status()).source).toMatchObject({ path: 'room.stl', outside: true })
    const { text: said } = await one.tool('scans')
    expect(said).toContain('source room.stl, outside the project, which the project depends on, as imported')
    expect(said).not.toContain(away)
  })

  test.each<[string, (path: string) => string]>([
    ['an absolute source, as older projects have it', (path) => path],
    ['a source from the project’s folder, as older projects have it', () => 'refs/room.stl']
  ])('%s is still read', async (_what, written) => {
    const path = there('room.stl')
    one.source('refs-marker')
    mkdirSync(join(one.root, 'refs'))
    writeFileSync(join(one.root, 'refs', 'room.stl'), 'solid thing')
    one.scanJson(written(path))
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toContain('Imported room.stl')
  })

  test('a source that is gone is told of by its name, never by its whole path outside', async () => {
    const path = there('room.stl')
    await made({ source: path, copy: 'leave' })
    await one.jobsDone()
    rmSync(path)
    expect((await status()).source.words).toBe('The source room.stl is not where it was any more')
    const refused = await one.op('scans.import', { item: 's1' }).then(() => '', (e: Error) => e.message)
    expect(refused).toBe('The source room.stl is not where it was any more')
    expect((await one.tool('scans')).text).not.toContain(away)
  })

  test('a file that is not there at all is refused by its name', async () => {
    await expect(make({ source: join(away, 'gone.stl') })).rejects.toThrow(/^There is no file at gone\.stl$/)
  })
})
