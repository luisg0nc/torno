// The maths of standing a scan where the parts are (torno's `shared/align.ts`, dev at 253a5578): plain arrays in, plain
// arrays out. A transform is p' = s · R(q) · p + t, which is also what the engine's scan queries take. A scan's place
// is its item's frame in the app, so a fit ends in a frame. Nothing here scales a scan: s is 1.

import type { Frame, Vec3 } from '@molda/sdk'

export type Quat = [number, number, number, number]
export interface Transform {
  t: Vec3
  q: Quat
  s: number
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec3): Vec3 => times(a, 1 / (Math.hypot(...a) || 1))
const unitQuat = (q: Quat): Quat => {
  const length = Math.hypot(...q)
  return length > 0 ? [q[0] / length, q[1] / length, q[2] / length, q[3] / length] : [0, 0, 0, 1]
}
/** The turn `a` after the turn `b`. */
const multiply = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
]

/** A vector turned by a quaternion of length one. */
function rotate(q: Quat, v: Vec3): Vec3 {
  const u: Vec3 = [q[0], q[1], q[2]]
  const first = cross(u, v)
  return add(v, add(times(first, 2 * q[3]), times(cross(u, first), 2)))
}

/** Where a transform puts a point: turned, scaled, then moved. */
export const apply = (t: Transform, p: Vec3): Vec3 => add(times(rotate(t.q, p), t.s), t.t)

/** One transform for two: `apply(compose(after, first), p)` equals `apply(after, apply(first, p))`. */
export const compose = (after: Transform, first: Transform): Transform => ({
  q: unitQuat(multiply(after.q, first.q)),
  s: after.s * first.s,
  t: apply(after, first.t)
})

/** The transform that undoes one. */
export function inverse(t: Transform): Transform {
  const back: Quat = [-t.q[0], -t.q[1], -t.q[2], t.q[3]]
  return { q: back, s: 1 / t.s, t: times(rotate(back, t.t), -1 / t.s) }
}

const RADIANS = Math.PI / 180

/** A frame as a transform: turned about the fixed X, then Y, then Z, then moved, as the app does. */
export function transformOf({ position, rotation }: Frame): Transform {
  const about = (axis: 0 | 1 | 2, degrees: number): Quat => {
    const half = (degrees * RADIANS) / 2
    const q: Quat = [0, 0, 0, Math.cos(half)]
    q[axis] = Math.sin(half)
    return q
  }
  return { q: multiply(about(2, rotation[2]), multiply(about(1, rotation[1]), about(0, rotation[0]))), s: 1, t: [...position] }
}

/** Six decimals, and never -0: what goes in the project's file is no longer than it need be. */
const tidy = (n: number): number => Math.round(n * 1e6) / 1e6 + 0

/** The frame that does what a rigid transform does. */
export function frameOf({ q, t }: Transform): Frame {
  const turn = unitQuat(q)
  // The columns of the matrix, which is Rz·Ry·Rx.
  const [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => rotate(turn, axis))
  const level = Math.hypot(x[0], x[1])
  const aboutY = Math.atan2(-x[2], level)
  // At a quarter turn about Y, the turns about X and Z are one: it is all said about Z.
  const [aboutX, aboutZ] = level > 1e-9 ? [Math.atan2(y[2], z[2]), Math.atan2(x[1], x[0])] : [0, Math.atan2(-y[0], y[1])]
  return { position: [tidy(t[0]), tidy(t[1]), tidy(t[2])], rotation: [aboutX, aboutY, aboutZ].map((a) => tidy(a / RADIANS)) as Vec3 }
}

/** The eigenvalues and eigenvectors (as columns) of a symmetric matrix, by Jacobi rotations. */
function eigenSymmetric(a: number[][]): { values: number[]; vectors: number[][] } {
  const n = a.length
  const m = a.map((row) => [...row])
  const v = m.map((_, i) => m.map((_, j) => (i === j ? 1 : 0)))
  const whole = m.flat().reduce((sum, c) => sum + c * c, 0)
  for (let sweep = 0; sweep < 32; sweep++) {
    let off = 0
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += m[i][j] * m[i][j]
    if (off <= 1e-30 * whole) break
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (m[p][q] === 0) continue
        const theta = (m[q][q] - m[p][p]) / (2 * m[p][q])
        const t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (const of of [m, v]) {
          for (let k = 0; k < n; k++) {
            const [kp, kq] = [of[k][p], of[k][q]]
            of[k][p] = c * kp - s * kq
            of[k][q] = s * kp + c * kq
          }
        }
        for (let k = 0; k < n; k++) {
          const [pk, qk] = [m[p][k], m[q][k]]
          m[p][k] = c * pk - s * qk
          m[q][k] = s * pk + c * qk
        }
      }
    }
  }
  return { values: m.map((row, i) => row[i]), vectors: v }
}

/** The centroid of some points and the axes they spread along, least first, with how much. */
function spread(points: Vec3[]): { centre: Vec3; values: number[]; axes: Vec3[] } {
  const centre = times(points.reduce<Vec3>(add, [0, 0, 0]), 1 / points.length)
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (const p of points) {
    const d = sub(p, centre)
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) c[r][k] += (d[r] * d[k]) / points.length
  }
  const { values, vectors } = eigenSymmetric(c)
  const order = [0, 1, 2].sort((i, j) => values[i] - values[j])
  return { centre, values: order.map((i) => Math.max(values[i], 0)), axes: order.map((i) => [vectors[0][i], vectors[1][i], vectors[2][i]] as Vec3) }
}

/** Whether points lie in a line, or in one place: they spread along one axis at most. */
const inALine = (values: number[]): boolean => values[1] <= 1e-6 * values[2] || values[2] <= 1e-18
/** How far points spread across the line they lie along, against how far along it. */
const across = (values: number[]): number => (values[2] <= 1e-18 ? 0 : Math.sqrt(values[1] / values[2]))

/** Under this spread the turn about the line is noise: no fit is made. */
const LINE_SPREAD = 0.02
/** Pairs left further apart than this (rms, mm) are no placement to rely on: it is rough. */
export const ROUGH_RMS_MM = 5
export const LEAST_PAIRS = 3
export const MOST_PAIRS = 8
export const FLOOR_POINTS = 3
/** How far the middle of the mesh must be from the floor to say which side of it is up, mm. */
const SIDE_MM = 1

/** The shortest turn that takes one direction to another; a half turn about any axis across them when they are opposed. */
function between(from: Vec3, to: Vec3): Quat {
  const d = dot(from, to)
  if (d < -1 + 1e-12) {
    const side = unit(Math.abs(from[0]) < 0.9 ? cross(from, [1, 0, 0]) : cross(from, [0, 1, 0]))
    return [side[0], side[1], side[2], 0]
  }
  const axis = cross(from, to)
  return unitQuat([axis[0], axis[1], axis[2], 1 + d])
}

/**
 * Where a scan stands once the floor through three points of it is level on z 0. The points and `middle`, the middle of
 * its mesh, are in the scan's own frame, and `stands` is where it stands now. The scan takes the shortest turn about
 * the picked floor's own centre and then goes straight down or up: where it is on the floor, and how it is turned about
 * the vertical, stay. Up is the side of the floor the mesh's middle is on; for a mesh that is all floor, the side that
 * is up now.
 */
export function floorPlacement(stands: Frame, picked: Vec3[], middle: Vec3): { frame: Frame } | { error: string } {
  const from = transformOf(stands)
  const points = picked.map((point) => apply(from, point))
  const found = spread(points)
  if (inALine(found.values) || across(found.values) < LINE_SPREAD) return { error: 'the three points are in a line: pick three that are well apart' }
  const normal = unit(found.axes[0])
  const side = dot(sub(apply(from, middle), found.centre), normal)
  const up = Math.abs(side) > SIDE_MM ? side : dot(rotate(from.q, [0, 0, 1]), normal)
  const q = between(up < 0 ? times(normal, -1) : normal, [0, 0, 1])
  const turned = sub(found.centre, rotate(q, found.centre))
  const move: Transform = { q, s: 1, t: add(turned, [0, 0, -found.centre[2]]) }
  return { frame: frameOf(compose(move, from)) }
}

export interface PairPlacement {
  frame: Frame
  /** How far apart the fit leaves the pairs, mm. */
  rms: number
  rough: boolean
}

/**
 * The least-squares rigid move (Horn's closed form) taking each `scan[i]`, in the scan's own frame, to `model[i]`, in
 * the project's.
 */
export function pairPlacement(scan: Vec3[], model: Vec3[]): PairPlacement | { error: string } {
  if (scan.length !== model.length || scan.length < LEAST_PAIRS || scan.length > MOST_PAIRS) {
    return { error: `a fit takes ${LEAST_PAIRS} to ${MOST_PAIRS} pairs of points` }
  }
  const [from, to] = [spread(scan), spread(model)]
  if (inALine(from.values)) return { error: 'the points on the mesh are in a line: pick three that are not' }
  if (inALine(to.values)) return { error: 'the part points are in a line: pick three that are not' }
  // Hardly off a line: the turn about it would follow the noise of the clicks, under a small residual.
  if (Math.min(across(from.values), across(to.values)) < LINE_SPREAD) return { error: 'the points are almost in a line: add one well off it' }
  const a = scan.map((p) => sub(p, from.centre))
  const b = model.map((p) => sub(p, to.centre))
  // The turn is the eigenvector of the largest eigenvalue of this matrix, as (w, x, y, z).
  const S = [0, 1, 2].map((r) => [0, 1, 2].map((k) => a.reduce((sum, p, i) => sum + p[r] * b[i][k], 0)))
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S
  const { values, vectors } = eigenSymmetric([
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz]
  ])
  const top = values.indexOf(Math.max(...values))
  const q = unitQuat([vectors[1][top], vectors[2][top], vectors[3][top], vectors[0][top]])
  const fit: Transform = { q, s: 1, t: sub(to.centre, rotate(q, from.centre)) }
  const rms = Math.sqrt(scan.reduce((sum, p, i) => sum + Math.hypot(...sub(apply(fit, p), model[i])) ** 2, 0) / scan.length)
  return { frame: frameOf(fit), rms, rough: rms > ROUGH_RMS_MM }
}
