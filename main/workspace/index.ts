// A workspace of the standalone torno, opened as a MOLDA project in place: its folder is the project's, and each object
// folder that fits is a part of the same name (`find.ts`). What it kept of them is brought over once the app has made
// them items (`adopt.ts`). Nothing of the workspace is moved, renamed or written: the app writes `molda.json`, and
// what torno keeps is under `.molda/`.

import type { TornoCtx } from '../context'
import { adopt } from './adopt'
import { lookAt } from './find'

export function registerWorkspace(ctx: TornoCtx): void {
  ctx.host.folders.recognize(async (dir, { signal }) => {
    const found = await lookAt(dir, signal)
    if (!found) return null
    const { parts, skipped } = found
    return {
      says: `A torno workspace of ${parts.length} ${parts.length === 1 ? 'part' : 'parts'}`,
      items: parts.map((id) => ({ id, kind: 'part' })),
      skipped,
      adopt: (project, { signal }) => adopt(ctx, project, parts, signal)
    }
  })
}
