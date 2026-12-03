import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rig, rig } from '../testHost'
import { type FacesInput, facesTool } from './faces'

let one: Rig
beforeEach(async () => {
  one = rig()
  await one.build()
  one.asked.length = 0
})
afterEach(() => one.close())

const run = (args: Partial<FacesInput> = {}) =>
  Promise.resolve(facesTool(one.host, one.engines).run({ item: 'box', ...args }, { project: one.project, signal: new AbortController().signal }))
const queried = () => one.asked.filter((a) => a.name === 'faces').map((a) => a.args)

describe('torno_faces', () => {
  it('lists the faces of the newest good build in one answer, each by its ref with what surface it is', async () => {
    const { text, refused } = await run()
    expect(refused).toBeUndefined()
    const lines = text.split('\n')
    expect(lines[0]).toBe('Faces of box #1: 6. Lengths in mm and areas in mm², in the item’s frame.')
    expect(lines).toHaveLength(7)
    expect(lines[1]).toBe('box/placeholder/F0: plane, normal -X, area 400, centre (-10, 0, 0)')
    expect(lines[6]).toBe('box/placeholder/F5: plane, normal +Z, area 400, centre (0, 0, 10)')
    expect(queried()).toEqual([{ layout: 'assembly', limit: 60 }])
  })

  it('asks by a direction, a least area, one part and a cap, and says what the cap leaves out', async () => {
    const { text } = await run({ part: 'box/placeholder', direction: '+z', within: 10, minArea: 100, limit: 1 })
    expect(queried()).toEqual([{ layout: 'assembly', parts: ['placeholder'], direction: [0, 0, 1], within: 10, minArea: 100, limit: 1 }])
    expect(text.split('\n')).toEqual([
      'Faces of box/placeholder #1: 1 of 6 within 10° of +Z, of 100 mm² or more. Lengths in mm and areas in mm², in the item’s frame.',
      'box/placeholder/F5: plane, normal +Z, area 400, centre (0, 0, 10)'
    ])
    const capped = await run({ limit: 2 })
    expect(capped.text.split('\n').at(-1)).toBe('4 more, none larger than the last listed: narrow by part, direction or minArea, or raise limit (500 at most).')
  })

  it('takes the name of a group, or its ref, for its parts, and says so', async () => {
    await one.build('grouped')
    one.asked.length = 0
    for (const given of ['shell', 'box/shell/*', 'shell/*']) {
      one.asked.length = 0
      const { text, refused } = await run({ part: given })
      expect(refused, given).toBeUndefined()
      expect(queried(), given).toEqual([{ layout: 'assembly', parts: ['placeholder', 'lid'], limit: 60 }])
      expect(text.split('\n')[0], given).toMatch(/^Faces of box\/shell\/\* #2: /)
    }
    // A part that is in a group is still a part, asked by its own name.
    one.asked.length = 0
    await run({ part: 'lid' })
    expect(queried()).toEqual([{ layout: 'assembly', parts: ['lid'], limit: 60 }])
  })

  it('names the groups of an item when the name is no part’s and no group’s', async () => {
    await one.build('grouped')
    expect(await run({ part: 'nut' })).toEqual({ text: 'box has no part nut; its parts are lid, key, placeholder; its groups are shell/*.', refused: true })
    expect(await run({ part: 'box/nope/*' })).toEqual({ text: 'box has no group nope; its groups are shell/*.', refused: true })
  })

  it('takes a direction as three numbers', async () => {
    await run({ direction: [0, -2, 0] })
    expect(queried()).toEqual([{ layout: 'assembly', direction: [0, -2, 0], limit: 60 }])
  })

  it('says so when no face is as asked', async () => {
    expect((await run({ minArea: 5000 })).text).toBe('Faces of box #1: none of 6, of 5000 mm² or more.')
  })

  it.each([
    [{ item: 'nope' }, 'The project has no item "nope".'],
    [{ part: 'nut' }, 'box has no part nut; its parts are placeholder.'],
    [{ part: 'box/placeholder/F1' }, 'box/placeholder/F1 is not a part of box: name a part of it.'],
    [{ direction: [0, 0, 0] }, 'direction is one of +X, -X, +Y, -Y, +Z and -Z, or three numbers that are not all 0.'],
    [{ direction: 'up' }, 'direction is one of +X, -X, +Y, -Y, +Z and -Z, or three numbers that are not all 0.'],
    [{ within: 30 }, 'within is how far from direction a face may go: give direction too.']
  ])('refuses %j and asks the engine nothing', async (args, words) => {
    expect(await run(args)).toEqual({ text: words, refused: true })
    expect(queried()).toEqual([])
  })
})
