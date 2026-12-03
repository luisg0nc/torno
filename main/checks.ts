// The checks of a part: the model's own `checks(p)`, which the engine measures at each build, told as the build's
// problems and in each prompt; the diagnosis of a build that failed; and the tools that check a part and try a fillet.
// None of it fails a build: a check that is malformed does, and the engine says why.

import type { BuildProblem, ItemInfo, ProjectRef } from '@molda/sdk'
import { checkSentence, inOrder, partOfCheck } from '../ui/shared/modelChecks'
import type { TornoCtx } from './context'
import { type BuildDiagnosis, diagnosisText } from './diagnosis'
import type { EngineScene, ModelCheck } from './kernel'
import { factsOf, goodBuilds } from './kind'
import type { Making } from './making'
import { checkTool } from './tools/check'
import { tryFilletTool } from './tools/tryFillet'

/** The most characters the app keeps of a problem's message. */
const MESSAGE_LIMIT = 2000
/** The most parts with failing checks a prompt names. */
const MOST_NAMED = 5

/** Of each part whose newest good build has a check that fails: how many, and of which kinds. */
async function failingLines(ctx: TornoCtx, project: ProjectRef): Promise<string[]> {
  const lines: string[] = []
  for (const item of ctx.host.items.list(project)) {
    if (item.toolkit !== ctx.host.toolkit.id || item.kind !== 'part') continue
    const facts = await factsOf(ctx.host, project, goodBuilds(ctx.host, project, item.id)[0])
    const failing = facts?.checks?.filter((check) => check.status === 'fail') ?? []
    if (failing.length === 0) continue
    const kinds = [...new Set(failing.map((check) => check.kind))].join(', ')
    lines.push(`${item.id}: ${failing.length} model ${failing.length === 1 ? 'check fails' : 'checks fail'} (${kinds}).`)
    if (lines.length === MOST_NAMED) break
  }
  return lines
}

export function registerChecks(ctx: TornoCtx): void {
  ctx.host.tools.register(checkTool(ctx.host, ctx.engines))
  ctx.host.tools.register(tryFilletTool(ctx.host, ctx.engines))
  ctx.lines.push((project) => failingLines(ctx, project))
}

/**
 * The most the note of the passing checks says: the app cuts a problem's line at 200 characters where it says least, and
 * its own head is up to 23 of them.
 */
const NOTE_ROOM = 175

/** `6 model checks pass: one solid, walls, and 4 more`: the names that fit, each whole, in the model's order. */
function passingNote(passing: readonly ModelCheck[]): string {
  const head = `${passing.length} model ${passing.length === 1 ? 'check passes' : 'checks pass'}`
  const names = passing.map((check) => check.name.replace(/\s+/g, ' ').trim())
  for (let named = names.length; named > 0; named--) {
    const rest = named < names.length ? `, and ${names.length - named} more` : ''
    const said = `${head}: ${names.slice(0, named).join(', ')}${rest}`
    if (said.length <= NOTE_ROOM) return said
  }
  return head
}

/**
 * What a good build has to say of the model's checks: a warning for each that does not pass, failing ones first, and one
 * note of those that pass. Every check, with what was measured, is in the build's `facts.json`, which the Checks panel
 * reads and `torno_check` answers (kind `model`). `making` is not read here.
 */
export function buildProblems(_ctx: TornoCtx, item: ItemInfo, scene: EngineScene, _making: Making | null): BuildProblem[] {
  const drawn = (scene.parts ?? []).filter((part) => part.layout === scene.layout).map((part) => part.name)
  const checks = scene.checks ?? []
  const passing = checks.filter((check) => check.pass)
  const wrong = inOrder(checks.filter((check) => !check.pass)).map((check): BuildProblem => {
    const part = partOfCheck(check, drawn)
    return {
      severity: 'warning',
      code: `check:${check.kind}`,
      ...(part === undefined ? {} : { ref: `${item.id}/${part}` }),
      message: checkSentence(check)
    }
  })
  if (passing.length === 0) return wrong
  return [...wrong, { severity: 'info', code: 'checks-pass', message: passingNote(passing) }]
}

/**
 * Why a build that failed in a fillet, a chamfer or a boolean did, as the engine found. It has no ref: the faces and
 * edges are those of shapes of a build that drew nothing, so the words name them. None for what cannot be read.
 */
export function diagnosisProblems(diagnosis: Record<string, unknown> | undefined): BuildProblem[] {
  if (!diagnosis) return []
  try {
    return [{ code: 'diagnosis', message: diagnosisText(diagnosis as unknown as BuildDiagnosis, MESSAGE_LIMIT) }]
  } catch {
    return []
  }
}
