import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rig, rig } from '../testHost'
import { type TryFilletInput, tryFilletTool } from './tryFillet'

let one: Rig
beforeEach(async () => {
  one = rig()
  await one.build()
  one.asked.length = 0
})
afterEach(() => one.close())

const run = (args: Partial<TryFilletInput>) =>
  Promise.resolve(
    tryFilletTool(one.host, one.engines).run(
      { item: 'box', part: 'placeholder', edges: ['box/placeholder/E3'], radius: 2, ...args },
      { project: one.project, signal: new AbortController().signal }
    )
  )

describe('torno_try_fillet', () => {
  it('says a fillet that works, tried on the last good build and thrown away', async () => {
    expect(await run({})).toEqual({ text: 'Tried on #1 and thrown away, nothing changed: fillet R2 of 1 edge works.' })
    expect(one.asked.at(-1)).toMatchObject({ name: 'try_fillet', args: { part: 'assembly:placeholder', edges: ['placeholder/E3'], radius: 2, kind: 'fillet' } })
  })

  it('takes a part and edges without the item before them, and a chamfer', async () => {
    expect((await run({ part: 'box/placeholder', edges: ['placeholder/E3'], kind: 'chamfer' })).text).toContain('chamfer 2 mm of 1 edge works.')
  })

  it("says why one does not, naming the edges by the project's refs", async () => {
    const { text, refused } = await run({ radius: 25 })
    expect(refused).toBeUndefined()
    expect(text.split('\n')).toEqual([
      'Tried on #1 and thrown away, nothing changed: fillet R25 of 1 edge: the edge works up to R19.999 (fail at R20, bisected to 0.001 mm).',
      "Edges (in the item's frame):",
      'box/placeholder/E3: line, 20 mm, along Z, between 2 planes, (-10, -10, -10) to (-10, -10, 10)'
    ])
  })

  it.each([
    [{ part: 'nut' }, 'box has no part nut; its parts are placeholder.'],
    [{ part: 'box/placeholder/F1' }, 'part is a part, such as box/placeholder, not a face or an edge.'],
    [{ edges: ['box/placeholder/F3'] }, 'box/placeholder/F3 is not an edge of placeholder: give edges of it, box/placeholder/E<n>.'],
    [{ edges: ['box/lid/E3'] }, 'box/lid/E3 is not an edge of placeholder: give edges of it, box/placeholder/E<n>.'],
    [{ edges: ['box/placeholder/E12'] }, 'box/placeholder has 12 edges, E0 to E11: there is no E12.'],
    [{ radius: 0 }, 'radius is the radius of the fillet (or the length of the chamfer), a number of mm above 0.'],
    [{ kind: 'round' }, 'kind is fillet (the default) or chamfer.']
  ])('refuses %j and asks the engine nothing', async (args, words) => {
    expect(await run(args)).toEqual({ text: words, refused: true })
    expect(one.asked.filter((a) => a.name === 'try_fillet')).toEqual([])
  })
})
