import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ofBuild } from './features'
import { partKind } from './kind'
import { measure } from './measure'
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

})

describe('a build that read, built again quietly once no engine holds it', () => {
  const reading = model('# stand-in-reads: lid', 'read_item("lid")')
  /** Box builds reading `lid #4`; then lid builds again, and the app is reopened. */
  async function built(): Promise<{ lid: { number: number; out: string }; number: number }> {
    const lid = one.otherBuild('lid', 4)
    const { number } = await one.build(reading, { reads: { lid } })
    one.otherBuild('lid', 5)
    await one.reopen()
    return { lid, number }
  }
  /** Something asked of build `number` of box, as features, exports and dimensions ask. */
  const askedOf = (number: number): Promise<unknown> =>
    ofBuild(one.host, one.ctx.engines, one.item, { project: one.project, build: { number, out: one.outOf(number) }, signal: new AbortController().signal }, (engine) =>
      engine.query('describe', { ref: 'assembly:placeholder' }, { dir: one.item.dir })
    )
  const measured = () => measure(one.host, one.ctx.engines, one.project, { kind: 'volume', a: 'box/placeholder' })
  const GONE = 'box #1 read lid #4, which is no longer kept: build box again'

  it('is handed what it read where nothing has changed since', async () => {
    const lid = one.otherBuild('lid', 4)
    const { number } = await one.build(reading, { reads: { lid } })
    await one.reopen()
    await expect(askedOf(number)).resolves.toMatchObject({ kind: 'part' })
    expect(one.sentReads()).toEqual([{ lid: join(lid.out, 'solids') }])
  })

  it('is handed the solids of the very builds its record names, not those of a newer one', async () => {
    const { lid, number } = await built()
    await expect(askedOf(number)).resolves.toMatchObject({ kind: 'part' })
    expect(one.sentReads()).toEqual([{ lid: join(lid.out, 'solids') }])
  })

  it('is refused in words where one of them is no longer kept, and builds nothing', async () => {
    const { lid, number } = await built()
    rmSync(lid.out, { recursive: true })
    await expect(askedOf(number)).rejects.toThrow(GONE)
    expect(one.sentReads()).toEqual([])
  })

  it('is refused in the same words where the item it read has left the project', async () => {
    const { number } = await built()
    one.items.splice(one.items.findIndex(({ id }) => id === 'lid'), 1)
    await expect(askedOf(number)).rejects.toThrow(GONE)
  })

  it('lets any other error of the app’s say itself', async () => {
    const { number } = await built()
    one.host.builds.out = () => {
      throw new Error('the project is not open')
    }
    await expect(askedOf(number)).rejects.toThrow('the project is not open')
  })

  /** The app prunes the folder after it was looked up and before the engine reads it. */
  function pruneAsItBuilds(out: string): void {
    const quietly = one.ctx.engines.quietly.bind(one.ctx.engines)
    one.ctx.engines.quietly = (...args) => (rmSync(out, { recursive: true }), quietly(...args))
  }

  it('says the same where a folder it reads goes while it is being built', async () => {
    const { lid, number } = await built()
    pruneAsItBuilds(lid.out)
    await expect(askedOf(number)).rejects.toThrow(GONE)
  })

  it('says the same of a measurement whose folder goes while it is being built', async () => {
    const { lid } = await built()
    pruneAsItBuilds(lid.out)
    await expect(measured()).resolves.toEqual({ text: GONE, refused: true })
  })

  it('keeps the engine’s words where the folders it reads are still there', async () => {
    const { lid, number } = await built()
    rmSync(join(lid.out, 'solids'), { recursive: true })
    await expect(askedOf(number)).rejects.toThrow('box could not be built to read it: Python error in the model: lid has no solids to read yet')
  })

  it('measures on the builds its record names', async () => {
    const { lid } = await built()
    await expect(measured()).resolves.toMatchObject({ text: expect.stringContaining('volume 8000 mm³') })
    expect(one.sentReads()).toEqual([{ lid: join(lid.out, 'solids') }])
  })

  it('refuses a measurement in the same words where one is no longer kept', async () => {
    const { lid } = await built()
    rmSync(lid.out, { recursive: true })
    await expect(measured()).resolves.toEqual({ text: GONE, refused: true })
    expect(one.sentReads()).toEqual([])
  })
})
