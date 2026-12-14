// For the tests: a part in a project of the temporary folder, built on the stand-in engine, and as much of the host as
// torno asks about it. It records each build as the app does.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildAnswer, BuildContext, BuildRecord, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import type { TornoCtx } from './context'
import { Engines } from './engines'
import { Kernel } from './kernel'
import { partKind } from './kind'
import { testEngine } from './testEngine'

const FAKE = join(__dirname, '../test/fake-kernel.mjs')

export interface Rig {
  root: string
  project: ProjectRef
  /** The part `box`. */
  item: ItemInfo
  /** The project's items, `box` first. */
  items: ItemInfo[]
  host: MainHost
  engines: Engines
  ctx: TornoCtx
  /** The records of `box`, newest first. */
  records: BuildRecord[]
  /** Every build and query asked of an engine. */
  asked: Array<{ op: 'build' | 'query' | 'trial'; name?: string; args?: unknown; reads?: Record<string, string> }>
  /** What each build and trial asked of an engine was handed of the items it reads: none, `{}`, for a part that reads none. */
  sentReads(): Array<Record<string, string> | undefined>
  /** How many holds of the item's turn have been taken. */
  holds: () => number
  /** Writes a file in the item's folder. */
  file(name: string, text: string): void
  /** Writes the model (a word of the stand-in's, or a line of its own) and builds it as the host does. */
  build(word?: string, given?: Partial<Pick<BuildContext, 'skipped' | 'signal' | 'reads'>>): Promise<{ answer: BuildAnswer; number: number }>
  outOf(number: number): string
  /** Another item of the project with a build: its folder and solids kept, and it is now its newest good one. */
  otherBuild(id: string, number: number): { number: number; out: string }
  files(number: number): string[]
  json(number: number, name: string): unknown
  /** As after the app was reopened: the records and files are there, and no engine holds a build. */
  reopen(): Promise<void>
  close(): Promise<void>
}

export function rig(): Rig {
  const root = mkdtempSync(join(tmpdir(), 'molda-torno-'))
  const project: ProjectRef = { id: 'p1', dir: root, name: 'lamp' }
  const item: ItemInfo = { id: 'box', toolkit: 'torno', kind: 'part', dir: join(root, 'box') }
  mkdirSync(item.dir)
  const items = [item]
  const records: BuildRecord[] = []
  const asked: Rig['asked'] = []
  let holds = 0

  const startEngine = (): Kernel => {
    const kernel = new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
    const build = kernel.build.bind(kernel)
    const query = kernel.queryFile.bind(kernel)
    const trial = kernel.trial.bind(kernel)
    kernel.build = (...args) => (asked.push({ op: 'build', reads: args[4] }), build(...args))
    kernel.trial = (...args) => (asked.push({ op: 'trial', reads: args[5] }), trial(...args))
    kernel.queryFile = (name, args, opts) => (asked.push({ op: 'query', name, args }), query(name, args, opts))
    return kernel
  }

  const folderOf = (id: string, number: number): string => join(root, '.molda', 'torno', 'builds', id, String(number))
  const outOf = (number: number): string => folderOf('box', number)
  /** By item, the newest good build of each but `box`. */
  const newest = new Map<string, number>()
  const hashes = (): Record<string, string> =>
    Object.fromEntries(
      readdirSync(item.dir)
        .filter((name) => statSync(join(item.dir, name)).isFile())
        .map((name) => [name, createHash('sha256').update(readFileSync(join(item.dir, name))).digest('hex')])
    )
  const same = (a: Record<string, string>, b: Record<string, string>): boolean =>
    Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((path) => a[path] === b[path])

  const host = {
    toolkit: { id: 'torno', dir: join(__dirname, '..'), version: '0.1.0' },
    items: {
      get: (_project: ProjectRef, id: string) => items.find((one) => one.id === id) ?? null,
      list: () => [...items]
    },
    builds: {
      out: (_project: ProjectRef, id: string, number: number) => {
        if (!items.some((one) => one.id === id)) throw new Error(`the project has no item ${id}`)
        return existsSync(folderOf(id, number)) ? folderOf(id, number) : null
      },
      latest: (_project: ProjectRef, id: string, most = 1) => (id === 'box' ? records.slice(0, most) : []),
      // As the app has it: the sources are the record's, and what it read is still the newest good build of each.
      current: async (_project: ProjectRef, _id: string, record: BuildRecord) =>
        same(record.sources, hashes()) && Object.entries(record.reads ?? {}).every(([id, number]) => newest.get(id) === number),
      state: () => ({ status: 'ok', number: records[0]?.number }),
      hold: async <T>(_project: ProjectRef, _id: string, fn: (signal: AbortSignal) => Promise<T>) => (holds++, fn(new AbortController().signal))
    },
    storage: {
      dir: async (_project: ProjectRef, ...inside: string[]) => {
        const dir = join(root, '.molda', 'torno', ...inside)
        mkdirSync(dir, { recursive: true })
        return dir
      }
    },
    log: () => {}
  } as unknown as MainHost

  const one: Rig = {
    root,
    project,
    item,
    items,
    host,
    engines: new Engines(startEngine),
    ctx: undefined as unknown as TornoCtx,
    records,
    asked,
    sentReads: () => asked.filter(({ op }) => op !== 'query').map(({ reads }) => reads),
    holds: () => holds,
    file: (name, text) => writeFileSync(join(item.dir, name), text),
    async build(word = 'fine', given = {}) {
      one.file('box.py', word.startsWith('#') ? `${word}\n` : `# stand-in: ${word}\n`)
      const number = (records[0]?.number ?? 0) + 1
      const out = outOf(number)
      mkdirSync(out, { recursive: true })
      const sources = hashes()
      for (const { path } of given.skipped ?? []) delete sources[path]
      const signal = given.signal ?? new AbortController().signal
      const answer = await partKind(one.ctx).build!(item, { project, number, signal, out, sources, shared: {}, skipped: given.skipped ?? [], reads: given.reads ?? {}, progress: () => {} })
      if (!signal.aborted) {
        const problems = answer.problems ?? []
        records.unshift({
          ...(given.reads === undefined ? {} : { reads: Object.fromEntries(Object.entries(given.reads).map(([id, read]) => [id, read.number])) }),
          item: 'box', number, status: answer.ok ? 'ok' : 'failed', startedAt: '', endedAt: '', verdict: answer.verdict, problems, sources: hashes(), kept: true,
          counts: { error: 0, warning: 0, info: 0 }, ...(answer.scene === undefined ? {} : { scene: answer.scene }), ...(answer.alternates === undefined ? {} : { alternates: answer.alternates }), ...(answer.data === undefined ? {} : { data: answer.data })
        })
      }
      return { answer, number }
    },
    outOf,
    otherBuild(id, number) {
      const out = folderOf(id, number)
      mkdirSync(join(out, 'solids'), { recursive: true })
      writeFileSync(join(out, 'solids', 'index.json'), '{"format": 1, "parts": []}')
      if (!items.some((one) => one.id === id)) items.push({ id, toolkit: 'torno', kind: 'part', dir: join(root, id) })
      newest.set(id, number)
      return { number, out }
    },
    files: (number) => (existsSync(outOf(number)) ? readdirSync(outOf(number)).sort() : []),
    json: (number, name) => JSON.parse(readFileSync(join(outOf(number), name), 'utf8')) as unknown,
    async reopen() {
      await one.engines.dispose()
      one.engines = new Engines(startEngine)
      one.ctx.engines = one.engines
      asked.length = 0
    },
    async close() {
      await one.engines.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }
  one.ctx = { host, engines: one.engines, lines: [] }
  return one
}
