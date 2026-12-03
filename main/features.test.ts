import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildRecord, Feature, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Engines } from './engines'
import { Kernel } from './kernel'
import { partKind } from './kind'
import { testEngine } from './testEngine'

const TOOLKIT = join(__dirname, '..')
const FAKE = join(TOOLKIT, 'test/fake-kernel.mjs')

let root: string
let project: ProjectRef
let item: ItemInfo
/** The item's records, newest first. */
let records: BuildRecord[]
let engines: Engines
/** Every build and query asked of an engine. */
let asked: Array<{ op: 'build' | 'query'; name?: string; args?: unknown }>
let holds: number

const startEngine = (): Kernel => {
  const kernel = new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
  const build = kernel.build.bind(kernel)
  const query = kernel.query.bind(kernel)
  kernel.build = (...args) => (asked.push({ op: 'build' }), build(...args))
  kernel.query = (name, args, opts) => (asked.push({ op: 'query', name, args }), query(name, args, opts))
  return kernel
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-torno-features-'))
  project = { id: 'p1', dir: root, name: 'lamp' }
  item = { id: 'box', toolkit: 'torno', kind: 'part', dir: join(root, 'box') }
  mkdirSync(item.dir)
  records = []
  asked = []
  holds = 0
  engines = new Engines(startEngine)
})
afterEach(async () => {
  await engines.dispose()
  rmSync(root, { recursive: true, force: true })
})

const hashes = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync(item.dir).map((name) => [name, createHash('sha256').update(readFileSync(join(item.dir, name))).digest('hex')])
  )
const outOf = (number: number): string => join(root, '.molda', 'torno', 'builds', 'box', String(number))

const host = {
  toolkit: { id: 'torno', dir: TOOLKIT, version: '0.1.0' },
  // Where the values the person tries are kept: none here.
  storage: {
    dir: async (_project: ProjectRef, ...inside: string[]) => {
      const made = join(root, '.molda', 'torno', ...inside)
      mkdirSync(made, { recursive: true })
      return made
    }
  },
  builds: {
    out: (_project: ProjectRef, _item: string, number: number) => (existsSync(outOf(number)) ? outOf(number) : null),
    latest: (_project: ProjectRef, _item: string, most = 1) => records.slice(0, most),
    current: async (_project: ProjectRef, _item: string, record: BuildRecord) => {
      const now = hashes()
      const paths = Object.keys(now)
      return paths.length === Object.keys(record.sources).length && paths.every((path) => record.sources[path] === now[path])
    },
    hold: async <T>(_project: ProjectRef, _item: string, fn: (signal: AbortSignal) => Promise<T>) => (holds++, fn(new AbortController().signal))
  }
} as unknown as MainHost

const write = (word: string): void => writeFileSync(join(item.dir, 'box.py'), `# stand-in: ${word}\n`)

/** Builds the model as the host does, and records the answer as its next build. */
async function build(word = 'fine'): Promise<number> {
  write(word)
  const number = (records[0]?.number ?? 0) + 1
  const out = outOf(number)
  mkdirSync(out, { recursive: true })
  const sources = hashes()
  const answer = await partKind({ host, engines, lines: [] }).build!(item, { project, number, signal: new AbortController().signal, out, sources, shared: {}, skipped: [], reads: {}, progress: () => {} })
  records.unshift({
    item: 'box', number, status: answer.ok ? 'ok' : 'failed', startedAt: '', endedAt: '', verdict: answer.verdict,
    problems: [], sources, kept: true, counts: { error: 0, warning: 0, info: 0 }, scene: answer.scene
  })
  return number
}

/** As after the app was reopened: the records and files are there, and no engine holds a build. */
async function reopen(): Promise<void> {
  await engines.dispose()
  engines = new Engines(startEngine)
  asked = []
}

const features = (ref: string, number = records[0]?.number ?? 1, signal = new AbortController().signal): Promise<Feature[] | null> =>
  partKind({ host, engines, lines: [] }).features!(ref, item, { project, build: { number, out: outOf(number) }, signal })

const PART = 'box/placeholder'
const F = (i: number): string => `${PART}/F${i}`
const TOP: Feature[] = [
  { type: 'point', at: [0, 0, 10] },
  { type: 'axis', at: [0, 0, 10], direction: [0, 0, 1] },
  { type: 'outline', points: [[-10, -10, 10], [10, -10, 10], [10, 10, 10], [-10, 10, 10]], normal: [0, 0, 1] }
]

describe('the features of a ref of a part', () => {
  it("gives a part the box of the engine's describe", async () => {
    await build()
    await expect(features(PART)).resolves.toEqual([{ type: 'box', min: [-10, -10, -10], max: [10, 10, 10] }])
    expect(asked.at(-1)).toEqual({ op: 'query', name: 'describe', args: { ref: 'assembly:placeholder' } })
  })

  it('gives a flat face its centre, its normal as an axis through it, and its outline', async () => {
    await build()
    await expect(features(F(5))).resolves.toEqual(TOP)
    expect(asked.slice(-2).map((one) => [one.name, one.args])).toEqual([
      ['describe', { ref: 'assembly:placeholder/F5' }],
      ['outline', { ref: 'assembly:placeholder/F5' }]
    ])
  })

  it('gives a cylinder its centre and the axis it turns about, and no outline', async () => {
    await build('round')
    asked = []
    await expect(features(F(4))).resolves.toEqual([
      { type: 'point', at: [10, 0, 0] },
      { type: 'axis', at: [0, 0, 0], direction: [0, 0, 1] }
    ])
    expect(asked.map((one) => one.name)).toEqual(['describe'])
  })

  it('gives a tag the features of the face it names, asking the engine by that face', async () => {
    await build('fine\n# stand-in-tags')
    await expect(features(`${PART}/@top`)).resolves.toEqual(TOP)
    expect(asked.slice(-2).map((one) => [one.name, one.args])).toEqual([
      ['describe', { ref: 'assembly:placeholder/F5' }],
      ['outline', { ref: 'assembly:placeholder/F5' }]
    ])
    await expect(features(`${PART}/@rim`)).resolves.toEqual([])
  })

  it('gives a tag the face of the build it is handed, after a build that numbered the faces otherwise', async () => {
    const first = await build('fine\n# stand-in-tags')
    await build('fine\n# stand-in-tags\n# stand-in-faces: [0,1,2,3,5]')
    asked = []
    // (The stand-in answers by the cube's face of that number, so only the ref asked is held here.)
    await expect(features(`${PART}/@top`, 2)).resolves.toHaveLength(3)
    expect(asked.at(-1)).toEqual({ op: 'query', name: 'outline', args: { ref: 'assembly:placeholder/F4' } })
    await expect(features(`${PART}/@top`, first)).rejects.toThrow('box changed since its build #1')
  })

  it('has none for a tag the build lacks, and refuses one that names several faces, in words', async () => {
    await build('fine\n# stand-in-tags')
    asked = []
    await expect(features(`${PART}/@nope`)).resolves.toBeNull()
    await expect(features('box/lid/@top')).resolves.toBeNull()
    await expect(features(`${PART}/@ends`)).rejects.toThrow('placeholder/@ends names 2 faces and edges (F0, F1): name one of them')
    expect(asked).toEqual([])
  })

  it('has none for an edge, nor for the whole item, and asks the engine nothing', async () => {
    await build()
    await reopen()
    await expect(features(`${PART}/E3`)).resolves.toEqual([])
    await expect(features('box')).resolves.toEqual([])
    expect(asked).toEqual([])
    expect(holds).toBe(0)
  })

  it.each(['box/cap', 'box/placeholder/F6', 'box/placeholder/E12', 'box/placeholder/V0', 'box/constructor', 'lid/placeholder', 'boxes'])(
    'does not know %s',
    async (ref) => {
      await build()
      asked = []
      await expect(features(ref)).resolves.toBeNull()
      expect(asked).toEqual([])
    }
  )

  it('reads the build it is handed, from its folder, and no newer one beside it', async () => {
    const first = await build('fine')
    await build('drilled')
    // The newer build has a seventh face; the one handed does not.
    await expect(features(`${PART}/E14`, first)).resolves.toBeNull()
    await expect(features(`${PART}/E14`, 2)).resolves.toEqual([])
  })

  it('never answers from the build the engine holds when another is asked of: its sources have changed', async () => {
    const first = await build('fine')
    await build('drilled')
    asked = []
    await expect(features(F(5), first)).rejects.toThrow('box changed since its build #1')
    expect(asked).toEqual([])
  })

  it('builds it again quietly in a hold when no engine holds it, once for all that is asked of it', async () => {
    await build()
    await reopen()
    await expect(features(F(5))).resolves.toEqual(TOP)
    await expect(features(PART)).resolves.toHaveLength(1)
    expect(asked.filter((one) => one.op === 'build')).toHaveLength(1)
    expect(holds).toBe(1)
  })

  it('refuses in words, and builds nothing, when the sources are no longer those of the build', async () => {
    await build()
    await reopen()
    write('rough')
    await expect(features(F(5))).rejects.toThrow('box changed since its build #1')
    expect(asked).toEqual([])
    expect(holds).toBe(0)
  })

  it('refuses in words when the quiet build fails', async () => {
    await build()
    write('bad')
    records[0].sources = hashes()
    await reopen()
    await expect(features(F(5))).rejects.toThrow("box could not be built to read it: Python error in the model: NameError: name 'WAL' is not defined")
  })

  it("refuses in words when the folder handed says nothing of the build's parts", async () => {
    await build()
    rmSync(join(outOf(1), 'facts.json'))
    await expect(features(F(5))).rejects.toThrow("what is known of box's build #1 cannot be read")
  })

  it('refuses a part torno moved for display, whose place is not the model’s', async () => {
    await build('moved')
    await expect(features('box/lid')).rejects.toThrow('torno moved lid for display')
    await expect(features(PART)).resolves.toHaveLength(1)
  })

  it('stops waiting when its signal aborts, and the quiet build goes on for the next asking', async () => {
    await build('long')
    await reopen()
    const stop = new AbortController()
    const waiting = features(F(5), 1, stop.signal)
    setTimeout(() => stop.abort(), 100)
    const from = Date.now()
    await expect(waiting).rejects.toThrow('was not read in time')
    expect(Date.now() - from).toBeLessThan(2000)
    await expect.poll(() => engines.of(item.dir, 1) !== undefined, { timeout: 6000 }).toBe(true)
  })
})
