// What the tools that ask the engine about a part share: the part's newest good build, asked of the engine that holds
// it (built quietly first when none does, `features.ts`), in a bounded time, with every refusal said in words.

import type { ItemInfo, MainHost, ProjectRef, ToolReply } from '@molda/sdk'
import type { Engines } from '../engines'
import { ofBuild } from '../features'
import { type Kernel, KernelError } from '../kernel'
import { type Facts, factsIn, goodBuilds } from '../kind'
import { unlessAborted } from '../unlessAborted'

/** The time one asking has, a quiet build with it. */
export const ASK_MS = 60_000

/** Said to the agent instead of an answer. */
export class Refusal extends Error {}

export interface Built {
  item: ItemInfo
  number: number
  facts: Facts
  /** Asks the engine, which knows the parts by layout. */
  ask(name: string, args: object): Promise<unknown>
}

export function partItem(host: MainHost, project: ProjectRef, id: string): ItemInfo {
  const item = host.items.get(project, id)
  if (!item) throw new Refusal(`The project has no item ${JSON.stringify(id)}.`)
  if (item.toolkit !== host.toolkit.id || item.kind !== 'part') throw new Refusal(`${id} is not a torno part.`)
  return item
}

/** A part's name out of what the agent gave: a name, or a ref of a part of the item. */
export function partName(item: string, given: string): string {
  const parts = given.split('/')
  if (parts.length === 1) return given
  if (parts.length === 2 && parts[0] === item) return parts[1]
  throw new Refusal(`${given} is not a part of ${item}: name a part of it.`)
}

export function needPart(item: string, facts: Facts, name: string): void {
  if (!Object.hasOwn(facts.parts, name)) throw new Refusal(`${item} has no part ${name}; its parts are ${Object.keys(facts.parts).join(', ')}${groupsSaid(facts)}.`)
}

/** `; its groups are shell/*` of a build that has groups, else nothing. */
const groupsSaid = (facts: Facts): string => (facts.groups?.length ? `; its groups are ${facts.groups.map((group) => group.ref).join(', ')}` : '')

/**
 * The parts a name stands for: a part's name, or a group's, by the model's name for it or by its ref (`shell/*`, or with
 * the item first). A part is looked for first, so a part is always itself. A group is its parts of the build.
 */
export function partsNamed(item: string, facts: Facts, given: string): { rest: string; parts: string[]; group: boolean } {
  const segments = given.split('/')
  if (segments.length >= 2 && segments.at(-1) === '*') {
    const key = segments.at(-2)!
    const group = segments.length === 2 || (segments.length === 3 && segments[0] === item) ? groupNamed(facts, key) : undefined
    if (!group) throw new Refusal(`${item} has no group ${key}; ${facts.groups?.length ? `its groups are ${facts.groups.map((one) => one.ref).join(', ')}` : 'the build has none'}.`)
    return { rest: group.ref, parts: group.parts, group: true }
  }
  const name = partName(item, given)
  if (Object.hasOwn(facts.parts, name)) return { rest: name, parts: [name], group: false }
  const group = groupNamed(facts, name)
  if (group) return { rest: group.ref, parts: group.parts, group: true }
  needPart(item, facts, name)
  return { rest: name, parts: [name], group: false }
}

/** The group a build has by its name in the model, or by the name it is drawn under. */
export function groupNamed(facts: Facts, key: string): NonNullable<Facts['groups']>[number] | undefined {
  return facts.groups?.find((group) => group.name === key || group.ref === `${key}/*`)
}

/** The part's newest good build and what it kept of its parts. Throws, in words, where there is none to read. */
async function newestGood(host: MainHost, project: ProjectRef, id: string, doing: string): Promise<Omit<Built, 'ask'> & { out: string }> {
  const item = partItem(host, project, id)
  const good = goodBuilds(host, project, id)[0]
  if (!good?.scene) throw new Refusal(`${id} has no good build to ${doing} yet.`)
  const out = host.builds.out(project, id, good.number)
  const facts = out === null ? null : await factsIn(out)
  if (out === null || !facts) throw new Refusal(`What ${id} #${good.number} kept of its parts cannot be read.`)
  return { item, number: good.number, facts, out }
}

/** What `said` makes, in a reply; what the engine or the build says against it is a refusal. */
async function replied(host: MainHost, project: ProjectRef, id: string, said: () => Promise<string>): Promise<ToolReply> {
  try {
    return { text: await said() }
  } catch (e) {
    if (!(e instanceof Error)) throw e
    // The engine's words, with its layouts and folders said as the agent knows them.
    const dir = host.items.get(project, id)?.dir
    const words = e instanceof KernelError ? e.message.replace(/\b(?:assembly|print):/g, '').replaceAll(dir ?? id, id) : e.message
    return { text: words, refused: true }
  }
}

/** What `read` makes of what the newest good build kept, in a reply, with no engine asked. */
export const ofNewestGood = (host: MainHost, project: ProjectRef, id: string, doing: string, read: (built: Omit<Built, 'ask'>) => string): Promise<ToolReply> =>
  replied(host, project, id, async () => read(await newestGood(host, project, id, doing)))

/** What `run` makes of the newest good build, asked of the engine that holds it, in a reply. */
export function onNewestGood(
  host: MainHost,
  engines: Engines,
  { project, signal }: { project: ProjectRef; signal: AbortSignal },
  id: string,
  doing: string,
  run: (built: Built) => Promise<string>
): Promise<ToolReply> {
  return replied(host, project, id, async () => {
    const { item, number, facts, out } = await newestGood(host, project, id, doing)
    const late = AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)])
    const asked = ofBuild(host, engines, item, { project, build: { number, out }, signal: late }, (engine: Kernel) =>
      run({ item, number, facts, ask: (name, args) => engine.query(name, args, { dir: item.dir }) })
    )
    return unlessAborted(asked, late, signal.aborted ? 'the call was cancelled' : `${id} was not answered in ${ASK_MS / 1000} s: it may still be building`)
  })
}
