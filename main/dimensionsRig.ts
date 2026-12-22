// For the tests of dimensions: `testHost.ts`'s part, with as much of the brief, the UI's calls and the tools as
// dimensions ask for. The brief here only holds what a test puts in it and notes what is added.

import type { BriefEntry, CheckResult, ProjectRef, RequirementCheckDef, ToolDef } from '@molda/sdk'
import { registerDimensions } from './dimensions'
import { type Rig, rig } from './testHost'

export interface DimensionsRig extends Rig {
  checks: RequirementCheckDef[]
  tools: ToolDef[]
  /** The entries `brief.list` answers. */
  entries: unknown[]
  added: unknown[]
  /** What was sent to the UI: the event and its body. */
  sent: Array<[string, unknown]>
  register(): void
  /** `host.call(op, body)` of the toolkit's UI. */
  ui(op: string, body: unknown): Promise<unknown>
  /** The ops the UI can call. */
  ops(): string[]
  /** The check `dimension`, run on a build. */
  run(params: object, number: number): Promise<CheckResult>
}

export function dimensionsRig(): DimensionsRig {
  const one = rig() as DimensionsRig
  const handlers = new Map<string, (body: unknown, ctx: { project: ProjectRef | null }) => unknown>()
  one.checks = []
  one.tools = []
  one.entries = []
  one.added = []
  one.sent = []
  Object.assign(one.host, {
    brief: {
      registerCheck: (def: RequirementCheckDef) => void one.checks.push(def),
      list: () => structuredClone(one.entries) as BriefEntry[],
      add: (entry: unknown) => void one.added.push(entry),
      checkAgain: () => {}
    },
    ui: {
      handle: (op: string, fn: (body: unknown, ctx: { project: ProjectRef | null }) => unknown) => void handlers.set(op, fn),
      send: (event: string, body: unknown) => void one.sent.push([event, body])
    },
    tools: { register: (tool: ToolDef) => void one.tools.push(tool) }
  })
  one.register = () => registerDimensions(one.ctx)
  one.ui = async (op, body) => handlers.get(op)!(body, { project: one.project })
  one.ops = () => [...handlers.keys()].sort()
  one.run = (params, number) =>
    one.checks[0].run(one.item, params as never, { project: one.project, build: { number, out: one.outOf(number) }, signal: new AbortController().signal })
  return one
}
