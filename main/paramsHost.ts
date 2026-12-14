// For the tests of the parameters: a project with the part `box`, whose builds are made by torno's own kind on the
// stand-in engine and recorded as the app records them, with the app's queue of one turn at a time for each item. Not
// part of the module.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildAnswer, BuildRecord, BuildState, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import type { TornoCtx } from './context'
import { Engines } from './engines'
import { Kernel, type Overrides } from './kernel'
import { partKind } from './kind'
import { testEngine } from './testEngine'

const TOOLKIT = join(__dirname, '..')
const FAKE = join(TOOLKIT, 'test/fake-kernel.mjs')

/** A field as a test writes it into the model for the stand-in: what is left out is a float of its default. */
export interface StandInField {
  name: string
  type?: string
  default: unknown
  editable?: 'float' | 'int' | 'bool' | 'choice' | null
  choices?: unknown[]
  metadata?: { min?: number; max?: number; step?: number }
  unit?: string | null
  doc?: string | null
}

/** Every build, trial and query asked of an engine. */
export interface Asked {
  op: 'build' | 'trial' | 'query'
  overrides?: Overrides
  name?: string
  args?: unknown
  queries?: unknown
  /** What a trial was handed of the items the part reads. */
  reads?: Record<string, string>
}

export function testProject() {
  const root = mkdtempSync(join(tmpdir(), 'molda-torno-params-'))
  const project: ProjectRef = { id: 'p1', dir: root, name: 'lamp' }
  const item: ItemInfo = { id: 'box', toolkit: 'torno', kind: 'part', dir: join(root, 'box') }
  mkdirSync(item.dir)
  const items: ItemInfo[] = [item, { id: 'todo', toolkit: 'example', kind: 'note', dir: join(root, 'todo') }]
  /** The item's records, newest first. */
  const records: BuildRecord[] = []
  /** The newest good build of each other item the part may read. */
  const others: BuildRecord[] = []
  /** The items a build was asked for. */
  const requested: string[] = []
  /** What each of those was asked with. */
  const notes: Array<string | undefined> = []
  const asked: Asked[] = []
  const logged: string[] = []
  /** What the host says is on its way for the item; null for nothing. */
  const coming: { status: 'pending' | 'building' | null } = { status: null }
  let turn: Promise<unknown> = Promise.resolve()
  let holds = 0

  const startEngine = (): Kernel => {
    const kernel = new Kernel({ engine: testEngine, spec: () => ({ command: [process.execPath, FAKE] }), cwd: tmpdir() })
    const build = kernel.build.bind(kernel)
    const trial = kernel.trial.bind(kernel)
    const query = kernel.query.bind(kernel)
    kernel.build = (...args) => (asked.push({ op: 'build', overrides: args[3] ?? {} }), build(...args))
    kernel.trial = (...args) => (asked.push({ op: 'trial', overrides: args[2], queries: args[4], reads: args[5] }), trial(...args))
    kernel.query = (name, args, opts) => (asked.push({ op: 'query', name, args }), query(name, args, opts))
    return kernel
  }

  const folder = (number: number, id = item.id): string => join(root, '.molda', 'torno', 'builds', id, String(number))
  const hashes = (): Record<string, string> =>
    Object.fromEntries(readdirSync(item.dir).map((name) => [name, createHash('sha256').update(readFileSync(join(item.dir, name))).digest('hex')]))

  const host = {
    toolkit: { id: 'torno', dir: TOOLKIT, version: '0.1.0' },
    items: {
      get: (_project: ProjectRef, id: string) => items.find((one) => one.id === id) ?? null,
      list: () => items
    },
    builds: {
      out: (_project: ProjectRef, id: string, number: number) => (existsSync(folder(number, id)) ? folder(number, id) : null),
      latest: (_project: ProjectRef, id: string, most = 1) => [...records, ...others].filter((one) => one.item === id).slice(0, most),
      request: (_project: ProjectRef, id: string, opts?: { note?: string }) => void (requested.push(id), notes.push(opts?.note)),
      state: (): BuildState => ({ status: coming.status ?? 'ok', number: records[0]?.number, stale: false }) as BuildState,
      current: async (_project: ProjectRef, _id: string, record: BuildRecord) => JSON.stringify(record.sources) === JSON.stringify(hashes()),
      hold: <T,>(_project: ProjectRef, _id: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
        holds++
        const done = turn.then(() => fn(new AbortController().signal))
        turn = done.catch(() => {})
        return done
      }
    },
    storage: {
      dir: async (_project: ProjectRef, ...inside: string[]) => {
        const made = join(root, '.molda', 'torno', ...inside)
        mkdirSync(made, { recursive: true })
        return made
      }
    },
    log: (line: string) => void logged.push(line)
  } as unknown as MainHost

  const engines = new Engines(startEngine)
  const ctx: TornoCtx = { host, engines, lines: [] }

  /** The model of the part: the stand-in's word, the fields it says `Params` has, and the item it reads. */
  const model = (fields?: StandInField[], word = 'fine', reads?: string): void =>
    writeFileSync(
      join(item.dir, 'box.py'),
      `# stand-in: ${word}\n${fields ? `# stand-in-params: ${JSON.stringify(fields)}\n` : ''}${reads ? `# stand-in-reads: ${reads}\nread_item("${reads}")\n` : ''}`
    )

  /** Another item of the project with a build: its folder and solids kept, and it is now its newest good one. */
  const other = (id: string, number: number): void => {
    const solids = join(folder(number, id), 'solids')
    mkdirSync(solids, { recursive: true })
    writeFileSync(join(solids, 'index.json'), '{"format": 1, "parts": []}')
    if (!items.some((one) => one.id === id)) items.push({ id, toolkit: 'torno', kind: 'part', dir: join(root, id) })
    others.splice(0, others.length, ...others.filter((one) => one.item !== id), { item: id, number, status: 'ok' } as BuildRecord)
  }

  /** A build as the app makes one: the next number, an empty folder, and a record unless it is cancelled. */
  const build = async (signal = new AbortController().signal): Promise<BuildAnswer> => {
    const number = (records[0]?.number ?? 0) + 1
    const out = folder(number)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    const sources = hashes()
    const reads = Object.fromEntries(others.map((one) => [one.item, { number: one.number, out: folder(one.number, one.item) }]))
    const answer = await partKind(ctx).build!(item, { project, number, signal, out, sources, shared: {}, skipped: [], reads, progress: () => {} })
    if (!signal.aborted) {
      records.unshift({
        item: item.id, number, status: answer.ok ? 'ok' : 'failed', startedAt: '', endedAt: '', verdict: answer.verdict,
        problems: answer.problems ?? [], sources, kept: true, counts: { error: 0, warning: 0, info: 0 },
        ...(answer.scene === undefined ? {} : { scene: answer.scene }),
        ...(answer.data === undefined ? {} : { data: JSON.parse(JSON.stringify(answer.data)) as unknown })
      })
    }
    return answer
  }

  const stored = join(root, '.molda', 'torno', 'params', 'box.json')
  return {
    root, project, item, items, records, requested, notes, asked,logged, coming, host, ctx, engines, model, build, other, folder, stored,
    holds: () => holds,
    /** What is kept of the part's overrides, as the file has it. */
    file: (): unknown => (existsSync(stored) ? JSON.parse(readFileSync(stored, 'utf8')) : null),
    async close(): Promise<void> {
      await engines.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }
}

export type TestProject = ReturnType<typeof testProject>

/** The stand-in's fields the tests of the parameters share. */
export const FIELDS: StandInField[] = [
  { name: 'wall', default: 2, metadata: { min: 1, max: 6 }, doc: 'person: the wall' },
  { name: 'count', type: 'int', editable: 'int', default: 4, doc: 'assumed: four screws' },
  { name: 'lid', type: 'bool', editable: 'bool', default: true, doc: 'with a lid' },
  { name: 'corner', type: 'Literal["round", "square"]', editable: 'choice', choices: ['round', 'square'], default: 'round', doc: 'brief: the corners' },
  { name: 'label', type: 'str', editable: null, default: 'tray' }
]
