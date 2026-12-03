import type { UiHost, ViewContext } from '@molda/sdk/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelCheck } from '../../main/kernel'
import { checksPanel } from './checks'

afterEach(() => vi.unstubAllGlobals())

/** The little of a DOM the panel draws with: the tests run with none. */
class Element {
  children: Element[] = []
  private own = ''
  className = ''
  type = ''
  onclick: (() => void) | null = null
  constructor(readonly tag: string) {}
  readonly ownerDocument = { createElement: (tag: string) => new Element(tag) }
  get textContent(): string {
    return this.own + this.children.map((child) => child.textContent).join('')
  }
  set textContent(words: string) {
    this.own = words
    this.children = []
  }
  setAttribute(): void {}
  append(...children: Element[]): void {
    this.children.push(...children)
  }
  replaceChildren(...children: Element[]): void {
    this.own = ''
    this.children = children
  }
}

const find = (el: Element, tag: string): Element[] => [...(el.tag === tag ? [el] : []), ...el.children.flatMap((child) => find(child, tag))]
/** One line for each paragraph and each row, a row's pieces apart. */
function lines(el: Element): string[] {
  if (el.tag === 'style') return []
  if (['div', 'ul', 'li'].includes(el.tag)) return el.children.flatMap(lines)
  return [el.children.length ? el.children.map((child) => child.textContent).join(' | ') : el.textContent]
}

const check = (name: string, status: ModelCheck['status'], over: Partial<ModelCheck> = {}): ModelCheck => ({
  name, kind: 'clearance', args: { a: 'lid', b: 'tub' }, value: 0.12, unit: 'mm', bounds: { min: 0.15, max: 0.25 },
  pass: status === 'pass', status, ...over
})
const CHECKS = [
  check('lid fits', 'pass', { value: 0.2 }),
  check('late', 'not run', { value: null, reason: 'the 10 s for checks ran out' }),
  check('walls', 'fail', { kind: 'thin', value: 0.8, exact: false, bounds: { min: 1.2, max: null } }),
  check('odd', 'error', { value: null, reason: 'lid is not a solid', args: { a: 'shells' } }),
  check('snug', 'fail', { args: {} })
]
const facts = (checks?: ModelCheck[], parts: object = { lid: {}, tub: {} }): string => JSON.stringify({ layout: 'assembly', parts, ...(checks ? { checks } : {}) })

function panel(builds: Record<number, string>, given: { build?: number | null; compare?: boolean } = {}) {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    const text = builds[Number(url.split('/')[0])]
    return { ok: text !== undefined, json: async () => JSON.parse(text!) as unknown }
  })
  const selected: string[][] = []
  const listening = new Set<(b: { number: number } | null) => void>()
  let build = given.build === null ? null : { number: given.build ?? 1 }
  const host = {
    builds: { url: (_: unknown, _item: string, number: number, name: string) => `${number}/${name}` },
    selection: { set: (refs: string[]) => void selected.push(refs) }
  } as unknown as UiHost
  const ctx = {
    project: { id: 'p1', dir: '/p', name: 'lamp' },
    item: { id: 'box', toolkit: 'torno', kind: 'part' },
    get build() {
      return build
    },
    compare: given.compare ? { side: 'from', other: 2, data: null } : null,
    onBuild: (fn: (b: { number: number } | null) => void) => (listening.add(fn), () => void listening.delete(fn))
  } as unknown as ViewContext
  const el = new Element('div')
  const unmount = checksPanel(host).mount(el as unknown as HTMLElement, ctx)
  return {
    el, asked, selected, listening, unmount,
    toBuild: (number: number) => {
      build = { number }
      for (const fn of listening) fn(build)
    },
    drawn: async () => {
      await vi.waitFor(() => expect(el.textContent).not.toContain('Reading'))
      return lines(el)
    }
  }
}

describe('the checks panel', () => {
  it('lists failing first, then those not run or not measured, then those that pass, in the order declared', async () => {
    const at = panel({ 1: facts(CHECKS) })
    expect(await at.drawn()).toEqual([
      'walls | fails | 0.8 mm, wanted at least 1.2 mm, found by sampling',
      'snug | fails | 0.12 mm, wanted 0.15 to 0.25 mm',
      'late | not run | the 10 s for checks ran out',
      'odd | not measured | lid is not a solid',
      'lid fits | passes | 0.2 mm, wanted 0.15 to 0.25 mm'
    ])
    expect(at.asked).toEqual(['1/facts.json'])
  })

  it("selects a row's part when pressed; a row with no part drawn is not pressed", async () => {
    const at = panel({ 1: facts(CHECKS) })
    await at.drawn()
    const buttons = find(at.el, 'button')
    expect(buttons.map((one) => one.children[0].textContent)).toEqual(['walls', 'late', 'lid fits'])
    buttons[0].onclick!()
    expect(at.selected).toEqual([['box/lid']])
  })

  it('has nothing to press in Compare', async () => {
    const at = panel({ 1: facts(CHECKS) }, { compare: true })
    expect(await at.drawn()).toHaveLength(5)
    expect(find(at.el, 'button')).toEqual([])
  })

  it.each([
    [{ 1: facts() }, {}, 'Build #1 has no model checks. A checks(p) in the model declares them.'],
    [{ 1: facts(undefined, {}) }, {}, 'Nothing built yet.'],
    [{}, { build: null }, 'Nothing built yet.'],
    [{}, {}, 'The checks of build #1 cannot be read.']
  ])('says in words what it has nothing to list of', async (builds, given, words) => {
    expect(await panel(builds, given).drawn()).toEqual([words])
  })

  it('draws the newer build when one comes, and stops listening as it goes', async () => {
    const at = panel({ 1: facts(CHECKS), 2: facts() })
    at.toBuild(2)
    await at.drawn()
    await new Promise((done) => setTimeout(done))
    expect(lines(at.el)).toEqual(['Build #2 has no model checks. A checks(p) in the model declares them.'])
    at.unmount()
    expect(at.el.children).toEqual([])
    expect(at.listening.size).toBe(0)
  })
})
