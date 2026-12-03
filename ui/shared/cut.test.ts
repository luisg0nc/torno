// torno's own cases of a new cut and of the rule (`app/src/shared/cut.test.ts`, `viewport/sectionRule.test.ts`).

import type { Vec3 } from '@molda/sdk'
import { describe, expect, it } from 'vitest'
import { axisForm, cutAlong, facingAxis, markAt, newCut, planeText, ruleAt, ruleOf, ruleTicks, towardsViewer } from './cut'

const BOX = { min: [-20, -15, 0] as Vec3, max: [20.011, 15, 10] as Vec3 }
const from = (position: Vec3) => ({ position, target: [0, 0, 5] as Vec3 })

it('cuts across the axis the camera looks most along, through the middle of the parts', () => {
  expect(facingAxis(from([10, -200, 40]))).toBe('y')
  expect(facingAxis(from([300, -200, 40]))).toBe('x')
  expect(facingAxis(from([10, -20, 400]))).toBe('z')
  expect(facingAxis(from([100, -100, 60]))).toBe('x')
  expect(newCut(BOX, from([10, -200, 40]))).toEqual({ at: [0.01, 0, 5], normal: [0, -1, 0] })
})

it("opens towards whoever looks: the half taken away is the one on the camera's side", () => {
  expect(towardsViewer(from([300, 0, 0]), 'x')).toBe(1)
  expect(towardsViewer(from([-300, 0, 0]), 'x')).toBe(-1)
  expect(towardsViewer(from([0, -300, 5]), 'z')).toBe(1)
  expect(newCut(BOX, from([100, -100, 60]), 'y').normal).toEqual([0, -1, 0])
  expect(newCut(BOX, from([100, -100, -60]), 'z').normal).toEqual([0, 0, -1])
})

it('puts the plane at the middle to the hundredth of a millimetre, and never at a negative zero', () => {
  const cut = newCut({ min: [-65.011246, -1, -1], max: [65, 1, 1] }, from([300, 0, 0]), 'x')
  expect(cut.at).toEqual([-0.01, 0, 0])
  expect(Object.is(newCut({ min: [-65.0000048, -1, -1], max: [65, 1, 1] }, from([300, 0, 0]), 'x').at[0], 0)).toBe(true)
})

it("makes the agent's cut across an axis, which takes away what is beyond it along the axis", () => {
  expect(cutAlong('y', 3)).toEqual({ at: [0, 3, 0], normal: [0, 1, 0] })
})

it('reads a plane across an axis as its coordinate, and a slanted one as none', () => {
  expect(axisForm({ at: [4, 3, 2], normal: [0, -2, 0] })).toEqual({ axis: 'y', at: 3, sign: -1 })
  expect(axisForm({ at: [0, 0, 0], normal: [1, 1, 0] })).toBeNull()
  expect(planeText({ at: [0, 0, 3], normal: [0, 0, 1] })).toBe('cut at z = 3 mm, the +Z side removed')
  expect(planeText({ at: [1, 2, 3], normal: [1, 1, 0] })).toBe('cut through (1, 2, 3), the side along (1, 1, 0) removed')
})

describe('the rule on the ground', () => {
  it('has a tick every 5 mm on the multiples of 5, and a label every 20', () => {
    expect(ruleTicks(-21, 21).map((tick) => tick.at)).toEqual([-20, -15, -10, -5, 0, 5, 10, 15, 20])
    expect(ruleTicks(-21, 21).flatMap((tick) => tick.label ?? [])).toEqual(['-20', '0', '20'])
    expect(ruleTicks(1, 4)).toEqual([])
    expect(ruleTicks(4, 1)).toEqual([])
  })

  it('has its mark where the plane is, kept on the rule', () => {
    expect(markAt(0, -10, 10)).toBe(0)
    expect(markAt(99, -10, 10)).toBe(10)
    expect(markAt(-99, -10, 10)).toBe(-10)
  })

  it("runs along the normal beside the parts, and a point of it at an offset is on the plane of that offset", () => {
    const box = { min: [-10, -10, 0] as Vec3, max: [10, 10, 20] as Vec3 }
    for (const normal of [[1, 0, 0], [0, -1, 0], [0, 0, 1]] as Vec3[]) {
      const at = ruleAt(box, normal, 4)
      expect([at[0] * normal[0] + at[1] * normal[1] + (at[2] - 10) * normal[2]]).toEqual([expect.closeTo(4, 9)])
      // Beside the parts, not through them.
      expect(Math.max(Math.abs(at[0]), Math.abs(at[1]))).toBeGreaterThan(10)
    }
    expect(ruleOf({ at: [3, 0, 0], normal: [-1, 0, 0] }, box)).toEqual({ min: -10, max: 10, offset: -3 })
  })
})
