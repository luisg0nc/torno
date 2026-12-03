// `torno_dimension_show`: the agent shows a size on a part. It is measured, kept in torno's own file of shown sizes and
// drawn on the part. It is no entry of the brief: a size with a target or a tolerance is one, with the check `dimension`.

import type { ProjectRef, ToolDef } from '@molda/sdk'
import { z } from 'zod'
import type { Dimension } from '../dimensions'

const ref = z.string().min(1).max(200)

const input = {
  item: z.string().describe('The id of a torno part.'),
  measure: z.enum(['distance', 'angle', 'radius', 'diameter', 'thickness']).describe('What to show.'),
  a: ref.describe('A part, a face or an edge of the item, such as box/lid/F12 or box/lid/E3.'),
  b: ref.optional().describe('The other end, for distance and angle alone.')
}

type Show = (project: ProjectRef, item: string, dimension: Dimension, signal: AbortSignal) => Promise<{ id: string; build: number; text: string }>

export function dimensionShowTool(show: Show): ToolDef<typeof input> {
  return {
    name: 'dimension_show',
    description:
      'Show a size on a torno part: it is measured on the last good build, drawn on the part and follows its faces to each new build. It sets no target and is no requirement: for a size the person gave or agreed, with a target or a tolerance, add an entry to the brief with the dimension check (entry_add).',
    input,
    async run({ item, ...dimension }, { project, signal }) {
      try {
        const { id, build, text } = await show(project, item, dimension, signal)
        return { text: `Shown on ${item} as ${id}: ${text}, on #${build}. It is drawn on the part and is not a requirement: the brief holds nothing of it.` }
      } catch (e) {
        return { text: e instanceof Error ? e.message : String(e), refused: true }
      }
    }
  }
}
