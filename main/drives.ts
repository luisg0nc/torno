// What a value of a part's `Params` drives: the faces of the build on show, and the parts where a face cannot be told,
// that would move or change if that value did. The model is tried once with that one value nudged, in a hold of the
// item's turn, and the prints of its faces (`face_prints`) are held against those of the build on show. Nothing is
// kept of the trial, and it is no preview of its result. Ported from torno's `drives/`.
//
// The window waits no longer than 30 s for an answer, so a trial that takes longer is answered "still working", and the
// window asks again. What is found is kept until the item's next good build.

import type { ItemInfo, ProjectRef } from '@molda/sdk'
import type { TornoCtx } from './context'
import type { FacePrint, FacePrints, KernelError, Overrides, ParamField } from './kernel'
import { factsOf } from './kind'
import { foldersOfNow } from './reads'
import { fieldsOf, latestGood, overridesOfRecord } from './tries'

/** What one build has lit for a field: faces by the rest of their ref (`lid/F3`), parts by name. */
export interface DrivenIn {
  faces: string[]
  parts: string[]
}

export type DrivesAnswer =
  | ({ ok: true; /** The build whose faces these are. */ build: number; /** The value tried in place of its own. */ nudged: number | boolean | string } & DrivenIn)
  | { ok: false; message: string; /** It is still being worked out, or was passed over: ask again. */ again?: true }

export const WORKING = 'Working out what this drives…'
/** How long an answer is waited for before the window is told to ask again: it waits 30 s. */
const ANSWER_MS = 25_000
/** How often a trial looks whether a build of the item is on its way. */
const LOOK_MS = 100
/** Why a trial gave no answer that is not the model's: asked at another time, it may. Never kept. */
const PASSING = new Set(['busy', 'no_room', 'cancelled', 'timeout', 'crash', 'no_build', 'bad_request', 'not_ready'])

/**
 * The value a field is nudged to: a small step from what the build used, inside the `min` and `max` the field gives. A
 * number moves by a tenth (at least `step`, else 0.5; a count by 1), a flag turns over, a choice takes the next one.
 * Null for a field that cannot be tried, or where no other value is possible.
 */
export function nudgeOf({ value: now, editable, choices, metadata }: ParamField): number | boolean | string | null {
  switch (editable) {
    case 'bool':
      return typeof now === 'boolean' ? !now : null
    case 'choice': {
      const all = choices ?? []
      const at = all.findIndex((one) => one === now)
      return all.length < 2 ? null : all[(at + 1) % all.length]!
    }
    case 'int':
    case 'float': {
      if (typeof now !== 'number' || !Number.isFinite(now)) return null
      const step = editable === 'int' ? 1 : Math.max(Math.abs(now) * 0.1, metadata?.step ?? 0, 0.5)
      const { min, max } = metadata ?? {}
      let to = now + step
      // Past the top of its range the step goes the other way, and a range too narrow for a whole step takes its end.
      if (max !== undefined && to > max) to = now - step
      if (min !== undefined && to < min) to = max !== undefined && max > now ? max : min
      if (max !== undefined && to > max) to = max
      return to === now ? null : to
    }
    default:
      return null
  }
}

/** A move, or a change of size, smaller than this is the same face: mm, mm², and the same of a normal's components. */
const SAME = 1e-6

const near = (a: readonly number[], b: readonly number[]): boolean => a.every((x, i) => Math.abs(x - b[i]!) <= SAME)

function changed(a: FacePrint, b: FacePrint): boolean {
  if (Math.abs(a.area - b.area) > SAME * Math.max(1, a.area)) return true
  if (!near(a.center, b.center) || !near(a.box[0], b.box[0]) || !near(a.box[1], b.box[1])) return true
  return a.normal === null || b.normal === null ? a.normal !== b.normal : !near(a.normal, b.normal)
}

/**
 * What a nudged build changed of the build on show. A face is told by its place in the kernel's order, which holds while
 * the part has the same faces of the same types; where it does not, the part is lit whole, as one the nudge lacks is.
 */
export function compareBuilds(shown: FacePrints['parts'], nudged: FacePrints['parts']): DrivenIn {
  const faces: string[] = []
  const parts: string[] = []
  for (const [part, before] of Object.entries(shown)) {
    const after = Object.hasOwn(nudged, part) ? nudged[part]! : undefined
    if (!after || after.length !== before.length || after.some((face, i) => face.type !== before[i]!.type)) {
      parts.push(part)
      continue
    }
    before.forEach((face, i) => {
      if (changed(face, after[i]!)) faces.push(`${part}/F${i}`)
    })
  }
  return { faces, parts }
}

/** An answer, and whether it is of this moment alone and not to be kept. */
type Found = { answer: DrivesAnswer; passing: boolean }

const no = (message: string, passing = true): Found => ({ answer: { ok: false, message }, passing })

/** What is kept of one build of an item. */
interface Held {
  number: number
  prints: FacePrints['parts'] | null
  answers: Map<string, Promise<DrivesAnswer>>
}

export class Drives {
  private readonly held = new Map<string, Held>()
  /** The trial that runs, by what ends it. */
  private running: { dir: string; end: (why: string) => void } | null = null
  private busy = false
  /** The one that waits for it: only the newest, since the pointer has left the rows asked about before. */
  private next: { run: () => Promise<void>; pass: () => void } | null = null

  constructor(
    private readonly ctx: TornoCtx,
    private readonly waitMs = ANSWER_MS
  ) {}

  async of(project: ProjectRef, item: ItemInfo, name: string): Promise<DrivesAnswer> {
    const good = latestGood(this.ctx.host, project, item.id)
    if (!good) return { ok: false, message: 'There is no build to compare with yet.' }
    let held = this.held.get(item.dir)
    if (held?.number !== good.number) {
      held = { number: good.number, prints: null, answers: new Map() }
      this.held.set(item.dir, held)
    }
    let answer = held.answers.get(name)
    if (!answer) {
      if (this.onItsWay(project, item)) return { ok: false, message: `${item.id} is being built again.` }
      const mine = held
      answer = this.inLine(() => this.find(project, item, name, mine)).then((found) => {
        if (found.passing) mine.answers.delete(name)
        return found.answer
      })
      held.answers.set(name, answer)
    }
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<DrivesAnswer>((resolve) => (timer = setTimeout(() => resolve({ ok: false, message: WORKING, again: true }), this.waitMs)))
    try {
      return await Promise.race([answer, late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Ends the item's trial, if one runs: what it is of is about to be built again. */
  stop(item: ItemInfo): void {
    if (this.running?.dir === item.dir) this.running.end(`${item.id} is being built again.`)
  }

  private onItsWay(project: ProjectRef, item: ItemInfo): boolean {
    const { status } = this.ctx.host.builds.state(project, item.id)
    return status === 'pending' || status === 'building'
  }

  /** Runs `work` when no other trial does, unless a newer one comes to wait in its place. */
  private inLine(work: () => Promise<Found>): Promise<Found> {
    return new Promise((resolve) => {
      this.next?.pass()
      this.next = {
        run: () => work().then(resolve, (e: unknown) => resolve(no(e instanceof Error ? e.message : String(e)))),
        pass: () => resolve({ answer: { ok: false, message: WORKING, again: true }, passing: true })
      }
      this.pump()
    })
  }

  private pump(): void {
    const job = this.next
    if (this.busy || !job) return
    this.next = null
    this.busy = true
    void job.run().finally(() => {
      this.busy = false
      this.pump()
    })
  }

  private async find(project: ProjectRef, item: ItemInfo, name: string, held: Held): Promise<Found> {
    const { host } = this.ctx
    const good = latestGood(host, project, item.id)
    if (good?.number !== held.number) return no('The model was built again meanwhile.')
    const fields = await fieldsOf(host, project, good)
    const facts = await factsOf(host, project, good)
    if (!fields || !facts) return no('What the build on show kept of its values cannot be read.')
    const field = fields.params.find((one) => one.name === name)
    if (!field?.editable) return no(`${name} cannot be tried, so there is nothing to nudge.`, false)
    const nudged = nudgeOf(field)
    if (nudged === null) return no(`${name} has no other value to try.`, false)

    return host.builds.hold(project, item.id, async (over) => {
      if (latestGood(host, project, item.id)?.number !== held.number) return no('The model was built again meanwhile.')
      if (!(await host.builds.current(project, item.id, good))) return no('The model has changed since this build.')
      // A build that starts ends the trial: it waits for the turn this hold has.
      const stop = new AbortController()
      let why: string | null = null
      const end = (words: string): void => {
        why ??= words
        stop.abort()
      }
      const look = (): void => {
        if (this.onItsWay(project, item)) end(`${item.id} is being built again.`)
      }
      look()
      const timer = setInterval(look, LOOK_MS)
      this.running = { dir: item.dir, end }
      try {
        const signal = AbortSignal.any([over, stop.signal])
        const used = overridesOfRecord(good)
        held.prints ??= await this.heldPrints(item, held.number, facts.layout)
        if (!held.prints) {
          const base = await this.trial(project, item, used, signal)
          if ('error' in base) return why === null ? this.failed(base.error, '') : no(why)
          held.prints = base.parts
        }
        if (why !== null) return no(why)
        const tried = await this.trial(project, item, { ...used, [name]: nudged }, signal)
        if (why !== null) return no(why)
        if ('error' in tried) return this.failed(tried.error, `${name} = ${String(nudged)} did not build: `)
        return { answer: { ok: true, build: held.number, nudged, ...compareBuilds(held.prints, tried.parts) }, passing: false }
      } finally {
        clearInterval(timer)
        this.running = null
      }
    })
  }

  /** The prints of the build on show, from the engine that holds it; null when none does. */
  private async heldPrints(item: ItemInfo, number: number, layout: string): Promise<FacePrints['parts'] | null> {
    const engine = this.ctx.engines.of(item.dir, number)
    if (!engine) return null
    try {
      const told = (await engine.query('face_prints', { layout }, { dir: item.dir })) as FacePrints
      return this.ctx.engines.of(item.dir, number) === engine ? told.parts : null
    } catch (e) {
      if ((e as KernelError).kind === 'no_build') return null
      throw e
    }
  }

  private async trial(project: ProjectRef, item: ItemInfo, overrides: Overrides, signal: AbortSignal): Promise<{ parts: FacePrints['parts'] } | { error: { kind: string; message: string } }> {
    const reads = await foldersOfNow(this.ctx.host, project, item)
    const result = await this.ctx.engines.trial(item.dir, `${item.id}.py`, overrides, signal, undefined, reads)
    return result.ok ? { parts: result.facePrints.parts } : { error: result.error }
  }

  private failed({ kind, message }: { kind: string; message: string }, before: string): Found {
    return PASSING.has(kind) ? no(`Could not work this out just now (${message}). Rest on the row again later.`) : no(`${before}${message}`, false)
  }
}
