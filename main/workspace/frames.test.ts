import { frameMatrix, type Vec3 } from '@molda/sdk'
import { describe, expect, test } from 'vitest'
import { placeOf } from './frames'

const HALF = Math.SQRT1_2

/** `v` turned by a unit quaternion `[x, y, z, w]`. */
function turned([x, y, z, w]: number[], v: Vec3): Vec3 {
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]
  return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]]
}

/** The place takes every point where torno's transform of scale 1 took it. */
function agrees(q: number[], t: Vec3): void {
  const m = frameMatrix(placeOf({ t, q, s: 1 })!.frame)
  const unit = q.map((n) => n / Math.hypot(...q))
  for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [3, -4, 5]] as Vec3[]) {
    const theirs = turned(unit, v).map((n, axis) => n + t[axis])
    const ours = [0, 1, 2].map((row) => m[row] * v[0] + m[row + 4] * v[1] + m[row + 8] * v[2] + m[row + 12])
    ours.forEach((n, axis) => expect(n).toBeCloseTo(theirs[axis], 6))
  }
}

describe('placeOf', () => {
  test('a quarter turn about Z, with its move and its scale', () => {
    expect(placeOf({ t: [5, 0, -2], q: [0, 0, HALF, HALF], s: 1.5 })).toEqual({ frame: { position: [5, 0, -2], rotation: [0, 0, 90] }, scale: 1.5 })
  })

  test('no turn is no turn', () => {
    expect(placeOf({ t: [0, 0, 0], q: [0, 0, 0, 1], s: 1 })).toEqual({ frame: { position: [0, 0, 0], rotation: [0, 0, 0] }, scale: 1 })
  })

  test.each([
    [[0.1, 0.2, 0.3, 0.9]],
    [[-0.5, 0.5, -0.1, 0.7]],
    // Not of length one: read as if it were.
    [[1, 2, 3, 4]],
    // A quarter turn about Y either way, where X and Z turn about one line.
    [[0, HALF, 0, HALF]],
    [[0, -HALF, 0, HALF]],
    [[0.5, 0.5, 0.5, 0.5]],
    [[0.5, -0.5, 0.5, 0.5]]
  ])('the quaternion %j', (q) => agrees(q, [7, -8, 9]))

  test.each([
    ['nothing', undefined],
    ['a short move', { t: [0, 0], q: [0, 0, 0, 1], s: 1 }],
    ['a turn of zeros', { t: [0, 0, 0], q: [0, 0, 0, 0], s: 1 }],
    ['no scale', { t: [0, 0, 0], q: [0, 0, 0, 1] }],
    ['a scale of nothing', { t: [0, 0, 0], q: [0, 0, 0, 1], s: 0 }],
    ['a number that is none', { t: [0, 0, Infinity], q: [0, 0, 0, 1], s: 1 }]
  ])('%s is no place', (_what, transform) => {
    expect(placeOf(transform)).toBeNull()
  })
})
