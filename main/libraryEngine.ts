// The library's process (`engine/src/torno_kernel/libserve.py`), spoken to in the kernel's frames. It is not the kernel:
// the kernel builds the models of items, and the library has none. One process, one request at a time, started by the
// first request and ended by a quiet spell, by a request that is given up on (a stuck one cannot be told to stop), and
// by the toolkit's end. A request that is given up on rejects, and the next starts the process again.

import type { Engine, MainHost } from '@molda/sdk'
import { encodeFrame, FrameDecoder } from './frames'
import type { EngineSpec } from './kernel'

/** With nothing asked for this long, the process, which holds build123d in memory, is ended. */
const IDLE_MS = 120_000

export class LibraryError extends Error {
  constructor(
    readonly kind: string,
    message: string
  ) {
    super(message)
    this.name = 'LibraryError'
  }
}

export interface LibraryEngineOptions {
  engine: Pick<MainHost['engine'], 'start'>
  /** What to run. Asked before every start: it throws, in words, why the process may not be started now. */
  spec: () => EngineSpec
  cwd: string
  idleMs?: number
}

interface Waiting {
  id: number
  resolve: (result: unknown) => void
  reject: (e: LibraryError) => void
}

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const lastLine = (said: string): string => said.split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? ''

export class LibraryEngine {
  private proc: Engine | null = null
  /** Rejects when the process just started has ended before it was ready. */
  private ready: Promise<void> | null = null
  private heardReady!: () => void
  private waiting: Waiting | null = null
  private nextId = 1
  /** The request that runs, or the last that did: the next waits for it. */
  private tail: Promise<unknown> = Promise.resolve()
  private idle: NodeJS.Timeout | undefined
  private disposed = false

  constructor(private readonly opts: LibraryEngineOptions) {}

  /** Whether there is a process now. */
  get running(): boolean {
    return this.proc !== null
  }

  /**
   * Asks the process one thing and answers its `result`. One request at a time: this one waits for those before it.
   * Rejects with a `LibraryError`, whose `kind` is the process's when it said no, and `aborted` when `signal` ended it.
   */
  call(request: { op: string } & Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const run = this.tail.then(() => this.one(request, signal))
    this.tail = run.catch(() => {})
    return run
  }

  /** Ends the process. Nothing is asked after. */
  async dispose(): Promise<void> {
    this.disposed = true
    clearTimeout(this.idle)
    this.waiting?.reject(new LibraryError('cancelled', 'the library was shut down'))
    this.waiting = null
    await this.end()
  }

  private async one(request: { op: string } & Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (this.disposed) throw new LibraryError('cancelled', 'the library was shut down')
    if (signal.aborted) throw new LibraryError('aborted', 'the request was ended')
    clearTimeout(this.idle)
    const stop = (): void => {
      // A process that is not answering cannot be told to stop: it is ended, and the next request starts another.
      this.waiting?.reject(new LibraryError('aborted', 'the request was ended'))
      this.waiting = null
      void this.end()
    }
    // Ended while the process is still starting: the wait for it is given up, not waited out.
    const ended = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new LibraryError('aborted', 'the request was ended')), { once: true }))
    ended.catch(() => {})
    signal.addEventListener('abort', stop, { once: true })
    try {
      await Promise.race([this.start(), ended])
      return await new Promise<unknown>((resolve, reject) => {
        const id = this.nextId++
        this.waiting = { id, resolve, reject }
        this.send({ ...request, id })
        // Ended while it was being started: nothing was sent to a process that is gone.
        if (signal.aborted) stop()
      })
    } finally {
      signal.removeEventListener('abort', stop)
      this.waiting = null
      if (this.proc && !this.disposed) {
        this.idle = setTimeout(() => void this.end(), this.opts.idleMs ?? IDLE_MS)
        this.idle.unref?.()
      }
    }
  }

  /** The process, started if it is not, and heard to say it is ready. */
  private async start(): Promise<void> {
    if (!this.proc) {
      let proc: Engine
      try {
        const { command, env, reads } = this.opts.spec()
        // No bytecode: Python would write __pycache__ beside a shelf part it imports for its picture.
        proc = this.opts.engine.start({ command, cwd: this.opts.cwd, env: { ...env, PYTHONDONTWRITEBYTECODE: '1' }, ...(reads ? { reads } : {}) })
      } catch (e) {
        throw new LibraryError('not_ready', words(e))
      }
      this.proc = proc
      let ended!: (e: LibraryError) => void
      const ready = new Promise<void>((resolve, reject) => {
        this.heardReady = resolve
        ended = reject
      })
      ready.catch(() => {})
      this.ready = ready
      const decoder = new FrameDecoder()
      proc.stdout.on('data', (chunk: Buffer) => {
        for (const { header } of decoder.push(chunk)) this.receive(header)
      })
      void proc.exited.then(({ code }) => {
        if (this.proc !== proc) return
        this.proc = null
        this.ready = null
        // Of one that did not start, its last words are the reason.
        const why = lastLine(proc.stderrTail()) || `the library's process exited${code === null ? '' : ` with status ${code}`}`
        const failure = new LibraryError('crash', why)
        ended(failure)
        this.waiting?.reject(failure)
        this.waiting = null
      })
    }
    const ready = this.ready
    if (!ready) throw new LibraryError('crash', "the library's process stopped")
    await ready
  }

  private send(header: object): void {
    const stdin = this.proc?.stdin
    if (stdin?.writable) stdin.write(encodeFrame(header))
  }

  private receive(header: unknown): void {
    if (typeof header !== 'object' || header === null) {
      this.waiting?.reject(new LibraryError('crash', "the library's process sent a reply that could not be read"))
      this.waiting = null
      return
    }
    const reply = header as { id?: number; event?: string; ok?: boolean; result?: unknown; error?: { kind?: string; message?: string } }
    if (reply.event === 'ready') return this.heardReady()
    if (reply.event !== undefined) return
    const waiting = this.waiting
    if (!waiting || reply.id !== waiting.id) return // of a request that was ended
    this.waiting = null
    if (reply.ok) waiting.resolve(reply.result)
    else waiting.reject(new LibraryError(reply.error?.kind ?? 'crash', reply.error?.message ?? 'the library failed without saying why'))
  }

  private async end(): Promise<void> {
    const proc = this.proc
    if (!proc) return
    this.proc = null
    this.ready = null
    try {
      proc.stdin.end(encodeFrame({ id: 0, op: 'shutdown' }))
    } catch {
      // Gone already.
    }
    await proc.dispose()
  }
}
