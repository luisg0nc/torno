import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ref } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { carryRefs } from './carry'
import type { EdgePrint, FacePrint } from './kernel'
import { partKind } from './kind'
import { type Rig, rig } from './testHost'

let one: Rig
beforeEach(() => {
  one = rig()
})
afterEach(() => one.close())

const PART = 'box/placeholder'
const F = (i: number): string => `${PART}/F${i}`

type Prints = { layout: string; parts: Record<string, FacePrint[]>; edges?: Record<string, EdgePrint[]>; arranged?: Record<string, number[]> }
const printsOf = (number: number): Prints => one.json(number, 'prints.json') as Prints
const rewrite = (number: number, change: (prints: Prints) => void): void => {
  const prints = printsOf(number)
  change(prints)
  writeFileSync(join(one.outOf(number), 'prints.json'), JSON.stringify(prints))
}

const carry = (refs: Ref[], from: number, to: number, signal = new AbortController().signal) =>
  carryRefs(one.ctx, refs, one.item, { project: one.project, from: { number: from, out: one.outOf(from) }, to: { number: to, out: one.outOf(to) }, signal })

const refinds = () => one.asked.filter((q) => q.name === 'refind')

/** A flat face facing +X, of 4 mm², about `center`. */
const small = (center: [number, number, number]): FacePrint => ({
  type: 'plane', area: 4, center, normal: [1, 0, 0],
  box: [[center[0], center[1] - 1, center[2] - 1], [center[0], center[1] + 1, center[2] + 1]]
})

describe('carrying the refs of a part to another build', () => {
  /** Builds #3 and #9, with nothing between them that matters. */
  async function threeAndNine(): Promise<void> {
    for (let number = 1; number <= 9; number++) await one.build()
    one.asked.length = 0
  }

  it("answers a moved face's new number: from #3 straight to #9, by #3's prints, asking refind of #9 once", async () => {
    await threeAndNine()
    // In #3 these two were numbered otherwise, and #9's prints no longer have a face like either.
    rewrite(3, (prints) => {
      prints.parts.placeholder = [{ ...prints.parts.placeholder[5], area: 399 }, { ...prints.parts.placeholder[1], area: 399 }]
    })
    rewrite(9, (prints) => {
      prints.parts.placeholder = prints.parts.placeholder.map((print) => ({ ...print, area: 500 }))
    })
    // The prints of the builds between are never read.
    for (let number = 4; number <= 8; number++) rmSync(join(one.outOf(number), 'prints.json'))
    await expect(carry([F(0), F(1)], 3, 9)).resolves.toEqual({ [F(0)]: F(5), [F(1)]: F(1) })
    expect(refinds()).toHaveLength(1)
    expect(refinds()[0].args).toEqual({
      layout: 'assembly',
      members: [
        { part: 'placeholder', kind: 'face', type: 'PLANE', point: [0, 0, 10], normal: [0, 0, 1], within: 0.5 },
        { part: 'placeholder', kind: 'face', type: 'PLANE', point: [10, 0, 0], normal: [1, 0, 0], within: 0.5 }
      ]
    })
    expect(one.holds()).toBe(0)
  })

  it('answers null for a face the engine says is lost', async () => {
    await one.build()
    await one.build()
    rewrite(1, (prints) => {
      prints.parts.placeholder[2] = small([3, 3, 3])
    })
    await expect(carry([F(2), F(3)], 1, 2)).resolves.toEqual({ [F(2)]: null, [F(3)]: F(3) })
  })

  it('looks as far as half a percent of the box of the part, where that is more than 0.5 mm', async () => {
    await one.build()
    await one.build()
    rewrite(1, (prints) => {
      prints.parts.placeholder[0] = { ...prints.parts.placeholder[0], box: [[-200, -200, -100], [200, 200, 100]] }
    })
    one.asked.length = 0
    await carry([F(1)], 1, 2)
    expect((refinds()[0].args as { members: Array<{ within: number }> }).members[0].within).toBeCloseTo(0.005 * Math.hypot(400, 400, 200))
  })

  it('takes a face whose whole print is the same and the only such one, which the engine cannot find by its centre', async () => {
    await one.build()
    await one.build()
    // As of the rim of a tub: its centre lies in the hole, away from the face.
    const rim: FacePrint = { type: 'plane', area: 264, center: [0, 0, 3], normal: [0, 0, 1], box: [[-10, -10, 10], [10, 10, 10]] }
    rewrite(1, (prints) => {
      prints.parts.placeholder[2] = rim
    })
    rewrite(2, (prints) => {
      prints.parts.placeholder[4] = rim
    })
    await expect(carry([F(2)], 1, 2)).resolves.toEqual({ [F(2)]: F(4) })
    // Two as like as that tell neither.
    rewrite(2, (prints) => {
      prints.parts.placeholder[5] = rim
    })
    await expect(carry([F(2)], 1, 2)).resolves.toEqual({ [F(2)]: null })
  })

  it('takes out what the engine moved a part by for display, in either build', async () => {
    await one.build('moved')
    await one.build('moved')
    rewrite(1, (prints) => {
      prints.arranged = { lid: [10, 0, 0] }
    })
    one.asked.length = 0
    await carry(['box/lid/F1'], 1, 2)
    expect((refinds()[0].args as { members: Array<{ point: number[] }> }).members[0].point).toEqual([30, 0, 0])
  })

  it('carries nothing between two layouts, whose frames differ', async () => {
    await one.build()
    await one.build()
    rewrite(1, (prints) => {
      prints.layout = 'print'
    })
    one.asked.length = 0
    await expect(carry([F(1)], 1, 2)).resolves.toEqual({ [F(1)]: null })
    expect(refinds()).toEqual([])
  })

  it('never asks of a part, which lasts while the build has it, nor of the item', async () => {
    await one.build()
    await one.build()
    one.asked.length = 0
    await expect(carry([PART, 'box', 'box/cap', 'lid/placeholder/F1'], 1, 2)).resolves.toEqual({ [PART]: PART, box: 'box', 'box/cap': null, 'lid/placeholder/F1': null })
    expect(one.asked).toEqual([])
  })

  it('has nothing to carry of a tag, which is the model’s name: the ref itself while the build has the tag, else no like', async () => {
    await one.build('fine\n# stand-in-tags')
    await one.build('fine\n# stand-in-tags\n# stand-in-faces: [0,1,2,3,5]')
    await one.build()
    one.asked.length = 0
    const tags = [`${PART}/@top`, `${PART}/@ends`, `${PART}/@nope`, 'box/cap/@top']
    await expect(carry(tags, 1, 2)).resolves.toEqual({ [tags[0]]: tags[0], [tags[1]]: tags[1], [tags[2]]: null, [tags[3]]: null })
    // The third build names none: the tag has no like there, as a face the model no longer names.
    await expect(carry(tags, 2, 3)).resolves.toEqual({ [tags[0]]: null, [tags[1]]: null, [tags[2]]: null, [tags[3]]: null })
    expect(one.asked).toEqual([])
  })

  it('asks refind with the point that lies on the face and the normal there, not with its centre', async () => {
    await one.build()
    await one.build()
    // As of the rim of a tub that changed: its centre is in the hole, and its area is no longer the same.
    rewrite(1, (prints) => {
      prints.parts.placeholder[5] = { ...prints.parts.placeholder[5], area: 99, center: [0, 0, 3], at: [8, 0, 10], atNormal: [0, 0, 1] }
    })
    one.asked.length = 0
    await expect(carry([F(5)], 1, 2)).resolves.toEqual({ [F(5)]: F(5) })
    expect(refinds()[0].args).toEqual({
      layout: 'assembly',
      members: [{ part: 'placeholder', kind: 'face', type: 'PLANE', point: [8, 0, 10], normal: [0, 0, 1], within: 0.5 }]
    })
  })

  it('asks by the centre of a print kept with no such point, as an earlier torno kept it', async () => {
    await one.build()
    await one.build()
    rewrite(1, (prints) => {
      const { at: _at, atNormal: _normal, ...old } = prints.parts.placeholder[5]
      prints.parts.placeholder[5] = old
    })
    one.asked.length = 0
    await carry([F(5)], 1, 2)
    expect((refinds()[0].args as { members: Array<{ point: number[] }> }).members[0].point).toEqual([0, 0, 10])
  })

  it("carries an edge by its print: the point half way along it and its type", async () => {
    await one.build()
    await one.build()
    one.asked.length = 0
    await expect(carry([`${PART}/E5`], 1, 2)).resolves.toEqual({ [`${PART}/E5`]: `${PART}/E5` })
    const was = printsOf(1).edges!.placeholder[5]
    expect(refinds()[0].args).toEqual({ layout: 'assembly', members: [{ part: 'placeholder', kind: 'edge', type: 'LINE', point: was.at, within: 0.5 }] })
  })

  it('takes the edge the engine finds for one that changed, and null for one it says is lost', async () => {
    await one.build()
    await one.build()
    rewrite(1, (prints) => {
      prints.edges!.placeholder[5] = { ...prints.edges!.placeholder[5], length: 7 }
      prints.edges!.placeholder[6] = { ...prints.edges!.placeholder[6], length: 7, at: [1, 2, 3] }
    })
    // The stand-in finds any edge near the cube as E0.
    await expect(carry([`${PART}/E5`, `${PART}/E6`], 1, 2)).resolves.toEqual({ [`${PART}/E5`]: `${PART}/E0`, [`${PART}/E6`]: null })
  })

  it('has no like for a face or an edge the print of which is not there, nor for an edge with no curve', async () => {
    await one.build()
    await one.build()
    rewrite(1, (prints) => {
      prints.edges!.placeholder[1] = { type: 'none', length: 0, at: null, box: [[0, 0, 0], [0, 0, 0]] }
    })
    one.asked.length = 0
    const refs = [`${PART}/E1`, `${PART}/E99`, F(6), 'box/lid/F0']
    await expect(carry(refs, 1, 2)).resolves.toEqual(Object.fromEntries(refs.map((ref) => [ref, null])))
    expect(one.asked).toEqual([])
  })

  it('has no like for any face when the build they are of kept no prints', async () => {
    await one.build()
    await one.build()
    rmSync(join(one.outOf(1), 'prints.json'))
    await expect(carry([F(1), PART], 1, 2)).resolves.toEqual({ [F(1)]: null, [PART]: PART })
  })

  it('builds the new build again quietly, in a hold, when no engine holds it', async () => {
    await one.build()
    await one.build()
    await one.reopen()
    await expect(carry([F(1)], 1, 2)).resolves.toEqual({ [F(1)]: F(1) })
    expect(one.holds()).toBe(1)
    expect(one.asked.map((q) => q.name ?? q.op)).toEqual(['build', 'refind'])
  })

  it('rejects when its signal aborts', async () => {
    await one.build()
    await one.build()
    await expect(carry([F(1)], 1, 2, AbortSignal.abort())).rejects.toThrow(/in time/)
  })

  it("is the kind's carry", async () => {
    await one.build()
    await one.build()
    const kind = partKind(one.ctx)
    const answer = await kind.carry!([F(1)], one.item, {
      project: one.project, from: { number: 1, out: one.outOf(1) }, to: { number: 2, out: one.outOf(2) }, signal: new AbortController().signal
    })
    expect(answer).toEqual({ [F(1)]: F(1) })
  })
})
