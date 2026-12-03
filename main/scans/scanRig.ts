// For the tests of the scans: torno's rig (a part `box` on the stand-in engine) with a scan `s1` beside it, and as much
// more of the host as the scans ask about. The import process is the stand-in's `scans` mode.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Frame, ItemInfo, JobEnd, KindDef, MainHost, ProjectRef, ToolDef } from '@molda/sdk'
import { vi } from 'vitest'
import { type Rig, rig } from '../testHost'
import { type RawSpec, testEngine } from '../testEngine'

export const FAKE = join(__dirname, '../../test/fake-kernel.mjs')

export interface ScanRig extends Rig {
  scan: ItemInfo
  /** Where the items stand, by id: one not here is not placed. */
  frames: Map<string, Frame>
  /** Every item `scene.changed` was told of. */
  changed: string[]
  /** Every event sent to the toolkit's UI. */
  sent: Array<[string, unknown]>
  /** Every engine process the host was asked to start. */
  started: RawSpec[]
  kinds: KindDef[]
  tools: Map<string, ToolDef>
  ops: Map<string, (body: unknown) => Promise<unknown>>
  /** The lines the last job said, and how each job ended, in order. */
  said: string[]
  ends: Array<Promise<JobEnd>>
  /** Waits for the jobs started so far, and says how the last one ended: its verdict, or why it failed. */
  jobsDone(): Promise<string>
  /** Cancels the job that runs. */
  cancel(): void
  /** The folder of torno's storage of a scan. */
  storage(id?: string): string
  /** A source file in the project's folder, and its whole path. */
  source(name: string, text?: string): string
  /** Writes `scan.json` for `s1`. */
  scanJson(source: string, more?: object): void
  read(id?: string): Record<string, unknown>
  tool(name: string, args?: object): Promise<{ text: string; refused?: boolean }>
  op<T = unknown>(name: string, body: unknown): Promise<T>
}

export function scanRig(): ScanRig {
  vi.stubEnv('MOLDA_TEST', '1')
  vi.stubEnv('MOLDA_TORNO_KERNEL', FAKE)
  const base = rig() as ScanRig
  const scan: ItemInfo = { id: 's1', toolkit: 'torno', kind: 'scan', dir: join(base.root, 's1') }
  mkdirSync(scan.dir)
  base.items.push(scan)

  const running = new Map<string, AbortController>()
  Object.assign(base, {
    scan,
    frames: new Map(),
    changed: [],
    sent: [],
    started: [],
    kinds: [],
    tools: new Map(),
    ops: new Map(),
    said: [],
    ends: []
  })

  const host = base.host as unknown as Record<string, Record<string, unknown>> & MainHost
  Object.assign(host.items, {
    registerKind: (kind: KindDef) => void base.kinds.push(kind),
    frame: (_project: ProjectRef, id: string) => base.frames.get(id) ?? null,
    place: async (_project: ProjectRef, id: string, frame: Frame) => void base.frames.set(id, frame)
  })
  Object.assign(host, {
    scene: { changed: (_project: ProjectRef, id: string) => void base.changed.push(id) },
    ui: {
      send: (event: string, body: unknown) => void base.sent.push([event, body]),
      handle: (op: string, fn: (body: unknown, ctx: { project: ProjectRef }) => Promise<unknown>) =>
        void base.ops.set(op, async (body) => fn(body, { project: base.project }))
    },
    tools: { register: (tool: ToolDef) => void base.tools.set(tool.name, tool) },
    engine: {
      start: (spec: RawSpec) => (base.started.push(spec), testEngine.start(spec as never)),
      python: () => {
        throw new Error('the stand-in is run instead')
      }
    },
    jobs: {
      run: async (_project: ProjectRef, { item }: { item: string }, fn: (say: (line: string) => void, signal: AbortSignal) => Promise<JobEnd>) => {
        if (running.has(item)) throw new Error(`${item} is already running Import.`)
        const controller = new AbortController()
        running.set(item, controller)
        base.said.length = 0
        const done = Promise.resolve()
          .then(() => fn((line) => void base.said.push(line), controller.signal))
          .finally(() => running.delete(item))
        done.catch(() => {})
        base.ends.push(done)
        return { done }
      },
      state: (_project: ProjectRef, item: string) => (running.has(item) ? { label: 'Import', startedAt: '', lines: [...base.said] } : null)
    }
  })

  base.jobsDone = async () => {
    const last = base.ends.at(-1)
    await Promise.allSettled(base.ends)
    if (!last) return ''
    return last.then(
      (end) => end.verdict,
      (e: Error) => e.message
    )
  }
  base.cancel = () => running.forEach((one) => one.abort())
  base.storage = (id = 's1') => join(base.root, '.molda', 'torno', 'scans', id)
  base.source = (name, text = 'solid thing') => {
    const path = join(base.root, name)
    writeFileSync(path, text)
    return path
  }
  base.scanJson = (source, more = {}) => writeFileSync(join(scan.dir, 'scan.json'), JSON.stringify({ format: 1, source, ...more }))
  base.read = (id = 's1') => JSON.parse(readFileSync(join(base.storage(id), 'read.json'), 'utf8')) as Record<string, unknown>
  base.tool = async (name, args = {}) => base.tools.get(name)!.run(args as never, { project: base.project, signal: new AbortController().signal })
  base.op = async <T>(name: string, body: unknown) => (await base.ops.get(name)!(body)) as T
  return base
}
