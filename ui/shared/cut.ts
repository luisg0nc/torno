// A section as plain numbers, for the agent's tools: the plane across an axis, and a plane in words. Ported from
// torno's `app/src/shared/cut.ts` (dev, 253a5578). A plane is the app's `Plane`: what lies on the side its normal points
// to is cut away.

import type { Plane, Vec3 } from '@molda/sdk'

export const CUT_AXES = ['x', 'y', 'z'] as const
export type Axis = (typeof CUT_AXES)[number]

/** A cut across an axis at a coordinate, as the agent asks for one: what is beyond it along the axis is taken away. */
export function cutAlong(axis: Axis, at: number): Plane {
  const point: Vec3 = [0, 0, 0]
  const normal: Vec3 = [0, 0, 0]
  const i = CUT_AXES.indexOf(axis)
  point[i] = at
  normal[i] = 1
  return { at: point, normal }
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
