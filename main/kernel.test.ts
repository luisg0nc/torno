import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Engine, MainHost } from '@molda/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXPORT_TIMEOUT_MS, isBusy, Kernel, KernelError, type KernelOptions } from './kernel'
import { type RawSpec, testEngine } from './testEngine'

// These run the client against the stand-in kernel, which speaks the frames of the real one.
const FAKE = join(__dirname, '../test/fake-kernel.mjs')

const kernels: Kernel[] = []
const standIn = (mode = 'normal') => ({ command: [process.execPath, FAKE, mode] })
function start(mode = 'normal', opts: Partial<KernelOptions> = {}): Kernel {
  const kernel = new Kernel({ engine: testEngine, spec: () => standIn(mode), cwd: tmpdir(), ...opts })
  kernels.push(kernel)
  return kernel
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await Promise.all(kernels.splice(0).map((kernel) => kernel.dispose()))
})

const idle = (): AbortSignal => new AbortController().signal
const pidOf = async (kernel: Kernel): Promise<number> => ((await kernel.query('echo', {}, { dir: '/p/a' })) as { pid: number }).pid
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('Kernel', () => {
  it('says what the engine is when it is ready', async () => {
    expect(await start().ready).toEqual({ versions: { build123d: '0.13.0', python: '3.12.0' } })
  })

  it('builds: the scene and a blob of its own', async () => {
    const result = await start().build('/p/box', 'box.py', idle())
    if (!result.ok) throw new Error(result.error.message)
    expect(result.scene).toMatchObject({ model: 'box.py', layouts: ['assembly'], parts: [{ key: 'assembly:placeholder', name: 'placeholder', faceCount: 6 }] })
    expect(result.blob.byteLength).toBeGreaterThan(0)
  })

  it('resolves a failed build with its error rather than rejecting', async () => {
    const result = await start().build('/p/box', 'bad.py', idle())
    expect(result).toMatchObject({ ok: false, error: { kind: 'exception', message: "name 'WAL' is not defined" } })
  })

  it('queries the folder of its last good build, or the one it is told', async () => {
    const kernel = start()
    await expect(kernel.query('describe', { ref: 'assembly:placeholder' })).rejects.toMatchObject({ kind: 'no_build' })
    await kernel.build('/p/box', 'box.py', idle())
    expect(await kernel.query('describe', { ref: 'assembly:placeholder' })).toMatchObject({ kind: 'part', faceCount: 6 })
    expect(await kernel.query('echo', {})).toMatchObject({ dir: '/p/box' })
    // A build that fails keeps the folder of the good one.
    await kernel.build('/p/lid', 'bad.py', idle())
    expect(await kernel.query('echo', {})).toMatchObject({ dir: '/p/box' })
    expect(await kernel.query('echo', {}, { dir: '/p/other' })).toMatchObject({ dir: '/p/other' })
  })

  it("rejects a query with the engine's kind and words", async () => {
    const kernel = start()
    await kernel.build('/p/box', 'box.py', idle())
    const error = await kernel.query('describe', { ref: 'assembly:placeholder/F9' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(KernelError)
    expect(error).toMatchObject({ kind: 'bad_ref', message: 'assembly:placeholder has 6 faces, F0 to F5; there is no F9' })
  })

  it('answers measure and nearest', async () => {
    const kernel = start()
    await kernel.build('/p/box', 'box.py', idle())
    expect(await kernel.query('measure', { kind: 'volume', a: { ref: 'assembly:placeholder' } })).toMatchObject({ value: 8000, unit: 'mm3' })
    expect(await kernel.query('nearest', { layout: 'assembly', anchors: [{ part: 'placeholder', point: [0, 0, 30] }] })).toMatchObject({ anchors: [{ found: true, ref: 'placeholder/F5' }] })
  })

  describe("overrides and what a build tells of the model's Params", () => {
    it('sends the overrides, and gets back the params, what was applied and what was dropped', async () => {
      const result = await start().build('/p/box', 'box.py', idle(), { size: 30, gone: 1 })
      if (!result.ok) throw new Error(result.error.message)
      expect(result.scene.applied).toEqual({ size: 30 })
      expect(result.scene.dropped).toEqual([{ name: 'gone', reason: "the model's Params has no such field" }])
      expect(result.scene.params).toEqual([
        { name: 'size', type: 'float', default: 20, value: 30, literal: true, editable: 'float', choices: null, metadata: { min: 5, max: 50, step: 1 }, unit: null, doc: 'the side of the cube, mm' }
      ])
      expect(result.scene.checks).toEqual([])
    })

    it('sends no overrides at all when there are none', async () => {
      for (const overrides of [undefined, {}]) {
        const result = await start().build('/p/box', 'box.py', idle(), overrides)
        expect(result).toMatchObject({ ok: true, scene: { applied: {}, dropped: [], params: [{ value: 20 }] } })
        // The stand-in tells back what it was sent.
        expect(result).not.toHaveProperty('scene.sentOverrides')
      }
    })

    it("tells the model's checks, measured", async () => {
      const result = await start().build('/p/box', 'checked.py', idle())
      if (!result.ok) throw new Error(result.error.message)
      expect(result.scene.checks).toMatchObject([
        { name: 'one solid', kind: 'solids', args: { a: 'placeholder', equals: 1 }, value: 1, bounds: { min: 1, max: 1 }, pass: true, status: 'pass' },
        { name: 'walls', kind: 'thin', args: { a: 'placeholder', min: 25 }, value: 20, bounds: { min: 25, max: null }, pass: false, status: 'fail' }
      ])
    })

    it('tells why a failed build failed, where the engine diagnosed it', async () => {
      const result = await start().build('/p/box', 'fillet.py', idle())
      expect(result).toMatchObject({ ok: false, error: { kind: 'exception', diagnosis: { operation: 'fillet', size: 30, edgeCount: 1, frame: 'local' } } })
    })
  })

  describe('a trial', () => {
    const size = [{ name: 'measure', args: { kind: 'volume', a: { ref: 'assembly:placeholder' } } }, { name: 'nope', args: {} }]

    it('builds with the overrides, answering the scene, what each face is and what was asked', async () => {
      const kernel = start()
      const result = await kernel.trial('/p/box', 'box.py', { size: 30 }, idle(), size)
      if (!result.ok) throw new Error(result.error.message)
      expect(result.scene).toMatchObject({ applied: { size: 30 }, layouts: ['assembly'] })
      expect([result.scene.glb, result.scene.layout]).toEqual([undefined, undefined])
      expect(result.facePrints.parts.placeholder).toHaveLength(6)
      expect(result.facePrints.parts.placeholder[5]).toEqual({ type: 'plane', area: 400, center: [0, 0, 10], normal: [0, 0, 1], box: [[-10, -10, 10], [10, 10, 10]], at: [0, 0, 10], atNormal: [0, 0, 1] })
      expect(result.facePrints.edges!.placeholder).toHaveLength(12)
      expect(result.answers).toMatchObject([{ ok: true, result: { value: 8000 } }, { ok: false, error: { kind: 'bad_request' } }])
      // Nothing of it is kept: there is still no build to query.
      await expect(kernel.query('describe', { ref: 'assembly:placeholder' }, { dir: '/p/box' })).rejects.toMatchObject({ kind: 'no_build' })
    })

    it('that fails says why', async () => {
      expect(await start().trial('/p/box', 'bad.py', {}, idle())).toMatchObject({ ok: false, error: { kind: 'exception', message: "name 'WAL' is not defined" } })
    })

    it('whose signal aborts is cancelled, and the engine goes on', async () => {
      const kernel = start()
      const before = await pidOf(kernel)
      const stop = new AbortController()
      const running = kernel.trial('/p/box', 'hang.py', {}, stop.signal)
      stop.abort()
      expect(await running).toEqual({ ok: false, error: { kind: 'cancelled', message: 'the trial was cancelled' } })
      expect(await kernel.trial('/p/box', 'box.py', {}, idle())).toMatchObject({ ok: true })
      expect(await pidOf(kernel)).toBe(before)
    })

    it('starts nothing for a signal that has aborted already', async () => {
      const stop = new AbortController()
      stop.abort()
      expect(await start().trial('/p/box', 'box.py', {}, stop.signal)).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
    })

    it('waits for no build: it is refused while one runs, and a build ends the one that runs', async () => {
      const kernel = start()
      const stop = new AbortController()
      const building = kernel.build('/p/box', 'hang.py', stop.signal)
      expect(await kernel.trial('/p/box', 'box.py', {}, idle())).toEqual({ ok: false, error: { kind: 'busy', message: 'a build is running; a trial waits for it' } })
      stop.abort()
      await building

      const late = new AbortController()
      const trying = kernel.trial('/p/box', 'hang.py', {}, late.signal)
      const next = kernel.build('/p/box', 'long.py', idle())
      expect(await trying).toEqual({ ok: false, error: { kind: 'cancelled', message: 'a build started' } })
      // Its signal aborting late ends nothing: the build goes on.
      late.abort()
      expect(await next).toMatchObject({ ok: true })
    })

    it('is one at a time', async () => {
      const kernel = start()
      const stop = new AbortController()
      const first = kernel.trial('/p/box', 'hang.py', {}, stop.signal)
      expect(await kernel.trial('/p/box', 'box.py', {}, idle())).toEqual({ ok: false, error: { kind: 'busy', message: 'another trial is running' } })
      stop.abort()
      await first
    })
  })

  describe('a query that answers a file', () => {
    const asked = { format: 'stl', layout: 'assembly', parts: ['placeholder'] }

    it('gives the file beside its result', async () => {
      const kernel = start()
      await kernel.build('/p/box', 'box.py', idle())
      const { result, blob } = await kernel.queryFile('export', asked, { dir: '/p/box' })
      expect(result).toMatchObject({ format: 'stl', layout: 'assembly', bytes: blob.byteLength })
      expect(blob.toString('utf8')).toBe('stand-in stl of placeholder\n')
    })

    it('gives an export longer than another query', async () => {
      const kernel = start('normal', { queryTimeoutMs: 100, graceMs: 20 })
      await kernel.build('/p/box', 'slow_answer.py', idle())
      await expect(kernel.queryFile('export', asked, { dir: '/p/box' })).resolves.toMatchObject({ result: { format: 'stl' } })
      await expect(kernel.query('measure', { kind: 'volume', a: { ref: 'assembly:placeholder' } }, { dir: '/p/box' })).rejects.toMatchObject({ kind: 'timeout' })
    })

    it("gives an export the engine's own time for it", () => {
      const source = readFileSync(join(__dirname, '../engine/src/torno_kernel/supervisor.py'), 'utf8')
      expect(Number(/^EXPORT_TIMEOUT = (\d+)/m.exec(source)?.[1]) * 1000).toBe(EXPORT_TIMEOUT_MS)
    })
  })

  it('retries a query once when a newer build replaced the one it was sent to', async () => {
    const kernel = start()
    expect(await kernel.query('cancelled-once', {}, { dir: '/p/box' })).toMatchObject({ name: 'cancelled-once' })
    await expect(kernel.query('always-cancelled', {}, { dir: '/p/box' })).rejects.toMatchObject({ kind: 'cancelled' })
  })

  describe('cancel', () => {
    it('cancels a build whose signal aborts, and the engine goes on', async () => {
      const kernel = start()
      const stop = new AbortController()
      const running = kernel.build('/p/box', 'hang.py', stop.signal)
      stop.abort()
      expect(await running).toEqual({ ok: false, error: { kind: 'cancelled', message: 'the build was cancelled' } })
      // The engine was told: nothing is building in it.
      await expect.poll(() => kernel.stderrTail()).toContain('cancelled the running build')
      expect(await kernel.build('/p/box', 'box.py', idle())).toMatchObject({ ok: true })
    })

    it('sends nothing for a signal that has aborted already', async () => {
      const kernel = start()
      expect(await kernel.build('/p/box', 'die.py', AbortSignal.abort())).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
      await kernel.ready
      expect(kernel.stderrTail()).not.toContain('building')
    })

    it('does not cancel a newer build when the signal of one it replaced aborts late', async () => {
      const kernel = start()
      const first = new AbortController()
      const replaced = kernel.build('/p/a', 'hang.py', first.signal)
      const newer = kernel.build('/p/a', 'slow.py', idle())
      expect(await replaced).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
      first.abort()
      expect(await newer).toMatchObject({ ok: true })
    })
  })

  describe('a crash', () => {
    it('fails what is pending and restarts the engine once', async () => {
      const kernel = start()
      const before = await pidOf(kernel)
      const query = kernel.query('hang', {}, { dir: '/p/a' }).catch((e: unknown) => e)
      const build = await kernel.build('/p/a', 'die.py', idle())
      expect(build).toMatchObject({ ok: false, error: { kind: 'crash', message: 'the engine exited with status 3' } })
      expect(await query).toMatchObject({ kind: 'crash' })
      expect(await pidOf(kernel)).not.toBe(before)
      // What it held went with it.
      await expect(kernel.query('describe', {})).rejects.toMatchObject({ kind: 'no_build' })
    })

    it('does not restart it a second time within 30 s; the next build starts it again', async () => {
      const kernel = start()
      await kernel.build('/p/a', 'die.py', idle())
      await kernel.build('/p/a', 'die.py', idle())
      await expect(kernel.query('echo', {}, { dir: '/p/a' })).rejects.toMatchObject({ kind: 'crash', message: 'the engine stopped' })
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true })
    })

    it('restarts it again when the last exit was more than 30 s ago', async () => {
      const kernel = start()
      const real = Date.now
      let later = 0
      vi.spyOn(Date, 'now').mockImplementation(() => real() + later)
      await kernel.build('/p/a', 'die.py', idle())
      later = 31_000
      await kernel.build('/p/a', 'die.py', idle())
      expect(await kernel.query('echo', {}, { dir: '/p/a' })).toMatchObject({ dir: '/p/a' })
    })

    it('rejects ready, with what it last said, when the engine never starts', async () => {
      const kernel = start('die-at-start')
      await expect(kernel.ready).rejects.toMatchObject({ kind: 'crash', message: 'ModuleNotFoundError: no module named build123d' })
    })

    it('fails a build of an engine that never starts with what it last said', async () => {
      const kernel = start('die-at-start')
      expect(await kernel.build('/p/a', 'box.py', idle())).toEqual({ ok: false, error: { kind: 'crash', message: 'ModuleNotFoundError: no module named build123d' } })
    })

    it('reports a command that cannot be run the same way', async () => {
      const kernel = start('normal', { spec: () => ({ command: ['/nonexistent/molda-uv'] }) })
      await expect(kernel.ready).rejects.toMatchObject({ kind: 'crash', message: expect.stringContaining('could not run /nonexistent/molda-uv') })
    })

    it('fails the pending build when the engine sends a reply that cannot be read', async () => {
      const kernel = start()
      expect(await kernel.build('/p/a', 'nan.py', idle())).toMatchObject({ ok: false, error: { kind: 'crash', message: 'the engine sent a reply that could not be read' } })
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true })
    })
  })

  describe('a stuck engine', () => {
    it('is killed when it does not answer the cancel of a build, and holds nothing afterwards', async () => {
      const kernel = start('normal', { graceMs: 100 })
      const before = await pidOf(kernel)
      await kernel.build('/p/a', 'box.py', idle())
      const stop = new AbortController()
      const running = kernel.build('/p/a', 'wedged.py', stop.signal)
      stop.abort()
      expect(await running).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
      expect(kernel.running).toBe(false)
      await expect.poll(() => alive(before)).toBe(false)
      // So that a measurement builds it again, rather than being refused.
      await expect(kernel.query('describe', {}, { dir: '/p/a' })).rejects.toMatchObject({ kind: 'no_build' })
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true })
      expect(await pidOf(kernel)).not.toBe(before)
    })

    it('is left alone when it answers the cancel in time', async () => {
      const kernel = start('normal', { graceMs: 150 })
      const before = await pidOf(kernel)
      const stop = new AbortController()
      const running = kernel.build('/p/a', 'hang.py', stop.signal)
      stop.abort()
      await running
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(await pidOf(kernel)).toBe(before)
    })
  })

  describe('a timeout', () => {
    it("gives the engine less than the app's 10 minutes, so that its own word of it comes first", async () => {
      const result = await start().build('/p/a', 'box.py', idle())
      expect(result).toMatchObject({ ok: true, scene: { timeout: 590 } })
    })

    it('tells the engine how long a build may take', async () => {
      const kernel = start('normal', { buildTimeoutMs: 7000 })
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true, scene: { timeout: 7 } })
    })

    it('ends a build the engine never answers, and ends that engine with it', async () => {
      const kernel = start('normal', { buildTimeoutMs: 150, graceMs: 50 })
      const before = await pidOf(kernel)
      expect(await kernel.build('/p/a', 'hang.py', idle())).toEqual({ ok: false, error: { kind: 'timeout', message: 'the engine did not answer the build in 0.15 s' } })
      await expect.poll(() => alive(before)).toBe(false)
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true })
    })

    it('gives up on a query the engine never answers, and leaves the engine alone', async () => {
      // The limit is every query's: the ones answered, the first of which waits for the engine to start, need room under it.
      const kernel = start('normal', { queryTimeoutMs: 1500, graceMs: 50 })
      const before = await pidOf(kernel)
      await expect(kernel.query('hang', {}, { dir: '/p/a' })).rejects.toMatchObject({ kind: 'timeout', message: 'the engine did not answer the query in 1.5 s' })
      expect(await pidOf(kernel)).toBe(before)
    })
  })

  describe('an engine that may not be started', () => {
    /** The host's refusal, while there is one. */
    const unless = (why: () => string | null) => () => {
      const words = why()
      if (words !== null) throw new Error(words)
      return standIn()
    }

    it('starts nothing, fails builds and queries with the reason, and starts once the reason is gone', async () => {
      let why: string | null = 'The Python environment is not made yet.'
      const kernel = start('normal', { spec: unless(() => why) })
      expect(kernel.running).toBe(false)
      await expect(kernel.ready).rejects.toMatchObject({ kind: 'not_ready', message: why })
      expect(await kernel.build('/p/a', 'box.py', idle())).toEqual({ ok: false, error: { kind: 'not_ready', message: why } })
      await expect(kernel.query('echo', {}, { dir: '/p/a' })).rejects.toMatchObject({ kind: 'not_ready', message: why })
      expect(kernel.running).toBe(false)
      why = null
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true })
    })

    it('is not restarted after a crash either', async () => {
      let why: string | null = null
      const kernel = start('normal', { spec: unless(() => why) })
      await kernel.ready
      why = 'gone'
      await kernel.build('/p/a', 'die.py', idle())
      expect(kernel.running).toBe(false)
    })

    // As when the host has released the toolkit, or is quitting: it ends the engine, and refuses another.
    it('that the host ends, and will not start again, answers in the words of the refusal', async () => {
      let why: string | null = null
      const engines: Engine[] = []
      const kernel = start('normal', {
        engine: {
          start: ((spec: RawSpec) => {
            if (why !== null) throw new Error(why)
            const engine = testEngine.start(spec)
            engines.push(engine)
            return engine
          }) as MainHost['engine']['start']
        }
      })
      await kernel.ready
      why = 'MOLDA is quitting: no engine is started now'
      await engines[0].dispose()
      await expect.poll(() => kernel.running).toBe(false)
      expect(await kernel.build('/p/a', 'box.py', idle())).toEqual({ ok: false, error: { kind: 'not_ready', message: why } })
      expect(engines).toHaveLength(1)
    })
  })

  it('is an engine of the host, in its folder, with the environment it is given and no bytecode', async () => {
    const started = vi.spyOn(testEngine, 'start')
    const kernel = start('env', { spec: () => ({ ...standIn('env'), env: { UV_PROJECT_ENVIRONMENT: '/e/torno' } }) })
    await kernel.ready
    expect(started.mock.calls).toEqual([
      [{ command: standIn('env').command, cwd: tmpdir(), env: { UV_PROJECT_ENVIRONMENT: '/e/torno', PYTHONDONTWRITEBYTECODE: '1' } }]
    ])
    await expect.poll(() => kernel.stderrTail()).toContain('bytecode=1 environment=/e/torno')
  })

  it('hands the host the reads its spec names, which a container mounts', async () => {
    const started = vi.spyOn(testEngine, 'start')
    const kernel = start('normal', { spec: () => ({ ...standIn(), reads: ['/usr/share/fonts'] }) })
    await kernel.ready
    expect(started.mock.calls[0]![0]).toMatchObject({ reads: ['/usr/share/fonts'] })
  })

  // The host ends a container's engine when the project it mounts closes, and one started then would mount no project.
  describe('in a container', () => {
    const contained = { contained: () => true }

    it('is not started again by itself once it has been ready: the next build starts one', async () => {
      const started = vi.spyOn(testEngine, 'start')
      const kernel = start('normal', contained)
      await kernel.ready
      const build = await kernel.build('/p/a', 'die.py', idle())
      expect(build).toMatchObject({ ok: false, error: { kind: 'crash' } })
      expect(kernel.running).toBe(false)
      expect(started).toHaveBeenCalledTimes(1)
      expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: true })
      expect(started).toHaveBeenCalledTimes(2)
    })

    it('is started again, as natively, when it ended before it was ever ready: whoever waits for it hears the next', async () => {
      let starts = 0
      const kernel = start('normal', { ...contained, spec: () => standIn(starts++ === 0 ? 'die-at-start' : 'normal') })
      expect(await kernel.ready).toEqual({ versions: { build123d: '0.13.0', python: '3.12.0' } })
      expect(starts).toBe(2)
    })
  })

  it('on dispose cancels what is pending, ends the engine and does not start it again', async () => {
    const kernel = start()
    const pid = await pidOf(kernel)
    const build = kernel.build('/p/a', 'hang.py', idle())
    const query = kernel.query('hang', {}, { dir: '/p/a' }).catch((e: unknown) => e)
    await kernel.dispose()
    expect(await build).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
    expect(await query).toMatchObject({ kind: 'cancelled' })
    expect(alive(pid)).toBe(false)
    expect(await kernel.build('/p/a', 'box.py', idle())).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
    expect(kernel.running).toBe(false)
  })

  it('ends an engine that will not leave, and what it started', async () => {
    const kernel = start('stubborn')
    await kernel.ready
    await expect.poll(() => /child (\d+)/.exec(kernel.stderrTail())?.[1]).toBeDefined()
    const child = Number(/child (\d+)/.exec(kernel.stderrTail())![1])
    const pid = await pidOf(kernel)
    await kernel.dispose()
    expect(alive(pid)).toBe(false)
    await expect.poll(() => alive(child)).toBe(false)
  })
})

describe('the stand-in', () => {
  const LAYOUT = 'assembly'
  const part = 'placeholder'
  const scan = { id: 'S1', path: '/p/s.bin', transform: { t: [1, 2, 3], q: [0, 0, 0, 1], s: 1 } }
  const exportAsked = { format: 'step', layout: LAYOUT, parts: [part] }
  /** What each query of the engine is asked, and something the stand-in's answer must hold. */
  const asked: Record<string, [object, object]> = {
    describe: [{ ref: 'assembly:placeholder/F5' }, { type: 'plane' }],
    nearest: [{ layout: LAYOUT, anchors: [{ part, point: [0, 0, 30] }] }, { anchors: [{ ref: 'placeholder/F5' }] }],
    outline: [{ ref: 'assembly:placeholder/F5' }, { normal: [0, 0, 1] }],
    measure: [{ kind: 'area', a: { ref: 'assembly:placeholder' } }, { value: 2400 }],
    section: [{ layout: LAYOUT, plane: { origin: [0, 0, 0], normal: [0, 0, 1] } }, { parts: [{ part, area: 400 }] }],
    check: [{ kind: 'bed', layout: LAYOUT, size: [10, 30, 30] }, { fits: false, over: [10, 0, 0] }],
    scan_clash: [{ layout: LAYOUT, part, scan }, { scan: 'S1', inside: { count: 3 }, handed: scan }],
    scan_deviation: [{ layout: LAYOUT, part, scan }, { distance: { max: 0.5 }, handed: scan }],
    scan_section: [{ layout: LAYOUT, plane: { origin: [0, 0, 0], normal: [0, 0, 1] }, scan }, { segments: 3, handed: scan }],
    export: [exportAsked, { format: 'step', bytes: 'stand-in step of placeholder\n'.length }],
    export_check: [{ ...exportAsked, path: '/p/nowhere' }, { passed: false }],
    try_fillet: [{ part: 'assembly:placeholder', edges: ['placeholder/E3'], radius: 25 }, { works: false, edges: [{ ref: 'placeholder/E3' }] }],
    selectors: [{ layout: LAYOUT, refs: ['placeholder/F5'] }, { selectors: [{ selector: { expression: 'part.faces().sort_by(Axis.Z)[-1]' } }] }],
    refind: [
      { layout: LAYOUT, members: [{ part, kind: 'face', point: [0, 0, 10.2], within: 0.5 }, { part, kind: 'face', point: [0, 0, 40], within: 0.5 }] },
      { members: [{ found: 'nearest', ref: 'placeholder/F5' }, { found: 'lost' }] }
    ],
    face_prints: [{ layout: LAYOUT }, { parts: { placeholder: expect.any(Array) } }],
    bed: [{ layout: LAYOUT, part, down: [0, 0, -1] }, { face: 4, area: 400 }],
    laid_out: [{ downs: {}, bed: null }, { pieces: ['placeholder'] }],
    solids: [{ layout: 'assembly', dir: '/tmp/torno-kernel-test-solids' }, { parts: ['placeholder'] }],
    face: [{ layout: LAYOUT, ref: 'placeholder/F5' }, { type: 'plane', centre: [0, 0, 10], outline: expect.any(Array), mesh: { triangles: [0, 1, 2, 0, 2, 3] } }],
    faces: [{ layout: LAYOUT, direction: [0, 0, 1] }, { total: 6, matched: 1, faces: [{ ref: 'placeholder/F5', type: 'plane', normal: [0, 0, 1], centre: [0, 0, 10] }] }],
    surfaces: [{ layout: LAYOUT }, { parts: { placeholder: { '5': { type: 'plane', at: [0, 0, 10], normal: [0, 0, 1] } } } }]
  }

  it('answers every query the engine has', async () => {
    const source = readFileSync(join(__dirname, '../engine/src/torno_kernel/queries.py'), 'utf8')
    const said = /the queries are ([^"]+)"\s*\n\s*"([^"]+)"\s*\n\s*"([^"]+)"/.exec(source)
    const engine = said!.slice(1).join('').split(/, | and /).filter(Boolean)
    expect(engine.sort()).toEqual(Object.keys(asked).sort())
    const kernel = start()
    await kernel.build('/p/box', 'box.py', idle())
    for (const [name, [args, answer]] of Object.entries(asked)) {
      expect(await kernel.query(name, args, { dir: '/p/box' }), name).toMatchObject(answer)
    }
  })

  it('says in the engine’s words that nothing of a cube lies on the bed along a way that is no axis', async () => {
    const kernel = start()
    await kernel.build('/p/box', 'box.py', idle())
    expect(await kernel.query('bed', { layout: LAYOUT, part, down: [0, 1, -1] }, { dir: '/p/box' })).toEqual({
      face: null,
      area: 0,
      why: 'No flat face of placeholder lies on the bed with (0, 0.707, -0.707) down'
    })
  })

  it('numbers the faces of a part as the model says, and has none of one the model leaves out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'molda-torno-faces-'))
    // The cube's faces 2 and 5 change places, and face 4 is gone.
    writeFileSync(join(dir, 'box.py'), '# stand-in: fine\n# stand-in-faces: [0,1,5,3,2]\n')
    const kernel = start()
    const built = (await kernel.build(dir, 'box.py', idle())) as { ok: true; scene: { parts: Array<{ faceCount: number }> } }
    expect(built.scene.parts[0].faceCount).toBe(5)
    const prints = (await kernel.query('face_prints', { layout: LAYOUT }, { dir })) as { parts: Record<string, Array<{ center: number[] }>> }
    expect(prints.parts[part].map((face) => face.center)).toEqual([[-10, 0, 0], [10, 0, 0], [0, 0, 10], [0, 10, 0], [0, -10, 0]])
    const members = [[0, 0, 10], [0, 0, -10]].map((point) => ({ part, kind: 'face', point, within: 0.5 }))
    expect(await kernel.query('refind', { layout: LAYOUT, members }, { dir })).toMatchObject({ members: [{ ref: 'placeholder/F2' }, { found: 'lost' }] })
    rmSync(dir, { recursive: true, force: true })
  })

  it('checks the file an export made', async () => {
    const kernel = start()
    await kernel.build('/p/box', 'box.py', idle())
    const { blob } = await kernel.queryFile('export', exportAsked, { dir: '/p/box' })
    const path = join(mkdtempSync(join(tmpdir(), 'molda-torno-export-')), 'box.step')
    writeFileSync(path, blob)
    expect(await kernel.query('export_check', { ...exportAsked, path }, { dir: '/p/box' })).toMatchObject({ passed: true, problems: [] })
    rmSync(dirname(path), { recursive: true, force: true })
  })

  it('imports a scan as the import process does: one line of JSON, and a mesh where it was told to put one', () => {
    const folder = mkdtempSync(join(tmpdir(), 'molda-torno-scans-'))
    const [source, out] = [join(folder, 'box.stl'), join(folder, 'mesh.bin')]
    writeFileSync(source, 'a mesh')
    const run = (...args: string[]) => spawnSync(process.execPath, [FAKE, 'scans', ...args], { encoding: 'utf8' })
    const imported = run('import', source, out, '--unit', 'cm')
    expect(imported.status).toBe(0)
    expect(JSON.parse(imported.stdout)).toMatchObject({ ok: true, unit: 'cm', up: 'z', assumed: { unit: false, up: true }, triangles: 12, source: { bytes: 6 } })
    expect(readFileSync(out).subarray(0, 8).toString()).toBe('TORNOSCN')
    expect(readFileSync(out).byteLength).toBe(64 + 8 * 12 + 12 * 12)
    const refused = run('import', join(folder, 'cloud.xyz'), out)
    expect(refused.status).toBe(1)
    expect(JSON.parse(refused.stdout)).toEqual({ ok: false, error: { kind: 'bad_request', message: 'cloud.xyz is not a mesh torno reads: .glb, .gltf, .obj, .ply or .stl' } })
    rmSync(folder, { recursive: true, force: true })
  })
})

describe('isBusy', () => {
  // The busy answer has the kind of a real timeout and is told apart by its words alone.
  it("knows the sentence the engine's supervisor really writes", () => {
    const source = readFileSync(join(__dirname, '../engine/src/torno_kernel/supervisor.py'), 'utf8')
    const said = /f"the build of \{dir\} (is still busy with a query it did not answer) "/.exec(source)
    expect(said).not.toBeNull()
    expect(isBusy(new KernelError('timeout', `the build of /tmp/x ${said![1]} within 30 s; ask again when it has`))).toBe(true)
  })

  it('is not a query that took too long itself', () => {
    expect(isBusy(new KernelError('timeout', 'the engine did not answer the query in 30 s'))).toBe(false)
  })
})
