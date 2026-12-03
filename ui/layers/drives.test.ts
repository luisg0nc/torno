import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_CONTROLS, type SceneControls } from '@molda/sdk'
import type { Layer, LayerContext, UiHost } from '@molda/sdk/ui'
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDriven, registerDrivesLayer } from './drives'

const TEST = join(__dirname, '../../test')

afterEach(() => vi.unstubAllGlobals())

/** The stand-in's cube, as the app serves a build's files. */
function serveCube(): string[] {
  const fetched: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    const file = readFileSync(join(TEST, url.endsWith('.glb') ? 'placeholder.glb' : 'placeholder.refs.json'))
    return new Response(file)
  })
  return fetched
}

function attached(item = 'box') {
  const driven = createDriven()
  let def!: Parameters<UiHost['scene']['layers']['register']>[1]
  const kinds: string[] = []
  const host = {
    scene: { three: THREE, layers: { register: (kind: string, one: typeof def) => (kinds.push(kind), (def = one)) } },
    builds: { url: (_project: unknown, id: string, number: number, file: string) => `molda-project://p1/${id}/${number}/${file}` }
  } as unknown as UiHost
  registerDrivesLayer(host, driven)
  const group = new THREE.Group()
  let redraws = 0
  const layer: Layer = { group, onPointer: () => () => {}, targets: { add: () => {}, remove: () => {} }, redraw: () => void redraws++ }
  let controls: SceneControls = structuredClone(NO_CONTROLS as SceneControls)
  let hear: ((next: SceneControls) => void) | null = null
  const context: LayerContext = {
    project: { id: 'p1', dir: '/lamp', name: 'lamp' },
    item: { id: item, toolkit: 'torno', kind: 'part' },
    controls: { get: () => controls, on: (fn) => ((hear = fn), () => (hear = null)) },
    alternate: null,
    build: null,
    onBuild: () => () => {}
  }
  const detach = def.attach(layer, context)
  const meshes = (): THREE.Mesh[] => group.children.filter((one): one is THREE.Mesh => (one as THREE.Mesh).isMesh)
  return {
    driven, kinds, group, detach, meshes, redraws: () => redraws,
    control: (next: Partial<SceneControls>) => {
      controls = { ...controls, ...next }
      hear?.(controls)
    },
    heard: () => hear !== null,
    triangles: () => meshes().map((mesh) => mesh.geometry.getAttribute('position').count / 3),
    points: () => {
      const at = meshes()[0]!.geometry.getAttribute('position')
      return Array.from({ length: at.count }, (_, i) => [at.getX(i), at.getY(i), at.getZ(i)])
    }
  }
}

const light = (over: Partial<{ project: string; item: string; build: number; faces: string[]; parts: string[] }> = {}) => ({
  project: 'p1', item: 'box', build: 3, faces: ['placeholder/F1'], parts: [], ...over
})

describe('the layer of what a value drives', () => {
  it('is a layer of a part', () => {
    expect(attached().kinds).toEqual(['part'])
  })

  it("tints the triangles of the faces that changed, found by the ref map's ranges in the build's files", async () => {
    const fetched = serveCube()
    const at = attached()
    at.driven.set(light())
    await vi.waitFor(() => expect(at.triangles()).toEqual([2]))
    expect(fetched.sort()).toEqual(['molda-project://p1/box/3/part.glb', 'molda-project://p1/box/3/part.refs.json'])
    // Face 1 of the cube is the one that looks along +X.
    expect(at.points().every(([x]) => Math.abs(x! - 10) < 1e-6)).toBe(true)
    expect(at.redraws()).toBeGreaterThan(0)
    at.driven.set(light({ faces: ['placeholder/F0', 'placeholder/F5'] }))
    await vi.waitFor(() => expect(at.triangles()).toEqual([4]))
    // The same build's files are read once.
    expect(fetched).toHaveLength(2)
    at.driven.set(null)
    expect(at.meshes()).toEqual([])
  })

  it('tints a part whole where no face of it can be told', async () => {
    serveCube()
    const at = attached()
    at.driven.set(light({ faces: [], parts: ['placeholder'] }))
    await vi.waitFor(() => expect(at.triangles()).toEqual([12]))
  })

  it('draws nothing over another item, another project, or for a ref the build has not', async () => {
    const fetched = serveCube()
    const other = attached('lid')
    other.driven.set(light())
    const elsewhere = attached()
    elsewhere.driven.set(light({ project: 'p2' }))
    const gone = attached()
    gone.driven.set(light({ faces: ['placeholder/F9'], parts: ['nope'] }))
    await vi.waitFor(() => expect(fetched).toHaveLength(2))
    await new Promise((done) => setTimeout(done, 50))
    expect([other.meshes(), elsewhere.meshes(), gone.meshes()]).toEqual([[], [], []])
  })

  it('drops what it reads once nothing is lit any more, and costs nothing when a file cannot be read', async () => {
    serveCube()
    const at = attached()
    at.driven.set(light())
    at.driven.set(null)
    await new Promise((done) => setTimeout(done, 50))
    expect(at.meshes()).toEqual([])
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    at.driven.set(light({ build: 4 }))
    await new Promise((done) => setTimeout(done, 50))
    expect(at.meshes()).toEqual([])
  })

  it("moves, hides and cuts its tint as the scene's controls do the part", async () => {
    serveCube()
    const at = attached()
    at.driven.set(light())
    await vi.waitFor(() => expect(at.meshes()).toHaveLength(1))
    at.control({ offsets: { 'box/placeholder': [0, 0, 30] }, clip: { at: [0, 0, 0], normal: [0, 0, 1] } })
    const [mesh] = at.meshes()
    expect(mesh!.position.toArray()).toEqual([0, 0, 30])
    const [plane] = (mesh!.material as THREE.Material).clippingPlanes!
    // What lies on the side the normal points to is cut away: it is behind three's plane.
    expect(plane!.distanceToPoint(new THREE.Vector3(0, 0, 5))).toBeLessThan(0)
    expect(plane!.distanceToPoint(new THREE.Vector3(0, 0, -5))).toBeGreaterThan(0)
    at.control({ hidden: ['box/placeholder'], clip: null })
    expect([at.meshes()[0]!.visible, (at.meshes()[0]!.material as THREE.Material).clippingPlanes]).toEqual([false, null])
  })

  it('takes away what it drew when it is detached', async () => {
    serveCube()
    const at = attached()
    at.driven.set(light())
    await vi.waitFor(() => expect(at.meshes()).toHaveLength(1))
    at.detach()
    expect([at.meshes(), at.heard()]).toEqual([[], false])
    at.driven.set(light({ faces: ['placeholder/F0'] }))
    await new Promise((done) => setTimeout(done, 50))
    expect(at.meshes()).toEqual([])
  })
})
