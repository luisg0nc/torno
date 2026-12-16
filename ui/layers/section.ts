// What the cut Claude shows (`torno_view`) draws over a part in 3D, from the controls of the scene it is in: the faces
// of the cut, as the engine measures them (`section.loops`), each loop filled and hatched at 45 degrees. A part that is
// not a solid has its outline only. The app cuts the part's content alone, never a layer, so the faces lie on the plane
// and are drawn. The app's own Section never sets these controls, and draws its own faces: what is here is for a cut of
// torno's. On "As printed" there is nothing to draw: the engine measures the faces of the assembly.

import type { Plane, SceneControls, Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import type { CutAnswer, CutLoop, CutPart } from '../../main/view'
import { PRINTED } from '../shared/printed'

/** The gap between two lines of the hatch, in pixels. */
export const HATCH_PX = 6
/** The most cuts kept for the next scene of an item. */
const KEPT_CUTS = 20

/** Hatches a material in screen space at 45 degrees, so that it reads the same at any zoom. */
export function hatch(material: Three.MeshBasicMaterial, colour: Three.Color): { gap: { value: number } } {
  const gap = { value: HATCH_PX }
  material.userData.hatch = { gap }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.hatchColour = { value: colour }
    shader.uniforms.hatchGap = gap
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 hatchColour;\nuniform float hatchGap;\nvoid main() {')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  if (mod(gl_FragCoord.x + gl_FragCoord.y, hatchGap) < hatchGap / ${HATCH_PX}.0) diffuseColor.rgb = hatchColour;`
      )
  }
  material.customProgramCacheKey = () => 'torno-cut-hatch'
  return { gap }
}

const token = (name: string, otherwise: string): string =>
  (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || otherwise

const colours = () => ({ fill: token('--sunk', '#d2d7da'), ink: token('--ink', '#1e2427') })

type Colours = ReturnType<typeof colours>

type Uv = [number, number]

/** Whether a point is inside a polygon: a ray from it crosses its edge an odd number of times. */
function inside([u, v]: Uv, outline: Uv[]): boolean {
  let within = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i], outline[j]]
    if (a[1] > v !== b[1] > v && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]) within = !within
  }
  return within
}

/** Each loop that bounds material with the holes in it: a hole is of the smallest loop it is inside. */
function regions(loops: CutLoop[]): Array<{ rim: Uv[]; holes: Uv[][] }> {
  const closed = loops.filter((loop) => loop.closed && loop.area !== null && loop.points.length >= 3)
  const rims = closed.filter((loop) => loop.area! > 0).sort((a, b) => a.area! - b.area!)
  const found = rims.map((loop) => ({ rim: loop.points, holes: [] as Uv[][] }))
  for (const hole of closed.filter((loop) => loop.area! < 0)) found.find((one) => inside(hole.points[0], one.rim))?.holes.push(hole.points)
  return found
}

/** The objects of a section, made with the window's three.js. */
function drawer(three: typeof Three) {
  const unpicked = <T extends Three.Object3D>(object: T, name: string): T => {
    object.name = name
    object.raycast = () => {}
    return object
  }

  const geometryOf = (points: Vec3[]): Three.BufferGeometry =>
    new three.BufferGeometry().setAttribute('position', new three.Float32BufferAttribute(points.flat(), 3))

  /** The faces of one part's cut, and the outline of each loop. */
  return function cut({ part, loops, solid }: CutPart, plane: CutAnswer['plane'], scheme: Colours): Three.Object3D[] {
    const { origin, x, y } = plane
    const at = ([u, v]: Uv): Vec3 => [0, 1, 2].map((i) => origin[i] + u * x[i] + v * y[i]) as Vec3
    const drawn: Three.Object3D[] = []
    for (const { rim, holes } of solid ? regions(loops) : []) {
      const flat = (points: Uv[]): Three.Vector2[] => points.map(([u, v]) => new three.Vector2(u, v))
      const triangles = three.ShapeUtils.triangulateShape(flat(rim), holes.map(flat))
      const geometry = geometryOf([rim, ...holes].flat().map(at))
      geometry.setIndex(triangles.flat())
      const material = new three.MeshBasicMaterial({
        color: scheme.fill,
        side: three.DoubleSide,
        // Before a face of the part that lies in the plane.
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
      const { gap } = hatch(material, new three.Color(scheme.ink))
      const mesh = unpicked(new three.Mesh(geometry, material), `fill:${part}`)
      mesh.onBeforeRender = (renderer) => {
        gap.value = HATCH_PX * (renderer.getPixelRatio?.() ?? 1)
      }
      drawn.push(mesh)
    }
    for (const { points, closed } of loops) {
      const geometry = geometryOf(points.map(at))
      const material = new three.LineBasicMaterial({ color: scheme.ink })
      drawn.push(unpicked(closed ? new three.LineLoop(geometry, material) : new three.Line(geometry, material), `outline:${part}`))
    }
    return drawn
  }
}

function dispose(object: Three.Object3D): void {
  const { geometry, material } = object as Three.Mesh
  geometry?.dispose()
  for (const made of Array.isArray(material) ? material : material ? [material] : []) made.dispose()
}

/** An item of a project: two projects may each have a part of one name. */
const hereOf = (project: string, item: string): string => `${project} ${item}`
/** The faces of one cut are of one build: two scenes of an item may draw two builds, as the sides of Compare do. */
const keyOf = (here: string, build: number, { at, normal }: Plane): string => JSON.stringify([here, build, at, normal])

export function registerSectionLayer(host: UiHost): void {
  /** The cuts there are, by item, build and plane: asked for here, or sent ahead of a picture, which waits for nothing. */
  const cuts = new Map<string, CutAnswer>()
  const keep = (here: string, plane: Plane, answer: CutAnswer): void => {
    const key = keyOf(here, answer.build, plane)
    cuts.delete(key)
    cuts.set(key, answer)
    for (const old of [...cuts.keys()].slice(0, -KEPT_CUTS)) cuts.delete(old)
  }
  /** Of each attached layer, what draws it again once its item is built anew. */
  const rebuilt = new Set<(here: string) => void>()

  host.on('section.loops', (body) => {
    const { project, item, plane, answer } = body as { project: string; item: string; plane: Plane; answer: CutAnswer }
    keep(hereOf(project, item), plane, answer)
  })
  host.on('section', (body) => {
    const { project, item } = (body ?? {}) as { project?: unknown; item?: unknown }
    if (typeof project !== 'string' || typeof item !== 'string') return
    const here = hereOf(project, item)
    for (const key of [...cuts.keys()]) if ((JSON.parse(key) as [string])[0] === here) cuts.delete(key)
    for (const again of [...rebuilt]) again(here)
  })

  function attach(layer: Layer, ctx: LayerContext): () => void {
    if (ctx.alternate === PRINTED.name) return () => {}
    const item = ctx.item.id
    const here = hereOf(ctx.project.id, item)
    const cut = drawer(host.scene.three)
    let live = true
    let turn = 0
    let drawn: Three.Object3D[] = []
    /** The cut being asked for, one at a time. Null while none is. */
    let flying: object | null = null

    function clear(): void {
      for (const object of drawn) {
        dispose(object)
        layer.group.remove(object)
      }
      drawn = []
    }

    /** The faces of one plane on the build this scene draws, if they are there. */
    const facesOf = (plane: Plane): CutAnswer | undefined => (ctx.build ? cuts.get(keyOf(here, ctx.build.number, plane)) : undefined)

    function put(plane: Plane, controls: SceneControls): void {
      clear()
      const scheme = colours()
      const answer = facesOf(plane)
      drawn = (answer?.parts ?? []).filter((part) => !controls.hidden.includes(part.ref)).flatMap((part) => cut(part, answer!.plane, scheme))
      // Said on what is drawn, for whoever looks at the scene: which build's faces these are.
      for (const face of drawn) face.userData.build = answer!.build
      if (drawn.length > 0) layer.group.add(...drawn)
      layer.redraw()
    }

    /**
     * Asks for the faces of one plane on one build. Meanwhile no other is asked for. When the cut was drawn again in
     * that time, it is drawn once more as it is by then, which asks for the faces of its plane if they are others.
     */
    function ask(plane: Plane, build: number): Promise<void> {
      const mine = (flying = {})
      const asked = turn
      return host
        .call<CutAnswer | null>('section.loops', { item, plane: { at: plane.at, normal: plane.normal }, build })
        .then((told) => void (told && keep(here, plane, told)))
        .finally(() => {
          if (flying !== mine) return
          flying = null
          const now = ctx.controls.get()
          if (live && now.clip && turn !== asked) void lie(now)
        })
    }

    async function lie(controls: SceneControls): Promise<void> {
      const mine = ++turn
      const { clip } = controls
      if (!clip) {
        clear()
        layer.redraw()
        return
      }
      // At once with what there is: the faces of a cut that was sent ahead.
      put(clip, controls)
      if (!ctx.build || facesOf(clip) || flying) return
      await ask(clip, ctx.build.number).catch((e: unknown) => console.warn(`The section of ${item} is not drawn: ${e instanceof Error ? e.message : String(e)}`))
      if (live && mine === turn) put(clip, controls)
    }

    const again = (built: string): void => {
      if (built !== here) return
      // What is on its way is of the build before.
      flying = null
      void lie(ctx.controls.get())
    }

    rebuilt.add(again)
    const redraw = (): void => void lie(ctx.controls.get())
    const theme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
    theme?.addEventListener('change', redraw)
    const stop = ctx.controls.on((next) => void lie(next))
    // The build the window draws is another: its faces are others.
    const stopBuilds = ctx.onBuild(() => again(here))
    void lie(ctx.controls.get())
    return () => {
      live = false
      stop()
      stopBuilds()
      rebuilt.delete(again)
      theme?.removeEventListener('change', redraw)
      clear()
    }
  }

  host.scene.layers.register('part', { attach })
}
