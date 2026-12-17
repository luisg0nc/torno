import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ref, Surface } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Kernel } from './kernel'
import { partKind } from './kind'
import { FACES_FILE } from './surface'
import { type Rig, rig } from './testHost'

let one: Rig
beforeEach(() => {
  one = rig()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await one.close()
})

const PART = 'box/placeholder'
const TOP: Surface = { type: 'plane', at: [0, 0, 10], normal: [0, 0, 1] }

const surfaceOf = (ref: Ref, number = 1, signal = new AbortController().signal): Promise<Surface | null> =>
  partKind(one.ctx).surface!(ref, one.item, { project: one.project, build: { number, out: one.outOf(number) }, signal })

const askedSince = (from: number): string[] => one.asked.slice(from).map((q) => q.name ?? q.op)

/** As a build of a torno before 1.4 left its folder. */
const older = (number = 1): void => rmSync(join(one.outOf(number), FACES_FILE))

describe("a build's faces.json", () => {
  it('holds each flat and round face by part and number', async () => {
    await one.build('round')
    expect(one.files(1)).toContain(FACES_FILE)
    const { placeholder } = one.json(1, FACES_FILE) as Record<string, Record<string, Surface>>
    expect(placeholder['5']).toEqual(TOP)
    expect(placeholder['4']).toEqual({ type: 'cylinder', at: [0, 0, 0], direction: [0, 0, 1], radius: 10 })
  })

  it('is no reason to fail a build when the engine will not say', async () => {
    const said: string[] = []
    one.host.log = (line) => void said.push(line)
    const query = Kernel.prototype.query
    vi.spyOn(Kernel.prototype, 'query').mockImplementation(function (this: Kernel, name, args, opts) {
      return name === 'surfaces' ? Promise.reject(new Error('no')) : query.call(this, name, args, opts)
    })
    const { answer } = await one.build()
    expect(answer.ok).toBe(true)
    expect(one.files(1)).not.toContain(FACES_FILE)
    expect(said).toEqual(['the flat and round faces of box #1 were not written down: no'])
  })
})

describe("the part kind's surface", () => {
  it('reads the face from the folder of the build, with no engine holding it', async () => {
    await one.build()
    await one.reopen()
    await expect(surfaceOf(`${PART}/F5`)).resolves.toEqual(TOP)
    expect(one.asked).toEqual([])
    expect(one.holds()).toBe(0)
  })

  it('reads the face a tag names in that build, and nothing of one that names several', async () => {
    await one.build('fine\n# stand-in-tags')
    await expect(surfaceOf(`${PART}/@top`)).resolves.toEqual(TOP)
    await expect(surfaceOf(`${PART}/@ends`)).resolves.toBeNull()
    await expect(surfaceOf(`${PART}/@rim`)).resolves.toBeNull()
    await expect(surfaceOf(`${PART}/@nope`)).resolves.toBeNull()
  })

  it.each(['box', PART, `${PART}/F6`, `${PART}/E1`, 'box/lid/F0', 'cap/placeholder/F5', 'box/shell/*'])('is null of %s, which it has no face by', async (ref) => {
    await one.build()
    await expect(surfaceOf(ref)).resolves.toBeNull()
  })

  it('is null of a face of a part torno moved for display, which is not where the model has it', async () => {
    await one.build('moved')
    await expect(surfaceOf('box/lid/F5')).resolves.toBeNull()
    await expect(surfaceOf(`${PART}/F5`)).resolves.toEqual(TOP)
    // With no faces.json the engine is not built up for it either.
    older()
    await one.reopen()
    await expect(surfaceOf('box/lid/F5')).resolves.toBeNull()
    expect(one.asked).toEqual([])
    expect(one.holds()).toBe(0)
  })

  it('is null of a face the folder tells nothing of: neither flat nor round', async () => {
    await one.build()
    writeFileSync(join(one.outOf(1), FACES_FILE), JSON.stringify({ placeholder: { '0': TOP } }))
    await expect(surfaceOf(`${PART}/F5`)).resolves.toBeNull()
  })

  it('asks the engine quietly for a build that has no faces.json', async () => {
    await one.build()
    older()
    await one.reopen()
    await expect(surfaceOf(`${PART}/F5`)).resolves.toEqual(TOP)
    expect(askedSince(0)).toEqual(['build', 'surfaces'])
    expect(one.holds()).toBe(1)
    // Held now: the next asking builds nothing.
    await expect(surfaceOf(`${PART}/F0`)).resolves.toEqual({ type: 'plane', at: [-10, 0, 0], normal: [-1, 0, 0] })
    expect(askedSince(2)).toEqual(['surfaces'])
    expect(one.holds()).toBe(1)
  })

  it('answers null once its time is up, however long the build takes', async () => {
    await one.build()
    older()
    await one.reopen()
    one.host.builds.hold = () => new Promise(() => {})
    const stop = new AbortController()
    const asked = surfaceOf(`${PART}/F5`, 1, stop.signal)
    stop.abort()
    await expect(asked).resolves.toBeNull()
    await expect(surfaceOf(`${PART}/F5`, 1, stop.signal)).resolves.toBeNull()
  })

  it('rejects, in words, of a build whose facts cannot be read', async () => {
    await one.build()
    rmSync(join(one.outOf(1), 'facts.json'))
    await expect(surfaceOf(`${PART}/F5`)).rejects.toThrow("what is known of box's build #1 cannot be read")
  })
})
