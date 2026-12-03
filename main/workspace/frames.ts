// Where a scan of an old workspace stood, as MOLDA says a place. torno kept a transform, p' = s·R(q)·p + t, from the
// scan's own frame to its part's. A MOLDA frame has the same move and turn, said as degrees about the fixed axes X, Y
// and then Z (the matrix Rz·Ry·Rx), and no scale.

import type { Frame, Vec3 } from '@molda/sdk'

export interface Place {
  frame: Frame
  /** What the scan's size was scaled by, which a frame cannot hold. */
  scale: number
}

/** Past this, the turn about Y is a quarter turn, where those about X and Z are about one line. */
const POLE = 1 - 1e-9

const numbers = (value: unknown, length: number): number[] | null =>
  Array.isArray(value) && value.length === length && value.every((n) => Number.isFinite(n)) ? (value as number[]) : null

/** Degrees, to nine places, with no negative zero. */
const degrees = (radians: number): number => Math.round((radians * 180e9) / Math.PI) / 1e9 + 0

/** The place of torno's `{ t, q, s }`, `q` as `[x, y, z, w]`; null for what is no such transform. */
export function placeOf(transform: unknown): Place | null {
  const { t, q, s } = (typeof transform === 'object' && transform !== null ? transform : {}) as Record<string, unknown>
  const move = numbers(t, 3)
  const turn = numbers(q, 4)
  if (!move || !turn || typeof s !== 'number' || !Number.isFinite(s) || s <= 0) return null
  const length = Math.hypot(...turn)
  if (!Number.isFinite(length) || length <= 1e-12) return null
  const [x, y, z, w] = turn.map((n) => n / length)

  // The matrix of the quaternion, of which these are read.
  const r20 = 2 * (x * z - w * y)
  const atPole = Math.abs(r20) >= POLE
  const aboutY = Math.asin(Math.min(1, Math.max(-1, -r20)))
  const aboutX = atPole ? 0 : Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + y * y))
  const aboutZ = atPole ? Math.atan2(-2 * (x * y - w * z), 1 - 2 * (x * x + z * z)) : Math.atan2(2 * (x * y + w * z), 1 - 2 * (y * y + z * z))
  return {
    frame: { position: [...move] as Vec3, rotation: [degrees(aboutX), degrees(aboutY), degrees(aboutZ)] },
    scale: s
  }
}
