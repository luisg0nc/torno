// `torno_try_fillet`: a fillet or a chamfer of some edges of a part, tried by the engine on the last good build and
// thrown away (`try_fillet` in `engine/src/torno_kernel/queries.py`): whether it works and, when it does not, why.
// torno's tool of the same name (`app/src/main/mcp/readTools.ts`, dev at 253a5578).

import type { MainHost, ToolDef } from '@molda/sdk'
import { z } from 'zod'
import { diagnosisText, type FilletDiagnosis, sizeText, WHY } from '../diagnosis'
import type { Engines } from '../engines'
import { type Built, needPart, onNewestGood, partName, Refusal } from './onNewestGood'

/** The most edges one trial takes: the engine's `MOST_TRIAL_EDGES`. */
const MOST_EDGES = 200

const input = {
  item: z.string().max(40).describe('The part item, such as box.'),
  part: z.string().max(200).describe('A part of it, such as lid.'),
  edges: z.array(z.string().max(200)).min(1).max(MOST_EDGES).describe('Edges of that part, as refs: box/lid/E3.'),
  radius: z.number().describe('The radius of the fillet, or the length of the chamfer, mm.'),
  kind: z.string().max(40).optional().describe('fillet (the default) or chamfer.')
}
export type TryFilletInput = z.infer<z.ZodObject<typeof input>>

const DESCRIPTION =
  "Try a fillet (or a chamfer) of some edges of a torno part on its last good build, thrown away after: whether it works and, when it does not, why: the edges that fail alone, else the pairs that fail, and the largest radius that works, bisected to 0.001 mm. It changes nothing: the model is yours to edit, and an edge's number may change when you do. Call it before you edit a fillet or a chamfer again after one failed, instead of lowering the radius blind or wrapping it in try."

/** The edges as the engine names them, `lid/E3`: each one of this part, and one the build has. */
function edgesOf({ item, facts }: Built, part: string, given: string[]): string[] {
  const count = facts.parts[part].edges
  return given.map((ref) => {
    const bare = ref.startsWith(`${item.id}/`) ? ref.slice(item.id.length + 1) : ref
    const index = bare.startsWith(`${part}/E`) ? bare.slice(part.length + 2) : ''
    if (!/^\d{1,6}$/.test(index)) throw new Refusal(`${ref} is not an edge of ${part}: give edges of it, ${item.id}/${part}/E<n>.`)
    if (Number(index) >= count) throw new Refusal(`${item.id}/${part} has ${count} edges, E0 to E${count - 1}: there is no E${index}.`)
    return bare
  })
}

/** The diagnosis with its edges named as the project names them. */
function named(told: FilletDiagnosis, item: string): FilletDiagnosis {
  const ref = <T extends number | string>(edge: T): T | string => (typeof edge === 'string' ? `${item}/${edge}` : edge)
  return {
    ...told,
    alone: { ...told.alone, failing: told.alone.failing.map(ref) },
    ...(told.pairs ? { pairs: { ...told.pairs, failing: told.pairs.failing.map((pair) => ({ ...pair, edges: [ref(pair.edges[0]), ref(pair.edges[1])] })) } } : {}),
    edges: told.edges.map((edge) => (edge.ref === undefined ? edge : { ...edge, ref: `${item}/${edge.ref}` }))
  }
}

async function tried(args: TryFilletInput, kind: FilletDiagnosis['operation'], built: Built): Promise<string> {
  const { item, facts, number } = built
  if (args.part.split('/').length > 2) throw new Refusal(`part is a part, such as ${item.id}/${Object.keys(facts.parts)[0]}, not a face or an edge.`)
  const part = partName(item.id, args.part)
  needPart(item.id, facts, part)
  const edges = edgesOf(built, part, args.edges)
  const answer = (await built.ask('try_fillet', { part: `${facts.layout}:${part}`, edges, radius: args.radius, kind })) as FilletDiagnosis & { works?: unknown }
  if (typeof answer?.works !== 'boolean') throw new Refusal('The engine did not answer with a trial.')
  const head = `Tried on #${number} and thrown away, nothing changed: `
  if (answer.works) {
    return `${head}${answer.operation} ${sizeText(answer.operation, answer.size)} of ${answer.edgeCount} edge${answer.edgeCount === 1 ? '' : 's'} works.`
  }
  const moved = facts.parts[part].moved
    ? `\ntorno moved ${part} for display, so the ends of its edges are where it is drawn, not where the model put it.`
    : ''
  return `${head}${diagnosisText(named(answer, item.id)).slice(WHY.length)}${moved}`
}

export function tryFilletTool(host: MainHost, engines: Engines): ToolDef<typeof input> {
  return {
    name: 'try_fillet',
    description: DESCRIPTION,
    input,
    run: async (args, context) => {
      const refused = (text: string) => ({ text, refused: true })
      const kind = args.kind ?? 'fillet'
      if (kind !== 'fillet' && kind !== 'chamfer') return refused('kind is fillet (the default) or chamfer.')
      if (!(args.radius > 0) || !Number.isFinite(args.radius)) return refused('radius is the radius of the fillet (or the length of the chamfer), a number of mm above 0.')
      return onNewestGood(host, engines, context, args.item, 'try it on', (built) => tried(args, kind, built))
    }
  }
}
