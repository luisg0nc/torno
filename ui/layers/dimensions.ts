// What a part's dimensions draw over it in 3D, sized as torno sizes its dimension marks: a line between the two points
// torno measured between, with a tick at each end, and a chip with the value. A radius starts at a dot, its centre, and a
// radius and a diameter have a leader off the rim, where the chip hangs. One for each entry of the item with torno's
// check `dimension` and one for each shown size, and the one the Measure tool has measured and not yet kept. A failing
// requirement is drawn in `--fail`. A value of an earlier build, or what was last drawn of a requirement that is not
// checked now, is dimmed. A shown size has no state to colour. Sizes are in pixels whatever the zoom: each object
// scales itself by the camera as it is drawn. The layer also hears the Measure tool's clicks.

import type { BriefEntry, Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import type { DimensionPoints, ShownSize } from '../../main/dimensions'
import type { Measure } from '../measureTool'

export const DOT_PX = 3
export const LEADER_PX = 20
/** Half the length of the tick at an end of a dimension line. */
export const TICK_PX = 4.5
/** How faint a dimension that is not current is drawn. */
const DIMMED = 0.35
/** The chip's text, its padding and how far above its point it sits, in pixels. */
const CHIP_FONT_PX = 12
const CHIP_PAD_PX = 5
const CHIP_HEIGHT_PX = 20
/** How many pointer moves a press may have and still be a click, and not the camera being turned. */
const CLICK_MOVES = 3
/** Over the part, whatever is in front. */
const ON_TOP = 900

type State = 'passing' | 'failing' | null

/** One dimension as it is drawn. */
interface Drawing {
  /** The number of the build its points were measured on. */
  build: number
  measure: string
  points: [Vec3, Vec3]
  text: string
  state: State
  dimmed: boolean
}

/** How many millimetres a pixel is at a point, for a camera that draws `heightPx` pixels from top to bottom. */
export function mmPerPx(camera: Three.Camera, at: Three.Vector3, heightPx: number): number {
  const flat = camera as Three.OrthographicCamera
  if (flat.isOrthographicCamera) return (flat.top - flat.bottom) / flat.zoom / heightPx
  const eye = camera as Three.PerspectiveCamera
  const distance = at.distanceTo(eye.position)
  return (2 * distance * Math.tan((eye.fov * Math.PI) / 360)) / eye.zoom / heightPx
}

const token = (name: string, otherwise: string): string =>
  (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || otherwise

const colours = () => ({
  line: token('--ink', '#1d1b18'),
  fail: token('--fail', '#b3261e'),
  ground: token('--raised', '#ffffff'),
  font: token('--font-mono', 'monospace')
})

type Colours = ReturnType<typeof colours>

/** The objects of dimensions, made with the window's three.js. */
function drawer(three: typeof Three) {
  const X = new three.Vector3(1, 0, 0)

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

  const lineMaterial = (colour: string, opacity: number): Three.LineBasicMaterial =>
    new three.LineBasicMaterial({ color: colour, transparent: true, opacity, depthTest: false, depthWrite: false })

  const lineOf = (name: string, points: Vec3[], material: Three.LineBasicMaterial): Three.Line => {
    const line = new three.Line(new three.BufferGeometry().setAttribute('position', new three.Float32BufferAttribute(points.flat(), 3)), material)
    line.name = name
    line.raycast = () => {}
    return line
  }

  const chipTexture = (text: string, colour: string, scheme: Colours): { map: Three.Texture | null; width: number } => {
    // Roughly what the text takes where there is nothing to measure it with.
    let width = Math.ceil(text.length * CHIP_FONT_PX * 0.62) + 2 * CHIP_PAD_PX
    if (typeof document === 'undefined') return { map: null, width }
    const canvas = document.createElement('canvas')
    const pen = canvas.getContext('2d')
    if (!pen) return { map: null, width }
    const font = `${CHIP_FONT_PX}px ${scheme.font}`
    pen.font = font
    width = Math.ceil(pen.measureText(text).width) + 2 * CHIP_PAD_PX
    // Twice the pixels, so that it is sharp on a dense screen.
    canvas.width = width * 2
    canvas.height = CHIP_HEIGHT_PX * 2
    pen.scale(2, 2)
    pen.fillStyle = scheme.ground
    pen.fillRect(0, 0, width, CHIP_HEIGHT_PX)
    pen.strokeStyle = colour
    pen.strokeRect(0.5, 0.5, width - 1, CHIP_HEIGHT_PX - 1)
    pen.font = font
    pen.textBaseline = 'middle'
    pen.fillStyle = colour
    pen.fillText(text, CHIP_PAD_PX, CHIP_HEIGHT_PX / 2 + 0.5)
    const map = new three.CanvasTexture(canvas)
    map.colorSpace = three.SRGBColorSpace
    return { map, width }
  }

  return function dimension(id: string, { build, measure, points: [from, to], text, state, dimmed }: Drawing, scheme: Colours): Three.Group {
    const group = new three.Group()
    group.name = `dimension:${id}`
    group.userData = { build, state, dimmed }
    const colour = state === 'failing' ? scheme.fail : scheme.line
    const opacity = dimmed ? DIMMED : 1
    const material = lineMaterial(colour, opacity)
    const line = lineOf('line', [from, to], material)
    line.renderOrder = ON_TOP
    line.frustumCulled = false
    group.add(line)

    const along = new three.Vector3(...to).sub(new three.Vector3(...from))
    const round = measure === 'radius' || measure === 'diameter'
    if (along.lengthSq() > 0) along.normalize()

    const tick = (at: Vec3): void => {
      const drawn = lineOf('tick', [[-TICK_PX, 0, 0], [TICK_PX, 0, 0]], material)
      drawn.position.set(...at)
      const view = new three.Vector3()
      const here = new three.Vector3()
      group.add(
        sized(drawn, (scale, camera) => {
          drawn.scale.setScalar(scale)
          // Square to the line, as this camera sees it.
          if ((camera as Three.OrthographicCamera).isOrthographicCamera) camera.getWorldDirection(view)
          else view.copy(drawn.getWorldPosition(here)).sub(camera.position).normalize()
          const across = along.clone().cross(view)
          if (across.lengthSq() < 1e-6) across.copy(along).cross(Math.abs(along.z) < 0.9 ? new three.Vector3(0, 0, 1) : X)
          if (across.lengthSq() > 0) drawn.quaternion.setFromUnitVectors(X, across.normalize())
        })
      )
    }
    // A radius starts at a centre, which is no edge of anything: a dot, not a tick.
    if (measure === 'radius') {
      const dot = new three.Mesh(
        new three.SphereGeometry(1, 12, 8),
        new three.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthTest: false, depthWrite: false })
      )
      dot.name = 'dot'
      dot.position.set(...from)
      dot.raycast = () => {}
      group.add(sized(dot, (scale) => dot.scale.setScalar(DOT_PX * scale)))
    } else tick(from)
    tick(to)

    // Where the chip hangs: off the rim of something round, and else at the middle of the line.
    const middle = from.map((c, i) => (c + to[i]) / 2) as Vec3
    if (round) {
      const leader = lineOf('leader', [[0, 0, 0], along.clone().multiplyScalar(LEADER_PX).toArray()], material)
      leader.position.set(...to)
      group.add(sized(leader, (scale) => leader.scale.setScalar(scale)))
    }

    const { map, width } = chipTexture(text, colour, scheme)
    const chip = new three.Sprite(new three.SpriteMaterial({ map, color: map ? '#ffffff' : colour, transparent: true, opacity, depthTest: false, depthWrite: false }))
    chip.name = 'chip'
    chip.userData = { text }
    chip.position.set(...(round ? to : middle))
    // Above its point, and for a leader at its end.
    chip.center.set(0.5, round ? -LEADER_PX / CHIP_HEIGHT_PX : -0.3)
    chip.raycast = () => {}
    group.add(sized(chip, (scale) => chip.scale.set(width * scale, CHIP_HEIGHT_PX * scale, 1)))
    return group
  }
}

function disposeAll(object: Three.Object3D): void {
  object.traverse((one) => {
    const { geometry, material, isSprite } = one as Three.Mesh & { isSprite?: boolean }
    // A sprite's geometry is three.js's own, shared by every sprite.
    if (!isSprite) geometry?.dispose()
    const materials = Array.isArray(material) ? material : material ? [material] : []
    for (const made of materials) {
      ;(made as Three.SpriteMaterial).map?.dispose()
      made.dispose()
    }
  })
}

/** The item's entries whose check is torno's `dimension`. */
const required = (host: UiHost, item: string): BriefEntry[] =>
  host.brief
    .list(item)
    .filter(
      (entry) =>
        entry.scope.on === 'item' &&
        entry.scope.item === item &&
        entry.check?.test === 'toolkit' &&
        entry.check.toolkit === host.toolkit.id &&
        entry.check.check === 'dimension'
    )

const measureOf = (entry: BriefEntry): string => String(entry.check?.test === 'toolkit' ? entry.check.params.measure : '')

/** The most builds of an item whose drawings are kept: the app keeps the folders of the newest five and one more. */
const KEPT_BUILDS = 8

/** An earlier build's drawing, as a later build starts with it: of no state, and dimmed. */
const aged = (drawing: Drawing): Drawing => ({ ...drawing, state: null, dimmed: true })

export function registerDimensionsLayer(host: UiHost, measure: Measure): void {
  /**
   * What was last drawn of each item's dimensions, by project and item, then by the build a scene drew, then by id. The
   * next scene of the item and build starts with it: a scene a picture is taken of is read before anything can be
   * measured for it. By build, since two scenes of an item may draw two builds, as the sides of Compare do.
   */
  const last = new Map<string, Map<number, Map<string, Drawing>>>()

  /** What was last drawn for a build, or else for the nearest earlier one, aged: never a later build's. */
  function lastFor(item: string, build: number): Map<string, Drawing> {
    const builds = last.get(item)
    const own = builds?.get(build)
    if (own) return new Map(own)
    const earlier = Math.max(-1, ...[...(builds?.keys() ?? [])].filter((number) => number < build))
    return new Map([...(builds?.get(earlier) ?? [])].map(([id, drawing]) => [id, aged(drawing)]))
  }

  function keep(item: string, build: number, drawings: Map<string, Drawing>): void {
    const builds = last.get(item) ?? new Map<number, Map<string, Drawing>>()
    last.set(item, builds)
    builds.delete(build)
    builds.set(build, drawings)
    for (const old of [...builds.keys()].slice(0, -KEPT_BUILDS)) builds.delete(old)
  }

  function attach(layer: Layer, ctx: LayerContext): () => void {
    // Sizes are measured and drawn on the part as assembled: on an alternate there are none.
    if (ctx.alternate !== null) return () => {}
    const item = ctx.item.id
    const dimension = drawer(host.scene.three)
    const of_ = `${ctx.project.id} ${item}`
    /** The build this scene draws; 0 while there is none. */
    const drawnBuild = (): number => ctx.build?.number ?? 0
    let kept = lastFor(of_, drawnBuild())
    let live = true
    let asked = 0

    function draw(): void {
      for (const child of [...layer.group.children]) {
        disposeAll(child)
        layer.group.remove(child)
      }
      const scheme = colours()
      for (const [id, drawing] of kept) layer.group.add(dimension(id, drawing, scheme))
      const { armed, result, measure: of } = measure.get(item)
      // What was measured is of the build the window drew then: no other scene's.
      if (armed && result?.points && result.build === drawnBuild()) {
        layer.group.add(dimension('measured', { build: result.build, measure: of, points: result.points, text: result.text, state: null, dimmed: false }, scheme))
      }
      layer.redraw()
    }

    const pointsOf = (what: { entry: string } | { shown: string }, build: number): Promise<DimensionPoints | null> =>
      host.call<DimensionPoints | null>('dimensions.points', { item, ...what, ...(build > 0 ? { build } : {}) }).catch(() => null)

    async function ofEntry(entry: BriefEntry, build: number, before: Drawing | undefined): Promise<[string, Drawing] | null> {
      const state = entry.verdict?.state
      // One that is not checked is not measured: its refs may name another face in the newest build.
      const told = state === 'passing' || state === 'failing' ? await pointsOf({ entry: entry.id }, build) : null
      if (told?.points) {
        // A verdict is of one build: a value measured on another has no state to colour.
        const judged = told.build === entry.verdict?.builds?.[item]
        const drawing: Drawing = { build: told.build, measure: measureOf(entry), points: told.points, text: told.text, state: judged ? (state as State) : null, dimmed: !told.current }
        return [entry.id, drawing]
      }
      return before ? [entry.id, aged(before)] : null
    }

    async function ofShown(size: ShownSize, build: number, before: Drawing | undefined): Promise<[string, Drawing] | null> {
      const told = await pointsOf({ shown: size.id }, build)
      if (told?.points) return [size.id, { build: told.build, measure: size.measure, points: told.points, text: told.text, state: null, dimmed: !told.current }]
      return before ? [size.id, { ...before, dimmed: true }] : null
    }

    async function read(): Promise<void> {
      const turn = ++asked
      const build = drawnBuild()
      const before = lastFor(of_, build)
      const listed = await host.call<{ shown: ShownSize[] } | null>('dimensions.list', { item }).catch(() => null)
      const found = await Promise.all([
        ...required(host, item).map((entry) => ofEntry(entry, build, before.get(entry.id))),
        ...(listed?.shown ?? []).map((size) => ofShown(size, build, before.get(size.id)))
      ])
      if (!live || turn !== asked) return
      kept = new Map(found.filter((one) => one !== null))
      keep(of_, build, kept)
      draw()
    }

    let pressed: { ref: string; moves: number } | null = null
    function pointer({ type, ref }: LayerPointer): void {
      if (type === 'down') pressed = ref === null ? null : { ref, moves: 0 }
      else if (type === 'move') {
        if (pressed) pressed.moves++
      } else {
        if (pressed && pressed.ref === ref && pressed.moves <= CLICK_MOVES) measure.pick(item, ref)
        pressed = null
      }
    }

    const theme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
    theme?.addEventListener('change', draw)
    const off = [
      layer.onPointer(pointer),
      ctx.onBuild((build) => {
        measure.rebuilt(item, build?.number ?? 0)
        void read()
      }),
      measure.on(item, draw),
      host.brief.on(item, () => void read()),
      host.on('dimensions', (body) => {
        if ((body as { item?: unknown })?.item === item) void read()
      })
    ]
    if (kept.size > 0) draw()
    void read()
    return () => {
      live = false
      theme?.removeEventListener('change', draw)
      for (const stop of off) stop()
      for (const child of [...layer.group.children]) {
        disposeAll(child)
        layer.group.remove(child)
      }
    }
  }

  host.scene.layers.register('part', { attach })
}
