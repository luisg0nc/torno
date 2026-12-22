import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildAnswer, BuildContext, BuildRecord, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildProblems } from './checks'
import type { TornoCtx } from './context'
import { Engines } from './engines'
import { Kernel } from './kernel'
import { afterBuild } from './making'
import { testEngine } from './testEngine'
import { kindWords, partKind, unlitWords } from './kind'
import { triesFor } from './tries'

vi.mock('./checks', { spy: true })
vi.mock('./making', { spy: true })
vi.mock('./tries', { spy: true })

const TOOLKIT = join(__dirname, '..')
const FAKE = join(TOOLKIT, 'test/fake-kernel.mjs')
/** What a build of a part with no making.json says. */
const UNMADE = { severity: 'warning', code: 'making', message: 'No making.json: how box is made is not said.' }

let root: string
let project: ProjectRef
let item: ItemInfo
/** The item's records, newest first, as the host would answer them. */
let records: BuildRecord[]
/** Why `builds.latest` throws, when it does. */
let closed: string | null
let engines: Engines

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-torno-kind-'))
  project = { id: 'p1', dir: root, name: 'lamp' }
  item = { id: 'box', toolkit: 'torno', kind: 'part', dir: join(root, 'box') }
  mkdirSync(item.dir)
  records = []
  closed = null
  vi.clearAllMocks()
  engines = new Engines(() => new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() }))
})
afterEach(async () => {
  await engines.dispose()
  rmSync(root, { recursive: true, force: true })
})

/** The folder the host gives a build, made empty as the host makes it. */
function outOf(number: number, id = item.id): string {
  const out = join(root, '.molda', 'torno', 'builds', id, String(number))
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  return out
}

// All a build writes is in the folder it is given; `storage` is where the values the person tries are kept.
const host = {
  toolkit: { id: 'torno', dir: TOOLKIT, version: '0.1.0' },
  storage: {
    dir: async (_project: ProjectRef, ...inside: string[]) => {
      const made = join(root, '.molda', 'torno', ...inside)
      mkdirSync(made, { recursive: true })
      return made
    }
  },
  builds: {
    out: (_project: ProjectRef, itemId: string, number: number) => {
      const out = join(root, '.molda', 'torno', 'builds', itemId, String(number))
      return existsSync(out) ? out : null
    },
    latest: (_project: ProjectRef, _itemId: string, most = 1) => {
      if (closed) throw new Error(closed)
      return records.slice(0, most)
    }
  }
} as unknown as MainHost

const context = (): TornoCtx => ({ host, engines, lines: [] })
const kind = (ctx = context()) => partKind(ctx)

/** What the host read of an item's sources for a build: its model, unless a test says otherwise. */
const read = (id = item.id): Pick<BuildContext, 'sources' | 'shared' | 'skipped'> => ({ sources: { [`${id}.py`]: 'a-hash' }, shared: {}, skipped: [] })

const write = (word: string, id = item.id): void => writeFileSync(join(root, id, `${id}.py`), `# stand-in: ${word}\n`)

/** Builds as the host does: the answer is recorded under the number, unless the build was cancelled. */
async function build(number: number, word = 'fine', signal = new AbortController().signal, out = outOf(number)): Promise<BuildAnswer> {
  write(word)
  const answer = await kind().build!(item, { project, number, signal, out, ...read(), reads: {}, progress: () => {} })
  if (!signal.aborted) {
    records.unshift({
      item: item.id, number, status: answer.ok ? 'ok' : 'failed', startedAt: '', endedAt: '',
      verdict: answer.verdict, problems: answer.problems ?? [], sources: {}, kept: true, counts: { error: 0, warning: 0, info: 0 }, ...(answer.scene === undefined ? {} : { scene: answer.scene }),
      // As the record keeps it: what JSON makes of it.
      ...(answer.data === undefined ? {} : { data: JSON.parse(JSON.stringify(answer.data)) as unknown })
    })
  }
  return answer
}

const folderOf = (number: number): string => join(root, '.molda', 'torno', 'builds', item.id, String(number))
const files = (number: number): string[] => (existsSync(folderOf(number)) ? readdirSync(folderOf(number)).sort() : [])
/** A build as the host asks for one, of the model as it stands, with no record made of it. */
const asked = (signal = new AbortController().signal, number = 1, given = read()) =>
  kind().build!(item, { project, number, signal, out: outOf(number), reads: {}, progress: () => {}, ...given })

describe('the part kind', () => {
  it('is a part, built from every Python file of its folder, the STEP files in it in either case, and how it is made', () => {
    expect(kind()).toMatchObject({ kind: 'part', name: 'Part', sources: ['**/*.py', '**/*.{s,S}{t,T}{e,E}{p,P}', '**/*.{s,S}{t,T}{p,P}', 'making.json'] })
    // What the scene draws of a kind that builds is its last good build's.
    expect(kind().scene).toBeUndefined()
  })

  it('makes a new part as an empty source, in a file named after it: comments that say what goes there, and no statement', async () => {
    const made = await kind().create!(item, { project, input: {} })
    expect(Object.keys(made)).toEqual(['box.py'])
    const lines = String(made['box.py']).split('\n').filter((line) => line.trim() !== '')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.filter((line) => !line.startsWith('#'))).toEqual([])
    expect(made['box.py']).toContain('assembly(p)')
    expect(made['box.py']).toContain('example.py')
  })

  it('builds that empty source to an ok build with no scene, whose verdict says there is nothing to show yet', async () => {
    const made = await kind().create!(item, { project, input: {} })
    writeFileSync(join(item.dir, 'box.py'), made['box.py'] as string)
    const answer = await asked()
    expect(answer).toMatchObject({ ok: true, verdict: 'Nothing to show yet: the model file defines no part.', problems: [UNMADE], data: { layout: '', parts: 0 } })
    expect(answer).not.toHaveProperty('scene')
    expect(files(1)).toEqual(['facts.json', 'params.json'])
  })

  it('compares an empty part with the one that came after it: its parts are added', async () => {
    writeFileSync(join(item.dir, 'box.py'), '# nothing yet\n')
    await kind().build!(item, { project, number: 1, signal: new AbortController().signal, out: outOf(1), ...read(), reads: {}, progress: () => {} })
    records.unshift({ item: 'box', number: 1, status: 'ok', startedAt: '', endedAt: '', verdict: '', problems: [], sources: {}, kept: true, counts: { error: 0, warning: 0, info: 0 } })
    await build(2)
    const [second, first] = records
    const side = (record: BuildRecord) => ({ record, out: folderOf(record.number) })
    const told = await kind().diff!(item, side(first!), side(second!), { project, signal: new AbortController().signal })
    expect(told.lines).toEqual(['Added placeholder: 6 faces, 12 edges, 8000 mm³.'])
  })

  it("builds: the glb, the engine's ref map and what is known of its parts in the folder it is given, a summary as data, and a verdict", async () => {
    const answer = await build(1)
    expect(answer).toMatchObject({ ok: true, verdict: 'Made 1 part in 0.1 s.', problems: [UNMADE] })
    expect(files(1)).toEqual(['faces.json', 'facts.json', 'params.json', 'part.glb', 'part.refs.json', 'prints.json', 'solids'])
    expect(answer.scene).toEqual({ glb: join(folderOf(1), 'part.glb'), refs: join(folderOf(1), 'part.refs.json'), version: expect.stringMatching(/^[0-9a-f]{16}$/) })
    expect(readFileSync(join(folderOf(1), 'part.glb'))).toEqual(readFileSync(join(TOOLKIT, 'test/placeholder.glb')))
    expect(JSON.parse(readFileSync(join(folderOf(1), 'part.refs.json'), 'utf8'))).toEqual(JSON.parse(readFileSync(join(TOOLKIT, 'test/placeholder.refs.json'), 'utf8')))
    expect(JSON.parse(readFileSync(join(folderOf(1), 'facts.json'), 'utf8'))).toEqual({
      layout: 'assembly',
      parts: { placeholder: { faces: 6, edges: 12, volume: 8000, bbox: { min: [-10, -10, -10], max: [10, 10, 10] } } }
    })
    expect(answer.data).toEqual({ layout: 'assembly', parts: 1, overrides: {}, dropped: [] })
  })

  it("asks each area's seam of a good build: the overrides before it, and its problems and what follows once its files are written", async () => {
    const ctx = context()
    write('fine')
    const out = outOf(1)
    vi.mocked(buildProblems).mockReturnValueOnce([{ message: 'a wall is thin', severity: 'warning' }])
    let there: string[] = []
    vi.mocked(afterBuild).mockImplementationOnce(async () => ((there = files(1)), [{ message: 'no face is on the bed' }]))
    const signal = new AbortController().signal
    const answer = await kind(ctx).build!(item, { project, number: 1, signal, out, ...read(), reads: {}, progress: () => {} })
    expect(triesFor).toHaveBeenCalledWith(ctx, project, item)
    expect(buildProblems).toHaveBeenCalledWith(ctx, item, expect.objectContaining({ layout: 'assembly' }), null)
    expect(afterBuild).toHaveBeenCalledWith(ctx, item, out, expect.objectContaining({ layout: 'assembly' }), { making: null, number: 1, signal })
    expect(there).toEqual(['facts.json', 'part.glb', 'part.refs.json'])
    expect(answer).toMatchObject({ ok: true, problems: [{ message: 'a wall is thin', severity: 'warning' }, UNMADE, { message: 'no face is on the bed' }] })
  })

  it('hands the checks what making.json says', async () => {
    writeFileSync(join(item.dir, 'making.json'), JSON.stringify({ format: 1, process: 'cast' }))
    write('fine')
    const given = read()
    await asked(undefined, 1, { ...given, sources: { ...given.sources, 'making.json': 'a-hash' } })
    expect(buildProblems).toHaveBeenCalledWith(expect.anything(), item, expect.anything(), { parts: {}, whole: { process: 'cast', material: null } })
  })

  it('answers a build cancelled while the faces are written down as cancelled', async () => {
    const stop = new AbortController()
    vi.mocked(afterBuild).mockImplementationOnce(async () => (stop.abort(), []))
    write('fine')
    await expect(asked(stop.signal)).resolves.toEqual({ ok: false, verdict: 'The build was cancelled' })
  })

  it('drops no value tried of a build cancelled while the faces are written down', async () => {
    mkdirSync(join(root, '.molda', 'torno', 'params'), { recursive: true })
    const tried = '{"format":1,"overrides":{"gone":{"value":1,"default":2}}}'
    writeFileSync(join(root, '.molda', 'torno', 'params', 'box.json'), tried)
    const stop = new AbortController()
    vi.mocked(afterBuild).mockImplementationOnce(async () => (stop.abort(), []))
    write('fine')
    await asked(stop.signal)
    expect(readFileSync(join(root, '.molda', 'torno', 'params', 'box.json'), 'utf8')).toBe(tried)
  })

  it('asks the same of a build with nothing in it', async () => {
    write('fine')
    writeFileSync(join(item.dir, 'box.py'), '# nothing yet\n')
    vi.mocked(buildProblems).mockReturnValueOnce([{ message: 'how it is made is not said', severity: 'warning' }])
    const answer = await asked()
    expect(afterBuild).toHaveBeenCalledTimes(1)
    expect(answer).toMatchObject({ ok: true, problems: [{ message: 'how it is made is not said', severity: 'warning' }, UNMADE] })
  })

  it('asks neither of a failed build, nor of a cancelled one', async () => {
    await build(1, 'bad')
    const stop = new AbortController()
    stop.abort()
    await build(2, 'fine', stop.signal)
    expect(buildProblems).not.toHaveBeenCalled()
    expect(afterBuild).not.toHaveBeenCalled()
  })

  it('keeps data far under what a record may hold, however many parts the model has, and knows every one of them', async () => {
    const answer = await build(1, 'many')
    expect(answer.data).toEqual({ layout: 'assembly', parts: 3001, overrides: {}, dropped: [] })
    const facts = readFileSync(join(folderOf(1), 'facts.json'), 'utf8')
    expect(Buffer.byteLength(facts)).toBeGreaterThan(64 * 1024)
    expect(await kind().describe!('box/a-part-with-a-long-name-2999/F5', item, { project })).toMatchObject({ label: 'Face F5 of a-part-with-a-long-name-2999' })
  })

  it("fails with torno's words and the traceback's last line, and answers no scene", async () => {
    const answer = await build(1, 'bad')
    expect(answer).toEqual({ ok: false, verdict: 'Python error in the model', problems: [{ message: "NameError: name 'WAL' is not defined" }], output: expect.any(String) })
    // The agent is told where in the model it was.
    expect(answer.output).toContain('line 3, in <module>')
    expect(files(1)).toEqual([])
  })

  it('fails with words when the engine stops', async () => {
    const answer = await build(1, 'die')
    expect(answer).toMatchObject({ ok: false, verdict: 'The build process stopped (crash)', problems: [{ message: expect.stringContaining('the engine exited') }] })
  })

  it('says an environment that is not made is not made, which is no crash', async () => {
    const why = "torno's Python environment is not made: press Make it now in the Toolkits room."
    engines = new Engines(() => new Kernel({
      engine: testEngine,
      spec: () => {
        throw new Error(why)
      },
      cwd: tmpdir()
    }))
    expect(await build(1)).toEqual({ ok: false, verdict: "torno's Python environment is not made: press Make it now in the Toolkits room", problems: [{ message: why }] })
  })

  it('puts what an engine that did not start last said in the problem', async () => {
    engines = new Engines(() => new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE, 'die-at-start'] }), cwd: tmpdir() }))
    expect(await build(1)).toMatchObject({ ok: false, verdict: 'The build process stopped (crash)', problems: [{ message: 'ModuleNotFoundError: no module named build123d' }] })
  })

  it("says torno's words for every kind of failure", () => {
    expect(['exception', 'timeout', 'crash', 'cancelled', 'no_model', 'no_scene', undefined].map(kindWords)).toEqual([
      'Python error in the model',
      'The build took too long (timeout)',
      'The build process stopped (crash)',
      'The build was cancelled',
      'The folder has no model file',
      'The build failed (no_scene)',
      'The build failed'
    ])
  })

  it('refuses to build without the file named after the item among the sources, whatever else is there', async () => {
    write('fine')
    writeFileSync(join(item.dir, 'other.py'), '')
    const answer = await asked(undefined, 1, { sources: { 'other.py': 'a-hash' }, shared: {}, skipped: [{ path: 'more.py', why: 'cannot be read' }] })
    const words = 'box.py is not a source of this build'
    expect(answer).toEqual({ ok: false, verdict: words, problems: [{ message: words }] })
    expect(engines.of(item.dir, 1)).toBeUndefined()
    expect(files(1)).toEqual([])
  })

  it('says why the app left the model out of the sources, where it says, and runs no engine on it', async () => {
    write('fine')
    const answer = await asked(undefined, 1, { sources: {}, shared: {}, skipped: [{ path: 'box.py', why: 'a link that leads out of the item folder' }] })
    const words = 'box.py is not a source of this build: a link that leads out of the item folder'
    expect(answer).toEqual({ ok: false, verdict: words, problems: [{ message: words }] })
    expect(engines.of(item.dir, 1)).toBeUndefined()
  })

  it("does not take a skipped shared file at the model's path for the model", async () => {
    write('fine')
    const shared = { path: 'box.py', why: 'a shared file that is a link', shared: true as const }
    const answer = await asked(undefined, 1, { sources: {}, shared: {}, skipped: [shared] })
    expect(answer.verdict).toBe('box.py is not a source of this build')
    const both = await asked(undefined, 1, { sources: {}, shared: {}, skipped: [shared, { path: 'box.py', why: 'cannot be read' }] })
    expect(both.verdict).toBe('box.py is not a source of this build: cannot be read')
  })

  it("shares the project's common/ package with all its parts, the Python and STEP files of it, at any depth and in either case", () => {
    expect(kind().shared).toEqual(['common/**/*.py', 'common/**/*.{s,S}{t,T}{e,E}{p,P}', 'common/**/*.{s,S}{t,T}{p,P}'])
    expect(kind().sources).toContain('**/*.py')
  })

  it('keeps no digest of common/ in the record: the app hashes it, and says it changed', async () => {
    write('fine')
    const answer = await asked(undefined, 1, { ...read(), shared: { 'common/p1s.py': 'a-hash' } })
    expect(answer.ok).toBe(true)
    expect(answer.data).not.toHaveProperty('common')
  })

  it('builds a model that is a source but too large for the history to keep', async () => {
    write('fine')
    expect((await asked(undefined, 1, { ...read(), skipped: [{ path: 'box.py', why: 'larger than 2 MiB, not kept' }] })).ok).toBe(true)
  })

  it('builds a model that is a link to a file inside the item folder', async () => {
    mkdirSync(join(item.dir, 'models'))
    writeFileSync(join(item.dir, 'models', 'real.py'), '# stand-in: fine\n')
    symlinkSync(join(item.dir, 'models', 'real.py'), join(item.dir, 'box.py'))
    expect((await asked()).ok).toBe(true)
  })

  it('writes nothing of a build that is cancelled', async () => {
    const stop = new AbortController()
    write('hang')
    const done = asked(stop.signal)
    setTimeout(() => stop.abort(), 100)
    await expect(done).resolves.toMatchObject({ ok: false, verdict: 'The build was cancelled' })
    expect(files(1)).toEqual([])
  })

  it.each<[string, () => Promise<unknown>]>([
    ['answered and the app cancelled, as of sources that changed meanwhile', async () => {
      const stop = new AbortController()
      await asked(stop.signal, 2)
      stop.abort()
    }],
    ['answered and the app refused, and recorded as failed', async () => {
      await asked(undefined, 2)
      records.unshift({ ...records[0], number: 2, status: 'failed', data: undefined, scene: undefined })
    }]
  ])('has nothing asked of an engine that holds a build it %s', async (_what, ends) => {
    await build(1)
    expect(engines.of(item.dir, 1)).toBeDefined()
    write('fine')
    await ends()
    // The last good build is still 1, and no engine holds it.
    expect(engines.of(item.dir, 1)).toBeUndefined()
    expect(await kind().describe!('box/placeholder/F1', item, { project })).toEqual({ label: 'Face F1 of placeholder', line: 'a face of placeholder' })
  })

  it('builds two items side by side', async () => {
    const lid = { ...item, id: 'lid', dir: join(root, 'lid') }
    mkdirSync(lid.dir)
    write('slow')
    write('slow', 'lid')
    const part = kind()
    const both = await Promise.all([item, lid].map((one) => part.build!(one, { project, number: 1, signal: new AbortController().signal, out: outOf(1, one.id), ...read(one.id), reads: {}, progress: () => {} })))
    expect(both.map((answer) => answer.ok)).toEqual([true, true])
  })
})

describe('describe', () => {
  const told = (ref: string) => kind().describe!(ref, item, { project })

  it("answers for each ref of the map, and for the edges, by the engine's describe of the last good build", async () => {
    await build(1)
    const map = JSON.parse(readFileSync(join(folderOf(1), 'part.refs.json'), 'utf8')) as { nodes: Record<string, string>; ranges: Array<{ ref: string }> }
    for (const rest of [...Object.values(map.nodes), ...map.ranges.map((range) => range.ref), 'placeholder/E11']) {
      expect(await told(`box/${rest}`)).toMatchObject({ label: expect.stringContaining('placeholder'), line: expect.any(String) })
    }
    expect(await told('box/placeholder')).toEqual({ label: 'Part placeholder', line: 'part, 20 × 20 × 20 mm, 8000 mm³, 6 faces' })
    expect(await told('box/placeholder/F1')).toEqual({ label: 'Face F1 of placeholder', line: 'flat face, 400 mm²' })
    expect(await told('box/placeholder/E3')).toEqual({ label: 'Edge E3 of placeholder', line: 'straight edge, 20 mm' })
  })

  it('knows a group by its ref, as a group of its parts, and a part in it as it does one in none', async () => {
    await build(1, 'grouped')
    expect(await told('box/shell/*')).toEqual({ label: 'Group shell', line: 'a group of 2 parts: placeholder, lid' })
    expect(await told('box/lid')).toMatchObject({ label: 'Part lid' })
    expect(await told('box/placeholder')).toEqual({ label: 'Part placeholder', line: 'part, 20 × 20 × 20 mm, 8000 mm³, 6 faces' })
    for (const ref of ['box/nope/*', 'box/placeholder/*', 'box/shell/*/F1', 'box/shell/F1']) expect(await told(ref), ref).toBeNull()
  })

  it('knows no ref the last good build has not, and nothing of the item alone', async () => {
    await build(1)
    for (const ref of ['box', 'box/lid', 'box/placeholder/F6', 'box/placeholder/E12', 'box/placeholder/V0', 'box/placeholder/F1/x', 'box/constructor', 'lamp/placeholder']) {
      expect(await told(ref), ref).toBeNull()
    }
  })

  it('knows no part of an item with no good build', async () => {
    expect(await told('box/placeholder')).toBeNull()
    await build(1, 'bad')
    expect(await told('box/placeholder')).toBeNull()
  })

  it('still answers after a failed build, of the good one before it', async () => {
    await build(1)
    await build(2, 'bad')
    expect(await told('box/placeholder/F1')).toMatchObject({ line: 'flat face, 400 mm²' })
  })

  it('says what the ref map tells when no engine holds the build, and starts none', async () => {
    await build(1)
    await engines.dispose()
    let started = 0
    engines = new Engines(() => {
      started++
      return new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
    })
    expect(await told('box/placeholder')).toEqual({ label: 'Part placeholder', line: 'a part of 6 faces and 12 edges' })
    expect(await told('box/placeholder/F1')).toEqual({ label: 'Face F1 of placeholder', line: 'a face of placeholder' })
    expect(await told('box/placeholder/E1')).toEqual({ label: 'Edge E1 of placeholder', line: 'an edge of placeholder' })
    expect(await told('box/placeholder/F6')).toBeNull()
    expect(started).toBe(0)
  })

  it('knows nothing of a build whose folder is gone', async () => {
    await build(1)
    rmSync(folderOf(1), { recursive: true })
    expect(await told('box/placeholder')).toBeNull()
  })

  it.each<[string, string | null]>([
    ['not there', null],
    ['not JSON', 'nonsense'],
    ['null', 'null'],
    ['of another shape', '{"parts": 3}']
  ])('knows nothing of a build whose facts are %s', async (_what, text) => {
    await build(1)
    const path = join(folderOf(1), 'facts.json')
    rmSync(path)
    if (text !== null) writeFileSync(path, text)
    expect(await told('box/placeholder')).toBeNull()
  })
})

describe('diff: what changed between two builds', () => {
  /** The record and the folder of a build that was made, as the host hands them to `diff`. */
  const side = (number: number): { record: BuildRecord; out: string } => ({ record: records.find((one) => one.number === number)!, out: folderOf(number) })
  const diff = async (from: number, to: number): Promise<string[]> =>
    (await kind().diff!(item, side(from), side(to), { project, signal: new AbortController().signal })).lines

  it('says the parts that were added, and those that were removed', async () => {
    await build(1)
    await build(2, 'moved')
    expect(await diff(1, 2)).toEqual(['Added lid: 6 faces, 12 edges, 8000 mm³.'])
    expect(await diff(2, 1)).toEqual(['Removed lid: 6 faces, 12 edges, 8000 mm³.'])
  })

  it('says of a part whose face or edge counts or volume changed what each was and is', async () => {
    await build(1)
    await build(2, 'drilled')
    expect(await diff(1, 2)).toEqual(['placeholder: faces 6 to 7, edges 12 to 15, volume 8000 to 7600.25 mm³.'])
  })

  it('says when none of that changed', async () => {
    await build(1)
    await build(2)
    expect(await diff(1, 2)).toEqual(['No part was added or removed, and none has other face or edge counts or another volume.'])
  })

  /** The facts of a build, written as they stand. */
  const facts = (number: number, parts: object): void => writeFileSync(join(folderOf(number), 'facts.json'), JSON.stringify({ layout: 'assembly', parts }))

  it('names only what changed, in the order of the parts, and takes no notice of a difference too small to be said', async () => {
    await build(1)
    await build(2)
    facts(1, { b: { faces: 6, edges: 12, volume: 10 }, a: { faces: 6, edges: 12, volume: 10 }, c: { faces: 4, edges: 6, volume: 1 } })
    facts(2, { b: { faces: 6, edges: 13, volume: 10.0000001 }, a: { faces: 6, edges: 12, volume: 11 } })
    expect(await diff(1, 2)).toEqual(['Removed c: 4 faces, 6 edges, 1 mm³.', 'a: volume 10 to 11 mm³.', 'b: edges 12 to 13.'])
  })

  it('marks a volume that is not exact, and compares none where a build did not keep it', async () => {
    await build(1)
    await build(2)
    facts(1, { a: { faces: 6, edges: 12, volume: 10 }, old: { faces: 6, edges: 12 } })
    facts(2, { a: { faces: 6, edges: 12, volume: 12, rough: true }, old: { faces: 6, edges: 12, volume: 5 } })
    expect(await diff(1, 2)).toEqual(['a: volume 10 to ≈12 mm³.'])
  })

  it('has no parts to compare of a failed build, or of one whose facts cannot be read', async () => {
    await build(1)
    await build(2, 'bad')
    await expect(diff(1, 2)).rejects.toThrow('#2 failed, so it has no parts to compare')
    await build(3)
    rmSync(join(folderOf(3), 'facts.json'))
    await expect(diff(1, 3)).rejects.toThrow('what #3 kept of its parts cannot be read')
  })
})

describe('groups of parts', () => {
  it('are kept in the facts of a build with the rest of each group’s ref and its parts, and are none where the model has none', async () => {
    await build(1, 'grouped')
    expect(JSON.parse(readFileSync(join(folderOf(1), 'facts.json'), 'utf8')).groups).toEqual([{ name: 'shell', ref: 'shell/*', parts: ['placeholder', 'lid'] }])
    await build(2)
    expect('groups' in JSON.parse(readFileSync(join(folderOf(2), 'facts.json'), 'utf8'))).toBe(false)
  })
})

describe('lasting', () => {
  it("is so of a part's name, and not of a face or an edge, whose numbers are one build's", () => {
    expect(['placeholder', 'a-lid.2'].map((rest) => kind().lasting!(rest))).toEqual([true, true])
    expect(['placeholder/F1', 'placeholder/E12'].map((rest) => kind().lasting!(rest))).toEqual([false, false])
  })

  it("is so of a group's ref, which the model names and a build keeps by that name as a part's", () => {
    expect(['shell/*', 'front-panel-2/*'].map((rest) => kind().lasting!(rest))).toEqual([true, true])
    // Not of a ref that only looks like one: a face of a part called "*", or something below a group's.
    expect(['shell/*/F1', 'shell/*/*', '*/F1'].map((rest) => kind().lasting!(rest))).toEqual([false, false, false])
  })
})

describe('tags: the faces and edges a model names', () => {
  /** A model that names its top, its ends and the rim of its top, as the stand-in tells it. */
  const TAGGED = 'fine\n# stand-in-tags'
  /** The same, with the cube's face 4 gone: the top is numbered 4 and not 5. */
  const RENUMBERED = `${TAGGED}\n# stand-in-faces: [0,1,2,3,5]`
  const told = (ref: string) => kind().describe!(ref, item, { project })
  const facts = (number: number) => JSON.parse(readFileSync(join(folderOf(number), 'facts.json'), 'utf8')) as { parts: Record<string, { tags?: unknown }> }

  it('are kept in the facts with the numbers the build gave, and are none where the model names none', async () => {
    await build(1, TAGGED)
    // `lit`: the faces the 3D view's map names for the tag, which its alias leads to.
    expect(facts(1).parts.placeholder.tags).toEqual({ top: { faces: [5], lit: [5] }, ends: { faces: [0, 1], lit: [0, 1] }, rim: { edges: [3] } })
    await build(2)
    expect('tags' in facts(2).parts.placeholder).toBe(false)
  })

  it('last: a tag is the model’s name, and a build keeps it where it keeps a part’s', () => {
    expect(['placeholder/@top', 'a-lid.2/@bore_2', 'lid/@_x', 'lid/@a.b-c'].map((rest) => kind().lasting!(rest))).toEqual([true, true, true, true])
    // Not a ref that only looks like one: no name, a name that is no tag's, or something below a tag.
    expect(['placeholder/@', 'placeholder/@1st', 'placeholder/@a b', 'placeholder/@top/F1', 'placeholder/@a/@b'].map((rest) => kind().lasting!(rest))).toEqual([false, false, false, false, false])
  })

  it('are described as the face or the edge each names, and say the tag', async () => {
    await build(1, TAGGED)
    expect(await told('box/placeholder/@top')).toEqual({ label: 'Face F5 of placeholder (@top)', line: 'flat face, 400 mm²' })
    // An edge is never drawn: what it is said to be, and that the view lacks it, is checked below.
    expect(await told('box/placeholder/@rim')).toMatchObject({ label: 'Edge E3 of placeholder (@rim)', line: expect.stringMatching(/^straight edge, 20 mm\. Not drawn/) })
  })

  it('are described, of a tag that names several, as that and which', async () => {
    await build(1, TAGGED)
    expect(await told('box/placeholder/@ends')).toEqual({ label: 'Tag @ends of placeholder', line: 'names 2 faces: F0, F1' })
  })

  // The 3D view lights what the ref map names, and a tag of faces is an alias of the faces it names there. What of a tag is
  // not in it is said as that, in words that leave the tag good: it is a ref, it lasts, it measures, and the view lacks it.
  it('say what of a tag the 3D view does not draw, and that the tag is good', async () => {
    await build(1, TAGGED)
    expect(await told('box/placeholder/@rim')).toEqual({
      label: 'Edge E3 of placeholder (@rim)',
      line: 'straight edge, 20 mm. Not drawn in the 3D view: edge E3 (that view marks faces and parts, not edges). The tag is good as a ref; the picture lacks that part.'
    })
    // A tag that is all of it drawn says nothing more.
    expect((await told('box/placeholder/@top'))!.line).toBe('flat face, 400 mm²')
  })

  it('say it of a face the map has no range for, one face or several', async () => {
    await build(1, `${TAGGED}\n# stand-in-unnamed: top, ends`)
    const words = 'The tag is good as a ref; the picture lacks that part.'
    expect(await told('box/placeholder/@top')).toEqual({
      label: 'Face F5 of placeholder (@top)',
      line: `flat face, 400 mm². Not drawn in the 3D view: face F5 (the view names at most 100000 faces of a model and lights at most 64 of a tag). ${words}`
    })
    expect(await told('box/placeholder/@ends')).toEqual({
      label: 'Tag @ends of placeholder',
      line: `names 2 faces: F0, F1. Not drawn in the 3D view: faces F0, F1 (the view names at most 100000 faces of a model and lights at most 64 of a tag). ${words}`
    })
  })

  it('say it of the part of a tag that is not drawn alone: its faces drawn, an edge not', async () => {
    const ref = { part: 'p', tag: 't' }
    const facts = { layout: 'assembly', parts: { p: { faces: 9, edges: 9, tags: { t: { faces: [1, 2, 3], edges: [4, 5], lit: [1, 3] } } } } }
    expect(unlitWords(facts, ref.part, ref.tag)).toBe(
      'Not drawn in the 3D view: edges E4, E5 (that view marks faces and parts, not edges); face F2 (the view names at most 100000 faces of a model and lights at most 64 of a tag). The tag is good as a ref; the picture lacks that part.'
    )
    // Facts of a build before aliases say nothing of what is lit: no word is said of its faces.
    expect(unlitWords({ ...facts, parts: { p: { faces: 9, edges: 9, tags: { t: { faces: [1] } } } } }, 'p', 't')).toBeNull()
  })

  it('are no ref of a tag the build lacks, of a part that has none, or of a part it lacks', async () => {
    await build(1, TAGGED)
    for (const ref of ['box/placeholder/@nope', 'box/lid/@top', 'box/placeholder/@constructor', 'box/placeholder/@']) expect(await told(ref), ref).toBeNull()
    await build(2)
    expect(await told('box/placeholder/@top')).toBeNull()
  })

  it('follow their face through a rebuild that numbers the faces otherwise', async () => {
    await build(1, TAGGED)
    expect(await told('box/placeholder/@top')).toMatchObject({ label: 'Face F5 of placeholder (@top)' })
    await build(2, RENUMBERED)
    expect(await told('box/placeholder/@top')).toMatchObject({ label: 'Face F4 of placeholder (@top)' })
    expect(await told('box/placeholder/@ends')).toMatchObject({ line: 'names 2 faces: F0, F1' })
    // The ref that has gone with the build is the old one: F5 is no face of the new one.
    expect(await told('box/placeholder/F5')).toBeNull()
  })

  it('say, after the build, what the tag names with no engine to ask', async () => {
    await build(1, TAGGED)
    await engines.dispose()
    engines = new Engines(() => new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() }))
    expect(await told('box/placeholder/@top')).toEqual({ label: 'Face F5 of placeholder (@top)', line: 'a face of placeholder' })
  })
})

describe('forget', () => {
  it.each(['removed', 'off', 'closed'] as const)("ends the item's engine when the item is %s", async (why) => {
    await build(1)
    const engine = engines.of(item.dir, 1)!
    expect(engine.running).toBe(true)
    await kind().forget!(item, why)
    expect(engines.of(item.dir, 1)).toBeUndefined()
    expect(engine.running).toBe(false)
  })
})
