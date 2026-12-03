// A section as plain numbers, for the Section tool, its layer and the agent's tools: a new cut, the plane across an
// axis, and the rule that stands beside the parts. Ported from torno's `app/src/shared/cut.ts` and, for the rule,
// `app/src/renderer/viewport/sectionRule.ts` and `section.ts` (dev, 253a5578). A plane is the app's `Plane`: what lies
// on the side its normal points to is cut away.

import type { Plane, Vec3 } from '@molda/sdk'

export const CUT_AXES = ['x', 'y', 'z'] as const
export type Axis = (typeof CUT_AXES)[number]
export interface Box {
  min: Vec3
  max: Vec3
}
export interface Looking {
  position: Vec3
  target: Vec3
}

export const centreOf = (box: Box): Vec3 => [0, 1, 2].map((i) => (box.min[i] + box.max[i]) / 2) as Vec3

/** The axis a camera looks most along; of two it looks along alike, the first. */
export function facingAxis(camera: Looking): Axis {
  const along = CUT_AXES.map((_, i) => Math.abs(camera.position[i] - camera.target[i]))
  return CUT_AXES[along.indexOf(Math.max(...along))]
}

/**
 * Which way a new cut across an axis opens: the side taken away is the camera's, so that what is seen is the inside of
 * what is left. A camera level with the plane leaves the +axis side taken away.
 */
export function towardsViewer(camera: Looking, axis: Axis): 1 | -1 {
  const i = CUT_AXES.indexOf(axis)
  return camera.position[i] - camera.target[i] < 0 ? -1 : 1
}

const planeAcross = (axis: Axis, at: Vec3, sign: 1 | -1): Plane => {
  const normal: Vec3 = [0, 0, 0]
  normal[CUT_AXES.indexOf(axis)] = sign
  return { at, normal }
}

/**
 * A cut that is new: through the middle of a box, across an axis (the one the camera looks most along when none is
 * asked for), open towards the viewer. The middle is taken to the hundredth of a millimetre.
 */
export function newCut(box: Box, camera: Looking, axis: Axis = facingAxis(camera)): Plane {
  const at = centreOf(box).map((c) => Math.round(c * 100) / 100 + 0) as Vec3
  return planeAcross(axis, at, towardsViewer(camera, axis))
}

/** A cut across an axis at a coordinate, as the agent asks for one: what is beyond it along the axis is taken away. */
export function cutAlong(axis: Axis, at: number): Plane {
  const point: Vec3 = [0, 0, 0]
  point[CUT_AXES.indexOf(axis)] = at
  return planeAcross(axis, point, 1)
}

/** A plane whose normal runs along an axis, as that axis and its coordinate; null for a slanted one. */
export function axisForm({ at, normal }: Plane): { axis: Axis; at: number; sign: 1 | -1 } | null {
  const length = Math.hypot(...normal)
  const i = normal.findIndex((c) => Math.abs(c) / length > 1 - 1e-9)
  return i < 0 ? null : { axis: CUT_AXES[i], at: at[i] + 0, sign: normal[i] > 0 ? 1 : -1 }
}

const said = (n: number): string => String(Math.round(n * 1000) / 1000 + 0)

/** A section in words: where the plane is, and which side of it is not drawn. */
export function planeText(plane: Plane): string {
  const along = axisForm(plane)
  if (along) return `cut at ${along.axis} = ${said(along.at)} mm, the ${along.sign > 0 ? '+' : '-'}${along.axis.toUpperCase()} side removed`
  const normal = plane.normal.map(said).join(', ')
  return `cut through (${plane.at.map(said).join(', ')}), the side along (${normal}) removed`
}

/** Looking along a line more nearly than this, as a cosine, the pointer says nothing of how far along it is. */
const ALONG_VIEW = 0.98

/**
 * How far along a line a pointer's ray passes it: from `origin` the way of `way`, to the point of the line nearest to
 * the ray. Null when the ray runs along the line, since then every point of it is as near. A drag of the rule's handle
 * goes by it. Ported from torno's `sectionTool.ts` (`alongNormal`).
 */
export function alongLine(ray: { origin: Vec3; direction: Vec3 }, origin: Vec3, way: Vec3): number | null {
  const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const line = unitOf(way)
  const seen = unitOf(ray.direction)
  const b = dot(line, seen)
  if (Math.abs(b) > ALONG_VIEW) return null
  const w = origin.map((c, i) => c - ray.origin[i]) as Vec3
  return (b * dot(seen, w) - dot(line, w)) / (1 - b * b)
}

/** The step a drag moves a cut by, mm. */
const STEP_MM = 0.1

/**
 * A plane across an axis once it has been dragged `by` mm along its normal: its coordinate to the tenth of a
 * millimetre, held within the parts. A drag of less than half a step leaves it as it was, wherever that is, and so does
 * one of a slanted plane.
 */
export function draggedCut(plane: Plane, box: Box, by: number): Plane {
  const along = axisForm(plane)
  if (!along || Math.abs(by) < STEP_MM / 2) return plane
  const i = CUT_AXES.indexOf(along.axis)
  const at: Vec3 = [...plane.at]
  const to = Math.round((along.at + along.sign * by) / STEP_MM) / (1 / STEP_MM) + 0
  at[i] = Math.min(Math.max(to, box.min[i]), box.max[i])
  return { at, normal: plane.normal }
}

// The rule on the ground.

/** The gap between two ticks of the rule, and between two labels, mm. */
export const TICK_MM = 5
export const LABEL_MM = 20

const unitOf = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v)
  return v.map((c) => c / length + 0) as Vec3
}

/**
 * Where a plane is on its rule: its offset from the middle of the box along its normal, and the least and greatest
 * offsets at which it still meets the box.
 */
export function ruleOf(plane: Plane, box: Box): { min: number; max: number; offset: number } {
  const normal = unitOf(plane.normal)
  const centre = centreOf(box)
  const half = normal.reduce((sum, c, i) => sum + (Math.abs(c) * (box.max[i] - box.min[i])) / 2, 0)
  const offset = normal.reduce((sum, c, i) => sum + c * (plane.at[i] - centre[i]), 0) + 0
  // A new cut is at the middle to 0.01 mm: what that rounding leaves is at the middle.
  return { min: -half, max: half, offset: Math.abs(offset) <= 0.005 + 1e-9 ? 0 : offset }
}

/** The ticks from `min` to `max`: one on each multiple of 5 mm, with a label on each of 20. */
export function ruleTicks(min: number, max: number): Array<{ at: number; label?: string }> {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return []
  const ticks: Array<{ at: number; label?: string }> = []
  for (let n = Math.ceil(min / TICK_MM - 1e-9); n <= Math.floor(max / TICK_MM + 1e-9); n++) {
    const at = n * TICK_MM + 0
    ticks.push(at % LABEL_MM === 0 ? { at, label: String(at) } : { at })
  }
  return ticks
}

/** The offset at which the rule, from `min` to `max`, marks a plane at `offset`: its own, held to the rule. */
export const markAt = (offset: number, min: number, max: number): number => Math.min(Math.max(offset, min), max)

/**
 * The point of the rule at `offset`: a line along the normal beside the parts. Across a horizontal axis it lies on the
 * ground at the +x, +y side of them; across Z it stands upright at the +x, -y corner. It is moved from the middle of the
 * parts only square to the normal, so that a point of it at an offset is on the plane that has that offset.
 */
export function ruleAt(box: Box, given: Vec3, offset: number): Vec3 {
  const normal = unitOf(given)
  const c = centreOf(box)
  const half = [0, 1, 2].map((i) => (box.max[i] - box.min[i]) / 2)
  const gap = Math.max(4, 0.08 * Math.max(...half) * 2)
  const flat = Math.hypot(normal[0], normal[1])
  let to: Vec3
  if (flat > 0.2) {
    let s: [number, number] = [-normal[1] / flat, normal[0] / flat]
    if (s[0] + s[1] < -1e-9 || (Math.abs(s[0] + s[1]) <= 1e-9 && s[1] < 0)) s = [-s[0], -s[1]]
    const out = Math.abs(s[0]) * half[0] + Math.abs(s[1]) * half[1] + gap
    to = [s[0] * out, s[1] * out, -half[2]]
  } else to = [half[0] + gap, -(half[1] + gap), -half[2]]
  const along = to[0] * normal[0] + to[1] * normal[1] + to[2] * normal[2]
  return [0, 1, 2].map((i) => c[i] + to[i] - normal[i] * along + normal[i] * offset + 0) as Vec3
}
