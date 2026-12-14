// One engine for each item. An engine builds one model at a time, and a build started in it ends the one that runs,
// whatever folder that one was of: the app builds different items at once, so no two share one. Each also holds the last
// build it ended well, which is what is asked about it. That is not always the item's last good build, since the app
// may cancel or refuse a build an engine has made: so an engine is asked by the app's number of the build meant.

import type { BuildResult, Kernel, Overrides, ReadFolders, TrialQuery, TrialResult } from './kernel'

/** The most engines kept once they build nothing: each is a Python process with a built model in it. */
const MOST_IDLE = 4

interface Held {
  kernel: Kernel
  /** The builds and trials it has under way. */
  running: number
  /** Those of them the app asked for: all but quiet ones. */
  real: number
  /** The builds it has ended well, and those of them the app asked for. */
  built: number
  landed: number
  /** The app's number of the build it holds; null when that is not known to be any of them. */
  number: number | null
  /** What the last build of the app's was handed of other items: a trial beside it reads the same. */
  reads: ReadFolders
}

const cancelled = (): BuildResult => ({ ok: false, error: { kind: 'cancelled', message: 'the build was cancelled' } })

export class Engines {
  /** By the item's folder, the one built longest ago first. */
  private readonly held = new Map<string, Held>()
  private disposed = false
  /** The engines being forgotten, which are not gone yet. */
  private readonly leaving = new Set<Promise<void>>()

  constructor(
    private readonly start: () => Kernel,
    private readonly most = MOST_IDLE
  ) {}

  /**
   * Builds `dir/model` in the folder's own engine, started if it has none, as the app's build `number`. The app may
   * make no good build of that number: the engine then answers for it, and no record is ever asked about by it, since
   * only a build that comes through here again, which the engine is given anew, can make it good. Never rejects.
   */
  async build(dir: string, model: string, signal: AbortSignal, number: number, overrides?: Overrides, reads: ReadFolders = {}): Promise<BuildResult> {
    if (this.disposed || signal.aborted) return cancelled()
    const one = this.take(dir)
    one.real++
    // What this build reads is what the trials beside it read, until the next build says otherwise.
    one.reads = reads
    try {
      const result = await this.run(one, dir, model, signal, number, overrides, reads)
      if (result.ok) one.landed++
      return result
    } finally {
      one.real--
      this.trim()
    }
  }

  /**
   * Builds the folder for the engine alone, so that it can be asked about it: the app is told nothing of this build.
   * For a hold of the item's turn (`host.builds.hold`), so that no build of the app's runs beside it. What it makes has
   * no number until `confirm` gives it one. `reads` is what the build that is made again read (`foldersOfRecord`): the
   * engine may be a new one, and trials go on reading what the app's last build read. Never rejects.
   */
  async quietly(dir: string, model: string, signal: AbortSignal, overrides?: Overrides, reads: ReadFolders = {}): Promise<BuildResult> {
    if (this.disposed || signal.aborted) return cancelled()
    try {
      return await this.run(this.take(dir), dir, model, signal, null, overrides, reads)
    } finally {
      // It was built to be asked: it is not the one ended now, however many are kept.
      this.trim(dir)
    }
  }

  /**
   * Tries the folder with `overrides`, in its own engine, started if it has none (`Kernel.trial`): what the engine
   * holds, its number and the counts of its builds stay as they were. Never rejects.
   */
  async trial(dir: string, model: string, overrides: Overrides, signal: AbortSignal, queries?: TrialQuery[]): Promise<TrialResult> {
    if (this.disposed || signal.aborted) return { ok: false, error: { kind: 'cancelled', message: 'the trial was cancelled' } }
    const one = this.take(dir)
    one.running++
    try {
      return await one.kernel.trial(dir, model, overrides, signal, queries, one.reads)
    } finally {
      one.running--
      this.trim()
    }
  }

  /** Whether a build the app asked for runs in the folder's engine. */
  building(dir: string): boolean {
    return (this.held.get(dir)?.real ?? 0) > 0
  }

  /** How many builds the folder's engine has ended well, quiet ones too: it changes when the engine is given one. */
  built(dir: string): number {
    return this.held.get(dir)?.built ?? 0
  }

  /** How many builds the app asked for the folder's engine has ended well: it changes when what it holds is replaced by one. */
  landed(dir: string): number {
    return this.held.get(dir)?.landed ?? 0
  }

  /**
   * What a quiet build made is the app's build `number`, as whoever built it has seen to. `built` is what `built` said
   * when it had ended: nothing is done once the engine has been given another since.
   */
  confirm(dir: string, number: number, built: number): void {
    const one = this.held.get(dir)
    if (one && one.built === built) one.number = number
  }

  /** The folder's engine, if one is kept that holds the app's build `number`: none is started to answer for a folder. */
  of(dir: string, number: number): Kernel | undefined {
    const one = this.held.get(dir)
    return one?.number === number ? one.kernel : undefined
  }

  /** Ends the folder's engine, if it has one, with whatever it builds: the next build of the folder starts another. */
  async forget(dir: string): Promise<void> {
    const one = this.held.get(dir)
    if (!one) return
    this.held.delete(dir)
    const gone = one.kernel.dispose()
    this.leaving.add(gone)
    await gone
    this.leaving.delete(gone)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const all = [...this.held.values()]
    this.held.clear()
    await Promise.all([...all.map(({ kernel }) => kernel.dispose()), ...this.leaving])
  }

  /** The folder's engine, started if it has none, moved to the end of the order. */
  private take(dir: string): Held {
    const one = this.held.get(dir) ?? { kernel: this.start(), running: 0, real: 0, built: 0, landed: 0, number: null, reads: {} }
    this.held.delete(dir)
    this.held.set(dir, one)
    return one
  }

  private async run(one: Held, dir: string, model: string, signal: AbortSignal, number: number | null, overrides: Overrides | undefined, reads: ReadFolders): Promise<BuildResult> {
    one.running++
    try {
      const result = await one.kernel.build(dir, model, signal, overrides, reads)
      if (result.ok) {
        one.built++
        one.number = number
      }
      return result
    } finally {
      one.running--
    }
  }

  /** Ends engines that build and try nothing until no more than `most` are kept. */
  private trim(keep?: string): void {
    for (const [dir, { kernel, running }] of this.held) {
      if (this.held.size <= this.most) return
      if (running > 0 || dir === keep) continue
      this.held.delete(dir)
      void kernel.dispose()
    }
  }
}
