// What torno adds to each prompt: the lines of its areas, one contribution for all, since a toolkit has only one.

import type { ProjectRef } from '@molda/sdk'
import type { TornoCtx } from './context'

/** The most characters the app takes of one toolkit's lines. */
export const PROMPT_LIMIT = 2000

/** The areas' lines in the order they were added, cut at the limit. An area that fails loses its own lines alone. */
export async function tornoPrompt(ctx: TornoCtx, project: ProjectRef): Promise<string> {
  const answers = await Promise.allSettled(ctx.lines.map(async (area) => area(project)))
  const said = answers.flatMap((answer) => {
    if (answer.status === 'fulfilled') return answer.value.filter(Boolean)
    ctx.host.log(`lines for the prompt: ${answer.reason instanceof Error ? answer.reason.message : String(answer.reason)}`)
    return []
  })
  const text = said.join('\n')
  return text.length <= PROMPT_LIMIT ? text : `${text.slice(0, PROMPT_LIMIT - 1)}…`
}

export function contributePrompt(ctx: TornoCtx): void {
  ctx.host.session.contribute({ promptContext: (project) => tornoPrompt(ctx, project) })
}
