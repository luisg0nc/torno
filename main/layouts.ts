// The other layouts of a build, as alternates. The first layout of a model is what the build draws, with refs; each layout
// after it is a second `.glb` in the build's folder that the person looks at in the item's own view and cannot pick,
// measure or pin (`Alternate`). The engine draws them with the build and tells where each lies in the build's blob
// (`EngineScene.layoutGlbs`). The `print` layout is the one that is laid on the bed: `printed.ts` makes that one. What
// goes wrong with a layout fails no build: a warning says so, and the others are there all the same.

import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Alternate, BuildProblem, ItemInfo } from '@molda/sdk'
import type { TornoCtx } from './context'
import type { EngineScene } from './kernel'
import type { Built } from './making'
import { layOut } from './printed'

/** The layout that `printed.ts` lays on the bed, which the other layouts are not. */
const PRINT = 'print'

/** The file of a layout's alternate, in the build's folder. */
export const fileOf = (layout: string): string => `layout-${layout}.glb`

/** What the person reads of a layout's name: `cut-away` is "Cut away". */
export function labelOf(layout: string): string {
  const words = layout.replaceAll('-', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Follows `afterBuild`, with the build's files in `out`, its engine holding it and `facts.json` written. The alternates
 * of the layouts after the first, in the model's order, and what was wrong with any. None for a model with one layout.
 */
export async function otherLayouts(
  ctx: TornoCtx,
  item: ItemInfo,
  out: string,
  scene: EngineScene,
  blob: Buffer,
  built: Built
): Promise<{ alternates: Alternate[]; problems: BuildProblem[] }> {
  const alternates: Alternate[] = []
  const problems: BuildProblem[] = []
  for (const layout of scene.layouts.slice(1)) {
    if (built.signal.aborted) break
    if (layout === PRINT) {
      const laid = await layOut(ctx, item, out, scene, built)
      if (laid && 'alternate' in laid) alternates.push(laid.alternate)
      else if (laid) problems.push(laid.problem)
      continue
    }
    const where = scene.layoutGlbs?.[layout]
    if (!where) {
      const why = scene.layoutProblems?.[layout] ?? 'the engine drew none'
      problems.push({ severity: 'warning', message: `${labelOf(layout)} could not be drawn: ${why}` })
      continue
    }
    const glb = join(out, fileOf(layout))
    const bytes = blob.subarray(where.offset, where.offset + where.length)
    await writeFile(glb, bytes)
    const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
    alternates.push({ name: layout, label: labelOf(layout), content: { glb, version } })
  }
  return { alternates, problems }
}
