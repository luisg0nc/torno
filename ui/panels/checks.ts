// The Checks panel of a part: the model's own checks of the build on show, failing first, then those not run or not
// measured, then those that pass (`shared/modelChecks.ts`). A press selects the part a check is of. The checks are read
// from the build's `facts.json`.

import type { UiHost, ViewContext } from '@molda/sdk/ui'
import type { ModelCheck } from '../../main/kernel'
import { checkDetail, inOrder, partOfCheck, type Standing, standingOf } from '../shared/modelChecks'
import type { PanelDef } from '../notBuilt'

const CSS = `
.torno-checks {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--ink);
  font-family: var(--font-ui);
}
.torno-checks p, .torno-checks ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.torno-checks .torno-quiet {
  color: var(--muted);
}
.torno-check {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 8px;
  width: 100%;
  text-align: left;
  overflow-wrap: anywhere;
}
.torno-checks p.torno-check {
  padding: 3px 8px;
}
/* A row's words wrap: the kit's button is a pill of one line. */
.torno-checks button.torno-check {
  height: auto;
  min-height: 24px;
  justify-content: flex-start;
  padding: 3px 8px;
  border-radius: var(--radius-control);
  font-weight: 400;
}
.torno-name {
  font-weight: 600;
}
.torno-detail {
  flex-basis: 100%;
  color: var(--ink-2);
}
.torno-fails {
  color: var(--fail);
}
.torno-unmeasured {
  color: var(--warn);
}
.torno-passes {
  color: var(--ok);
}
`

const TONES: Record<Standing, string> = { fails: 'torno-fails', 'not run': 'torno-unmeasured', 'not measured': 'torno-unmeasured', passes: 'torno-passes' }

const NOTHING_BUILT = 'Nothing built yet.'

/** What a build's `facts.json` says that the panel draws. */
interface Read {
  parts: string[]
  checks: ModelCheck[]
}

function mount(host: UiHost, el: HTMLElement, ctx: ViewContext): () => void {
  const make = (tag: string, classes: string, ...inside: Array<string | HTMLElement>): HTMLElement => {
    const made = el.ownerDocument.createElement(tag)
    made.className = classes
    if (inside.length === 1 && typeof inside[0] === 'string') made.textContent = inside[0]
    else if (inside.length > 0) made.append(...(inside as HTMLElement[]))
    return made
  }
  const style = make('style', '', CSS)
  const body = make('div', 'torno-checks')
  el.replaceChildren(style, body)
  const quiet = (words: string): void => body.replaceChildren(make('p', 'torno-quiet', words))

  function line(check: ModelCheck, parts: string[]): HTMLElement {
    const standing = standingOf(check)
    const inside = [make('span', 'torno-name', check.name), make('span', TONES[standing], standing), make('span', 'torno-detail', checkDetail(check))]
    const part = partOfCheck(check, parts)
    // In Compare a press would change what one side of the comparison shows.
    if (part === undefined || ctx.compare) return make('p', 'torno-check', ...inside)
    const button = make('button', 'molda-button molda-button-quiet torno-check', ...inside) as HTMLButtonElement
    button.type = 'button'
    button.onclick = () => host.selection.set([`${ctx.item.id}/${part}`])
    return button
  }

  let mounted = true
  /** Each load counts it up: an answer to an earlier one is let be. */
  let turn = 0

  async function read(build: number): Promise<Read> {
    const response = await fetch(host.builds.url(ctx.project, ctx.item.id, build, 'facts.json'))
    if (!response.ok) throw new Error('not there')
    const { parts, checks } = (await response.json()) as { parts: object; checks?: ModelCheck[] }
    return { parts: Object.keys(parts), checks: checks ?? [] }
  }

  async function load(): Promise<void> {
    const mine = ++turn
    const build = ctx.build?.number
    if (build === undefined) return quiet(NOTHING_BUILT)
    quiet('Reading the checks.')
    try {
      const { parts, checks } = await read(build)
      if (!mounted || mine !== turn) return
      if (parts.length === 0) return quiet(NOTHING_BUILT)
      if (checks.length === 0) return quiet(`Build #${build} has no model checks. A checks(p) in the model declares them.`)
      body.replaceChildren(make('ul', '', ...inOrder(checks).map((check) => make('li', '', line(check, parts)))))
    } catch {
      if (mounted && mine === turn) quiet(`The checks of build #${build} cannot be read.`)
    }
  }

  const off = ctx.onBuild(() => void load())
  void load()
  return () => {
    mounted = false
    off()
    el.replaceChildren()
  }
}

export const checksPanel = (host: UiHost): PanelDef => ({ mount: (el, ctx) => mount(host, el, ctx) })
