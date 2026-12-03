// What torno's skills have to tell the agent. A skill is all the agent knows of these rules, so each is held here by the
// words that carry it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

/** A skill's text with its lines joined, so that a sentence is found however it is wrapped. */
const skill = (name: string): string => readFileSync(join(__dirname, '../skill', name, 'SKILL.md'), 'utf8').replace(/\s+/g, ' ')

describe('colour', () => {
  test('is given for the pieces, is set only to say something, is never near the selection’s yellow, and goes into the files', () => {
    const said = skill('torno-model')
    expect(said).not.toContain('drawn grey')
    for (const words of [
      'Pieces are coloured for you',
      'Set a colour only to say something, such as that a piece is bought, that it already exists, or what it is made of',
      'Never use a yellow, gold or amber near MOLDA’s accent',
      '`shape.color = Color("#3d7ea6")`',
      '`Compound(children=[a, b])` keeps each solid’s colour',
      'STEP and 3MF'
    ]) {
      expect(said).toContain(words)
    }
  })
})

describe('what already exists and is not being made', () => {
  test('is an item of its own, and a part item holds only what is made and what goes into it', () => {
    const said = skill('torno-model')
    expect(said).toContain('What already exists and is not being made, such as a rig, a bought thing or a room, is an item of its own')
    expect(said).toContain('A part item holds only what is made, plus the bought parts that go into it')
    expect(said).not.toContain('What a printed part is made around')
  })

  test('is cleared by the host’s link checks between the two items, and by torno_scan_clash where it is a mesh', () => {
    const said = skill('torno-model')
    for (const words of ['mcp__molda__link_add', 'mcp__molda__entry_add', '`clearance`', '`fits-inside`', 'not with an `assert`', 'mcp__molda__torno_scan_clash']) expect(said).toContain(words)
  })

  test('is not copied off the shelf into a part unless it goes into that part', () => {
    expect(skill('torno-shelf')).toContain('Call `mcp__molda__shelf_use` into a part only for what goes into that part')
  })
})

// The shelf's tools have a card of MOLDA's own: a question before it would be a second one, and an entry of the brief.
describe('a write of the shelf', () => {
  test('is said in the chat and called, with no question first: the card is the person’s yes', () => {
    const said = skill('torno-shelf')
    expect(said).not.toContain('AskUserQuestion')
    for (const words of ['Say in the chat what you are about to put', 'don’t ask first', 'MOLDA’s card', 'over an entry that is there', 'in every mode']) expect(said.replace(/'/g, '’')).toContain(words)
  })
})

describe('when a second item is right', () => {
  test('pieces designed together are one item, and what stands alone is another', () => {
    const said = skill('torno-model')
    expect(said).toContain('Pieces designed together, which share `Params` and are checked against each other, are one item')
    expect(said).toContain('A thing that could be made, printed, replaced or reused on its own is an item of its own, and so is whatever already exists')
  })

  test('the answer at the end of a modelling turn names the pieces of each item, since the Map shows one card', () => {
    expect(skill('torno-model')).toContain('End a turn in which you modelled by naming the pieces of each item you made or changed, since the Map shows one card for an item')
  })
})

describe('As printed, in the skills', () => {
  test('is told with how the person picks it, how look takes it by name, and what makes a part have one', () => {
    const said = skill('torno-view')
    for (const words of ['As printed', 'the Layout tool', '`mcp__molda__look`', '`alternate: "printables"`', '`printables(p)`', '`print.down`', 'no refs']) expect(said).toContain(words)
  })

  test('has its bed from making.json or from Params, with a size that is asked for and never invented', () => {
    const said = skill('torno-making')
    expect(said).toContain('| `bed` | `[x, y]` or `[x, y, z]` in mm')
    for (const words of ['`bed_x` and `bed_y`', 'Never invent a bed’s size']) expect(said).toContain(words)
  })

  test('is pointed to from the model’s skill', () => {
    expect(skill('torno-model')).toContain('`alternate: "printables"`')
  })
})

describe('a mesh that is in the way', () => {
  test.each(['torno-model', 'torno-scans'])('%s says never to move it out of sight, and what to tell the person', (name) => {
    expect(skill(name)).toContain('Never move a mesh out of sight to hide it')
    expect(skill(name)).toContain('tell the person it is in the Assembly, and that they can switch it off there')
  })
})

describe('a standard part', () => {
  test('is searched for in the library before it is modelled by hand, and described before it is used', () => {
    const said = skill('torno-model')
    for (const words of [
      "search torno's library of standard parts",
      '`mcp__molda__library` with `toolkit` `torno`, `library` `warehouse` and a `query` such as `M5 screw`',
      'Call it again with `entry` set to an id from the answer',
      '`from bd_warehouse.fastener import SocketHeadCapScrew`',
      'Put it in `references(p)` where it is bought and goes into the part',
      'the person keeps a better part on the shelf (skill `torno-shelf`)'
    ]) {
      expect(said).toContain(words)
    }
  })

  test('is no part of build123d, which its skill says, and the skill does not say the engine lacks it', () => {
    const said = skill('build123d')
    expect(said).not.toContain('neither is `bd_warehouse`')
    expect(said).toContain('`bd_warehouse`, the standard screws, bearings and flanges, is in it but is no part of `build123d`')
  })
})
