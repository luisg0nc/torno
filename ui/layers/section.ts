// What a section draws over a part in 3D, from the controls of the scene it is in: the faces of the cut, as the engine
// measures them (`section.loops`), each loop filled and hatched at 45 degrees, and the rule beside the parts with a mark
// where the plane is. The app cuts the part's content alone, never a layer, so the faces lie on the plane and are drawn.
// A part that is not a solid has its outline only. Nothing is moved by the controls' offsets: nothing is apart while a
// cut is on.
//
// The mark of a cut across an axis is a handle, while the Section handle switch is on: a drag of it moves the plane
// along the rule, and a drag that is cancelled puts the plane back. The field in the Section tool's card and its arrow keys move it too, which is how the
// keyboard does. A slanted cut has no field there, so its mark is not taken hold of.
//
// The layer also notes where each scene's camera looks from, which a new cut of the tool's goes by, and what the scene
// draws: on "As printed" there is the rule alone, beside the pieces.

import type { Plane, SceneControls, Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import type { CutAnswer, CutLoop, CutPart, LayoutAnswer, PartsAnswer } from '../../main/view'
import { PRINTED } from '../shared/printed'
import { alongLine, axisForm, type Box, draggedCut, type Looking, markAt, ruleAt, ruleOf, ruleTicks } from '../shared/cut'
import { boxOf } from '../shared/parts'
import { sectionHandleTool } from '../tools/sectionHandle'
import { DOT_PX, mmPerPx } from './dimensions'

/** The gap between two lines of the hatch, in pixels. */
export const HATCH_PX = 6
/** The radius of the rule's handle on screen, and of the ball about it that the pointer takes hold of, in pixels. */
const HANDLE_PX = 6
const REACH_PX = 11
/** Half a tick, and half a tick that has a label. */
const TICK_PX = 4
const LABELLED_PX = 6
const LABEL_FONT_PX = 10
/** The most ticks a rule has: past it, parts are so large that the line and the mark say it. */
const MOST_TICKS = 400
/** Over the part, whatever is in front. */
const ON_TOP = 890
/** The most cuts kept for the next scene of an item. */
const KEPT_CUTS = 20

/** Where the cameras of the scenes that draw an item look from, in its frame, and what each draws of it. */
export interface Looks {
  /** `scene` is whatever stands for one attached layer; `alternate` is what it draws, null for the main content. */
  seen(scene: object, item: string, camera: Looking, alternate?: string | null): void
  gone(scene: object): void
  /** The one drawn last, of those attached; null when none has been drawn. */
  of(item: string): Looking | null
  /** The alternate that scene draws; null for the main content, and when none has been drawn. */
  alternate(item: string): string | null
}

export function createLooking(): Looks {
  /** The newest last. */
  const scenes = new Map<object, { item: string; camera: Looking; alternate: string | null }>()
  const last = (item: string) => [...scenes.values()].reverse().find((one) => one.item === item)
  return {
    seen(scene, item, camera, alternate = null) {
      scenes.delete(scene)
      scenes.set(scene, { item, camera, alternate })
    },
    gone: (scene) => void scenes.delete(scene),
    of: (item) => last(item)?.camera ?? null,
    alternate: (item) => last(item)?.alternate ?? null
  }
}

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

const colours = () => ({
  fill: token('--sunk', '#d2d7da'),
  ink: token('--ink', '#1e2427'),
  muted: token('--muted', '#515b61'),
  font: token('--font-mono', 'monospace')
})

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
  const X = new three.Vector3(1, 0, 0)
  const unpicked = <T extends Three.Object3D>(object: T, name: string): T => {
    object.name = name
    object.raycast = () => {}
    return object
  }

  /** Has an object keep its size on screen: `place` is told the millimetres a pixel is where it is. */
  function sized<T extends Three.Object3D>(object: T, place: (scale: number, camera: Three.Camera) => void): T {
    const size = new three.Vector2()
    const at = new three.Vector3()
    object.frustumCulled = false
    object.renderOrder = ON_TOP
    // Not seen until it has been sized once.
    object.scale.setScalar(1e-6)
    object.onBeforeRender = (renderer, _scene, camera) => {
      const height = renderer.getSize(size).y
      if (!height) return
      object.getWorldPosition(at)
      place(mmPerPx(camera, at, height), camera)
      object.updateMatrixWorld()
    }
    return object
  }

  const lineMaterial = (colour: string): Three.LineBasicMaterial =>
    new three.LineBasicMaterial({ color: colour, transparent: true, depthTest: false, depthWrite: false })

  const geometryOf = (points: Vec3[]): Three.BufferGeometry =>
    new three.BufferGeometry().setAttribute('position', new three.Float32BufferAttribute(points.flat(), 3))

  /** The faces of one part's cut, and the outline of each loop. */
  function cut({ part, loops, solid }: CutPart, plane: CutAnswer['plane'], scheme: Colours): Three.Object3D[] {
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

  const picture = (width: number, height: number, paint: (pen: CanvasRenderingContext2D) => void): Three.Texture | null => {
    if (typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    // Twice the pixels, so that it is sharp on a dense screen.
    canvas.width = width * 2
    canvas.height = height * 2
    const pen = canvas.getContext('2d')
    if (!pen) return null
    pen.scale(2, 2)
    paint(pen)
    const map = new three.CanvasTexture(canvas)
    map.colorSpace = three.SRGBColorSpace
    return map
  }

  const sprite = (name: string, at: Vec3, map: Three.Texture | null, colour: string, width: number, height: number): Three.Sprite => {
    const made = unpicked(new three.Sprite(new three.SpriteMaterial({ map, color: map ? '#ffffff' : colour, transparent: true, depthTest: false, depthWrite: false })), name)
    made.position.set(...at)
    return sized(made, (scale) => made.scale.set(width * scale, height * scale, 1))
  }

  function rule(plane: Plane, box: Box, scheme: Colours, handled: boolean): Three.Object3D[] {
    const { min, max, offset } = ruleOf(plane, box)
    const at = (along: number): Vec3 => ruleAt(box, plane.normal, along)
    const material = lineMaterial(scheme.muted)
    const line = unpicked(new three.Line(geometryOf([at(min), at(max)]), material), 'rule')
    line.renderOrder = ON_TOP
    line.frustumCulled = false
    const drawn: Three.Object3D[] = [line]
    const along = new three.Vector3(...plane.normal).normalize()
    const ticks = ruleTicks(min, max)
    for (const { at: where, label } of ticks.length > MOST_TICKS ? [] : ticks) {
      const half = label === undefined ? TICK_PX : LABELLED_PX
      const tick = unpicked(new three.Line(geometryOf([[-half, 0, 0], [half, 0, 0]]), material), 'tick')
      tick.position.set(...at(where))
      const view = new three.Vector3()
      drawn.push(
        sized(tick, (scale, camera) => {
          tick.scale.setScalar(scale)
          // Square to the rule, as this camera sees it.
          camera.getWorldDirection(view)
          const across = along.clone().cross(view)
          if (across.lengthSq() > 1e-6) tick.quaternion.setFromUnitVectors(X, across.normalize())
        })
      )
      if (label === undefined) continue
      const width = Math.ceil(label.length * LABEL_FONT_PX * 0.62) + 4
      const height = LABEL_FONT_PX + 4
      const map = picture(width, height, (pen) => {
        pen.font = `${LABEL_FONT_PX}px ${scheme.font}`
        pen.textAlign = 'center'
        pen.textBaseline = 'middle'
        pen.fillStyle = scheme.muted
        pen.fillText(label, width / 2, height / 2)
      })
      const made = sprite('label', at(where), map, scheme.muted, width, height)
      // Under its tick.
      made.center.set(0.5, 1.6)
      made.userData = { text: label }
      drawn.push(made)
    }
    // Where the plane is: a dot on the rule, or the handle, a larger one that can be taken hold of.
    const handle = handled && axisForm(plane) !== null
    const mark = new three.Mesh(new three.SphereGeometry(1, 16, 12), new three.MeshBasicMaterial({ color: scheme.ink, transparent: true, depthTest: false, depthWrite: false }))
    if (handle) {
      mark.name = 'handle'
      // Not seen, and wider than what is: the hand need not be exact. It is of the handle, and sized with it.
      const reach = new three.Mesh(new three.SphereGeometry(REACH_PX / HANDLE_PX, 12, 8), new three.MeshBasicMaterial({ visible: false }))
      mark.add(reach)
    } else unpicked(mark, 'position')
    mark.position.set(...at(markAt(offset, min, max)))
    drawn.push(sized(mark, (scale) => mark.scale.setScalar((handle ? HANDLE_PX : DOT_PX) * scale)))
    return drawn
  }

  /** What notes the camera of a scene on the screen: nothing of it is seen. */
  function sensor(told: (direction: Three.Vector3) => void): Three.Points {
    const points = unpicked(
      new three.Points(geometryOf([[0, 0, 0]]), new three.PointsMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false })),
      'camera'
    )
    points.frustumCulled = false
    points.onBeforeRender = (renderer, _scene, camera) => {
      // A scene whose canvas is not in the page, as a picture's, is not one the person looks at.
      if (renderer.domElement.isConnected) told(camera.getWorldDirection(new three.Vector3()))
    }
    return points
  }

  return { cut, rule, sensor }
}

function dispose(object: Three.Object3D): void {
  for (const child of object.children) dispose(child)
  const { geometry, material, isSprite } = object as Three.Mesh & { isSprite?: boolean }
  // A sprite's geometry is three.js's own, shared by every sprite.
  if (!isSprite) geometry?.dispose()
  for (const made of Array.isArray(material) ? material : material ? [material] : []) {
    ;(made as Three.SpriteMaterial).map?.dispose()
    made.dispose()
  }
}

/** A drag of the rule's handle. */
interface Drag {
  /** The plane as it was taken hold of, and the parts it is held within. */
  from: Plane
  box: Box
  /** Where the handle was: a point of the rule's line, which the drag is read along. */
  origin: Vec3
  /** How far along that line the pointer was at the press; null until the view has told. */
  start: number | null
  /** The plane as the drag last set it: once the cut is another, it was changed from elsewhere. */
  set: Plane
}

const samePlane = (a: Plane | null, b: Plane): boolean => a !== null && JSON.stringify([a.at, a.normal]) === JSON.stringify([b.at, b.normal])

/** An item of a project: two projects may each have a part of one name. */
const hereOf = (project: string, item: string): string => `${project} ${item}`
/** The faces of one cut are of one build: two scenes of an item may draw two builds, as the sides of Compare do. */
const keyOf = (here: string, build: number, { at, normal }: Plane): string => JSON.stringify([here, build, at, normal])

export function registerSectionLayer(host: UiHost, looks: Looks): void {
  /** The cuts there are, by item, build and plane: asked for here, or sent ahead of a picture, which waits for nothing. */
  const cuts = new Map<string, CutAnswer>()
  const keep = (here: string, plane: Plane, answer: CutAnswer): void => {
    const key = keyOf(here, answer.build, plane)
    cuts.delete(key)
    cuts.set(key, answer)
    for (const old of [...cuts.keys()].slice(0, -KEPT_CUTS)) cuts.delete(old)
  }
  /** Each item's parts' box, for its rule: by item, and apart from that for the pieces of As printed. */
  const boxes = new Map<string, Box>()
  const printedBox = (here: string): string => `${here} ${PRINTED.name}`
  /** The parts, by project and item, whose handle switch has been turned on, as it starts. */
  const begun = new Set<string>()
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
    boxes.delete(here)
    boxes.delete(printedBox(here))
    for (const again of [...rebuilt]) again(here)
  })

  function attach(layer: Layer, ctx: LayerContext): () => void {
    const item = ctx.item.id
    const here = hereOf(ctx.project.id, item)
    // On As printed the clip cuts the pieces. The engine's cut faces are of the assembly, so there are none: the rule
    // alone is drawn, beside the pieces where they lie.
    const printed = ctx.alternate === PRINTED.name
    const boxKey = printed ? printedBox(here) : here
    const draws = drawer(host.scene.three)
    /** The Section handle switch of this part (`tools/sectionHandle.ts`). */
    const handled = host.scene.tools.state(item, sectionHandleTool.id)
    if (!begun.has(here)) {
      begun.add(here)
      handled.set({ active: true })
    }
    let live = true
    let turn = 0
    let drawn: Three.Object3D[] = []
    let drag: Drag | null = null
    /** The cut being asked for, one at a time: a drag asks for no more until it is there. Null while none is. */
    let flying: object | null = null

    const sensor = draws.sensor((direction) => {
      // In the item's frame, which the group is in.
      const turned = layer.group.getWorldQuaternion(new host.scene.three.Quaternion()).invert()
      const [x, y, z] = direction.applyQuaternion(turned).toArray()
      looks.seen(sensor, here, { position: [0 - x, 0 - y, 0 - z], target: [0, 0, 0] }, ctx.alternate)
    })
    layer.group.add(sensor)

    function clear(): void {
      for (const object of drawn) {
        layer.targets.remove(object)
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
      const answer = printed ? undefined : facesOf(plane)
      const box = boxes.get(boxKey)
      const faces = (answer?.parts ?? []).filter((part) => !controls.hidden.includes(part.ref)).flatMap((part) => draws.cut(part, answer!.plane, scheme))
      // Said on what is drawn, for whoever looks at the scene: which build's faces these are.
      for (const face of faces) face.userData.build = answer!.build
      drawn = [...faces, ...(box ? draws.rule(plane, box, scheme, handled.get().active) : [])]
      if (drawn.length > 0) layer.group.add(...drawn)
      for (const object of drawn) if (object.name === 'handle') layer.targets.add(object)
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
      // At once with what there is: the rule, and the faces of a cut that was sent ahead.
      put(clip, controls)
      const current = (): boolean => live && mine === turn
      const wanted: Array<Promise<void>> = []
      if (!boxes.has(boxKey)) {
        const asked = printed
          ? host.call<LayoutAnswer | null>('layout', { item }).then((told) => told?.printed)
          : host.call<PartsAnswer | null>('explode.parts', { item })
        wanted.push(
          asked.then((told) => {
            if (told && told.parts.length > 0) boxes.set(boxKey, boxOf(told.parts))
          })
        )
      }
      if (!printed && ctx.build && !facesOf(clip) && !flying) wanted.push(ask(clip, ctx.build.number))
      for (const one of wanted) {
        await one.catch((e: unknown) => console.warn(`The section of ${item} is not drawn: ${e instanceof Error ? e.message : String(e)}`))
        if (!current()) return
        put(clip, controls)
      }
    }

    const again = (built: string): void => {
      if (built !== here) return
      // What is on its way is of the build before.
      flying = null
      void lie(ctx.controls.get())
    }

    /** Moves the cut to where a drag has it now. */
    function pull(held: Drag, ray: LayerPointer['ray']): void {
      const along = alongLine(ray, held.origin, held.from.normal)
      if (along === null) return
      held.start ??= along
      const next = draggedCut(held.from, held.box, along - held.start)
      if (samePlane(held.set, next)) return
      held.set = next
      host.scene.controls.set(item, { clip: next })
    }

    const stopPointer = layer.onPointer((e) => {
      if (e.type === 'down') {
        drag = null
        const plane = ctx.controls.get().clip
        const box = boxes.get(boxKey)
        if (!e.target || !drawn.includes(e.target) || e.target.name !== 'handle' || !plane || !box) return
        e.capture()
        const { min, max, offset } = ruleOf(plane, box)
        const origin = ruleAt(box, plane.normal, markAt(offset, min, max))
        drag = { from: plane, box, origin, start: alongLine(e.ray, origin, plane.normal), set: plane }
        return
      }
      if (!drag) return
      // Changed under the drag, by the card's keys or by Claude: what the drag had is never put over that.
      if (!samePlane(ctx.controls.get().clip, drag.set)) return void (drag = null)
      if (e.type !== 'cancel') pull(drag, e.ray)
      else if (!samePlane(drag.set, drag.from)) host.scene.controls.set(item, { clip: drag.from })
      if (e.type !== 'move') drag = null
    })
    rebuilt.add(again)
    const redraw = (): void => void lie(ctx.controls.get())
    const theme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
    theme?.addEventListener('change', redraw)
    const stop = ctx.controls.on((next) => void lie(next))
    const stopHandled = handled.on(redraw)
    // The build the window draws is another: its faces are others.
    const stopBuilds = ctx.onBuild(() => again(here))
    void lie(ctx.controls.get())
    layer.redraw()
    return () => {
      live = false
      stopPointer()
      stop()
      stopHandled()
      stopBuilds()
      rebuilt.delete(again)
      theme?.removeEventListener('change', redraw)
      looks.gone(sensor)
      clear()
      dispose(sensor)
      layer.group.remove(sensor)
    }
  }

  host.scene.layers.register('part', { attach })
}
