// torno's own cases (`app/src/shared/explode.test.ts`), with the parts named by their refs.

import type { Vec3 } from '@molda/sdk'
import { describe, expect, it } from 'vitest'
import { boxOf, explodeOffsets, explodeText, isExploded, nothingApart } from './explode'

const box = (ref: string, min: Vec3, max: Vec3) => ({ ref, bbox: { min, max } })
const tray = box('box/tray', [-20, -15, 0], [20, 15, 10])
const lid = box('box/lid', [-20, -15, 10], [20, 15, 12])
const R = Math.hypot(20, 15, 6)

describe('explodeOffsets of a model with groups of parts', () => {
  // The main side tells a group as one body: its ref (`<item>/<name>/*`) and the box round its parts.
  const flat = box('box/flat/*', [0, 0, 0], [30, 10, 2])
  const key = box('box/key', [100, 0, 0], [110, 10, 4])
  const tall = box('box/tall-a', [60, 0, 0], [70, 10, 8])

  it('names the group alone: the scene moves all under its node, so a part of it has no offset of its own', () => {
    for (const axis of ['centre', 'x', 'z'] as const) {
      const moved = explodeOffsets([flat, tall, key], { amount: 1, scale: 1, axis })
      expect(Object.keys(moved).sort(), axis).toEqual(['box/flat/*', 'box/key', 'box/tall-a'])
    }
  })

  it('draws nothing apart of a model whose parts are all of one group', () => {
    expect(explodeOffsets([flat], { amount: 1, scale: 1, axis: 'x' })).toEqual({})
    expect(nothingApart({ amount: 1, scale: 1, axis: 'x' }, [flat])).toBe('one part')
  })
})

describe('explodeOffsets', () => {
  it('moves nothing when nothing is exploded, or there is one part', () => {
    expect(explodeOffsets([tray, lid], null)).toEqual({})
    expect(explodeOffsets([tray, lid], { amount: 0, scale: 1, axis: 'centre' })).toEqual({})
    expect(explodeOffsets([tray], { amount: 1, scale: 1, axis: 'centre' })).toEqual({})
  })

  it("moves each part away from the centre of the parts' box, by its reach and the part's own distance", () => {
    const moved = explodeOffsets([tray, lid], { amount: 0.5, scale: 1, axis: 'centre' })
    expect(moved['box/tray'].slice(0, 2)).toEqual([0, 0])
    expect(moved['box/tray'][2]).toBeCloseTo(-(R + 1) * 0.5, 9)
    expect(moved['box/lid'][2]).toBeCloseTo((R + 5) * 0.5, 9)
    expect(explodeOffsets([tray, lid], { amount: 0.5, scale: 2, axis: 'centre' })['box/lid'][2]).toBeCloseTo(R + 5, 9)
  })

  it("leaves a part whose centre is the box's where it is", () => {
    const core = box('box/core', [-1, -1, 5], [1, 1, 7])
    expect(explodeOffsets([tray, lid, core], { amount: 1, scale: 1, axis: 'centre' })['box/core']).toEqual([0, 0, 0])
  })

  it('sets parts apart along an axis in the order of their centres, also when their centres coincide on it', () => {
    const y = explodeOffsets([box('box/tray', [-20, -45, 0], [20, -15, 10]), lid], { amount: 0.5, scale: 1, axis: 'y' })
    const Ry = Math.hypot(20, 30, 6)
    expect(y['box/tray']).toEqual([0, expect.closeTo(-0.5 * Ry, 9), 0])
    expect(y['box/lid']).toEqual([0, expect.closeTo(0.5 * Ry, 9), 0])
    const x = explodeOffsets([tray, lid], { amount: 1, scale: 1, axis: 'x' })
    expect(x['box/tray'][0]).toBeCloseTo(-R, 9)
    expect(x['box/lid'][0]).toBeCloseTo(R, 9)
    expect(x['box/lid'][2]).toBe(0)
  })

  it('sets parts apart along z upward from the lowest, which stays', () => {
    const key = box('box/key', [-2, -2, 30], [2, 2, 34])
    const three = explodeOffsets([key, lid, tray], { amount: 1, scale: 1, axis: 'z' })
    const reach = Math.hypot(20, 15, 17)
    expect([three['box/tray'][2], three['box/lid'][2], three['box/key'][2]]).toEqual([0, expect.closeTo(2 * reach, 9), expect.closeTo(4 * reach, 9)])
  })

  it("orders level centres by the order of the parts, whatever the last bit of a number says", () => {
    const half = (name: string, z: number) => box(`box/${name}`, [-10, -10, z], [10, 10, z + 40])
    const key = box('box/key', [-2, -2, 60], [2, 2, 64])
    for (const noise of [0, 3e-7, -3e-7, 0.004, -0.004]) {
      const z = explodeOffsets([half('right', 0), half('left', noise), key], { amount: 1, scale: 1, axis: 'z' })
      expect([noise, z['box/right'][2], z['box/right'][2] < z['box/left'][2], z['box/left'][2] < z['box/key'][2]]).toEqual([noise, 0, true, true])
    }
    const apart = explodeOffsets([half('right', 0), half('left', -0.5), key], { amount: 1, scale: 1, axis: 'z' })
    expect(apart['box/left'][2]).toBe(0)
    expect(apart['box/right'][2]).toBeGreaterThan(0)
  })

  it('draws nothing apart of parts that share a centre, from the centre, and parts them along an axis', () => {
    const ring = box('box/ring', [-20, -20, 0], [20, 20, 10])
    const shaft = (by: number) => box('box/shaft', [-3, -3, -15 + by], [3, 3, 25 + by])
    expect(explodeOffsets([ring, shaft(0)], { amount: 1, scale: 1, axis: 'centre' })).toEqual({})
    expect(explodeOffsets([ring, shaft(0.009)], { amount: 1, scale: 1, axis: 'centre' })).toEqual({})
    expect(Math.abs(explodeOffsets([ring, shaft(0.05)], { amount: 1, scale: 1, axis: 'centre' })['box/ring'][2])).toBeGreaterThan(10)
    expect(nothingApart({ amount: 0.5, scale: 1, axis: 'centre' }, [ring, shaft(0)])).toBe('shared centre')
    expect(nothingApart({ amount: 0.5, scale: 1, axis: 'z' }, [ring, shaft(0)])).toBeNull()
    expect(nothingApart({ amount: 0.5, scale: 1, axis: 'z' }, [ring])).toBe('one part')
  })

  it('never answers with a number that is none', () => {
    const flat = box('box/a', [0, 0, 0], [0, 0, 0])
    for (const moved of Object.values(explodeOffsets([flat, { ...flat, ref: 'box/b' }], { amount: 1, scale: 4, axis: 'centre' }))) expect(moved.every(Number.isFinite)).toBe(true)
  })
})

it('has a box round the boxes of several parts', () => {
  expect(boxOf([tray, box('box/key', [-30, 0, 5], [0, 40, 6])])).toEqual({ min: [-30, -15, 0], max: [20, 40, 10] })
})

it('says it in words, and whether anything is apart', () => {
  expect(explodeText({ amount: 0.4, scale: 1, axis: 'centre' })).toBe('exploded 40 % from the centre')
  expect(explodeText({ amount: 1, scale: 2, axis: 'z' })).toBe('exploded 100 % along z, ×2')
  expect(isExploded({ amount: 0, scale: 2, axis: 'z' })).toBe(false)
  expect(isExploded({ amount: 0.01, scale: 1, axis: 'centre' })).toBe(true)
})
