import { describe, expect, it } from 'vitest'
import { type BooleanDiagnosis, diagnosisText, type FilletDiagnosis } from './diagnosis'

/** The engine's diagnosis of a plate with a pocket, its eight vertical edges at R6. */
function probe(): FilletDiagnosis {
  const edge = (index: number, x: number, y: number) => ({
    index, type: 'line', length: 5, lengthExact: true,
    start: [x, y, -2.5] as [number, number, number], end: [x, y, 2.5] as [number, number, number], along: 'Z' as const, between: ['plane', 'plane']
  })
  const pair = (a: number, b: number) => ({ edges: [a, b] as [number, number], adjacent: true, apart: 12, apartExact: true })
  return {
    operation: 'fillet', size: 6, frame: 'local', edgeCount: 8, step: 0.001, budget: 5,
    alone: { tried: 8, failing: [] },
    pairs: { tried: 8, planned: 8, failing: [pair(4, 5), pair(4, 6), pair(5, 7), pair(6, 7)] },
    together: { worksUpTo: 5.999, failsAt: 6 },
    edges: [edge(4, -6, -6), edge(5, -6, 6), edge(6, 6, -6), edge(7, 6, 6)],
    complete: true, seconds: 0.16
  }
}

/** A cut whose tool ends flush with the top of a 10 mm block. */
const flushCut: BooleanDiagnosis = {
  operation: 'cut', frame: 'local', budget: 5,
  operands: [
    { name: 'base', type: 'solid', valid: true, solids: 1, faces: 6 },
    { name: 'tool', type: 'solid', valid: true, solids: 1, faces: 6 }
  ],
  pairs: [{ base: 'base', tool: 'tool', touching: true, coincident: [{ base: 'F5', tool: 'F5', kind: 'plane', facing: 'same', gap: 0, normal: [0, 0, 1], center: [0, 0, 5], area: 16, areaExact: true }] }],
  causes: ['flush'], complete: true, seconds: 0.01
}

describe('the diagnosis of a fillet', () => {
  it('says each alone works, the pairs and the radius bisected, then each edge', () => {
    const lines = diagnosisText(probe()).split('\n')
    expect(lines[0]).toBe(
      'Why: fillet R6 of 8 edges: each works alone; 4 pairs of adjacent edges fail (edges 4-5, 4-6, 5-7, 6-7: 12 mm apart, two R6 need more); the 8 together work up to R5.999 (fail at R6, bisected to 0.001 mm).'
    )
    expect(lines[2]).toBe('4: line, 5 mm, along Z, between 2 planes, (-6, -6, -2.5) to (-6, -6, 2.5)')
  })

  it('says edges that fail alone, and when it was cut short', () => {
    const told: FilletDiagnosis = {
      ...probe(), size: 3, edgeCount: 2, alone: { tried: 2, failing: [1] }, pairs: undefined, together: undefined, complete: false,
      edges: [{ index: 1, type: 'circle', radius: 4, between: ['plane', 'cylinder'], worksUpTo: null, failsAt: 0.001, shortestNeighbour: 2 }]
    }
    const text = diagnosisText(told)
    expect(text.split('\n')[0]).toBe('Why: fillet R3 of 2 edges: 1 fails alone (edges 1). Cut short at 5 s: the largest radius that works was not looked for.')
    expect(text).toContain('1: circle, radius 4, between a plane and a cylinder; alone, none down to R0.001; its shortest neighbour is 2 mm')
  })

  it('names the edges of a trial by their refs, in the frame of the item', () => {
    const told: FilletDiagnosis = {
      ...probe(), frame: 'object', pairs: { tried: 8, planned: 8, failing: [{ edges: ['box/lid/E4', 'box/lid/E9'], adjacent: true, apart: 4 }] },
      edges: [{ ref: 'box/lid/E4', type: 'line', along: 'X', between: ['plane', 'plane'] }]
    }
    expect(diagnosisText(told)).toContain("box/lid/E4-box/lid/E9: 4 mm apart, two R6 need more); the 8 together work up to R5.999 (fail at R6, bisected to 0.001 mm).\nEdges (in the item's frame):\nbox/lid/E4: line, along X, between 2 planes")
  })

  it('keeps to its limit, the edges cut first and counted', () => {
    const text = diagnosisText(probe(), 400)
    expect(text.length).toBeLessThanOrEqual(400)
    expect(text).toMatch(/and \d+ more edges/)
  })
})

describe('the diagnosis of a boolean', () => {
  it('says the tool that ends flush with the face it cuts, and names the faces in words', () => {
    const lines = diagnosisText(flushCut).split('\n')
    expect(lines[0]).toBe('Why: cut failed: face F5 of tool lies on face F5 of base, facing the same way, over 16 mm²: a tool that ends flush with the face it cuts, not past it.')
    expect(lines.at(-1)).toBe('base F5 and tool F5: plane, facing the same way, at z = 5, 16 mm² shared')
  })
})
