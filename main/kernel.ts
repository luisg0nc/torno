// The toolkit's side of the engine: a Python process that speaks frames (`frames.ts`) on its pipes. The app starts it,
// its pipes are spoken over here, and the app ends it with the toolkit and with itself. When it is started
// again is decided here.

import type { Engine, MainHost, Vec3 } from '@molda/sdk'
import { encodeFrame, FrameDecoder } from './frames'

/** A second unexpected exit this soon after the first is not retried. */
const RESTART_WINDOW_MS = 30_000
/** Less than the app gives a build (10 minutes), so that the engine's own word of a timeout comes first. */
const BUILD_TIMEOUT_MS = 590_000
/** What the engine itself gives a query. */
const QUERY_TIMEOUT_MS = 30_000
/** What it gives one that makes a file of the build or reads it back (`EXPORT_TIMEOUT` in supervisor.py). */
export const EXPORT_TIMEOUT_MS = 120_000
const EXPORTS = ['export', 'export_check']
/** Time the engine has, past a timeout of its own or after a cancel, to answer before it is given up on. */
const GRACE_MS = 1_000

export interface EngineError {
  kind: string
  message: string
  traceback?: string
  /** What the model printed. */
  output?: string
  /** Why a fillet, a chamfer or a boolean failed, of a build that failed in one (`engine/src/torno_kernel/diagnose.py`). */
  diagnosis?: Record<string, unknown>
}

/** Values for fields of the model's `Params`, by name, to build with instead of the file's defaults. */
export type Overrides = Record<string, number | boolean | string>
/** By the id of an item a model reads, the folder of the solids its newest good build wrote (`reads.ts`). */
export type ReadFolders = Record<string, string>

/** A field of the model's `Params`, as `read_params` (`engine/src/torno_kernel/loader.py`) tells it. */
export interface ParamField {
  name: string
  /** As written in the source. */
  type: string
  default: unknown
  /** What the build used: `default` unless an override was applied. */
  value: unknown
  /** Whether the default in the source is a literal. */
  literal: boolean
  /** What an override may be; null when none is offered. */
  editable: 'float' | 'int' | 'bool' | 'choice' | null
  choices: Array<number | boolean | string> | null
  metadata: { min?: number; max?: number; step?: number }
  unit: string | null
  doc: string | null
}

export interface DroppedOverride {
  name: string
  reason: string
}

/** One of the model's own `checks(p)`, measured (`_model_checks` in `engine/src/torno_kernel/worker.py`). */
export interface ModelCheck {
  name: string
  kind: string
  /** What the declaration says besides its name and kind, its parts by their node names. */
  args: Record<string, unknown>
  /** Null when none was measured. */
  value: number | null
  unit: string
  /** Null for no bound. */
  bounds: { min: number | null; max: number | null }
  pass: boolean
  /** `error`: it could not be measured. */
  status: 'pass' | 'fail' | 'error' | 'not run'
  layout?: string
  exact?: boolean
  how?: string
  /** Of an `error` and a `not run`. */
  reason?: string
}

/** What a face is, to be held against the faces of another build (`engine/src/torno_kernel/faceprints.py`). */
export interface FacePrint {
  type: string
  area: number
  center: Vec3
  normal: Vec3 | null
  box: [Vec3, Vec3]
  /** A point that is on the face, and the outward normal there: the centre need not be on it, as of a ring. */
  at?: Vec3
  atNormal?: Vec3 | null
}

/** What an edge is. `at` is the point half way along it, and null of an edge with no curve. */
export interface EdgePrint {
  type: string
  length: number
  box: [Vec3, Vec3]
  at: Vec3 | null
}

/** The prints of each part's faces and edges, in the order of the faces and of the edges. */
export interface FacePrints {
  parts: Record<string, FacePrint[]>
  edges?: Record<string, EdgePrint[]>
}

export interface PartInfo {
  key: string
  /** The part's node name, which refs and queries use: `engine/src/torno_kernel/glb.py` makes it of the model's. */
  name: string
  layout: string
  faceCount: number
  edgeCount: number
  /** How far the engine moved the part for display, if it did (`engine/src/torno_kernel/arrange.py`). */
  arranged?: number[]
  [fact: string]: unknown
}

/** What the engine says of a build; the buffers of each part's mesh lie in the build's blob. */
export interface EngineScene {
  model: string
  layouts: string[]
  parts: PartInfo[]
  /** Where the `.glb` lies in the build's blob. This and the two below are absent of a model with nothing in it. */
  glb?: { offset: number; length: number }
  /** The ref map beside it, as the app reads one. */
  refMap?: {
    format: 1
    nodes: Record<string, string>
    ranges: Array<{ node: string; from: number; to: number; ref: string }>
    /** Another name for what the map names: a tag of faces, `<part>/@<tag>`, leads to the faces of it that the map names. */
    aliases?: Record<string, string[]>
  }
  /** The layout the two are of. */
  layout?: string
  /**
   * The model's groups of parts that the layout has parts of, with the node and the rest of the ref (`<node>/*`) the ref
   * map names each by, and their parts by node name. Empty of a model with none, and absent of a scene with no layout.
   */
  groups?: Array<{ name: string; node: string; ref: string; parts: string[] }>
  /**
   * The `.glb` of each layout after the first that is not `print`, where it lies in the build's blob: looking only, no
   * refs (`engine/src/torno_kernel/layouts.py`). Absent of a model with none.
   */
  layoutGlbs?: Record<string, { offset: number; length: number }>
  /** Why a layout of `layouts` has no `.glb` in `layoutGlbs`, in words. */
  layoutProblems?: Record<string, string>
  params: ParamField[]
  /** The overrides the build took, and those it did not, with why. */
  applied: Overrides
  dropped: DroppedOverride[]
  checks: ModelCheck[]
  seconds: number
  output: string
}

export type BuildResult = { ok: true; scene: EngineScene; blob: Buffer } | { ok: false; error: EngineError }

/** One query of a trial, and its answer. */
export interface TrialQuery {
  name: string
  args: object
}
export type TrialAnswer = { ok: true; result: unknown } | { ok: false; error: EngineError }

/**
 * A trial's scene has no `glb` and no `layout`: nothing of it is drawn. Its face prints are of the first of its
 * `layouts`, the one a build draws. `answers` are in the order of the queries.
 */
export type TrialResult = { ok: true; scene: EngineScene; facePrints: FacePrints; answers: TrialAnswer[] } | { ok: false; error: EngineError }

export class KernelError extends Error {
  constructor(
    readonly kind: string,
    message: string
  ) {
    super(message)
    this.name = 'KernelError'
  }
}

/**
 * Whether a query was answered at once because the worker that holds the build is still busy with one it was given up
 * on (`_query` in engine/src/torno_kernel/supervisor.py). It has the kind of a query that took too long itself, and is
 * told apart by its words: this one says nothing of what was asked, and is worth asking again.
 */
export function isBusy(e: unknown): boolean {
  if (!(e instanceof Error) || (e instanceof KernelError && e.kind !== 'timeout')) return false
  return /\bis still busy with a query it did not answer\b/.test(e.message)
}

export interface EngineSpec {
  command: string[]
  env?: Record<string, string>
  /** Whole paths the engine reads outside what MOLDA mounts, where it runs in a container (`fonts.ts`). Natively nothing. */
  reads?: string[]
}

export interface KernelOptions {
  /** The app's engines, which start the process and own it. */
  engine: Pick<MainHost['engine'], 'start'>
  /** What to run. Asked before every start: it throws, in words, why the engine may not be started now. */
  spec: () => EngineSpec
  cwd: string
  /**
   * Whether the engine runs in a container now. One that was ready and exits is then not started again until it is next
   * needed: the host ends a container's engine when the project it mounts closes, and one started then would mount none.
   */
  contained?: () => boolean
  buildTimeoutMs?: number
  /** Of every query but an export, which has `EXPORT_TIMEOUT_MS`. */
  queryTimeoutMs?: number
  graceMs?: number
}

type Pending = { timer: NodeJS.Timeout } & (
  | { type: 'build'; dir: string; cancelled?: boolean; resolve: (result: BuildResult) => void }
  | { type: 'trial'; cancelled?: boolean; resolve: (result: TrialResult) => void }
  | { type: 'query'; resolve: (reply: { result: unknown; blob: Buffer }) => void; reject: (e: KernelError) => void }
)

const failure = (kind: string, message: string): { ok: false; error: EngineError } => ({ ok: false, error: { kind, message } })
const cancelledBuild = (): BuildResult => failure('cancelled', 'the build was cancelled')
const cancelledTrial = (): TrialResult => failure('cancelled', 'the trial was cancelled')
const seconds = (ms: number): string => `${ms / 1000} s`
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const lastLine = (said: string): string => said.split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? ''

/**
 * One engine process. It builds one model at a time: a build started while another runs cancels it. It keeps the last
 * good build of each folder to answer queries about. It is started when it is made, started again once if it exits
 * unexpectedly, and after a second exit within 30 s only by the next build.
 */
export class Kernel {
  /** The first start. Rejects if the engine stops for good before it is ever ready, or may not be started. */
  readonly ready: Promise<{ versions: Record<string, string> }>
  private readyResolve!: (r: { versions: Record<string, string> }) => void
  private readyReject!: (e: KernelError) => void
  private proc: Engine | null = null
  /** The one started last, whether or not it is still there: what the engine last wrote is read from it. */
  private latest: Engine | null = null
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private lastBuilt: string | null = null
  private heardReady = false
  /** Some process of it has said it was ready. */
  private wasReady = false
  private dropped = false
  private lastExitAt: number | null = null
  private disposed: Promise<void> | null = null

  constructor(private readonly opts: KernelOptions) {
    this.ready = new Promise((resolve, reject) => {
      this.readyResolve = resolve
      this.readyReject = reject
    })
    this.ready.catch(() => {}) // not every caller awaits `ready`
    const why = this.start()
    if (why !== null) this.readyReject(new KernelError('not_ready', why))
  }

  /** There is a process for the engine. */
  get running(): boolean {
    return this.proc !== null
  }

  /**
   * Builds `dir/model`. Never rejects. Aborting `signal` cancels it, and it is answered once the engine has answered the
   * cancel, or has been killed for not doing so. One the engine ended well all the same is answered as it ended.
   * A trial that runs is ended by it.
   */
  build(dir: string, model: string, signal: AbortSignal, overrides: Overrides = {}, reads: ReadFolders = {}): Promise<BuildResult> {
    if (this.disposed || signal.aborted) return Promise.resolve(cancelledBuild())
    const why = this.proc ? null : this.start()
    if (why !== null) return Promise.resolve(failure('not_ready', why))
    this.endTrials()
    return new Promise((resolve) => {
      const id = this.nextId++
      const timeout = this.opts.buildTimeoutMs ?? BUILD_TIMEOUT_MS
      const cancel = (): void => {
        // One that a newer build has replaced is answered already: cancelling now would end the newer one.
        const request = this.pending.get(id)
        if (request?.type !== 'build') return
        request.cancelled = true
        this.send({ id: this.nextId++, op: 'cancel' })
        clearTimeout(request.timer)
        request.timer = setTimeout(() => {
          if (!this.take(id)) return
          this.drop()
          request.resolve(cancelledBuild())
        }, this.opts.graceMs ?? GRACE_MS)
      }
      const timer = setTimeout(
        () => {
          if (!this.take(id)) return
          resolve(failure('timeout', `the engine did not answer the build in ${seconds(timeout)}`))
          // The engine keeps its own time: one that has not said so is stuck, and would build nothing more.
          const proc = this.proc
          if (!proc) return
          this.exited(proc, null, '')
          void proc.dispose()
        },
        timeout + (this.opts.graceMs ?? GRACE_MS)
      )
      signal.addEventListener('abort', cancel, { once: true })
      this.pending.set(id, {
        type: 'build',
        dir,
        timer,
        resolve: (result) => {
          signal.removeEventListener('abort', cancel)
          resolve(result)
        }
      })
      this.send({ id, op: 'build', dir, model, timeout: timeout / 1000, ...(Object.keys(overrides).length > 0 ? { overrides } : {}), ...(Object.keys(reads).length > 0 ? { reads } : {}) })
    })
  }

  /**
   * Builds `dir/model` with `overrides` in a process of the engine's own that keeps nothing, and answers `queries`
   * there. Never rejects. It is refused (`busy`) while a build or another trial runs, and (`no_room`) when there is not
   * memory for it beside what the engine holds. A build that starts ends it, and so does aborting `signal`.
   */
  trial(dir: string, model: string, overrides: Overrides, signal: AbortSignal, queries: TrialQuery[] = [], reads: ReadFolders = {}): Promise<TrialResult> {
    if (this.disposed || signal.aborted) return Promise.resolve(cancelledTrial())
    const why = this.proc ? null : this.start()
    if (why !== null) return Promise.resolve(failure('not_ready', why))
    // Said here as the engine says it: one sent and refused could be cancelled before the refusal came back.
    if (this.has('build')) return Promise.resolve(failure('busy', 'a build is running; a trial waits for it'))
    if (this.has('trial')) return Promise.resolve(failure('busy', 'another trial is running'))
    return new Promise((resolve) => {
      const id = this.nextId++
      const timeout = this.opts.buildTimeoutMs ?? BUILD_TIMEOUT_MS
      const giveUp = (result: TrialResult): void => {
        if (!this.take(id)) return
        this.drop()
        resolve(result)
      }
      const cancel = (): void => {
        const request = this.pending.get(id)
        if (request?.type !== 'trial') return
        request.cancelled = true
        this.send({ id: this.nextId++, op: 'cancel_trial' })
        clearTimeout(request.timer)
        request.timer = setTimeout(() => giveUp(cancelledTrial()), this.opts.graceMs ?? GRACE_MS)
      }
      const timer = setTimeout(() => giveUp(failure('timeout', `the engine did not answer the trial in ${seconds(timeout)}`)), timeout + (this.opts.graceMs ?? GRACE_MS))
      signal.addEventListener('abort', cancel, { once: true })
      this.pending.set(id, {
        type: 'trial',
        timer,
        resolve: (result) => {
          signal.removeEventListener('abort', cancel)
          resolve(result)
        }
      })
      this.send({ id, op: 'trial', dir, model, overrides, queries, timeout: timeout / 1000, ...(Object.keys(reads).length > 0 ? { reads } : {}) })
    })
  }

  /**
   * Asks about the last good build of the folder `dir`: without one, of the folder this engine last built well.
   * Rejects with a `KernelError`.
   */
  async query(name: string, args: object, opts: { dir?: string } = {}): Promise<unknown> {
    return (await this.queryFile(name, args, opts)).result
  }

  /** As `query`, with the bytes that come beside the result: the file of an `export`, and of any other query none. */
  async queryFile(name: string, args: object, opts: { dir?: string } = {}): Promise<{ result: unknown; blob: Buffer }> {
    const dir = opts.dir ?? this.lastBuilt
    if (dir === null) throw new KernelError('no_build', 'there is no build to query yet')
    try {
      return await this.queryOnce(dir, name, args)
    } catch (e) {
      // The build this was sent to has just been replaced by a newer one of the same folder: ask the newer one.
      if (e instanceof KernelError && e.kind === 'cancelled' && !this.disposed) return this.queryOnce(dir, name, args)
      throw e
    }
  }

  /** The last lines the engine wrote to stderr. */
  stderrTail(): string {
    return this.latest?.stderrTail() ?? ''
  }

  /** Asks the engine to leave; the app ends it if it does not. */
  dispose(): Promise<void> {
    if (this.disposed) return this.disposed
    this.send({ id: this.nextId++, op: 'shutdown' })
    this.disposed = this.proc?.dispose() ?? Promise.resolve()
    this.failPending('cancelled', 'the engine was shut down')
    this.readyReject(new KernelError('cancelled', 'the engine was shut down'))
    return this.disposed
  }

  private has(type: Pending['type']): boolean {
    return [...this.pending.values()].some((request) => request.type === type)
  }

  /** Answers the trial that runs, which the build about to be sent ends in the engine: nothing is cancelled of it later. */
  private endTrials(): void {
    for (const [id, request] of [...this.pending]) {
      if (request.type !== 'trial') continue
      this.take(id)
      request.resolve(request.cancelled ? cancelledTrial() : failure('cancelled', 'a build started'))
    }
  }

  private queryOnce(dir: string, name: string, args: object): Promise<{ result: unknown; blob: Buffer }> {
    if (this.disposed) return Promise.reject(new KernelError('cancelled', 'the engine was shut down'))
    if (!this.proc) {
      try {
        this.opts.spec()
      } catch (e) {
        return Promise.reject(new KernelError('not_ready', words(e)))
      }
      // One that was dropped holds nothing, as one started again holds nothing: a build starts the next.
      if (this.dropped) return Promise.reject(new KernelError('no_build', 'there is no build to query'))
      return Promise.reject(new KernelError('crash', 'the engine stopped'))
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      const timeout = EXPORTS.includes(name) ? EXPORT_TIMEOUT_MS : (this.opts.queryTimeoutMs ?? QUERY_TIMEOUT_MS)
      const timer = setTimeout(
        () => {
          if (this.take(id)) reject(new KernelError('timeout', `the engine did not answer the query in ${seconds(timeout)}`))
        },
        timeout + (this.opts.graceMs ?? GRACE_MS)
      )
      this.pending.set(id, { type: 'query', timer, resolve, reject })
      this.send({ id, op: 'query', dir, name, args })
    })
  }

  /** Starts the process, unless something stands in the way: then why. */
  private start(): string | null {
    let proc: Engine
    try {
      const { command, env, reads } = this.opts.spec()
      // No bytecode: Python would write __pycache__ beside every model it imports, in the item's folder.
      proc = this.opts.engine.start({ command, cwd: this.opts.cwd, env: { ...env, PYTHONDONTWRITEBYTECODE: '1' }, ...(reads ? { reads } : {}) })
    } catch (e) {
      return words(e)
    }
    this.proc = this.latest = proc
    this.dropped = false
    this.heardReady = false
    const decoder = new FrameDecoder()
    proc.stdout.on('data', (chunk: Buffer) => {
      for (const { header, blob } of decoder.push(chunk)) this.receive(header, blob)
    })
    // Of one that did not start, its last words are the reason.
    void proc.exited.then(({ code }) => this.exited(proc, code, this.heardReady ? '' : lastLine(proc.stderrTail())))
    return null
  }

  private send(header: object): void {
    const stdin = this.proc?.stdin
    if (stdin?.writable) stdin.write(encodeFrame(header))
  }

  private receive(header: unknown, blob: Buffer): void {
    if (typeof header !== 'object' || header === null) {
      // It cannot be said whose reply this was, and its request would wait for ever: whatever is pending is failed.
      this.failPending('crash', 'the engine sent a reply that could not be read')
      return
    }
    const reply = header as {
      id?: number
      event?: string
      ok?: boolean
      versions?: Record<string, string>
      scene?: EngineScene
      result?: unknown
      face_prints?: FacePrints
      answers?: TrialAnswer[]
      error?: EngineError
    }
    if (reply.event === 'ready') {
      this.heardReady = this.wasReady = true
      return this.readyResolve({ versions: reply.versions ?? {} })
    }
    if (reply.event !== undefined) return
    // A reply with no request is of one that was cancelled or given up on.
    const request = typeof reply.id === 'number' ? this.take(reply.id) : undefined
    if (!request) return
    const error = reply.error ?? { kind: 'crash', message: 'the engine failed without saying why' }
    if (request.type === 'build') {
      if (!reply.ok || !reply.scene) return request.resolve(request.cancelled ? cancelledBuild() : { ok: false, error })
      this.lastBuilt = request.dir
      request.resolve({ ok: true, scene: reply.scene, blob: Buffer.from(blob) })
    } else if (request.type === 'trial') {
      if (request.cancelled) return request.resolve(cancelledTrial())
      if (!reply.ok || !reply.scene) return request.resolve({ ok: false, error })
      request.resolve({ ok: true, scene: reply.scene, facePrints: reply.face_prints ?? { parts: {} }, answers: reply.answers ?? [] })
    } else if (reply.ok) request.resolve({ result: reply.result, blob: Buffer.from(blob) })
    else request.reject(new KernelError(error.kind, error.message))
  }

  /** The request of this id, which is no longer pending; undefined if it was not. */
  private take(id: number): Pending | undefined {
    const request = this.pending.get(id)
    if (!request) return undefined
    this.pending.delete(id)
    clearTimeout(request.timer)
    return request
  }

  /** Kills an engine that is stuck, and forgets it: it holds nothing, and the next build starts another. */
  private drop(): void {
    const proc = this.proc
    if (!proc) return
    this.proc = null
    this.dropped = true
    this.lastBuilt = null
    void proc.dispose()
    this.failPending('crash', 'the engine stopped answering')
  }

  /** `said` is what an engine that never was ready said last, or ''. */
  private exited(proc: Engine,code: number | null, said: string): void {
    if (this.proc !== proc) return
    this.proc = null
    // The builds the engine held went with it.
    this.lastBuilt = null
    if (this.disposed) return
    this.failPending('crash', said || `the engine exited${code === null ? '' : ` with status ${code}`}`)
    if (this.wasReady && this.opts.contained?.()) return
    const now = Date.now()
    const again = this.lastExitAt !== null && now - this.lastExitAt < RESTART_WINDOW_MS
    this.lastExitAt = now
    if (!again && this.start() === null) return
    // Its last words say more than its status.
    const last = this.stderrTail().trim().split('\n').at(-1)
    this.readyReject(new KernelError('crash', last || 'the engine stopped'))
  }

  private failPending(kind: string, message: string): void {
    for (const id of [...this.pending.keys()]) {
      const request = this.take(id)!
      if (request.type === 'query') request.reject(new KernelError(kind, message))
      else request.resolve(failure(kind, message))
    }
  }
}
