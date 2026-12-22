// torno's own cases of a cut (`app/src/shared/cut.test.ts`).

import { expect, it } from 'vitest'
import { axisForm, cutAlong, planeText } from './cut'

it("makes the agent's cut across an axis, which takes away what is beyond it along the axis", () => {
  expect(cutAlong('y', 3)).toEqual({ at: [0, 3, 0], normal: [0, 1, 0] })
})

it('reads a plane across an axis as its coordinate, and a slanted one as none', () => {
  expect(axisForm({ at: [4, 3, 2], normal: [0, -2, 0] })).toEqual({ axis: 'y', at: 3, sign: -1 })
  expect(axisForm({ at: [0, 0, 0], normal: [1, 1, 0] })).toBeNull()
  expect(planeText({ at: [0, 0, 3], normal: [0, 0, 1] })).toBe('cut at z = 3 mm, the +Z side removed')
  expect(planeText({ at: [1, 2, 3], normal: [1, 1, 0] })).toBe('cut through (1, 2, 3), the side along (1, 1, 0) removed')
})
