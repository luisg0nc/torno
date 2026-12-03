// Placing a scan with clicks, and the dots that draws. "Floor" is three points of the scan. "Pairs" is points of the
// scan, each followed by the point of a part where it belongs. A part is clicked on its own page, where the scan's panel
// is not, so what is picked is held here, for the window, and the layers of a scan and of a part hear the clicks in
// whatever scene they are made. The main side places the scan (`scans.floor`, `scans.pairs`).

import type { Ref, Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import { mmPerPx } from './dimensions'

const FLOOR_POINTS = 3
const LEAST_PAIRS = 3
const MOST_PAIRS = 8
/** How many pointer moves a press may have and still be a click, and not the camera being turned. */
const CLICK_MOVES = 3
const DOT_PX = 5

export interface Pair {
  /** In the scan's frame. */
  scan: Vec3
  ref: Ref
  /** In the frame of the part's item. */
  point: Vec3
  /** `<item>/<part>`. */
  part: string
}

/** The placing under way: one at a time, for the window. */
export interface Placing {
  project: string
  item: string
  mode: 'floor' | 'pairs'
  floor: Vec3[]
  pairs: Pair[]
  /** A point on the scan that waits for its point on a part. */
  pending: Vec3 | null
  /** The part the panel took the person to, to click it: they are brought back after the click. */
  went: string | null
  busy: boolean
  problem?: string
}

export interface Align {
  get(): Placing | null
  on(fn: () => void): () => void
  start(project: string, item: string, mode: Placing['mode']): void
  cancel(): void
  /** Removes the last pair. */
  undo(): void
  /** Places the scan by the pairs there are, of three or more. */
  fit(): Promise<void>
  /** Takes the person to a part, to click the point that goes with the one on the scan. */
  goTo(part: string): Promise<void>
  scanClick(item: string, point: Vec3): void
  /** `apart`: the part is drawn moved by the scene's controls, so a point of it is not where the model has it. */
  partClick(item: string, ref: Ref | null, point: Vec3, apart: boolean): Promise<void>
}

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createAlign(host: UiHost): Align {
  let state: Placing | null = null
  const listeners = new Set<() => void>()
  const put = (next: Placing | null): void => {
    state = next
    for (const fn of [...listeners]) fn()
  }
  const show = (view: string): Promise<void> => host.show({ view }).catch((e: unknown) => console.warn(whyOf(e)))

  /** Has the main side place the scan. It is done with, or says why not and keeps what `keep` leaves. */
  async function place(op: string, body: object, keep: Partial<Placing>): Promise<void> {
    const asked: Placing = { ...state!, busy: true, problem: undefined }
    put(asked)
    try {
      await host.call(op, body)
      if (state === asked) put(null)
    } catch (e) {
      if (state === asked) put({ ...asked, ...keep, busy: false, problem: whyOf(e) })
    }
  }

  const fit = async (): Promise<void> => {
    if (!state || state.mode !== 'pairs' || state.busy || state.pairs.length < LEAST_PAIRS) return
    const pairs = state.pairs.map(({ scan, ref, point }) => ({ scan, ref, point }))
    await place('scans.pairs', { item: state.item, pairs }, {})
  }

  return {
    get: () => state,
    on: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    start: (project, item, mode) => put({ project, item, mode, floor: [], pairs: [], pending: null, went: null, busy: false }),
    cancel: () => put(null),
    undo() {
      if (state && !state.busy) put({ ...state, pairs: state.pairs.slice(0, -1), problem: undefined })
    },
    fit,
    async goTo(part) {
      if (!state) return
      put({ ...state, went: part, problem: undefined })
      await show(part)
    },
    scanClick(item, point) {
      if (!state || state.busy || state.item !== item) return
      if (state.mode === 'pairs') {
        if (state.pairs.length < MOST_PAIRS) put({ ...state, pending: point, problem: undefined })
        return
      }
      const floor = [...state.floor, point]
      put({ ...state, floor, problem: undefined })
      if (floor.length === FLOOR_POINTS) void place('scans.floor', { item, points: floor }, { floor: [] })
    },
    async partClick(item, ref, point, apart) {
      if (!state || state.mode !== 'pairs' || state.busy || ref === null) return
      const back = state.went === item
      const scan = state.item
      const after = async (next: Partial<Placing>): Promise<void> => {
        put({ ...state!, busy: false, went: null, ...next })
        if (back) await show(scan)
      }
      const { pending } = state
      if (!pending) return after({ problem: 'Click the point on the mesh first.' })
      if (apart) return after({ problem: 'The parts are drawn moved apart: clear that, then click again.' })
      const asked: Placing = { ...state, busy: true, problem: undefined }
      put(asked)
      let part: string
      try {
        ;({ part } = await host.call<{ part: string }>('scans.point', { ref }))
      } catch (e) {
        if (state === asked) await after({ problem: whyOf(e) })
        return
      }
      // Given up, or started again, meanwhile.
      if (state !== asked) return
      await after({ pairs: [...asked.pairs, { scan: pending, ref, point, part }], pending: null })
      if (state?.pairs.length === MOST_PAIRS) await fit()
    }
  }
}

/** The points picked, drawn over what they were picked on, a dot of one size whatever the zoom. */
function dots(three: typeof Three, layer: Layer, points: Vec3[]): void {
  for (const child of [...layer.group.children]) {
    const { geometry, material } = child as Three.Mesh
    geometry.dispose()
    ;(material as Three.Material).dispose()
    layer.group.remove(child)
  }
  const colour = (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()) || '#f2c200'
  const size = new three.Vector2()
  const at = new three.Vector3()
  for (const point of points) {
    const dot = new three.Mesh(new three.SphereGeometry(1, 16, 12), new three.MeshBasicMaterial({ color: colour, depthTest: false, depthWrite: false, transparent: true }))
    dot.position.set(...point)
    dot.renderOrder = 900
    dot.frustumCulled = false
    dot.raycast = () => {}
    // Not seen until it has been sized once.
    dot.scale.setScalar(1e-6)
    dot.onBeforeRender = (renderer, _scene, camera) => {
      const height = renderer.getSize(size).y
      if (!height) return
      dot.getWorldPosition(at)
      dot.scale.setScalar(DOT_PX * mmPerPx(camera, at, height))
      dot.updateMatrixWorld()
    }
    layer.group.add(dot)
  }
  layer.redraw()
}

export function registerAlignLayers(host: UiHost, align: Align): void {
  const attach = (kind: 'part' | 'scan') => (layer: Layer, ctx: LayerContext): (() => void) => {
    // A pair's points are on the part as assembled: on an alternate none is drawn or taken.
    if (ctx.alternate !== null) return () => {}
    const item = ctx.item.id
    /** The placing under way, if it is of this scene's project. */
    const mine = (): Placing | null => {
      const placing = align.get()
      return placing?.project === ctx.project.id ? placing : null
    }
    const picked = (): Vec3[] => {
      const placing = mine()
      if (!placing) return []
      if (kind === 'part') return placing.pairs.filter((pair) => pair.part.split('/')[0] === item).map((pair) => pair.point)
      if (placing.item !== item) return []
      return placing.mode === 'floor' ? placing.floor : [...placing.pairs.map((pair) => pair.scan), ...(placing.pending ? [placing.pending] : [])]
    }
    let drawn = '[]'
    const draw = (): void => {
      const points = picked()
      const next = JSON.stringify(points)
      if (next === drawn) return
      drawn = next
      dots(host.scene.three, layer, points)
    }

    let moves: number | null = null
    const pointer = ({ type, ref, point }: LayerPointer): void => {
      if (type === 'down') moves = point ? 0 : null
      else if (type === 'move') {
        if (moves !== null) moves++
      } else {
        const click = moves !== null && moves <= CLICK_MOVES && point !== null
        moves = null
        if (!click || !mine()) return
        if (kind === 'scan') align.scanClick(item, point)
        else void align.partClick(item, ref, point, Object.keys(ctx.controls.get().offsets).length > 0)
      }
    }

    const off = [layer.onPointer(pointer), align.on(draw)]
    draw()
    return () => {
      for (const stop of off) stop()
      if (drawn !== '[]') dots(host.scene.three, layer, [])
    }
  }

  for (const kind of ['part', 'scan'] as const) host.scene.layers.register(kind, { attach: attach(kind) })
}
