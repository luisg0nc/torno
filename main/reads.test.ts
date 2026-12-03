import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { partKind } from './kind'
import { readIds } from './reads'
import { type Rig, rig } from './testHost'

let one: Rig
beforeEach(() => {
  one = rig()
})
afterEach(() => one.close())

const model = (...lines: string[]): string => `# stand-in: fine\n${lines.join('\n')}`
const solidsAsked = () => one.asked.filter(({ name }) => name === 'solids').map(({ args }) => args)
const readsOf = () => partKind(one.ctx).reads!(one.item, { project: one.project, signal: new AbortController().signal })

describe('what a part reads', () => {
  it('is the ids written as strings in read_item calls of its sources', () => {
    expect(readIds('from torno_items import read_item\nlid = read_item("lid")["lid"]\nkey = read_item(\'key\')')).toEqual(['lid', 'key'])
  })

  it('names each once, in the order it first reads them, and takes the call through the module too', () => {
    expect(readIds('torno_items.read_item("a")\nread_item("b")\nread_item( "a" )')).toEqual(['a', 'b'])
  })

  it('takes no other function that ends in read_item, and none that is not a literal', () => {
    expect(readIds('my_read_item("x")\nread_item(name)\nread_item(f"a{n}")\nread_item()')).toEqual([])
  })

  it('is asked of the part kind, of every Python file of its folder', async () => {
    one.file('box.py', model('from torno_items import read_item', 'read_item("lid")'))
    mkdirSync(join(one.item.dir, 'parts'))
    one.file('parts/clip.py', 'read_item("clip")')
    expect(await readsOf()).toEqual({ items: ['lid', 'clip'] })
  })

  it('is nothing for a part that reads nothing, and no placing with another', async () => {
    one.file('box.py', model('size = 3'))
    expect(await readsOf()).toEqual({ items: [] })
  })
})

describe('a build that reads', () => {
  const lid = { lid: { number: 4, out: '/builds/lid/4' } }

  it('hands the engine the folder of the solids of each item it reads, from that item’s build', async () => {
    const { answer } = await one.build(model('read_item("lid")'), { reads: lid })
    expect(answer.ok).toBe(true)
    expect(one.sentReads()).toEqual([{ lid: '/builds/lid/4/solids' }])
  })

  it('hands none for a part that reads nothing', async () => {
    await one.build('fine')
    expect(one.sentReads()).toEqual([{}])
  })

  it('writes the solids of the layout it draws into its own folder, for a part that reads it', async () => {
    const { number } = await one.build('fine')
    expect(solidsAsked()).toEqual([{ layout: 'assembly', dir: join(one.outOf(number), 'solids') }])
    expect(existsSync(join(one.outOf(number), 'solids', 'index.json'))).toBe(true)
  })

  it('says in a warning, and fails nothing, where the solids cannot be written', async () => {
    const { answer } = await one.build('# stand-in: fine\n# stand-in-nosolids')
    expect(answer.ok).toBe(true)
    expect(answer.problems).toContainEqual(expect.objectContaining({ severity: 'warning', message: 'The solids of box could not be written, so a part that reads it cannot: the solids could not be written' }))
  })

  it('writes none for a part that builds to nothing', async () => {
    await one.build('empty')
    expect(solidsAsked()).toEqual([])
  })

  it('hands a trial or a quiet build of the item the same folders, until the next build says otherwise', async () => {
    await one.build(model('read_item("lid")'), { reads: lid })
    const none = new AbortController().signal
    await one.ctx.engines.trial(one.item.dir, 'box.py', {}, none)
    await one.ctx.engines.quietly(one.item.dir, 'box.py', none)
    const same = { lid: '/builds/lid/4/solids' }
    expect(one.sentReads()).toEqual([same, same, same])
    await one.build('fine')
    await one.ctx.engines.quietly(one.item.dir, 'box.py', none)
    expect(one.sentReads().slice(3)).toEqual([{}, {}])
  })
})
