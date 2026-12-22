import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildRecord, BuildState, ItemInfo, MainHost, ProjectRef, ToolReply } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Engines } from './engines'
import { Kernel } from './kernel'
import { testEngine } from './testEngine'
import { partKind } from './kind'
import { MEASURE_MS, type MeasureInput, measure, measureTool } from './measure'

const TOOLKIT = join(__dirname, '..')
const FAKE = join(TOOLKIT, 'test/fake-kernel.mjs')

let root: string
let project: ProjectRef
let item: ItemInfo
/** Each item's records, newest first, as the host would answer them. */
let records: Record<string, BuildRecord[]>
let engines: Engines
/** Every engine started, and every build and query each was asked for. */
let asked: Array<{ op: 'build' | 'query'; name?: string; args?: any }>
/** The items the host says the project has. */
let listed: ItemInfo[]
/** What the host says is on its way for box, whatever its records say; null for nothing. */
let coming: 'pending' | 'building' | null
/** The last turn of each item's queue, as the host keeps one: its builds and the holds of them, one at a time. */
let turns: Map<string, Promise<unknown>>
/** How many holds have the turn now, and how many were ever asked for. */
let holding: number
let holds: number
/** Which look at the sources, counted from the next, never ends; 0 for none. */
let stall: number

/** Runs `fn` when what the item's queue holds before it has ended. */
function inTurn<T>(itemId: string, fn: () => Promise<T>): Promise<T> {
  const done = (turns.get(itemId) ?? Promise.resolve()).then(fn)
  turns.set(itemId, done.catch(() => {}))
  return done
}

const startEngine = (): Kernel => {
  const kernel = new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
  const build = kernel.build.bind(kernel)
  const query = kernel.query.bind(kernel)
  kernel.build = (...args) => (asked.push({ op: 'build' }), build(...args))
  kernel.query = (name, args, opts) => (asked.push({ op: 'query', name, args }), query(name, args, opts))
  return kernel
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-torno-measure-'))
  project = { id: 'p1', dir: root, name: 'lamp' }
  item = { id: 'box', toolkit: 'torno', kind: 'part', dir: join(root, 'box') }
  mkdirSync(item.dir)
  listed = [
    item,
    { id: 'lid', toolkit: 'torno', kind: 'part', dir: join(root, 'lid') },
    { id: 'todo', toolkit: 'example', kind: 'note', dir: join(root, 'todo') }
  ]
  coming = null
  turns = new Map()
  holding = 0
  holds = 0
  stall = 0
  records = { box: [], lid: [], todo: [] }
  asked = []
  engines = new Engines(startEngine)
})
afterEach(async () => {
  vi.useRealTimers()
  await engines.dispose()
  rmSync(root, { recursive: true, force: true })
})

/** The folders the host gives box's builds. */
const outs = (): string => join(root, '.molda', 'torno', 'builds', 'box')
/** One of them, made empty as the host makes it. */
function outOf(number: number): string {
  const out = join(outs(), String(number))
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  return out
}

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
  items:{ get: (_project: ProjectRef, id: string) => listed.find((one) => one.id === id) ?? null },
  builds: {
    out: (_project: ProjectRef, itemId: string, number: number) => {
      const out = join(root, '.molda', 'torno', 'builds', itemId, String(number))
      return existsSync(out) ? out : null
    },
    latest: (_project: ProjectRef, itemId: string, most = 1) => {
      if (!records[itemId]) throw new Error(`The project lamp has no item "${itemId}".`)
      return records[itemId].slice(0, most)
    },
    state: (_project: ProjectRef, itemId: string): BuildState => {
      const last = records[itemId][0]
      if (coming) return { item: itemId, status: coming, number: (last?.number ?? 0) + 1, stale: Boolean(last) }
      return { item: itemId, status: last?.status ?? 'idle', number: last?.number ?? null, stale: false }
    },
    current: async (_project: ProjectRef, _itemId: string, record: BuildRecord) => {
      if (stall > 0 && --stall === 0) return new Promise<boolean>(() => {})
      const now = await hashes()
      const paths = Object.keys(now)
      return paths.length === Object.keys(record.sources).length && paths.every((path) => record.sources[path] === now[path])
    },
    hold: <T>(_project: ProjectRef, itemId: string, fn: (signal: AbortSignal) => Promise<T>) => {
      holds++
      return inTurn(itemId, async () => {
        holding++
        try {
          return await fn(new AbortController().signal)
        } finally {
          holding--
        }
      })
    }
  }
} as unknown as MainHost

const write = (word: string): void => writeFileSync(join(item.dir, 'box.py'), `# stand-in: ${word}\n`)

/** What the host would record as the sources of box now: every file the tests write. */
const hashes = async (): Promise<Record<string, string>> => {
  const { createHash } = await import('node:crypto')
  return Object.fromEntries(
    readdirSync(item.dir)
      .filter((name) => name.endsWith('.py'))
      .map((name) => [name, createHash('sha256').update(readFileSync(join(item.dir, name))).digest('hex')])
  )
}

/** What the host hands a build of box beside the rest: its sources as they stand. */
const given = async () => ({ sources: await hashes(), shared: {}, skipped: [] })

/** Builds box through its kind, and records the answer as the host does. */
async function build(word = 'fine'): Promise<void> {
  write(word)
  await inTurn('box', rebuild)
}

/** Builds box as it is, with no turn of its own. */
async function rebuild(): Promise<void> {
  const sources = await hashes()
  const number = (records.box[0]?.number ?? 0) + 1
  const answer = await partKind({ host, engines, lines: [] }).build!(item, { project, number, signal: new AbortController().signal, out: outOf(number), sources, shared: {}, skipped: [], reads: {}, progress: () => {} })
  records.box.unshift({
    item: 'box', number, status: answer.ok ? 'ok' : 'failed', startedAt: '', endedAt: '',
    verdict: answer.verdict, problems: answer.problems ?? [], sources, kept: true, counts: { error: 0, warning: 0, info: 0 }, ...(answer.scene === undefined ? {} : { scene: answer.scene }),
    ...(answer.data === undefined ? {} : { data: JSON.parse(JSON.stringify(answer.data)) as unknown })
  })
}

/** As after the app was reopened, or the engine was ended: the records and files are there, and no engine holds a build. */
async function reopen(): Promise<void> {
  await engines.dispose()
  engines = new Engines(startEngine)
  asked = []
}

const run = (input: MeasureInput, limitMs?: number): Promise<ToolReply> => measure(host, engines, project, input, limitMs)
const said = (text: string): ToolReply => ({ text })
const refused = (text: string): ToolReply => ({ text, refused: true })

const PART = 'box/placeholder'
const F = (i: number): string => `${PART}/F${i}`

describe('the tool', () => {
  it('is torno_measure, whose input takes a ref or a point for each end and no other thing', () => {
    const tool = measureTool(host, engines)
    expect(tool.name).toBe('measure')
    const input = z.strictObject(tool.input)
    expect(input.safeParse({ kind: 'distance', a: F(0), b: { point: [1, 2, 3] } }).success).toBe(true)
    expect(input.safeParse({ kind: 'mass', a: PART, density: 2.7 }).success).toBe(true)
    expect(input.safeParse({ kind: 'thickness', a: { ref: F(0), point: [1, 2, 3] } }).success).toBe(true)
    for (const bad of [
      { kind: 'weight', a: PART },
      { kind: 'bbox' },
      { kind: 'distance', a: F(0), b: { point: [1, 2] } },
      { kind: 'distance', a: F(0), b: { point: [1, 2, 'x'] } },
      { kind: 'thickness', a: { ref: F(1), point: [1, 2] } },
      { kind: 'thickness', a: { ref: F(1), point: [0, 0, 1e12] } },
      { kind: 'thickness', a: { ref: F(1), point: [1, 2, 3], layout: 'print' } },
      { kind: 'thickness', a: { ref: F(1) } },
      { kind: 'mass', a: PART, density: 0 },
      // Further than the engine takes a coordinate.
      { kind: 'distance', a: F(0), b: { point: [0, 0, 1e12] } },
      { kind: 'bbox', a: PART, layout: 'print' }
    ]) {
      expect(input.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
  })

  it('runs against the project it is called in', async () => {
    await build()
    await expect(measureTool(host, engines).run({ kind: 'volume', a: PART }, { project, signal: new AbortController().signal })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
  })
})

describe('each kind, said in one line', () => {
  it.each<[MeasureInput, string]>([
    [{ kind: 'distance', a: F(0), b: F(1) }, `20 mm between planes, ${F(0)} to ${F(1)}`],
    [{ kind: 'distance', a: { point: [0, 0, 12.5] }, b: F(5) }, `20 mm between planes, (0, 0, 12.5) to ${F(5)}`],
    [{ kind: 'angle', a: F(0), b: F(2) }, `90° between the outward normals, ${F(0)} to ${F(2)}`],
    [{ kind: 'radius', a: `${PART}/E0` }, `R 1 mm (of the surface), ${PART}/E0`],
    [{ kind: 'diameter', a: `${PART}/E0` }, `⌀ 2 mm (of the surface), ${PART}/E0`],
    [{ kind: 'bbox', a: PART }, `bbox 20 × 20 × 20 mm, from (-10, -10, -10) to (10, 10, 10), axis-aligned box, ${PART}`],
    [{ kind: 'volume', a: PART }, `volume 8000 mm³ of the solid, ${PART}`],
    [{ kind: 'area', a: PART }, `area 2400 mm² surface of the part, ${PART}`],
    [{ kind: 'mass', a: PART }, `mass 9.92 g, PLA 1.24 g/cm³ (default), ${PART} (volume 8000 mm³)`],
    [{ kind: 'mass', a: PART, density: 2.7 }, `mass 21.6 g, at 2.7 g/cm³, ${PART} (volume 8000 mm³)`]
  ])('%o', async (input, line) => {
    await build()
    await expect(run(input)).resolves.toEqual(said(line))
  })

  it('takes item, and the ends as names in it, as the other tools do; whole refs still work', async () => {
    await build()
    const line = said(`volume 8000 mm³ of the solid, ${PART}`)
    const [, part] = PART.split('/')
    await expect(run({ item: 'box', kind: 'volume', a: part })).resolves.toEqual(line)
    await expect(run({ item: 'box', kind: 'volume', a: PART })).resolves.toEqual(line)
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(line)
    await expect(run({ item: 'box', kind: 'area', a: `${part}/F5` })).resolves.toMatchObject({ text: expect.stringContaining(`${PART}/F5`) })
    await expect(run({ item: 'box', kind: 'distance', a: { point: [0, 0, 12.5] }, b: `${part}/F5` })).resolves.toMatchObject({ text: expect.stringContaining('20 mm between planes') })
  })

  it("asks the engine by the layout the build draws, with each end's ref or point", async () => {
    await build()
    await run({ kind: 'distance', a: { point: [1, 2, 3] }, b: F(5) })
    expect(asked.at(-1)).toEqual({
      op: 'query',
      name: 'measure',
      args: { kind: 'distance', a: { layout: 'assembly', point: [1, 2, 3] }, b: { ref: 'assembly:placeholder/F5' } }
    })
  })

  it('measures a tag as the face it names, saying the ref the agent gave and asking the engine by the face', async () => {
    await build('fine\n# stand-in-tags')
    await expect(run({ kind: 'thickness', a: `${PART}/@top` })).resolves.toEqual(said(`20 mm wall, along the normal, ${PART}/@top at (0, 0, 10)`))
    expect(asked.at(-1)?.args).toEqual({ kind: 'thickness', a: { ref: 'assembly:placeholder/F5', point: [0, 0, 10] } })
    await run({ kind: 'distance', a: `${PART}/@top`, b: `${PART}/@rim` })
    expect(asked.at(-1)?.args).toEqual({ kind: 'distance', a: { ref: 'assembly:placeholder/F5' }, b: { ref: 'assembly:placeholder/E3' } })
  })

  it('refuses a tag the build lacks, or one that names several faces, in the words of the tag', async () => {
    await build('fine\n# stand-in-tags')
    asked = []
    await expect(run({ kind: 'area', a: `${PART}/@nope` })).resolves.toEqual({ refused: true, text: 'placeholder has no tag @nope in this build; its tags are @top, @ends, @rim' })
    await expect(run({ kind: 'area', a: `${PART}/@ends` })).resolves.toEqual({ refused: true, text: 'placeholder/@ends names 2 faces and edges (F0, F1): name one of them' })
    expect(asked.filter((one) => one.name === 'measure')).toEqual([])
  })

  it('measures a wall at the centre of its face', async () => {
    await build()
    await expect(run({ kind: 'thickness', a: F(5) })).resolves.toEqual(said(`20 mm wall, along the normal, ${F(5)} at (0, 0, 10)`))
    expect(asked.at(-1)?.args).toEqual({ kind: 'thickness', a: { ref: 'assembly:placeholder/F5', point: [0, 0, 10] } })
  })

  it("leaves a wall of what is no face to the engine's words", async () => {
    await build()
    await expect(run({ kind: 'thickness', a: PART })).resolves.toEqual(refused('thickness needs a.ref, a face, and a.point, a point on it'))
  })

  it('measures a wall at the point given with its face', async () => {
    await build()
    asked = []
    await expect(run({ kind: 'thickness', a: { ref: F(5), point: [7, 0, 10] } })).resolves.toEqual(said(`20 mm wall, along the normal, ${F(5)} at (7, 0, 10)`))
    // The centre is not asked for.
    expect(asked.map((one) => one.name)).toEqual(['measure'])
    expect(asked[0].args).toEqual({ kind: 'thickness', a: { ref: 'assembly:placeholder/F5', point: [7, 0, 10] } })
  })

  it('asks for a point of a wall whose face has nothing at its centre, and measures there', async () => {
    await build('holed')
    await expect(run({ kind: 'thickness', a: F(5) })).resolves.toEqual(
      refused(`the centre of ${F(5)} is not on the face (a hole or a ring is there): give a as {"ref": "${F(5)}", "point": [x, y, z]}, with a point on the face.`)
    )
    await expect(run({ kind: 'thickness', a: { ref: F(5), point: [7, 0, 10] } })).resolves.toEqual(said(`20 mm wall, along the normal, ${F(5)} at (7, 0, 10)`))
  })

  it("leaves a point that is off its face to the engine's words", async () => {
    await build('holed')
    await expect(run({ kind: 'thickness', a: { ref: F(5), point: [13, 0, 10] } })).resolves.toEqual(
      refused('the point is 3 mm from placeholder/F5: give a point on the face')
    )
  })

  it.each<MeasureInput>([
    { kind: 'area', a: { ref: F(5), point: [7, 0, 10] } },
    { kind: 'distance', a: F(0), b: { ref: F(1), point: [7, 0, 10] } },
    { kind: 'angle', a: { ref: F(0), point: [7, 0, 10] }, b: F(2) }
  ])('takes a ref with a point for a wall alone: %o', async (input) => {
    await build()
    asked = []
    await expect(run(input)).resolves.toEqual(refused('a ref with a point is for thickness alone: give each end as a ref or as a point.'))
    expect(asked).toEqual([])
  })

  it('measures a point far from the part', async () => {
    await build()
    await expect(run({ kind: 'distance', a: { point: [0, 0, 999999999] }, b: F(5) })).resolves.toMatchObject({ text: expect.stringContaining('(0, 0, 1000000000) to') })
  })

  it('says a value that is not exact is about that much', async () => {
    await build('rough')
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume ≈ 8000 mm³ of the solid, approximate, ${PART}`))
  })

  it('has no line for a reply that is no measurement', async () => {
    await build('garbled')
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(refused('the engine did not answer with a measurement'))
  })
})

describe('refused in words', () => {
  it.each(['distance', 'angle'] as const)('%s with one end', async (kind) => {
    await build()
    await expect(run({ kind, a: F(0) })).resolves.toEqual(refused(`${kind} is between two ends: give b.`))
  })

  it.each(['radius', 'diameter', 'thickness', 'bbox', 'volume', 'area', 'mass'] as const)('b with %s', async (kind) => {
    await build()
    asked = []
    await expect(run({ kind, a: F(0), b: F(1) })).resolves.toEqual(refused(`${kind} is of a alone: leave b out.`))
    expect(asked).toEqual([])
  })

  it('a ref of another toolkit’s item', async () => {
    await build()
    await expect(run({ kind: 'bbox', a: 'todo/title' })).resolves.toEqual(refused('todo is not a torno part: torno_measure measures torno’s parts alone.'))
    await expect(run({ kind: 'distance', a: F(0), b: 'todo' })).resolves.toEqual(refused('todo is not a torno part: torno_measure measures torno’s parts alone.'))
  })

  it('an item the project has not', async () => {
    await expect(run({ kind: 'bbox', a: 'cup/body' })).resolves.toEqual(refused('The project has no item "cup".'))
  })

  it.each(['M1', '#top', 'box/placeholder/V1', 'box/placeholder/F1/x', 'box/place holder', 'box/placeholder/F1234567'])('%s, which is no ref', async (ref) => {
    await build()
    await expect(run({ kind: 'bbox', a: ref })).resolves.toEqual(refused(`"${ref}" is not a ref torno measures: give a part, a face or an edge, such as box/lid, box/lid/F12 or box/lid/E3.`))
  })

  it('an item alone, naming its parts', async () => {
    await build()
    await expect(run({ kind: 'bbox', a: 'box' })).resolves.toEqual(refused('box is a whole item: name a part of it, or a face or an edge. Its parts are placeholder.'))
  })

  it('anything of a part with nothing in it yet', async () => {
    writeFileSync(join(item.dir, 'box.py'), '# nothing yet\n')
    await inTurn('box', rebuild)
    await expect(run({ kind: 'bbox', a: 'box/cap' })).resolves.toEqual(refused('box has no part yet: its model file defines none.'))
  })

  it('a part the build has not, naming its parts', async () => {
    await build()
    await expect(run({ kind: 'bbox', a: 'box/cap' })).resolves.toEqual(refused('box has no part cap; its parts are placeholder.'))
  })

  it("a face out of range, in the engine's words with the count", async () => {
    await build()
    await expect(run({ kind: 'area', a: F(6) })).resolves.toEqual(refused('placeholder has 6 faces, F0 to F5; there is no F6'))
    await expect(run({ kind: 'thickness', a: F(99) })).resolves.toEqual(refused('placeholder has 6 faces, F0 to F5; there is no F99'))
  })

  it('points alone, which say no item', async () => {
    await expect(run({ kind: 'distance', a: { point: [0, 0, 0] }, b: { point: [1, 0, 0] } })).resolves.toEqual(
      refused('a or b must be a ref: it says which item the points are in.')
    )
    await expect(run({ kind: 'bbox', a: { point: [0, 0, 0] } })).resolves.toEqual(refused('a must be a ref: it says which item is measured.'))
  })

  it('ends of two items', async () => {
    await build()
    await expect(run({ kind: 'distance', a: F(0), b: 'lid/placeholder' })).resolves.toEqual(
      refused('a is of box and b of lid: both ends of a measurement are in one item.')
    )
  })

  it('an item with no good build', async () => {
    await expect(run({ kind: 'bbox', a: PART })).resolves.toEqual(refused('box has no build to measure yet.'))
    await build('bad')
    await expect(run({ kind: 'bbox', a: PART })).resolves.toEqual(refused('box has no build to measure yet.'))
    expect(asked.filter((one) => one.op === 'query')).toEqual([])
  })

  it('a distance across parts torno moved for display, and nothing within one part', async () => {
    await build('moved')
    const words = refused("torno moved lid for display (the parts overlapped as the model placed them), so a distance to it from outside it is torno's, not the model's: measure within one part, or give the model an assembly(p) that places the parts.")
    await expect(run({ kind: 'distance', a: F(0), b: 'box/lid' })).resolves.toEqual(words)
    await expect(run({ kind: 'distance', a: { point: [0, 0, 0] }, b: 'box/lid' })).resolves.toEqual(words)
    expect((await run({ kind: 'distance', a: 'box/lid', b: 'box/lid' })).refused).not.toBe(true)
    expect((await run({ kind: 'distance', a: F(0), b: F(1) })).refused).not.toBe(true)
  })
})

describe('the 30 s', () => {
  it('is what a measurement has', () => {
    expect(MEASURE_MS).toBe(30_000)
  })

  it('ends a query the engine does not answer, in words', async () => {
    await build('deaf')
    await expect(run({ kind: 'volume', a: PART }, 100)).resolves.toEqual(
      refused('the engine did not answer within 0.1 s; the part may be too large for this measurement')
    )
  })

  it('is 30 s when nothing else is said', async () => {
    await build('deaf')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let reply: ToolReply | undefined
    void run({ kind: 'volume', a: PART }).then((one) => (reply = one))
    // `vi.waitFor` would move the faked clock on as it looks: the files and the engine are waited for without it.
    while (!asked.some((one) => one.name === 'measure')) await new Promise((next) => setImmediate(next))
    await vi.advanceTimersByTimeAsync(29_999)
    expect(reply).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(reply).toEqual(refused('the engine did not answer within 30 s; the part may be too large for this measurement'))
  })

  it.each([1, 2, 3])('holds for reading the sources too, %i. time they are read', async (which) => {
    await build()
    await reopen()
    stall = which
    await expect(run({ kind: 'volume', a: PART }, 1000)).resolves.toEqual(
      refused("box's sources could not be read within 1 s; measure again in a moment.")
    )
  })

  it("says the engine's word that it is busy with an earlier query, naming the item and not its folder", async () => {
    await build('busy')
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(refused('the build of box is still busy with a query it did not answer within 30 s; ask again when it has'))
  })
})

describe('while the item builds', () => {
  it('answers on the last good build, and says so', async () => {
    await build()
    // A build that never ends, as the host would run it.
    write('hang')
    const stop = new AbortController()
    const running = partKind({ host, engines, lines: [] }).build!(item, { project, number: 2, signal: stop.signal, out: outOf(2), ...(await given()), reads: {}, progress: () => {} })
    await vi.waitFor(() => expect(engines.building(item.dir)).toBe(true))
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}. box is building: measured on #1, its last good build.`))
    stop.abort()
    await running
  })

  it('says a newer build failed, and which one it measured', async () => {
    await build()
    await build('bad')
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}. box #2 failed: measured on #1, its last good build.`))
  })

  const WAITING = said(`volume 8000 mm³ of the solid, ${PART}. box has a change not built yet: measured on #1.`)

  it('says a change waits to be built, as the host says one is pending: a save settles', async () => {
    await build()
    // As in the moment between a save and its build: nothing builds yet, and the engine holds the one before.
    write('fine ')
    coming = 'pending'
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(WAITING)
    expect(holds).toBe(0)
  })

  it('says the change waits, and not that a build failed, while one is pending', async () => {
    await build()
    await build('bad')
    coming = 'pending'
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(WAITING)
  })

  it('says it builds as soon as the host does, before the engine is asked to', async () => {
    await build()
    coming = 'building'
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}. box is building: measured on #1, its last good build.`))
  })

  it('asks again of a build that lands while the engine is asked', async () => {
    await build('slow_answer')
    const reply = run({ kind: 'volume', a: PART })
    await vi.waitFor(() => expect(asked.some((one) => one.name === 'measure')).toBe(true))
    await build()
    await expect(reply).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
    expect(asked.filter((one) => one.name === 'measure')).toHaveLength(2)
  })
})

describe('when no engine holds the build', () => {
  it('builds quietly, then answers: nothing recorded, numbered or written', async () => {
    await build()
    await reopen()
    const written = (): string[] => (readdirSync(outs(), { recursive: true }) as string[]).sort()
    const before = written()
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
    expect(asked.map((one) => one.op)).toEqual(['build', 'query'])
    expect(written()).toEqual(before)
    expect(records.box).toHaveLength(1)
    // The engine holds it now: nothing is built again.
    await run({ kind: 'area', a: PART })
    expect(asked.map((one) => one.op)).toEqual(['build', 'query', 'query'])
  })

  it('builds quietly after the cap has ended the engine that held the build', async () => {
    engines = new Engines(startEngine, 1)
    await build()
    // Another item's build: one engine is kept, so the one of box ends.
    await engines.build(join(root, 'lid'), 'lid.py', new AbortController().signal, 1)
    expect(engines.of(item.dir, 1)).toBeUndefined()
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
  })

  it('builds quietly in an engine that was started again, which holds nothing', async () => {
    await build()
    const engine = engines.of(item.dir, 1)!
    // The stand-in tells back a query it does not know, with its own pid.
    const pidOf = async (): Promise<number> => ((await engine.query('echo', {}, { dir: item.dir })) as { pid: number }).pid
    const before = await pidOf()
    // The stand-in this test started, and nothing else.
    process.kill(before, 'SIGKILL')
    await vi.waitFor(async () => expect(await pidOf()).not.toBe(before))
    asked = []
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
    expect(asked.map((one) => one.op)).toEqual(['query', 'build', 'query'])
  })

  it('keeps the engine it built quietly until it has been asked, whatever the cap', async () => {
    await build()
    await engines.dispose()
    engines = new Engines(startEngine, 0)
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
  })

  it("builds quietly in a hold of the item's turn, and answers within it", async () => {
    await build()
    await reopen()
    const during: number[] = []
    engines = new Engines(() => {
      const kernel = startEngine()
      const [build, query] = [kernel.build.bind(kernel), kernel.query.bind(kernel)]
      kernel.build = (...args) => (during.push(holding), build(...args))
      kernel.query = (...args) => (during.push(holding), query(...args))
      return kernel
    })
    await run({ kind: 'volume', a: PART })
    expect([during, holds, holding]).toEqual([[1, 1], 1, 0])
    // The engine holds it: no turn is asked for.
    await run({ kind: 'area', a: PART })
    expect(holds).toBe(1)
  })

  it('has a build that comes during its quiet build wait, and asks again of it once it lands', async () => {
    await build('slow')
    await reopen()
    const reply = run({ kind: 'volume', a: PART })
    await vi.waitFor(() => expect(asked.some((one) => one.op === 'build')).toBe(true))
    const real = inTurn('box', rebuild)
    await expect(reply).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
    await real
    expect(records.box).toHaveLength(2)
  })

  it('builds once for two measures at the same time', async () => {
    await build('slow')
    await reopen()
    const both = await Promise.all([run({ kind: 'volume', a: PART }), run({ kind: 'area', a: PART })])
    expect(both.map((reply) => reply.refused)).toEqual([undefined, undefined])
    expect(asked.filter((one) => one.op === 'build')).toHaveLength(1)
  })

  it.each<[string, () => Promise<void>]>([
    ['cancelled after it answered', async () => {
      const stop = new AbortController()
      await partKind({ host, engines, lines: [] }).build!(item, { project, number: 2, signal: stop.signal, out: outOf(2), ...(await given()), reads: {}, progress: () => {} })
      stop.abort()
    }],
    ['refused, and recorded as failed', async () => {
      await partKind({ host, engines, lines: [] }).build!(item, { project, number: 2, signal: new AbortController().signal, out: outOf(2), ...(await given()), reads: {}, progress: () => {} })
      records.box.unshift({ ...records.box[0], number: 2, status: 'failed', data: undefined, scene: undefined })
    }]
  ])('never answers from a build the engine holds that the app %s: the last good one is built again', async (_what, ends) => {
    await build()
    await ends()
    asked = []
    const reply = await run({ kind: 'volume', a: PART })
    expect(reply.text).toContain('volume 8000 mm³')
    expect(asked.map((one) => one.op)).toEqual(['build', 'query'])
  })

  it('measures a model of more parts than a record could tell of', async () => {
    await build('many')
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
    // The build, what it asked of its faces, and the measurement: no build to measure it by.
    expect(asked.map((one) => one.name ?? one.op)).toEqual(['build', 'face_prints', 'surfaces', 'solids', 'measure'])
  })

  it('measures a last good build whose folder is gone, by building it again', async () => {
    await build()
    await reopen()
    rmSync(outs(), { recursive: true })
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
  })

  const CHANGED = refused('box changed since its last build: call mcp__molda__build_wait, then measure.')

  it.each<[string, () => void]>([
    ['a source edited', () => write('fine ')],
    ['a source added', () => writeFileSync(join(item.dir, 'extra.py'), '')]
  ])('answers on nothing with %s since', async (_what, change) => {
    await build()
    await reopen()
    change()
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(CHANGED)
    expect(asked).toEqual([])
  })

  it('answers on nothing with a source removed since', async () => {
    writeFileSync(join(item.dir, 'extra.py'), '')
    await build()
    await reopen()
    rmSync(join(item.dir, 'extra.py'))
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(CHANGED)
  })

  it('answers on nothing when a source changes while it builds, and trusts that build for nothing after', async () => {
    await build('slow')
    await reopen()
    const reply = run({ kind: 'volume', a: PART })
    await vi.waitFor(() => expect(asked.some((one) => one.op === 'build')).toBe(true))
    appendFileSync(join(item.dir, 'box.py'), '# saved\n')
    await expect(reply).resolves.toEqual(CHANGED)
    expect(engines.of(item.dir, 1)).toBeUndefined()
  })

  /** A build of box the host runs, which ends when `finish` is called; the engine holds nothing meanwhile. */
  function running(): { done: Promise<unknown>; finish(): void } {
    let finish!: () => void
    const held = new Promise<void>((resolve) => (finish = resolve))
    coming = 'building'
    const done = inTurn('box', async () => {
      await held
      await rebuild()
      coming = null
    })
    return { done, finish }
  }

  it('waits for a build that runs, and answers of it, with no quiet build of its own', async () => {
    await build()
    await reopen()
    // A rebuild asked for, with the sources as they were.
    const real = running()
    const reply = run({ kind: 'volume', a: PART })
    await vi.waitFor(() => expect(holds).toBe(1))
    expect(asked).toEqual([])
    real.finish()
    await expect(reply).resolves.toEqual(said(`volume 8000 mm³ of the solid, ${PART}`))
    // The one build is the host's.
    expect(asked.filter((one) => one.op === 'build')).toHaveLength(1)
  })

  it('says the item is building when the build it waits for takes more than the time, and builds nothing after it', async () => {
    await build()
    await reopen()
    const real = running()
    await expect(run({ kind: 'volume', a: PART }, 100)).resolves.toEqual(refused('box is building: call mcp__molda__build_wait, then measure.'))
    real.finish()
    await real.done
    // The hold left in the queue runs now, and finds the engine holds the build.
    await vi.waitFor(() => expect([holds, holding]).toEqual([1, 0]))
    await turns.get('box')
    expect(asked.filter((one) => one.op === 'build')).toHaveLength(1)
  })

  it("says it waits its turn when something else has it, and the item is not building", async () => {
    await build()
    await reopen()
    let finish!: () => void
    void inTurn('box', () => new Promise<void>((resolve) => (finish = resolve)))
    await expect(run({ kind: 'volume', a: PART }, 100)).resolves.toEqual(
      refused('box waits its turn to be built so that it can be measured, and that takes more than 0.1 s: measure again in a moment.')
    )
    finish()
  })

  it("answers nothing when a change comes while it waits for a build, in the words for a change", async () => {
    await build()
    await reopen()
    let finish!: () => void
    void inTurn('box', () => new Promise<void>((resolve) => (finish = resolve)))
    const reply = run({ kind: 'volume', a: PART })
    await vi.waitFor(() => expect(holds).toBe(1))
    write('fine ')
    coming = 'pending'
    finish()
    await expect(reply).resolves.toEqual(CHANGED)
    expect(asked).toEqual([])
  })

  it("refuses in the host's words when the hold is refused", async () => {
    await build()
    await reopen()
    const refusing = { ...host, builds: { ...host.builds, hold: async () => Promise.reject(new Error("box's hold took more than 2 minutes.")) } }
    await expect(measure(refusing, engines, project, { kind: 'volume', a: PART })).resolves.toEqual(refused("box's hold took more than 2 minutes."))
  })

  it('says a quiet build that takes more than the time is still under way, and lets it go on', async () => {
    await build('slow')
    await reopen()
    await expect(run({ kind: 'volume', a: PART }, 50)).resolves.toEqual(
      refused('box is being built so that it can be measured, and that takes more than 0.05 s: measure again in a moment.')
    )
    await expect(run({ kind: 'volume', a: PART })).resolves.toMatchObject({ text: expect.stringContaining('volume 8000') })
    expect(asked.filter((one) => one.op === 'build')).toHaveLength(1)
  })

  it('says the engine did not answer, of a query after its quiet build', async () => {
    await build('deaf')
    await reopen()
    await expect(run({ kind: 'volume', a: PART }, 1500)).resolves.toEqual(
      refused('the engine did not answer within 1.5 s; the part may be too large for this measurement')
    )
  })

  it('says why a quiet build failed', async () => {
    await build()
    // The same sources, and an engine that cannot build them any more.
    await engines.dispose()
    engines = new Engines(() => new Kernel({
      engine: testEngine,
      spec: () => {
        throw new Error("torno's Python environment is not made yet.")
      },
      cwd: tmpdir()
    }))
    await expect(run({ kind: 'volume', a: PART })).resolves.toEqual(
      refused("box could not be built to measure it: torno's Python environment is not made yet.")
    )
  })
})
