// What a value of a part's `Params` drives, drawn over the part in 3D: the triangles of the faces that would change,
// tinted. The app hands a layer no content, so the layer reads the build's own `part.glb` and ref map, and finds each
// face's triangles by the map's ranges. It follows the scene's controls: what moves, hides or cuts the part does the
// same to its tint. `createDriven` holds what is lit, which the Parameters panel says.

import type { SceneControls } from '@molda/sdk'
import type { Layer, LayerContext, UiHost } from '@molda/sdk/ui'
import type * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

/** What is lit: the faces of one build of a part by the rest of their ref (`lid/F3`), and parts lit whole by name. */
export interface Lit {
  project: string
  item: string
  build: number
  faces: string[]
  parts: string[]
}

/** What the panel lights and the layer draws, in one window. */
export interface Driven {
  get(): Lit | null
  set(lit: Lit | null): void
  on(fn: (lit: Lit | null) => void): () => void
}

export function createDriven(): Driven {
  let held: Lit | null = null
  const listeners = new Set<(lit: Lit | null) => void>()
  return {
    get: () => held,
    set: (lit) => {
      if (lit === null && held === null) return
      held = lit
      for (const fn of [...listeners]) fn(held)
    },
    on: (fn) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    }
  }
}

/** The fill the app lends: the accent, which is for fills alone. The second is for where there is no page to ask. */
function tint(): string {
  const page = typeof document === 'undefined' ? undefined : document.documentElement
  return (page && getComputedStyle(page).getPropertyValue('--accent').trim()) || '#f5c400'
}

const OPACITY = 0.6

/** What is read of a ref map here (`part.refs.json`, as the engine writes it). */
interface RefMap {
  nodes: Record<string, string>
  ranges: Array<{ node: string; from: number; to: number; ref: string }>
}

/** One mesh of the build: the names of the nodes it is in, its own first, and the triangles of its node before its own. */
interface Piece {
  mesh: THREE.Mesh
  nodes: string[]
  before: number
}

interface Read {
  pieces: Piece[]
  map: RefMap
}

interface GltfJson {
  nodes?: Array<{ name?: string }>
  meshes?: Array<{ primitives: Array<{ indices?: number; attributes: { POSITION: number } }> }>
  accessors?: Array<{ count: number }>
}

const NODE = 'tornoNode'
const BEFORE = 'tornoBefore'

async function fetched(url: string): Promise<Response> {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error('a file of the build is not there')
  return answer
}

/** The meshes of a build's `.glb`, tagged with their nodes' own names: the loader renames what it reads. */
async function read(glb: string, refs: string): Promise<Read> {
  const [bytes, map] = await Promise.all([fetched(glb).then((answer) => answer.arrayBuffer()), fetched(refs).then((answer) => answer.json() as Promise<RefMap>)])
  const gltf = await new GLTFLoader().parseAsync(bytes, '')
  const json = gltf.parser.json as GltfJson
  const triangles = ({ indices, attributes }: { indices?: number; attributes: { POSITION: number } }): number =>
    Math.floor((json.accessors?.[indices ?? attributes.POSITION]?.count ?? 0) / 3)
  gltf.scene.traverse((object) => {
    const from = gltf.parser.associations.get(object)
    if (from?.nodes !== undefined) object.userData[NODE] = json.nodes?.[from.nodes]?.name ?? ''
    if (from?.meshes === undefined || !from.primitives) return
    object.userData[BEFORE] = json.meshes![from.meshes]!.primitives.slice(0, from.primitives).reduce((sum, one) => sum + triangles(one), 0)
  })
  gltf.scene.updateMatrixWorld(true)
  const pieces: Piece[] = []
  gltf.scene.traverse((object) => {
    if (!(object as THREE.Mesh).isMesh) return
    const nodes: string[] = []
    for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at.userData[NODE] !== undefined) nodes.push(at.userData[NODE] as string)
    pieces.push({ mesh: object as THREE.Mesh, nodes, before: (object.userData[BEFORE] as number | undefined) ?? 0 })
  })
  return { pieces, map }
}

/** The corners of the lit triangles of the build, in the item's frame, by the part they are of. */
function litTriangles(three: typeof THREE, { pieces, map }: Read, { faces, parts }: Lit): Map<string, number[]> {
  const wantedFaces = new Set(faces)
  const wholeParts = new Set(parts)
  const ranges = map.ranges.filter((range) => wantedFaces.has(range.ref))
  const found = new Map<string, number[]>()
  const corner = new three.Vector3()
  for (const { mesh, nodes, before } of pieces) {
    const position = mesh.geometry.getAttribute('position')
    const index = mesh.geometry.index
    const count = Math.floor((index ?? position).count / 3)
    const take = (part: string, from: number, to: number): void => {
      let corners = found.get(part)
      if (!corners) found.set(part, (corners = []))
      for (let at = from * 3; at < to * 3; at++) {
        corner.fromBufferAttribute(position, index ? index.getX(at) : at).applyMatrix4(mesh.matrixWorld)
        corners.push(corner.x, corner.y, corner.z)
      }
    }
    const named = nodes.find((node) => Object.hasOwn(map.nodes, node))
    const part = named === undefined ? undefined : map.nodes[named]
    if (part !== undefined && wholeParts.has(part)) {
      take(part, 0, count)
      continue
    }
    // Ranges are of a node's own mesh.
    for (const range of ranges) {
      if (range.node !== nodes[0]) continue
      const from = Math.max(range.from - before, 0)
      const to = Math.min(range.to - before, count)
      if (from < to) take(range.ref.slice(0, range.ref.indexOf('/')), from, to)
    }
  }
  return found
}

function attach(host: UiHost, driven: Driven, layer: Layer, ctx: LayerContext): () => void {
  const { three } = host.scene
  const drawn: Array<{ part: string; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> }> = []
  /** The one build read last: each is read once while it is lit. */
  let held: { build: number; read: Promise<Read> } | null = null
  let turn = 0

  const clear = (): void => {
    for (const { mesh } of drawn.splice(0)) {
      layer.group.remove(mesh)
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }

  /** What the scene does to a part, done to its tint. */
  const follow = ({ offsets, hidden, clip }: SceneControls): void => {
    layer.group.updateWorldMatrix(true, false)
    let planes: THREE.Plane[] | null = null
    if (clip) {
      // What lies on the side the SDK's normal points to is cut away, and three keeps the side its own points to.
      const normal = new three.Vector3(...clip.normal).normalize().negate()
      planes = [new three.Plane().setFromNormalAndCoplanarPoint(normal, new three.Vector3(...clip.at)).applyMatrix4(layer.group.matrixWorld)]
    }
    for (const { part, mesh } of drawn) {
      const ref = `${ctx.item.id}/${part}`
      mesh.position.fromArray(Object.hasOwn(offsets, ref) ? offsets[ref]! : [0, 0, 0])
      mesh.visible = !hidden.includes(ref)
      mesh.material.clippingPlanes = planes
    }
  }

  const draw = (corners: Map<string, number[]>): void => {
    for (const [part, points] of corners) {
      const geometry = new three.BufferGeometry()
      geometry.setAttribute('position', new three.Float32BufferAttribute(points, 3))
      // Drawn just over the faces it tints.
      const material = new three.MeshBasicMaterial({
        color: tint(), transparent: true, opacity: OPACITY, side: three.DoubleSide, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      })
      const mesh = new three.Mesh(geometry, material)
      drawn.push({ part, mesh })
      layer.group.add(mesh)
    }
    follow(ctx.controls.get())
  }

  const show = async (lit: Lit | null): Promise<void> => {
    const mine = ++turn
    if (!lit || lit.item !== ctx.item.id || lit.project !== ctx.project.id) {
      if (drawn.length === 0) return
      clear()
      return layer.redraw()
    }
    if (held?.build !== lit.build) {
      const url = (file: string): string => host.builds.url(ctx.project, lit.item, lit.build, file)
      held = { build: lit.build, read: read(url('part.glb'), url('part.refs.json')) }
    }
    const reading = held
    let corners: Map<string, number[]>
    try {
      corners = litTriangles(three, await reading.read, lit)
    } catch (e) {
      // Nothing is tinted; asked again, the files are read again.
      if (held === reading) held = null
      console.error(e)
      return
    }
    if (mine !== turn) return
    clear()
    draw(corners)
    layer.redraw()
  }

  const off = driven.on((lit) => void show(lit))
  const unfollow = ctx.controls.on((controls) => {
    follow(controls)
    layer.redraw()
  })
  void show(driven.get())
  return () => {
    turn++
    off()
    unfollow()
    clear()
    held = null
  }
}

export function registerDrivesLayer(host: UiHost, driven: Driven): void {
  // What a value drives is lit where the assembly has it, so on an alternate there is nothing.
  host.scene.layers.register('part', { attach: (layer, ctx) => (ctx.alternate !== null ? () => {} : attach(host, driven, layer, ctx)) })
}
