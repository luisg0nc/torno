import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { Engines } from './engines'
import { Kernel } from './kernel'
import { testEngine } from './testEngine'

const FAKE = join(__dirname, '../test/fake-kernel.mjs')

const root = mkdtempSync(join(tmpdir(), 'molda-torno-engines-'))
const pools: Engines[] = []
const started: Kernel[] = []
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.dispose()))
  started.length = 0
  rmSync(root, { recursive: true, force: true })
})

function pool(most?: number): Engines {
  const made = new Engines(() => {
    const kernel = new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
    started.push(kernel)
    return kernel
  }, most)
  pools.push(made)
  return made
}

/** A folder with a model that makes the stand-in do `word`. */
function folder(name: string, word = 'fine'): string {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'model.py'), `# stand-in: ${word}\n`)
  return dir
}

const idle = (): AbortSignal => new AbortController().signal

test('two items build side by side: neither cancels the other, as two builds in one engine would', async () => {
  const [a, b] = [folder('a', 'slow'), folder('b', 'slow')]
  const engines = pool()
  const both = await Promise.all([engines.build(a, 'model.py', idle(), 1), engines.build(b, 'model.py', idle(), 1)])
  expect(both.map((result) => result.ok)).toEqual([true, true])
  expect(started).toHaveLength(2)

  // What the stand-in does with one engine, as the real one does: the newer build ends the older.
  const one = new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
  const shared = await Promise.all([one.build(a, 'model.py', idle()), one.build(b, 'model.py', idle())])
  await one.dispose()
  expect(shared[0]).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
})

test("an item's engine is kept for its next build and for what is asked of its last one", async () => {
  const dir = folder('a')
  const engines = pool()
  expect(engines.of(dir, 1)).toBeUndefined()
  await engines.build(dir, 'model.py', idle(), 1)
  await engines.build(dir, 'model.py', idle(), 1)
  expect(started).toHaveLength(1)
  await expect(engines.of(dir, 1)!.query('describe', { ref: 'assembly:placeholder' }, { dir })).resolves.toMatchObject({ kind: 'part' })
})

test('past the most that are kept, the engine built longest ago is ended, but never one that is building', async () => {
  const engines = pool(2)
  const [a, b, c, d] = [folder('a', 'hang'), folder('b'), folder('c'), folder('d')]
  const stop = new AbortController()
  const hung = engines.build(a, 'model.py', stop.signal, 1)
  await engines.build(b, 'model.py', idle(), 1)
  await engines.build(c, 'model.py', idle(), 1)
  await engines.build(d, 'model.py', idle(), 1)
  // It has made no build yet, so it holds none to be asked about.
  expect(started[0].running).toBe(true)
  expect(engines.of(b, 1)).toBeUndefined()
  expect(engines.of(c, 1)).toBeUndefined()
  expect(engines.of(d, 1)).toBeDefined()
  stop.abort()
  await expect(hung).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
})

test('after dispose, nothing is kept and nothing is started', async () => {
  const dir = folder('a')
  const engines = pool()
  await engines.build(dir, 'model.py', idle(), 1)
  await engines.dispose()
  expect(engines.of(dir, 1)).toBeUndefined()
  await expect(engines.build(dir, 'model.py', idle(), 1)).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
  expect(started).toHaveLength(1)
})

test("forget ends the folder's engine and no other, and the next build of the folder starts one anew", async () => {
  const [a, b] = [folder('a'), folder('b')]
  const engines = pool()
  await engines.build(a, 'model.py', idle(), 1)
  await engines.build(b, 'model.py', idle(), 1)
  const [first, second] = started
  expect(first.running).toBe(true)
  await engines.forget(a)
  expect(first.running).toBe(false)
  expect(engines.of(a, 1)).toBeUndefined()
  expect(engines.of(b, 1)).toBe(second)
  expect(second.running).toBe(true)
  await expect(engines.forget(a)).resolves.toBeUndefined()
  await expect(engines.build(a, 'model.py', idle(), 1)).resolves.toMatchObject({ ok: true })
  expect(started).toHaveLength(3)
})

test('forget ends an engine that is still building, as a quiet build is', async () => {
  const dir = folder('a', 'hang')
  const engines = pool()
  const quiet = engines.quietly(dir, 'model.py', idle())
  await engines.forget(dir)
  await expect(quiet).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
  expect(started[0].running).toBe(false)
})

test('dispose waits for an engine that is still being forgotten, as at a quit', async () => {
  const dir = folder('a')
  const engines = pool()
  await engines.build(dir, 'model.py', idle(), 1)
  const forgotten = engines.forget(dir)
  await engines.dispose()
  expect(started[0].running).toBe(false)
  await forgotten
})

test('a quiet build is ended by its signal, and is counted as built but not as landed', async () => {
  const engines = pool()
  const [a, b] = [folder('a', 'hang'), folder('b')]
  const stop = new AbortController()
  const hung = engines.quietly(a, 'model.py', stop.signal)
  expect(engines.building(a)).toBe(false)
  stop.abort()
  await expect(hung).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
  expect(engines.built(a)).toBe(0)
  await engines.quietly(b, 'model.py', idle())
  expect([engines.built(b), engines.landed(b)]).toEqual([1, 0])
  await engines.build(b, 'model.py', idle(), 1)
  expect([engines.built(b), engines.landed(b)]).toEqual([2, 1])
})

test("a build, quiet or not, carries the overrides it is given to the folder's engine", async () => {
  const dir = folder('a')
  const engines = pool()
  await expect(engines.build(dir, 'model.py', idle(), 1, { size: 30 })).resolves.toMatchObject({ ok: true, scene: { applied: { size: 30 } } })
  await expect(engines.quietly(dir, 'model.py', idle(), { size: 12 })).resolves.toMatchObject({ ok: true, scene: { applied: { size: 12 } } })
})

test("a trial runs in the folder's engine and changes nothing of what it holds", async () => {
  const dir = folder('a')
  const engines = pool()
  await engines.build(dir, 'model.py', idle(), 3)
  const result = await engines.trial(dir, 'model.py', { size: 30 }, idle(), [{ name: 'face_prints', args: { layout: 'assembly' } }])
  expect(result).toMatchObject({ ok: true, scene: { applied: { size: 30 } }, answers: [{ ok: true }] })
  expect(started).toHaveLength(1)
  expect([engines.built(dir), engines.landed(dir), engines.of(dir, 3) !== undefined]).toEqual([1, 1, true])
})

test('a trial of a folder with no engine starts one, which counts among those kept and holds no number', async () => {
  const [a, b] = [folder('a'), folder('b')]
  const engines = pool(1)
  await expect(engines.trial(a, 'model.py', {}, idle())).resolves.toMatchObject({ ok: true })
  expect([engines.built(a), engines.building(a)]).toEqual([0, false])
  await engines.build(b, 'model.py', idle(), 1)
  expect(started).toHaveLength(2)
  await expect.poll(() => started[0].running).toBe(false)
})

test('an engine is not ended for room while a trial runs in it', async () => {
  const [a, b, c] = [folder('a', 'hang'), folder('b'), folder('c')]
  const engines = pool(1)
  const stop = new AbortController()
  const trying = engines.trial(a, 'model.py', {}, stop.signal)
  await engines.build(b, 'model.py', idle(), 1)
  await engines.build(c, 'model.py', idle(), 1)
  expect(started[0].running).toBe(true)
  stop.abort()
  await expect(trying).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
})

test('forget ends a trial with its engine, and after dispose a trial is cancelled and starts nothing', async () => {
  const dir = folder('a', 'hang')
  const engines = pool()
  const trying = engines.trial(dir, 'model.py', {}, idle())
  await engines.forget(dir)
  await expect(trying).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
  await engines.dispose()
  await expect(engines.trial(dir, 'model.py', {}, idle())).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
  expect(started).toHaveLength(1)
})

test('after dispose, a quiet build is cancelled and starts nothing', async () => {
  const engines = pool()
  await engines.dispose()
  await expect(engines.quietly(folder('a'), 'model.py', idle())).resolves.toMatchObject({ ok: false, error: { kind: 'cancelled' } })
  expect(started).toHaveLength(0)
})

test('an engine answers for the build it holds by its number, and for no other', async () => {
  const dir = folder('a')
  const engines = pool()
  await engines.build(dir, 'model.py', idle(), 4)
  expect(engines.of(dir, 4)).toBeDefined()
  expect([engines.of(dir, 3), engines.of(dir, 5)]).toEqual([undefined, undefined])
  // As one the app then refused or cancelled: the engine holds it all the same, and says it is no earlier one.
  await engines.build(dir, 'model.py', idle(), 5)
  expect(engines.of(dir, 4)).toBeUndefined()
})

test('a build that fails in the engine leaves the number of what it holds', async () => {
  const dir = folder('a')
  const engines = pool()
  await engines.build(dir, 'model.py', idle(), 1)
  folder('a', 'bad')
  await engines.build(dir, 'model.py', idle(), 2)
  expect([engines.of(dir, 1) !== undefined, engines.of(dir, 2)]).toEqual([true, undefined])
})

test('a quiet build holds no number until it is said which, and not once the engine has been given another', async () => {
  const dir = folder('a')
  const engines = pool()
  await engines.build(dir, 'model.py', idle(), 1)
  await engines.quietly(dir, 'model.py', idle())
  expect(engines.of(dir, 1)).toBeUndefined()
  const made = engines.built(dir)
  engines.confirm(dir, 1, made)
  expect(engines.of(dir, 1)).toBeDefined()

  await engines.quietly(dir, 'model.py', idle())
  const stale = engines.built(dir)
  await engines.build(dir, 'model.py', idle(), 2)
  engines.confirm(dir, 1, stale)
  expect([engines.of(dir, 1), engines.of(dir, 2) !== undefined]).toEqual([undefined, true])
})
