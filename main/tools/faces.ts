// `torno_faces`: the faces of a part's last good build in one answer (`faces` in `engine/src/torno_kernel/facelist.py`),
// so that a face is found by which way it goes and how large it is, instead of by asking about one number after another.

import type { MainHost, ToolDef, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { Engines } from '../engines'
import { type Built, onNewestGood, partsNamed, Refusal } from './onNewestGood'

/** The most rows of one answer, the engine's `MOST`, and how many there are where none is asked for. */
const MOST_ROWS = 500
const ROWS = 60

const AXES = ['X', 'Y', 'Z'] as const
const NAMED: Record<string, Vec3> = Object.fromEntries(
  AXES.flatMap((axis, i) => [1, -1].map((sign) => [`${sign > 0 ? '+' : '-'}${axis}`, [0, 1, 2].map((j) => (j === i ? sign : 0)) as Vec3]))
)
const DIRECTION = 'direction is one of +X, -X, +Y, -Y, +Z and -Z, or three numbers that are not all 0.'

const input = {
  item: z.string().max(40).describe('The part item, such as box.'),
  part: z.string().max(200).optional().describe('One part of it, such as lid, or a group of parts the model names, such as shell/* (its parts). Left out: the faces of every part.'),
  direction: z
    .union([z.string().max(8), z.array(z.number().min(-1e9).max(1e9)).length(3)])
    .optional()
    .describe('Only the planes that face this way and the cylinders, cones and tori whose axis runs along it (either way): +X, -X, +Y, -Y, +Z, -Z, or [x, y, z].'),
  within: z.number().min(0).max(90).optional().describe('How many degrees off direction a face may go. Default 5.'),
  minArea: z.number().min(0).optional().describe('Only faces at least this large, mm².'),
  limit: z.number().int().min(1).max(MOST_ROWS).optional().describe(`The most faces listed, the largest first. Default ${ROWS}.`)
}
export type FacesInput = z.infer<z.ZodObject<typeof input>>

const DESCRIPTION =
  "List the faces of a torno part's last good build in one answer, largest first: each face's ref, its kind of surface, a plane's outward normal or the axis (and a point on it) and radius of a cylinder, cone or torus, its area and its centre, in mm in the item's frame. Filter by part, direction and least area. Start here to find a face; call mcp__molda__describe for one ref you already have. Face numbers change with a new build."

/** What the engine answers `faces` with. */
interface Listed {
  total: number
  matched: number
  faces: Array<{ ref: string; type: string; area: number; areaExact: boolean; centre: Vec3; normal?: Vec3; axis?: { at: Vec3; direction: Vec3 }; radius?: number }>
}

/** To so many places, with no trailing zeros and never -0. */
const rounded = (n: number, places = 3): string => String(Number(n.toFixed(places)) + 0)
const vector = (v: readonly number[], places?: number): string => `(${v.map((n) => rounded(n, places)).join(', ')})`

/** An axis of the item by its name, when a direction runs along one; `signed` says which way, else it is a line. */
function way(direction: Vec3, signed: boolean): string {
  // Within half a degree, as `describe` names a direction.
  const length = Math.hypot(...direction)
  const at = direction.findIndex((c) => Math.abs(c) / length >= Math.cos((0.5 * Math.PI) / 180))
  if (at < 0) return vector(direction, 2)
  return signed ? `${direction[at] > 0 ? '+' : '-'}${AXES[at]}` : AXES[at]
}

function row(item: string, one: Listed['faces'][number]): string {
  const { ref, type, area, areaExact, centre, normal, axis, radius } = one
  return [
    `${item}/${ref}: ${type}`,
    ...(normal ? [`normal ${way(normal, true)}`] : []),
    ...(radius === undefined ? [] : [`radius ${rounded(radius)}`]),
    ...(axis ? [`axis ${way(axis.direction, false)} through ${vector(axis.at)}`] : []),
    `area ${areaExact ? '' : '≈ '}${rounded(area, 2)}`,
    `centre ${vector(centre)}`
  ].join(', ')
}

/** The direction asked for, as the engine takes it. */
function directionOf(given: FacesInput['direction']): Vec3 | undefined {
  if (given === undefined) return undefined
  const found = typeof given === 'string' ? (Object.hasOwn(NAMED, given.toUpperCase()) ? NAMED[given.toUpperCase()] : undefined) : (given as Vec3)
  if (!found || Math.hypot(...found) < 1e-9) throw new Refusal(DIRECTION)
  return found
}

async function listed(args: FacesInput, built: Built): Promise<string> {
  const { item, facts, number } = built
  const direction = directionOf(args.direction)
  if (args.within !== undefined && !direction) throw new Refusal('within is how far from direction a face may go: give direction too.')
  // A part, or a group, which stands for its parts.
  const named = args.part === undefined ? undefined : partsNamed(item.id, facts, args.part)
  const part = named?.rest
  const { within, minArea, limit = ROWS } = args
  const said = (await built.ask('faces', {
    layout: facts.layout,
    ...(named === undefined ? {} : { parts: named.parts }),
    ...(direction ? { direction } : {}),
    ...(within === undefined ? {} : { within }),
    ...(minArea === undefined ? {} : { minArea }),
    limit
  })) as Listed
  if (!Array.isArray(said?.faces)) throw new Refusal('The engine did not answer with the faces.')
  const filters = [
    ...(direction ? [`within ${rounded(within ?? 5)}° of ${way(direction, true)}`] : []),
    ...(minArea === undefined ? [] : [`of ${rounded(minArea)} mm² or more`])
  ]
  const head = `Faces of ${part === undefined ? item.id : `${item.id}/${part}`} #${number}: `
  if (said.matched === 0) return `${head}none of ${said.total}${filters.length > 0 ? `, ${filters.join(', ')}` : ''}.`
  const count = filters.length > 0 ? `${said.matched} of ${said.total} ${filters.join(', ')}` : String(said.total)
  const moved = Object.entries(facts.parts)
    .filter(([name, one]) => one.moved && (named === undefined || named.parts.includes(name)))
    .map(([name]) => name)
  const left = said.matched - said.faces.length
  return [
    `${head}${count}. Lengths in mm and areas in mm², in the item’s frame.`,
    ...(moved.length > 0 ? [`torno moved ${moved.join(', ')} for display, so those centres and axis points are where it is drawn, not where the model put it.`] : []),
    ...said.faces.map((one) => row(item.id, one)),
    ...(left > 0 ? [`${left} more, none larger than the last listed: narrow by part, direction or minArea, or raise limit (${MOST_ROWS} at most).`] : [])
  ].join('\n')
}

export function facesTool(host: MainHost, engines: Engines): ToolDef<typeof input> {
  return {
    name: 'faces',
    description: DESCRIPTION,
    input,
    run: (args, context) => onNewestGood(host, engines, context, args.item, 'list the faces of', (built) => listed(args, built))
  }
}
