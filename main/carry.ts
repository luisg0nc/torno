// A part's faces and edges on another build. Each build writes down what they are (`prints.json`, `making.ts`), and one
// of an earlier build is looked for on a later one by its print: the engine's `refind` is asked with a point that is on
// the face (its centre need not be: of a ring it is in the hole), the way it faces there and its surface, and of an edge
// with the point half way along it and its curve. One whose whole print is unchanged, and is the only such one, is
// taken without the engine's word. A part keeps its name, and is never asked of.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckBuild, ItemInfo, ProjectRef, Ref, Vec3 } from '@molda/sdk'
import type { TornoCtx } from './context'
import { ofBuild, ofShownBuild } from './features'
import type { EdgePrint, FacePrint } from './kernel'
import { factsIn, REST, TAG_REST, tagged } from './kind'
import { type Prints, PRINTS_FILE } from './making'
import { unlessAborted } from './unlessAborted'

/** How far a face may have moved to be the same one, mm, or this part of its part's box diagonal when that is more. */
const WITHIN_MM = 0.5
const WITHIN_OF_BOX = 0.005
/** As the engine's `refind` has it: how far a face's normal may turn, degrees. */
const DEGREES = 10
/** How far two areas of one unchanged face may differ, as a part of the larger. */
const SAME_AREA = 0.001

export interface CarryContext {
  project: ProjectRef
  from: CheckBuild
  to: CheckBuild
  signal: AbortSignal
}

async function printsIn(out: string): Promise<Prints | null> {
  try {
    const { layout, parts, edges, arranged } = JSON.parse(await readFile(join(out, PRINTS_FILE), 'utf8')) as Partial<Prints>
    return typeof layout === 'string' && typeof parts === 'object' && parts !== null ? { layout, parts, edges, arranged } : null
  } catch {
    return null
  }
}

const NOWHERE: Vec3 = [0, 0, 0]

/** A point of a part, where the engine would have it in a build that moved the part otherwise for display. */
const mover =
  (from: Vec3 = NOWHERE, to: Vec3 = NOWHERE) =>
  (point: Vec3): Vec3 =>
    point.map((c, i) => c + to[i] - from[i]) as Vec3

const movedFace = (print: FacePrint, move: (point: Vec3) => Vec3): FacePrint => ({
  ...print,
  center: move(print.center),
  box: [move(print.box[0]), move(print.box[1])],
  ...(print.at ? { at: move(print.at) } : {})
})

const movedEdge = (print: EdgePrint, move: (point: Vec3) => Vec3): EdgePrint => ({
  ...print,
  box: [move(print.box[0]), move(print.box[1])],
  at: print.at && move(print.at)
})

/** How far to look for a face or an edge of the part whose faces these are. */
function toleranceOf(faces: FacePrint[]): number {
  const side = (axis: number): number => Math.max(...faces.map((face) => face.box[1][axis])) - Math.min(...faces.map((face) => face.box[0][axis]))
  return Math.max(WITHIN_MM, WITHIN_OF_BOX * Math.hypot(side(0), side(1), side(2)))
}

function turned(a: Vec3 | null, b: Vec3 | null): boolean {
  if (!a || !b) return (a === null) !== (b === null)
  const cos = a.reduce((sum, c, i) => sum + c * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b))
  return !(cos >= Math.cos((DEGREES * Math.PI) / 180))
}

const near = (a: Vec3, b: Vec3, within: number): boolean => Math.hypot(...a.map((c, i) => c - b[i])) <= within

const sameSize = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_AREA * Math.max(a, b)
const sameBox = (a: [Vec3, Vec3], b: [Vec3, Vec3], within: number): boolean => near(a[0], b[0], within) && near(a[1], b[1], within)

/** The index of the one of `all` that `same` takes; null when none is, or more than one. */
function only<T>(all: T[], same: (one: T) => boolean): number | null {
  const found = all.flatMap((one, index) => (same(one) ? [index] : []))
  return found.length === 1 ? found[0] : null
}

const unchangedFace = (print: FacePrint, faces: FacePrint[], within: number): number | null =>
  only(
    faces,
    (face) =>
      face.type === print.type &&
      near(face.center, print.center, within) &&
      sameBox(face.box, print.box, within) &&
      sameSize(face.area, print.area) &&
      !turned(face.normal, print.normal)
  )

const unchangedEdge = (print: EdgePrint, edges: EdgePrint[], within: number): number | null =>
  only(
    edges,
    (edge) =>
      edge.type === print.type &&
      edge.at !== null &&
      near(edge.at, print.at!, within) &&
      sameBox(edge.box, print.box, within) &&
      sameSize(edge.length, print.length)
  )

interface Asking {
  ref: Ref
  part: string
  letter: 'F' | 'E'
  /** What `refind` is asked, of where the part is in the new build. */
  member: { point: Vec3; type: string; normal?: Vec3; within: number }
  /** The index of the one in the new build whose whole print is unchanged, if there is one alone. */
  same(now: Prints | null): number | null
}

const memberOf = ({ part, letter, member: { point, type, normal, within } }: Asking): object => ({
  part,
  kind: letter === 'F' ? 'face' : 'edge',
  // A print says the surface or the curve in small letters, and the engine knows it by its capitals.
  type: type.toUpperCase(),
  point,
  ...(normal ? { normal } : {}),
  within
})

/** How a face or an edge of `was` is looked for, with the part where the new build has it; null with no print of it. */
function askingOf(ref: Ref, part: string, letter: 'F' | 'E', index: number, was: Prints, move: (point: Vec3) => Vec3): Asking | null {
  const faces = was.parts[part]
  const within = toleranceOf(faces)
  if (letter === 'F') {
    if (!faces[index]) return null
    const print = movedFace(faces[index], move)
    // An earlier torno kept no point on the face: its centre is asked with then.
    const point = print.at ?? print.center
    const normal = (print.at ? print.atNormal : print.normal) ?? undefined
    return {
      ref, part, letter,
      member: { point, type: print.type, ...(normal ? { normal } : {}), within },
      same: (now) => unchangedFace(print, now?.parts[part] ?? [], within)
    }
  }
  const stored = was.edges?.[part]?.[index]
  if (!stored?.at) return null
  const print = movedEdge(stored, move)
  return {
    ref, part, letter,
    member: { point: print.at!, type: print.type, within },
    same: (now) => unchangedEdge(print, now?.edges?.[part] ?? [], within)
  }
}

/**
 * Each ref of build `from` of the part as its like in build `to`, or null for one with none. The refs are the item's.
 * Reads `from.out` and `to.out`, and asks the engine of build `to` once, built again quietly first when none holds it,
 * or as `reading` reaches it.
 */
async function carried(ctx: TornoCtx, refs: Ref[], item: ItemInfo, { project, from, to, signal }: CarryContext, reading: typeof ofShownBuild): Promise<Record<Ref, Ref | null>> {
  const answer: Record<Ref, Ref | null> = Object.fromEntries(refs.map((ref) => [ref, null]))
  const [facts, was, now] = await Promise.all([factsIn(to.out), printsIn(from.out), printsIn(to.out)])
  if (!facts) return answer

  const askings: Asking[] = []
  for (const ref of refs) {
    if (ref === item.id) answer[ref] = ref
    if (!ref.startsWith(`${item.id}/`)) continue
    const rest = ref.slice(item.id.length + 1)
    // A tag is the model's name for a face or an edge and lasts: it is carried by the model, which names it in each build.
    if (TAG_REST.test(rest)) {
      if (tagged(facts, rest)) answer[ref] = ref
      continue
    }
    const [, part, letter, digits] = REST.exec(rest) ?? []
    if (part === undefined || !Object.hasOwn(facts.parts, part)) continue
    if (letter === undefined) {
      answer[ref] = ref
      continue
    }
    // Two layouts have two frames: a point of one is nowhere in the other.
    if (!was || was.layout !== facts.layout || !Object.hasOwn(was.parts, part)) continue
    const asking = askingOf(ref, part, letter as 'F' | 'E', Number(digits), was, mover(was.arranged?.[part], now?.arranged?.[part]))
    if (asking) askings.push(asking)
  }
  if (askings.length === 0) return answer

  const told = (await reading(ctx.host, ctx.engines, item, { project, build: to, signal }, (engine) =>
    engine.query('refind', { layout: facts.layout, members: askings.map(memberOf) }, { dir: item.dir })
  )) as { members?: Array<{ found?: unknown; ref?: unknown }> }

  askings.forEach(({ ref, part, letter, same }, i) => {
    const unchanged = same(now)
    if (unchanged !== null) {
      answer[ref] = `${item.id}/${part}/${letter}${unchanged}`
      return
    }
    const member = told.members?.[i]
    if (member?.found !== 'selector' && member?.found !== 'nearest') return
    const like = typeof member.ref === 'string' ? REST.exec(member.ref) : null
    if (like?.[1] === part && like[2] === letter) answer[ref] = `${item.id}/${member.ref as string}`
  })
  return answer
}

/** `KindDef.carry` of a part; `reading` is `ofShownBuild` where a scene of an earlier build asks. */
export function carryRefs(ctx: TornoCtx, refs: Ref[], item: ItemInfo, context: CarryContext, reading: typeof ofShownBuild = ofBuild): Promise<Record<Ref, Ref | null>> {
  return unlessAborted(carried(ctx, refs, item, context, reading), context.signal, `${item.id}'s refs were not found on #${context.to.number} in time`)
}
