import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { checkSource, glbOf, importReads, startImport, sourceState } from './import'
import { readImported } from './kind'
import { type ScanRig, scanRig } from './scanRig'

let one: ScanRig
beforeEach(() => void (one = scanRig()))
afterEach(async () => {
  vi.unstubAllEnvs()
  await one.close()
})

async function imported(name = 'room.stl', text?: string, more: object = {}): Promise<string> {
  const path = one.source(name, text)
  one.scanJson(path, more)
  await startImport(one.ctx, one.project, one.scan)
  await one.jobsDone()
  return path
}

/** A binary glTF's JSON and its binary chunk. */
function parts(glb: Buffer): { json: Record<string, any>; bin: Buffer } {
  expect(glb.toString('latin1', 0, 4)).toBe('glTF')
  expect(glb.readUInt32LE(8)).toBe(glb.length)
  const length = glb.readUInt32LE(12)
  const json = JSON.parse(glb.toString('utf8', 20, 20 + length))
  return { json, bin: glb.subarray(20 + length + 8) }
}

describe('what is refused before the file is read', () => {
  test('a format torno does not read, by name', async () => {
    const path = one.source('cloud.xyz')
    await expect(checkSource(path)).rejects.toThrow('cloud.xyz is not a mesh torno reads: .glb, .gltf, .obj, .ply or .stl')
  })

  test('a file of 2.5 GiB, with the limit', async () => {
    const path = one.source('huge.stl', '')
    truncateSync(path, 2.5 * 2 ** 30)
    await expect(checkSource(path)).rejects.toThrow('huge.stl is 2.5 GiB: more than the 2 GiB torno reads')
  })

  test('a PLY whose head says 30,000,000 triangles, with the limit', async () => {
    const path = one.source('big.ply', 'ply\nformat binary_little_endian 1.0\nelement vertex 3\nelement face 30000000\nend_header\n')
    await expect(checkSource(path)).rejects.toThrow('big.ply says in its head that it has 30,000,000 triangles: more than the 20,000,000 torno reads')
  })

  test('a binary STL whose head and size say too many', async () => {
    const path = one.source('big.stl', '')
    truncateSync(path, 84 + 50 * 25_000_000)
    const head = Buffer.alloc(84)
    head.writeUInt32LE(25_000_000, 80)
    const { openSync, writeSync, closeSync } = await import('node:fs')
    const file = openSync(path, 'r+')
    writeSync(file, head, 0, 84, 0)
    closeSync(file)
    await expect(checkSource(path)).rejects.toThrow('25,000,000 triangles')
  })

  test('a file that is not there, and a folder', async () => {
    await expect(checkSource(join(one.root, 'gone.stl'))).rejects.toThrow('The source gone.stl is not where it was any more')
    const folder = join(one.root, 'dir.stl')
    ;(await import('node:fs')).mkdirSync(folder)
    await expect(checkSource(folder)).rejects.toThrow('dir.stl is not a file')
  })

  test('the job starts no process for any of them', async () => {
    const huge = one.source('huge.ply', 'ply\nelement face 30000000\nend_header\n')
    one.scanJson(huge)
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toContain('more than the 20,000,000 torno reads')
    one.scanJson(one.source('cloud.xyz'))
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toContain('cloud.xyz is not a mesh torno reads')
    expect(one.started).toEqual([])
  })
})

describe('an import', () => {
  test('writes the mesh, what it read, the .glb and its ref map, and says so', async () => {
    const path = await imported()
    expect(await one.jobsDone()).toBe('Imported room.stl: 12 triangles, in mm (assumed), Z up (assumed).')
    const read = one.read()
    expect(read).toMatchObject({
      unit: 'mm', up: 'z', assumed: { unit: true, up: true }, triangles: 12, reduced: null,
      source: { path, bytes: statSync(path).size, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }
    })
    expect(readFileSync(join(one.storage(), 'mesh.bin')).toString('latin1', 0, 8)).toBe('TORNOSCN')
    const { json } = parts(readFileSync(join(one.storage(), 'scan.glb')))
    expect(json.nodes).toEqual([{ name: 'scan', mesh: 0 }])
    expect(JSON.parse(readFileSync(join(one.storage(), 'scan.refs.json'), 'utf8'))).toEqual({ format: 1, nodes: {}, ranges: [] })
    expect(one.changed).toEqual(['s1'])
  })

  test('is the job `Import` of the item and tells its UI when it starts and ends', async () => {
    const run = vi.spyOn(one.host.jobs, 'run')
    await imported()
    expect(run).toHaveBeenCalledWith(one.project, { item: 's1', label: 'Import' }, expect.any(Function))
    await vi.waitFor(() => expect(one.sent.filter(([event]) => event === 'scans')).toHaveLength(2))
  })

  test('asks the engine with the unit and up of the panel over those the scan was made with, and a relative source from the project', async () => {
    one.source('room.stl')
    one.scanJson('room.stl', { unit: 'cm', up: 'y' })
    await startImport(one.ctx, one.project, one.scan)
    await one.jobsDone()
    expect(one.started[0].command.slice(2)).toEqual(['scans', 'import', '--unit', 'cm', '--up', 'y', join(one.root, 'room.stl'), join(one.storage(), 'mesh.next.bin')])
    writeFileSync(join(one.storage(), 'settings.json'), JSON.stringify({ unit: 'in' }))
    await startImport(one.ctx, one.project, one.scan)
    await one.jobsDone()
    expect(one.started[1].command.slice(2, 8)).toEqual(['scans', 'import', '--unit', 'in', '--up', 'y'])
    expect(one.read()).toMatchObject({ unit: 'in', up: 'y', assumed: { unit: false, up: false } })
  })

  test('only reads the source, and copies it nowhere', async () => {
    const path = one.source('room.stl')
    chmodSync(path, 0o444)
    one.scanJson(path)
    const before = statSync(path).mtimeMs
    await startImport(one.ctx, one.project, one.scan)
    await one.jobsDone()
    expect(statSync(path).mtimeMs).toBe(before)
    const { readdirSync } = await import('node:fs')
    expect(readdirSync(one.storage()).sort()).toEqual(['mesh.bin', 'read.json', 'scan.glb', 'scan.refs.json'])
  })

  test('keeps the mesh and the .glb out of git', async () => {
    await imported()
    const ignored = readFileSync(join(one.storage(), '..', '.gitignore'), 'utf8')
    expect(ignored).toContain('*/mesh.bin')
    expect(ignored).toContain('*/scan.glb')
  })

  test('a point cloud is refused, in the engine’s words, and nothing is written', async () => {
    await imported('cloud.ply', 'stand-in: cloud')
    expect(await one.jobsDone()).toContain('has no triangles')
    expect(existsSync(join(one.storage(), 'read.json'))).toBe(false)
    expect(one.changed).toEqual([])
  })

  test('one that fails leaves the scan that was imported before as it was', async () => {
    const path = await imported()
    const before = readFileSync(join(one.storage(), 'scan.glb'))
    writeFileSync(path, 'stand-in: cloud')
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toContain('has no triangles')
    expect(readFileSync(join(one.storage(), 'scan.glb'))).toEqual(before)
    const { readdirSync } = await import('node:fs')
    expect(readdirSync(one.storage()).sort()).toEqual(['mesh.bin', 'read.json', 'scan.glb', 'scan.refs.json'])
  })

  test('is ended by a cancel and by its time limit, and leaves nothing half written', async () => {
    const path = one.source('room.stl')
    one.scanJson(path)
    // A process that never answers.
    const silent = { command: [process.execPath, '-e', 'setInterval(() => {}, 1000)'] }
    const start = one.host.engine.start
    one.host.engine.start = ((spec: { command: string[] }) => start({ ...spec, ...silent } as never)) as typeof start
    await startImport(one.ctx, one.project, one.scan, { timeoutMs: 200 })
    expect(await one.jobsDone()).toBe('the import took more than 0.2 s and was stopped')
    await startImport(one.ctx, one.project, one.scan)
    setTimeout(() => one.cancel(), 100)
    expect(await one.jobsDone()).toBe('the import was cancelled')
    expect(existsSync(join(one.storage(), 'read.json'))).toBe(false)
  }, 20_000)

  test('a scan.json that cannot be read is said', async () => {
    writeFileSync(join(one.scan.dir, 'scan.json'), '{ "format": 2 }')
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toContain('s1/scan.json')
  })
})

describe('the source after the import', () => {
  test('is the same, also touched', async () => {
    const path = await imported()
    const read = (await readImported(one.ctx, one.project, one.scan))!
    expect(await sourceState(path, read)).toBe('same')
    utimesSync(path, new Date(), new Date(Date.now() + 5000))
    expect(await sourceState(path, read)).toBe('same')
  })

  test('moved is missing, and the scan stays drawn', async () => {
    const path = await imported()
    renameSync(path, `${path}.moved`)
    expect(await sourceState(path, (await readImported(one.ctx, one.project, one.scan))!)).toBe('missing')
    expect(existsSync(join(one.storage(), 'scan.glb'))).toBe(true)
  })

  test('with other bytes is changed, of the same size too, and nothing imports it', async () => {
    const path = await imported('room.stl', 'solid thing')
    const read = (await readImported(one.ctx, one.project, one.scan))!
    writeFileSync(path, 'solid THING')
    utimesSync(path, new Date(), new Date(Date.now() + 5000))
    expect(await sourceState(path, read)).toBe('changed')
    writeFileSync(path, 'solid thing, longer')
    expect(await sourceState(path, read)).toBe('changed')
    expect(one.started).toHaveLength(1)
    rmSync(path)
  })
})

describe('the .glb', () => {
  function meshBin(colours: boolean): Buffer {
    const head = Buffer.alloc(64)
    head.write('TORNOSCN')
    for (const [i, n] of [1, colours ? 1 : 0, 3, 1].entries()) head.writeUInt32LE(n, 8 + 4 * i)
    for (const [i, n] of [0, 0, 0, 10, 20, 0].entries()) head.writeFloatLE(n, 24 + 4 * i)
    const vertices = Buffer.from(new Float32Array([0, 0, 0, 10, 0, 0, 0, 20, 0]).buffer)
    const rgba = colours ? Buffer.from([255, 0, 0, 255, 0, 188, 0, 255, 0, 0, 0, 255]) : Buffer.alloc(0)
    const triangles = Buffer.from(new Uint32Array([0, 1, 2]).buffer)
    return Buffer.concat([head, vertices, rgba, triangles])
  }

  test('holds the vertices and triangles of the mesh as they are, in mm, Z up', () => {
    const made = glbOf(meshBin(false))
    expect(made.bbox).toEqual({ min: [0, 0, 0], max: [10, 20, 0] })
    const { json, bin } = parts(made.glb)
    const position = json.accessors[json.meshes[0].primitives[0].attributes.POSITION]
    expect(position).toMatchObject({ count: 3, type: 'VEC3', min: [0, 0, 0], max: [10, 20, 0] })
    expect([...new Float32Array(bin.buffer, bin.byteOffset, 9)]).toEqual([0, 0, 0, 10, 0, 0, 0, 20, 0])
    expect(json.accessors[json.meshes[0].primitives[0].indices]).toMatchObject({ count: 3, componentType: 5125 })
    expect(json.meshes[0].primitives[0].attributes.COLOR_0).toBeUndefined()
    expect(json.materials[0].doubleSided).toBe(true)
  })

  test('gives colours as linear light, which is what a glTF holds', () => {
    const { json, bin } = parts(glbOf(meshBin(true)).glb)
    const colour = json.accessors[json.meshes[0].primitives[0].attributes.COLOR_0]
    expect(colour).toMatchObject({ componentType: 5123, normalized: true, type: 'VEC4', count: 3 })
    const view = json.bufferViews[colour.bufferView]
    const out = new Uint16Array(bin.buffer.slice(bin.byteOffset + view.byteOffset, bin.byteOffset + view.byteOffset + view.byteLength))
    expect([...out.slice(0, 4)]).toEqual([65535, 0, 0, 65535])
    // sRGB 188 is half of the light.
    expect(out[5] / 65535).toBeCloseTo(0.5, 2)
  })

  test('refuses bytes that are no mesh torno wrote', () => {
    expect(() => glbOf(Buffer.from('not a mesh'))).toThrow('not a mesh torno wrote')
    expect(() => glbOf(meshBin(false).subarray(0, 80))).toThrow('not a mesh torno wrote')
  })
})

// In a container (MOLDA 1.2) the engine sees the project and torno's own folders alone: a mesh left where it was, outside
// the project, is named to the host to mount, with the files beside it that it names, each at its real path.
describe('in a container', () => {
  const outside = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'torno-mesh-')))

  test('a mesh in the project reads nothing more: the project is mounted', async () => {
    expect(await importReads(one.project, one.source('room.stl'))).toEqual({ source: realpathSync(join(one.root, 'room.stl')), reads: [] })
  })

  test("a mesh outside the project is read by its real path, with what it names beside it that is there", async () => {
    const folder = outside()
    mkdirSync(join(folder, 'maps'))
    writeFileSync(join(folder, 'room.obj'), 'mtllib room.mtl\nv 0 0 0\n')
    writeFileSync(join(folder, 'room.mtl'), 'newmtl wall\nmap_Kd maps/wall.png\nmap_Ks gone.png\n')
    writeFileSync(join(folder, 'maps', 'wall.png'), 'png')
    symlinkSync(folder, join(one.root, 'linked'))
    // Through a link in the project, which the container would not follow out of it.
    expect(await importReads(one.project, join(one.root, 'linked', 'room.obj'))).toEqual({
      source: join(folder, 'room.obj'),
      reads: [join(folder, 'room.obj'), join(folder, 'room.mtl'), join(folder, 'maps', 'wall.png')]
    })
    rmSync(folder, { recursive: true, force: true })
  })

  test('the import is handed those reads, and the real path as its source; natively neither', async () => {
    const folder = outside()
    const path = join(folder, 'room.stl')
    writeFileSync(path, 'solid thing')
    one.scanJson(path)
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toMatch(/^Imported room.stl/)
    expect(one.started[0]).not.toHaveProperty('reads')
    Object.assign(one.host.engine, { where: () => 'container' })
    await startImport(one.ctx, one.project, one.scan)
    expect(await one.jobsDone()).toMatch(/^Imported room.stl/)
    expect(one.started[1]).toMatchObject({ reads: [path] })
    expect(one.started[1]!.command).toContain(path)
    expect(one.read()).toMatchObject({ source: { path } })
    rmSync(folder, { recursive: true, force: true })
  })
})
