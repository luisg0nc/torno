// The "As printed" alternate of a build: of a model with a print layout beside the one drawn, the engine lays its pieces
// on the bed (`laid_out`), each the way `making.json` says, and that is a second `.glb` in the build's folder. It has no
// refs: the person only looks at it. The bed's size is `making.json`'s, or else `bed_x` and `bed_y` of the model's
// Params. What goes wrong with it fails no build.

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Alternate, BuildProblem, ItemInfo, Vec3 } from '@molda/sdk'
import type { TornoCtx } from './context'
import type { EngineScene } from './kernel'
import type { Built } from './making'
import { unlessAborted } from './unlessAborted'
import { PRINTED } from '../ui/shared/printed'

const FILE = 'printables.glb'

export type BedSize = [x: number, y: number]

/** What a build keeps in `facts.json` of its alternate: the bed's size where one is known, and each piece's box. */
export interface PrintedFacts {
  bed: BedSize | null
  parts: Array<{ name: string; bbox: { min: Vec3; max: Vec3 } }>
}

interface LaidOut {
  pieces: string[]
  boxes: Record<string, { min: Vec3; max: Vec3 }>
}

function bedOfParams({ params }: EngineScene): BedSize | null {
  const [x, y] = ['bed_x', 'bed_y'].map((name) => params?.find((one) => one.name === name)?.value)
  return typeof x === 'number' && typeof y === 'number' && x > 0 && y > 0 ? [x, y] : null
}

/**
 * Follows `afterBuild`, with the build's files in `out`, its engine holding it and `facts.json` written. Null for a model
 * with no print layout to show, and for a build that is cancelled.
 */
export async function layOut(
  ctx: TornoCtx,
  item: ItemInfo,
  out: string,
  scene: EngineScene,
  { making, number, signal }: Built
): Promise<{ alternate: Alternate } | { problem: BuildProblem } | null> {
  if (scene.layout === 'print' || !scene.layouts.includes('print')) return null
  const engine = ctx.engines.of(item.dir, number)
  if (!engine || signal.aborted) return null
  const downs: Record<string, Vec3> = {}
  for (const { name } of scene.parts) {
    const down = making && (Object.hasOwn(making.parts, name) ? making.parts[name] : making.whole).print?.down
    if (down) downs[name] = down
  }
  const bed = making?.bed ?? bedOfParams(scene)
  try {
    const asked = engine.queryFile('laid_out', { downs, bed }, { dir: item.dir })
    const { result, blob } = await unlessAborted(asked, signal, 'the build was cancelled')
    const { pieces, boxes } = result as LaidOut
    if (pieces.length === 0) return null
    const glb = join(out, FILE)
    await writeFile(glb, blob)
    const printed: PrintedFacts = { bed, parts: pieces.map((name) => ({ name, bbox: boxes[name] })) }
    const facts = JSON.parse(await readFile(join(out, 'facts.json'), 'utf8')) as object
    await writeFile(join(out, 'facts.json'), `${JSON.stringify({ ...facts, printed })}\n`)
    const version = createHash('sha256').update(blob).digest('hex').slice(0, 16)
    return { alternate: { name: PRINTED.name, label: PRINTED.label, content: { glb, version } } }
  } catch (e) {
    if (signal.aborted) return null
    return { problem: { severity: 'warning', message: `${PRINTED.label} could not be drawn: ${e instanceof Error ? e.message : String(e)}` } }
  }
}
