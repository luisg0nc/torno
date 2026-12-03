import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolReply } from '@molda/sdk'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { dimensionsRig, type DimensionsRig } from '../dimensionsRig'

let one: DimensionsRig
beforeEach(async () => {
  one = dimensionsRig()
  await one.build()
  one.register()
})
afterEach(() => one.close())

const show = async (args: object): Promise<ToolReply> => one.tools[0].run(args as never, { project: one.project, signal: new AbortController().signal })
const across = { item: 'box', measure: 'distance', a: 'box/placeholder/F0', b: 'box/placeholder/F1' }

test('is the tool dimension_show, which says it keeps no requirement', () => {
  expect(one.tools.map((tool) => tool.name)).toEqual(['dimension_show'])
  expect(Object.keys(one.tools[0].input)).toEqual(['item', 'measure', 'a', 'b'])
  expect(one.tools[0].description).toContain('entry_add')
})

test('measures the newest good build, keeps the size shown, and adds nothing to the brief', async () => {
  await expect(show(across)).resolves.toEqual({
    text: 'Shown on box as s1: 20 mm, on #1. It is drawn on the part and is not a requirement: the brief holds nothing of it.'
  })
  expect(JSON.parse(readFileSync(join(one.root, '.molda', 'torno', 'dimensions', 'box.json'), 'utf8'))).toEqual({
    format: 1, shown: [{ id: 's1', measure: 'distance', a: across.a, b: across.b, of: 1 }]
  })
  expect(one.added).toEqual([])
})

test.each([
  [{ ...across, b: undefined }, 'distance is between two ends: it needs b'],
  [{ ...across, a: 'box/placeholder/F9' }, 'box has no face box/placeholder/F9 in #1'],
  [{ ...across, item: 'lid' }, 'lid is not a torno part']
])('refuses in words, and keeps nothing', async (args, text) => {
  await expect(show(args)).resolves.toEqual({ text, refused: true })
})
