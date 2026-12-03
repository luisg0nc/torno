import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { startImport } from './import'
import { readPlaced, scanKind, standingOf, writePlaced } from './kind'
import { type ScanRig, scanRig } from './scanRig'

let one: ScanRig
beforeEach(() => void (one = scanRig()))
afterEach(async () => {
  vi.unstubAllEnvs()
  await one.close()
})

const make = (input: Record<string, unknown>) => scanKind(one.ctx).create!(one.scan, { project: one.project, input })

test('takes whether the mesh is a scan or a model, and keeps it in scan.json', async () => {
  const shape = z.strictObject(scanKind(one.ctx).createInput!)
  expect(shape.safeParse({ source: 'r.ply', origin: 'model' }).success).toBe(true)
  expect(shape.safeParse({ source: 'r.ply', origin: 'drawing' }).success).toBe(false)
  one.source('room.stl')
  const files = await make({ source: 'room.stl', origin: 'model' })
  expect(JSON.parse(files['scan.json'] as string)).toEqual({ format: 1, source: 'room.stl', origin: 'model' })
})

test('asks New item for one mesh file, which is the one field the shape requires, so the host’s form can make it', () => {
  const kind = scanKind(one.ctx)
  expect(kind.createPick).toEqual({ key: 'source', title: 'Choose a mesh', extensions: ['glb', 'gltf', 'obj', 'ply', 'stl'] })
  const json = z.toJSONSchema(z.strictObject(kind.createInput!), { io: 'input' })
  expect(json.required).toEqual(['source'])
  expect((json.properties as Record<string, { type?: string }>).source.type).toBe('string')
})

test('what the mesh is: the person’s choice on its panel over what scan.json says, a scan where neither says', async () => {
  const { originOf, writeSettings } = await import('./kind')
  const is = () => originOf(one.ctx, one.project, one.scan)
  one.scanJson(one.source('room.stl'))
  expect(await is()).toBe('scan')
  one.scanJson(one.source('room.stl'), { origin: 'model' })
  expect(await is()).toBe('model')
  await writeSettings(one.ctx, one.project, one.scan, { origin: 'scan' })
  expect(await is()).toBe('scan')
  // A scan.json that cannot be read says nothing of it, whatever was chosen.
  writeFileSync(join(one.scan.dir, 'scan.json'), 'not json')
  expect(await is()).toBeNull()
})

test('is the kind `scan`, a mesh to the person: drawn by `scene`, with no sources and no build', () => {
  const kind = scanKind(one.ctx)
  expect(kind).toMatchObject({ kind: 'scan', name: 'Mesh' })
  expect(kind.sources).toBeUndefined()
  expect(kind.build).toBeUndefined()
})

test('takes a source, and a unit and an up axis or none', () => {
  const shape = z.strictObject(scanKind(one.ctx).createInput!)
  expect(shape.safeParse({ source: '/a/room.ply' }).success).toBe(true)
  expect(shape.safeParse({ source: 'room.ply', unit: 'in', up: 'y' }).success).toBe(true)
  expect(shape.safeParse({}).success).toBe(false)
  expect(shape.safeParse({ source: 'r.ply', unit: 'ft' }).success).toBe(false)
  expect(shape.safeParse({ source: 'r.ply', up: 'x' }).success).toBe(false)
})

test('writes the mesh and scan.json, with the unit as it was given', async () => {
  one.source('room.stl')
  const files = await make({ source: 'room.stl', unit: 'cm' })
  expect(Object.keys(files)).toEqual(['room.stl', 'scan.json'])
  expect(JSON.parse(files['scan.json'] as string)).toEqual({ format: 1, source: 'room.stl', unit: 'cm' })
})

test('refuses a source it would not read, and makes nothing', async () => {
  one.source('cloud.xyz')
  await expect(make({ source: 'cloud.xyz' })).rejects.toThrow('cloud.xyz is not a mesh torno reads')
  one.source('big.ply', 'ply\nelement face 30000000\nend_header\n')
  await expect(make({ source: 'big.ply' })).rejects.toThrow('30,000,000 triangles')
  await expect(make({ source: 'gone.stl' })).rejects.toThrow('There is no file at')
})

test('starts the import once the app has listed the new item and written its file', async () => {
  const path = one.source('room.stl')
  // As the app does: the item is not listed while `create` runs.
  one.items.splice(one.items.indexOf(one.scan), 1)
  const files = await make({ source: path })
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(one.ends).toHaveLength(0)
  writeFileSync(join(one.scan.dir, 'scan.json'), files['scan.json'] as string)
  one.items.push(one.scan)
  await vi.waitFor(() => expect(one.ends).toHaveLength(1))
  expect(await one.jobsDone()).toContain('Imported room.stl')
})

test('draws nothing before an import, and then the .glb and its ref map under a version of the content', async () => {
  const kind = scanKind(one.ctx)
  const scene = () => kind.scene!(one.scan, { project: one.project })
  expect(await scene()).toBeNull()
  const path = one.source('room.stl')
  one.scanJson(path)
  await startImport(one.ctx, one.project, one.scan)
  await one.jobsDone()
  const drawn = (await scene())!
  expect(drawn).toEqual({ glb: join(one.storage(), 'scan.glb'), refs: join(one.storage(), 'scan.refs.json'), version: expect.stringMatching(/^[0-9a-f]{16}$/) })
  // The source moved: still drawn from what was imported.
  renameSync(path, `${path}.moved`)
  expect(await scene()).toEqual(drawn)
  expect(JSON.parse(readFileSync(drawn.refs, 'utf8')).format).toBe(1)
})

test('says where a scan stands: not placed, by what it was placed, moved since, or read otherwise since', async () => {
  const path = one.source('room.stl')
  one.scanJson(path)
  await startImport(one.ctx, one.project, one.scan)
  await one.jobsDone()
  const standing = () => standingOf(one.ctx, one.project, one.scan)
  expect(await standing()).toEqual({ frame: null, words: 'not placed', rough: false })
  const frame = { position: [1, 2, 3] as [number, number, number], rotation: [0, 0, 90] as [number, number, number] }
  one.frames.set('s1', frame)
  // The person's line names no tool: only what the agent is told does.
  expect(await standing()).toMatchObject({ words: 'placed at (1, 2, 3), turned (0, 0, 90)', told: 'placed by hand or with item_place, at (1, 2, 3), turned (0, 0, 90)' })
  await writePlaced(one.ctx, one.project, one.scan, { by: 'pairs', pairs: 4, rms: 0.82, rough: false, frame })
  expect((await standing()).words).toBe('placed by 4 pairs, ≈ 0.8 mm RMS, at (1, 2, 3), turned (0, 0, 90)')
  await writePlaced(one.ctx, one.project, one.scan, { by: 'pairs', pairs: 3, rms: 12.3, rough: true, frame })
  expect(await standing()).toMatchObject({ words: 'placed by 3 pairs, rough: ≈ 12.3 mm RMS, at (1, 2, 3), turned (0, 0, 90)', rough: true })
  await writePlaced(one.ctx, one.project, one.scan, { by: 'floor', frame })
  expect((await standing()).words).toBe('placed by its floor, level on z 0, at (1, 2, 3), turned (0, 0, 90)')
  one.frames.set('s1', { ...frame, position: [9, 2, 3] })
  expect((await standing()).words).toBe('moved since it was placed by its floor, at (9, 2, 3), turned (0, 0, 90)')
  // Read in another unit: the placement was of another size of scan.
  one.frames.set('s1', frame)
  writeFileSync(join(one.storage(), 'settings.json'), JSON.stringify({ unit: 'cm' }))
  await startImport(one.ctx, one.project, one.scan)
  await one.jobsDone()
  expect((await standing()).words).toContain('placed when the mesh was read otherwise: place it again')
  expect((await readPlaced(one.ctx, one.project, one.scan))!.by).toBe('floor')
})
