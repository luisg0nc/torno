import { applyFrame, type Frame, type Vec3 } from '@molda/sdk'
import { describe, expect, test } from 'vitest'
import { apply, compose, floorPlacement, frameOf, inverse, pairPlacement, ROUGH_RMS_MM, transformOf } from './align'

const near = (got: readonly number[], want: readonly number[], places = 6): void => {
  got.forEach((value, i) => expect(value).toBeCloseTo(want[i], places))
}

const FRAMES: Frame[] = [
  { position: [0, 0, 0], rotation: [0, 0, 0] },
  { position: [10, -20, 5], rotation: [30, -40, 120] },
  { position: [1, 2, 3], rotation: [0, 90, 45] },
  { position: [1, 2, 3], rotation: [0, -90, -170] },
  { position: [0, 0, 0], rotation: [180, 0, 0] }
]
const POINTS: Vec3[] = [[1, 0, 0], [0, 7, 0], [3, -4, 12]]

describe('frames as transforms', () => {
  test.each(FRAMES)('puts a point where the app does for %o', (frame) => {
    for (const point of POINTS) near(apply(transformOf(frame), point), applyFrame(frame, point))
  })

  test.each(FRAMES)('comes back to a frame that puts points in the same place for %o', (frame) => {
    const back = frameOf(transformOf(frame))
    for (const point of POINTS) near(applyFrame(back, point), applyFrame(frame, point), 4)
  })

  test('undoes and composes', () => {
    const [, one, two] = FRAMES.map(transformOf)
    near(apply(inverse(one), apply(one, [3, 4, 5])), [3, 4, 5])
    near(apply(compose(one, two), [3, 4, 5]), apply(one, apply(two, [3, 4, 5])))
  })
})

describe('the floor', () => {
  // A scan whose floor is tilted: three points on it, and the middle of the mesh above it.
  const tilt = transformOf({ position: [100, 50, 30], rotation: [20, 10, 0] })
  const floor = ([[0, 0, 0], [100, 0, 0], [0, 80, 0]] as Vec3[]).map((p) => apply(tilt, p))
  const middle = apply(tilt, [30, 20, 40])

  test('sets the three points level on z 0, with the mesh above', () => {
    const made = floorPlacement({ position: [0, 0, 0], rotation: [0, 0, 0] }, floor, middle)
    if ('error' in made) throw new Error(made.error)
    for (const point of floor) expect(applyFrame(made.frame, point)[2]).toBeCloseTo(0, 3)
    expect(applyFrame(made.frame, middle)[2]).toBeCloseTo(40, 3)
  })

  test('is the same whichever way round the points are picked', () => {
    const made = floorPlacement({ position: [0, 0, 0], rotation: [0, 0, 0] }, [floor[2], floor[1], floor[0]], middle)
    if ('error' in made) throw new Error(made.error)
    expect(applyFrame(made.frame, middle)[2]).toBeCloseTo(40, 3)
  })

  test('starts from where the scan stands: a scan already placed is moved, not placed anew', () => {
    const stands: Frame = { position: [500, 0, 7], rotation: [0, 0, 90] }
    const made = floorPlacement(stands, floor, middle)
    if ('error' in made) throw new Error(made.error)
    for (const point of floor) expect(applyFrame(made.frame, point)[2]).toBeCloseTo(0, 3)
    // The floor point is turned about itself and moved straight down: it keeps its x and y.
    const centre = floor.reduce<Vec3>((sum, p) => [sum[0] + p[0] / 3, sum[1] + p[1] / 3, sum[2] + p[2] / 3], [0, 0, 0])
    near(applyFrame(made.frame, centre).slice(0, 2), applyFrame(stands, centre).slice(0, 2), 3)
  })

  test('refuses three points in a line', () => {
    const made = floorPlacement({ position: [0, 0, 0], rotation: [0, 0, 0] }, [[0, 0, 0], [1, 0, 0], [2, 0, 0]], [0, 0, 5])
    expect(made).toEqual({ error: 'the three points are in a line: pick three that are well apart' })
  })
})

describe('pairs', () => {
  const where: Frame = { position: [40, -12, 8], rotation: [5, -8, 66] }
  const scan: Vec3[] = [[0, 0, 0], [120, 0, 0], [0, 90, 0], [10, 20, 45]]
  const model = scan.map((p) => applyFrame(where, p))

  test('finds the frame that takes the scan points onto the model points', () => {
    const made = pairPlacement(scan, model)
    if ('error' in made) throw new Error(made.error)
    for (const [i, point] of scan.entries()) near(applyFrame(made.frame, point), model[i], 2)
    expect(made.rms).toBeLessThan(0.001)
    expect(made.rough).toBe(false)
  })

  test('never scales: a scan twice the size is left apart and is rough', () => {
    const made = pairPlacement(scan.map((p) => [p[0] * 2, p[1] * 2, p[2] * 2] as Vec3), model)
    if ('error' in made) throw new Error(made.error)
    expect(made.rms).toBeGreaterThan(ROUGH_RMS_MM)
    expect(made.rough).toBe(true)
  })

  test('is rough only over 5 mm rms', () => {
    const off = (mm: number) => pairPlacement(scan, model.map((p, i) => (i === 3 ? ([p[0], p[1], p[2] + mm] as Vec3) : p)))
    const little = off(2)
    const much = off(40)
    expect('error' in little || little.rough).toBe(false)
    expect('error' in much || much.rough).toBe(true)
  })

  test('refuses fewer than three, more than eight and points in a line', () => {
    expect(pairPlacement(scan.slice(0, 2), model.slice(0, 2))).toEqual({ error: 'a fit takes 3 to 8 pairs of points' })
    expect(pairPlacement(Array(9).fill([0, 0, 0]), Array(9).fill([0, 0, 0]))).toEqual({ error: 'a fit takes 3 to 8 pairs of points' })
    const line: Vec3[] = [[0, 0, 0], [10, 0, 0], [20, 0, 0]]
    expect(pairPlacement(line, model.slice(0, 3))).toEqual({ error: 'the points on the mesh are in a line: pick three that are not' })
    expect(pairPlacement(scan.slice(0, 3), line)).toEqual({ error: 'the part points are in a line: pick three that are not' })
    expect(pairPlacement([[0, 0, 0], [100, 0, 0], [50, 0.5, 0]], model.slice(0, 3))).toEqual({
      error: 'the points are almost in a line: add one well off it'
    })
  })
})
