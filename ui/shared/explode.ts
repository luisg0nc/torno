// Explode: a part's parts drawn apart, for display only. Nothing here is geometry: what is worked out is only how far
// from where the build placed it the scene draws each part (`SceneControls.offsets`), for the Explode switch and for
// `torno_view`. Ported from torno's `app/src/shared/explode.ts` (dev, 253a5578). A group of parts moves as one body, and
// is one here: the main side hands over the group's own ref (`<item>/<name>/*`) with the box round its parts instead of
// its parts, and the app's offset of that ref moves all under the group's node.

import type { Ref, Vec3 } from '@molda/sdk'

export interface ExplodeState {
  /** 0 (as assembled) to 1. */
  amount: number
  /** Times the parts' own reach, 0.25 to 4. */
  scale: number
  /** Away from the centre of the parts' box, or apart along an axis of the item's frame. */
  axis: 'centre' | 'x' | 'y' | 'z'
}

export const NO_EXPLODE: ExplodeState = { amount: 0, scale: 1, axis: 'centre' }
export const MIN_EXPLODE_SCALE = 0.25
export const MAX_EXPLODE_SCALE = 4
/** Said with every answer and picture that draws parts apart. */
export const EXPLODED_NOTE = 'The parts are drawn apart for display: every position, ref and number told is of the parts as assembled.'
export const SECTION_FIRST = 'Take the section away to draw the parts apart'
export const ONE_PART = 'One part: nothing to draw apart'
export const SHARED_CENTRE = 'These parts share a centre: choose an axis'
/** A part whose centre is nearer the box's than this, mm, shares it: it does not move from the centre. */
const SHARED_CENTRE_MM = 0.01
const AXES = ['x', 'y', 'z'] as const

export interface ExplodePart {
  ref: Ref
  bbox: { min: Vec3; max: Vec3 }
}

export const isExploded = (explode: ExplodeState | null | undefined): explode is ExplodeState => !!explode && explode.amount > 0

/**
 * By ref, how far each part is drawn from where it is. Empty when nothing is exploded, there are fewer than two parts,
 * or all share the centre they would go from.
 *
 * From the centre, a part goes along the line from the centre of the parts' box to the centre of its own, by
 * `(R + d) × amount × scale`: `R` half the diagonal of the box, `d` how far the part's centre is from its. Along an axis
 * the parts are ranked by their centres on it (level ones, within 0.01 mm, in the order given) and set
 * `2R × amount × scale` apart: to both sides of the middle along x and y, and along z upward from the lowest, which stays.
 */
export function explodeOffsets(parts: readonly ExplodePart[], explode: ExplodeState | null | undefined): Record<Ref, Vec3> {
  // The refs hold the names of parts, which are anyone's to choose: a record with no key but those.
  const offsets: Record<Ref, Vec3> = Object.create(null)
  if (!isExploded(explode) || parts.length < 2) return offsets
  const min = [0, 1, 2].map((i) => Math.min(...parts.map((part) => part.bbox.min[i])))
  const max = [0, 1, 2].map((i) => Math.max(...parts.map((part) => part.bbox.max[i])))
  const centre = min.map((lo, i) => (lo + max[i]) / 2)
  // Never nothing: parts with no size are exploded as if they reached half a millimetre.
  const reach = Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, 0.5)
  const by = explode.amount * explode.scale
  const centres = parts.map(({ bbox }) => bbox.min.map((lo, i) => (lo + bbox.max[i]) / 2))
  if (explode.axis === 'centre') {
    let moves = false
    parts.forEach((part, n) => {
      const d = centres[n].map((c, i) => c - centre[i])
      const far = Math.hypot(d[0], d[1], d[2])
      // What modelling leaves of a difference is no direction.
      const k = far > SHARED_CENTRE_MM ? ((reach + far) * by) / far : 0
      moves ||= k !== 0
      offsets[part.ref] = [d[0] * k + 0, d[1] * k + 0, d[2] * k + 0]
    })
    return moves ? offsets : Object.create(null)
  }
  const i = AXES.indexOf(explode.axis)
  const order = parts.map((_, n) => n).sort((a, b) => centres[a][i] - centres[b][i])
  for (let from = 0; from < order.length; ) {
    let to = from + 1
    while (to < order.length && centres[order[to]][i] - centres[order[to - 1]][i] <= SHARED_CENTRE_MM) to += 1
    order.splice(from, to - from, ...order.slice(from, to).sort((a, b) => a - b))
    from = to
  }
  const first = explode.axis === 'z' ? 0 : (parts.length - 1) / 2
  order.forEach((n, rank) => {
    const moved: Vec3 = [0, 0, 0]
    moved[i] = (rank - first) * 2 * reach * by + 0
    offsets[parts[n].ref] = moved
  })
  return offsets
}

/** Why an explode of these parts would draw nothing apart; null when it would. */
export function nothingApart(explode: ExplodeState, parts: readonly ExplodePart[]): 'one part' | 'shared centre' | null {
  if (parts.length < 2) return 'one part'
  return Object.keys(explodeOffsets(parts, { ...explode, amount: 1 })).length === 0 ? 'shared centre' : null
}

const said = (n: number): string => String(Math.round(n * 100) / 100)

/** `exploded 40 % from the centre`, `exploded 100 % along z, ×2`. */
export function explodeText({ amount, axis, scale }: ExplodeState): string {
  const how = axis === 'centre' ? 'from the centre' : `along ${axis}`
  return `exploded ${said(amount * 100)} % ${how}${scale === 1 ? '' : `, ×${said(scale)}`}`
}
