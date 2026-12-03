import type { UiHost, ViewContext } from '@molda/sdk/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParamsList } from '../../main/params'
import type { ParamRow } from '../../main/paramRows'
import { createDriven } from '../layers/drives'
import { FakeElement } from '../testDom'
import { paramsPanel, REST_MS } from './params'

const row = (over: Partial<ParamRow> & { name: string }): ParamRow => ({
  doc: null, source: '', assumed: false, counted: null, worked: false, unit: '', editable: null, choices: [], value: 0, text: '0', file: null, why: null, ...over
})

const LIST: ParamsList = {
  build: 3,
  rows: [
    row({ name: 'wall', editable: 'float', value: 2.4, text: '2.4', unit: 'mm', source: 'you', file: '2', min: 1, max: 6, doc: 'person: the wall' }),
    row({ name: 'lid', editable: 'bool', value: true, text: 'true' }),
    row({ name: 'corner', editable: 'choice', choices: ['round', 'square'], value: 'square', text: 'square', source: 'brief' }),
    row({ name: 'count', editable: 'int', value: 4, text: '4', source: 'assumed', assumed: true, why: "the file's default of count is now 4, not 3: the file wins" }),
    row({ name: 'label', value: 'tray', text: 'tray' })
  ],
  dropped: [{ name: 'lip', why: 'lip is not in Params any more' }]
}

/** What the panel asked of torno's main side, and what is answered. */
let calls: Array<{ op: string; body: any }>
let list: ParamsList
let answers: Record<string, (body: any) => unknown>
let rebuilt: ((build: { number: number } | null) => void) | null
const driven = createDriven()

/** What the panel put in the chat's box, in order, and whether the person's press is the one being handled. */
let inserted: string[]
let pressed: boolean

const host = {
  call: async (op: string, body: unknown) => {
    calls.push({ op, body })
    const answer = answers[op]
    if (answer) return answer(body)
    return op === 'params.list' ? structuredClone(list) : null
  },
  chat: {
    insert: (text: string) => {
      if (!pressed) throw new Error('chat.insert is for the handler of a press or a key of the person')
      inserted.push(text)
    }
  }
} as unknown as UiHost

function mount(ctx: Partial<ViewContext> = {}): { el: FakeElement; unmount: () => void } {
  const el = new FakeElement()
  const unmount = paramsPanel(host, driven).mount(el as unknown as HTMLElement, {
    project: { id: 'p1', dir: '/lamp', name: 'lamp' },
    item: { id: 'box', toolkit: 'torno', kind: 'part' },
    compare: null,
    build: { number: 3 },
    onBuild: (fn) => ((rebuilt = fn), () => (rebuilt = null)),
    ...ctx
  } as ViewContext)
  return { el, unmount }
}

const settled = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
const rowOf = (el: FakeElement, name: string): FakeElement => el.by('data-param', name)
const asked = (op: string) => calls.filter((one) => one.op === op).map((one) => one.body)

beforeEach(() => {
  calls = []
  list = structuredClone(LIST)
  answers = {}
  inserted = []
  pressed = true
  driven.set(null)
})
afterEach(() => vi.useRealTimers())

describe('the controls that put words in the chat', () => {
  it('draws a name as a button that inserts Params.<name>, never sending it', async () => {
    const { el } = mount()
    await settled()
    for (const { name } of LIST.rows) {
      const button = rowOf(el, name).by('aria-label', `Insert Params.${name} in the chat`)
      expect([button.tagName, button.textContent, button.className.split(' ')[0]]).toEqual(['button', name, 'torno-param-name'])
    }
    rowOf(el, 'wall').by('aria-label', 'Insert Params.wall in the chat').fire('click')
    rowOf(el, 'lid').by('aria-label', 'Insert Params.lid in the chat').fire('click')
    expect(inserted).toEqual(['Params.wall', 'Params.lid'])
    expect(asked('params.set')).toEqual([])
  })

  it('draws Bake in beside a value that is tried, which inserts the sentence with the value and its unit', async () => {
    const { el } = mount()
    await settled()
    rowOf(el, 'wall').by('aria-label', 'Bake in wall').fire('click')
    expect(inserted).toEqual(['Bake in my tried value: change the default of wall in Params to 2.4 mm.'])
    // Nothing is tried of the others: nothing to bake in.
    for (const name of ['lid', 'corner', 'count', 'label']) expect(rowOf(el, name).all().filter((one) => one.getAttribute('aria-label') === `Bake in ${name}`)).toEqual([])
  })

  it('says a bool or a choice by its word, and a number with no unit as it is', async () => {
    list.rows = [
      row({ name: 'lid', editable: 'bool', value: true, text: 'true', file: 'false' }),
      row({ name: 'corner', editable: 'choice', choices: ['round', 'square'], value: 'square', text: 'square', file: 'round' }),
      row({ name: 'count', editable: 'int', value: 4, text: '4', file: '3' })
    ]
    const { el } = mount()
    await settled()
    for (const name of ['lid', 'corner', 'count']) rowOf(el, name).by('aria-label', `Bake in ${name}`).fire('click')
    expect(inserted).toEqual([
      'Bake in my tried value: change the default of lid in Params to true.',
      'Bake in my tried value: change the default of corner in Params to square.',
      'Bake in my tried value: change the default of count in Params to 4.'
    ])
  })

  it('says in words, and changes nothing, where the box is not handed the words', async () => {
    const { el } = mount()
    await settled()
    pressed = false
    rowOf(el, 'wall').by('aria-label', 'Insert Params.wall in the chat').fire('click')
    expect(el.textContent).toContain('chat.insert is for the handler of a press')
    expect(inserted).toEqual([])
  })

  it('has neither in Compare, where nothing is tried', async () => {
    const { el } = mount({ compare: { side: 'from', other: 2 } as unknown as ViewContext['compare'] })
    await settled()
    expect(el.all().filter((one) => (one.getAttribute('aria-label') ?? '').match(/^(Insert|Bake in)/))).toEqual([])
  })
})

describe('the Parameters panel', () => {
  it('draws a row for each field: its name, its source word, its value and its unit', async () => {
    const { el } = mount()
    await settled()
    expect(asked('params.list')).toEqual([{ item: 'box' }])
    expect(el.all().filter((one) => one.getAttribute('data-param') !== null).map((one) => one.getAttribute('data-param'))).toEqual(['wall', 'lid', 'corner', 'count', 'label'])
    expect(rowOf(el, 'wall').textContent).toContain('wall')
    expect(rowOf(el, 'wall').textContent).toContain('you')
    expect(rowOf(el, 'wall').textContent).toContain('mm')
    expect(rowOf(el, 'count').textContent).toContain('assumed')
  })

  it('draws a value worked out in the model as = and the value in the same box, and = alone where there is none', async () => {
    list.rows = [
      row({ name: 'half', worked: true, value: 21.25, text: '21.25', unit: 'mm' }),
      row({ name: 'pedal', worked: true, value: null, text: '' }),
      row({ name: 'label', value: 'tray', text: 'tray' })
    ]
    const { el } = mount()
    await settled()
    const box = (name: string): FakeElement => rowOf(el, name).children[0]!.children[3]!
    expect(box('half').children.map((one) => one.textContent)).toEqual(['=', '21.25', 'mm'])
    expect(box('half').getAttribute('title')).toBe('Worked out in the model: 21.25 mm')
    expect(box('pedal').children.map((one) => one.textContent)).toEqual(['='])
    expect(box('pedal').getAttribute('title')).toBe('Worked out in the model')
    expect(box('label').children.map((one) => one.textContent)).toEqual(['tray'])
    expect([box('half').className, box('label').className]).toEqual(['torno-param-value torno-param-worked', 'torno-param-value'])
  })

  it('takes a press on the unit as a press on its field, and says the value whole with its unit', async () => {
    const { el } = mount()
    await settled()
    const [input] = rowOf(el, 'wall').tags('input')
    const unit = rowOf(el, 'wall').all().find((one) => one.className === 'torno-param-unit')!
    expect(unit.parent).toBe(input!.parent)
    expect(input!.getAttribute('title')).toBe('2.4 mm')
    let kept = false
    unit.fire('mousedown', { preventDefault: () => (kept = true) })
    expect([kept, el.ownerDocument.activeElement]).toEqual([true, input])
  })

  it("holds each row's comment beside its name, for a panel wide enough to show it", async () => {
    const { el } = mount()
    await settled()
    const said = (name: string): string => rowOf(el, name).children[0]!.children[1]!.textContent
    expect([said('wall'), said('lid')]).toEqual(['person: the wall', ''])
  })

  it('draws every row as one line of three cells: its name, its source word and its value', async () => {
    const { el } = mount()
    await settled()
    for (const { name } of LIST.rows) {
      const [line] = rowOf(el, name).children
      expect(line!.className, name).toBe('torno-param-line')
      // The source word has its cell even with nothing to say, so that the columns hold.
      expect(line!.children.map((one) => one.className.split(' ')[0]), name).toEqual(['torno-param-name', 'torno-param-doc', 'torno-param-source', 'torno-param-value'])
    }
    const [, , source] = rowOf(el, 'corner').children[0]!.children
    expect([source!.textContent, source!.getAttribute('title')]).toEqual(['brief', 'brief'])
    expect(rowOf(el, 'lid').children[0]!.children[2]!.getAttribute('title')).toBeNull()
  })

  it('draws a number as a field, a bool as a toggle, a choice as a select, and any other as text', async () => {
    const { el } = mount()
    await settled()
    const [wall] = rowOf(el, 'wall').tags('input')
    expect([wall!.type, wall!.value, wall!.min, wall!.max, wall!.getAttribute('aria-label')]).toEqual(['number', '2.4', '1', '6', 'Try wall'])
    const toggle = rowOf(el, 'lid').tags('button').find((one) => one.getAttribute('aria-pressed') !== null)!
    expect([toggle.getAttribute('aria-pressed'), toggle.textContent, toggle.getAttribute('aria-label')]).toEqual(['true', 'true', 'Try lid'])
    const [select] = rowOf(el, 'corner').tags('select')
    expect(select!.tags('option').map((one) => [one.textContent, one.selected])).toEqual([['round', false], ['square', true]])
    // A name is a button to insert it, and a value that is text has no control of its own.
    expect(['input', 'select', 'button'].flatMap((tag) => rowOf(el, 'label').tags(tag)).map((one) => one.getAttribute('aria-label'))).toEqual(['Insert Params.label in the chat'])
    expect(rowOf(el, 'label').textContent).toContain('tray')
  })

  it("says the file's value beside a row that is tried, with Reset, and why a try was dropped", async () => {
    const { el } = mount()
    await settled()
    expect(rowOf(el, 'wall').textContent).toContain('The file has 2 mm.')
    expect(rowOf(el, 'lid').textContent).not.toContain('The file has')
    rowOf(el, 'wall').by('aria-label', 'Reset wall').fire('click')
    await settled()
    expect(asked('params.reset')).toEqual([{ item: 'box', name: 'wall' }])
    expect(rowOf(el, 'count').textContent).toContain('the file wins')
    expect(el.textContent).toContain('lip is not in Params any more')
    el.by('aria-label', 'Reset all values').fire('click')
    await settled()
    expect(asked('params.reset').at(-1)).toEqual({ item: 'box' })
  })

  it('tries what is typed, turned or chosen, and reads the list again', async () => {
    const { el } = mount()
    await settled()
    const [wall] = rowOf(el, 'wall').tags('input')
    wall!.value = '3.5'
    wall!.fire('change')
    rowOf(el, 'lid').by('aria-label', 'Try lid').fire('click')
    const [select] = rowOf(el, 'corner').tags('select')
    select!.value = '0'
    select!.fire('change')
    await settled()
    expect(asked('params.set')).toEqual([
      { item: 'box', name: 'wall', value: 3.5 },
      { item: 'box', name: 'lid', value: false },
      { item: 'box', name: 'corner', value: 'round' }
    ])
    expect(asked('params.list').length).toBeGreaterThan(1)
  })

  it('puts back what is no number, and tries nothing', async () => {
    const { el } = mount()
    await settled()
    const [wall] = rowOf(el, 'wall').tags('input')
    wall!.value = ''
    wall!.fire('change')
    await settled()
    expect([wall!.value, asked('params.set')]).toEqual(['2.4', []])
  })

  it('says why a value was refused, and shows the one that stands', async () => {
    answers['params.set'] = () => {
      throw new Error('wall is 1 to 6, not 9')
    }
    const { el } = mount()
    await settled()
    const [wall] = rowOf(el, 'wall').tags('input')
    wall!.value = '9'
    wall!.fire('change')
    await settled()
    expect(el.by('role', 'alert').textContent).toBe('wall is 1 to 6, not 9')
    expect(rowOf(el, 'wall').tags('input')[0]!.value).toBe('2.4')
  })

  it('reads the list again at each build, and stops when it is taken away', async () => {
    const { el, unmount } = mount()
    await settled()
    list = { build: 4, rows: [row({ name: 'depth', editable: 'float', value: 9, text: '9' })], dropped: [] }
    rebuilt!({ number: 4 })
    await settled()
    expect(rowOf(el, 'depth')).toBeDefined()
    unmount()
    expect([el.children, rebuilt]).toEqual([[], null])
  })

  it('says a part with no build, and a model with no Params', async () => {
    list = { build: null, rows: [], dropped: [] }
    const none = mount()
    await settled()
    expect(none.el.textContent).toBe('No build yet.')
    list = { build: 1, rows: [], dropped: [] }
    const empty = mount()
    await settled()
    expect(empty.el.textContent).toBe('This model has no Params.')
  })

  it('tries nothing in Compare', async () => {
    const { el } = mount({ compare: { side: 'from', other: 2, data: null } })
    await settled()
    expect(el.textContent).toBe('Parameters are not compared.')
    expect(calls).toEqual([])
  })
})

describe('a row that is tried, or has the keys', () => {
  const opened = (el: FakeElement, name: string): FakeElement | undefined => rowOf(el, name).children.find((one) => one.className === 'torno-param-open')
  const part = (inside: FakeElement, className: string): FakeElement[] => inside.all().filter((one) => one.className === className)

  it('opens in place on a try: the comment whole, a slider with the file’s value marked, Kept by torno and Reset', async () => {
    const { el } = mount()
    await settled()
    expect(rowOf(el, 'wall').getAttribute('data-tried')).toBe('')
    const open = opened(el, 'wall')!
    expect(part(open, 'torno-param-said')[0]!.textContent).toBe('person: the wall')
    const slider = open.tags('input').find((one) => one.type === 'range')!
    expect([slider.min, slider.max, slider.step, slider.value, slider.getAttribute('aria-label'), slider.getAttribute('aria-valuetext')]).toEqual(['1', '6', '0.05', '2.4', 'Try wall (slider)', '2.4 mm'])
    expect(part(open, 'torno-param-range')[0]!.children.map((one) => one.textContent)).toEqual(['1 mm', '', '6 mm'])
    // The file's 2 stands a fifth of the way from 1 to 6.
    const [was] = part(open, 'torno-param-was')
    expect([was!.getAttribute('style'), was!.getAttribute('title')]).toEqual(['--torno-at: 0.2', "The file's 2 mm"])
    expect(part(open, 'torno-param-kept')[0]!.textContent).toBe('Kept by torno, not in the model file yet. The file has 2 mm.ResetBake in')
    expect(open.by('aria-label', 'Reset wall').textContent).toBe('Reset')
    expect([rowOf(el, 'lid').getAttribute('data-tried'), opened(el, 'lid')]).toEqual([null, undefined])
  })

  it('has no slider without a range, and no Kept by torno without a try', async () => {
    list.rows = [
      row({ name: 'free', editable: 'float', value: 3, text: '3', doc: 'brief: any', file: '2' }),
      row({ name: 'ranged', editable: 'int', value: 3, text: '3', min: 0, max: 10, doc: 'brief: ten' })
    ]
    const { el } = mount()
    await settled()
    expect(opened(el, 'free')!.tags('input')).toEqual([])
    expect(opened(el, 'ranged')).toBeUndefined()
    rowOf(el, 'ranged').fire('focusin')
    const open = opened(el, 'ranged')!
    expect(open.tags('input').map((one) => [one.type, one.step])).toEqual([['range', '1']])
    expect([part(open, 'torno-param-kept'), part(open, 'torno-param-was')]).toEqual([[], []])
    rowOf(el, 'ranged').fire('focusout', { relatedTarget: open.tags('input')[0]! })
    expect(opened(el, 'ranged')).toBeDefined()
    rowOf(el, 'ranged').fire('focusout', { relatedTarget: null })
    expect(opened(el, 'ranged')).toBeUndefined()
  })

  it('tries what the slider is let go at, and shows it in the field while it moves', async () => {
    const { el } = mount()
    await settled()
    const slider = opened(el, 'wall')!.tags('input')[0]!
    slider.value = '3.4000000000000004'
    slider.fire('input')
    const field = rowOf(el, 'wall').children[0]!.tags('input')[0]!
    expect([field.value, asked('params.set')]).toEqual(['3.4', []])
    slider.fire('change')
    await settled()
    expect(asked('params.set')).toEqual([{ item: 'box', name: 'wall', value: 3.4 }])
  })

  it('stays open while a press is down, so that the rows do not move under the pointer', async () => {
    vi.useFakeTimers()
    list.rows = [row({ name: 'ranged', editable: 'int', value: 3, text: '3', min: 0, max: 10 }), row({ name: 'lid', editable: 'bool', value: true, text: 'true' })]
    const { el, unmount } = mount()
    await settled()
    rowOf(el, 'ranged').fire('focusin')
    // On the panel's own box, after its <style>.
    el.children[1]!.fire('pointerdown')
    rowOf(el, 'ranged').fire('focusout', { relatedTarget: null })
    expect(opened(el, 'ranged')).toBeDefined()
    el.ownerDocument.fire('pointerup')
    // The click is dealt before the row closes.
    expect(opened(el, 'ranged')).toBeDefined()
    await vi.advanceTimersByTimeAsync(0)
    expect(opened(el, 'ranged')).toBeUndefined()
    unmount()
    expect(el.ownerDocument.listening()).toBe(0)
  })
})

describe('many fields', () => {
  const MANY: ParamsList = {
    build: 3,
    rows: [
      row({ name: 'wall', counted: 'assumed', doc: 'assumed: five lines of the nozzle' }),
      row({ name: 'wall_gap', counted: 'brief', doc: 'brief: room for the lid' }),
      row({ name: 'lip', counted: 'none', doc: 'how far the Lid reaches' }),
      row({ name: 'label', doc: 'person: a name' })
    ],
    dropped: [{ name: 'gone', why: 'gone is not in Params any more' }]
  }
  const shownNames = (el: FakeElement): string[] => el.all().filter((one) => one.getAttribute('data-param') !== null && !one.hidden).map((one) => one.getAttribute('data-param')!)
  const classed = (el: FakeElement, name: string): FakeElement[] => el.all().filter((one) => one.className.split(' ').includes(name))
  const findBox = (el: FakeElement): FakeElement => el.by('aria-label', 'Find a value')
  const count = (el: FakeElement, id: string): FakeElement => el.by('data-filter', id)
  const type = (el: FakeElement, words: string): void => {
    findBox(el).value = words
    findBox(el).fire('input')
  }
  const many = async () => {
    list = structuredClone(MANY)
    const mounted = mount()
    await settled()
    return mounted
  }

  it('counts all, the assumed, those from the brief and those with no source', async () => {
    const { el } = await many()
    expect(['all', 'assumed', 'brief', 'none'].map((id) => [count(el, id).textContent, count(el, id).getAttribute('aria-label'), count(el, id).getAttribute('aria-pressed')])).toEqual([
      ['4all', '4 all', 'true'],
      ['1assumed', '1 assumed', 'false'],
      ['1brief', '1 brief', 'false'],
      ['1no source', '1 no source', 'false']
    ])
  })

  it('shows only what a pressed count counts, and says how many of all that is', async () => {
    const { el } = await many()
    expect(classed(el, 'torno-params-match')).toEqual([])
    count(el, 'brief').fire('click')
    expect([shownNames(el), count(el, 'brief').getAttribute('aria-pressed'), count(el, 'all').getAttribute('aria-pressed')]).toEqual([['wall_gap'], 'true', 'false'])
    expect(classed(el, 'torno-params-match')[0]!.textContent).toBe('1 of 4 match')
    // Why a try was dropped is said whatever is shown.
    expect(el.textContent).toContain('gone is not in Params any more')
    count(el, 'all').fire('click')
    expect([shownNames(el), classed(el, 'torno-params-match')]).toEqual([['wall', 'wall_gap', 'lip', 'label'], []])
  })

  it('finds the fields whose name or comment holds every word typed, within the count pressed', async () => {
    const { el } = await many()
    type(el, 'LID')
    expect(shownNames(el)).toEqual(['wall_gap', 'lip'])
    // Each comment is shown while finding, so that the person sees why it matched.
    expect(classed(el, 'torno-params-rows')[0]!.getAttribute('data-finding')).toBe('')
    type(el, 'lid  wall')
    expect(shownNames(el)).toEqual(['wall_gap'])
    count(el, 'assumed').fire('click')
    expect([shownNames(el), classed(el, 'torno-params-match')[0]!.textContent]).toEqual([[], 'No field matches.'])
    type(el, '')
    expect([shownNames(el), classed(el, 'torno-params-rows')[0]!.getAttribute('data-finding')]).toEqual([['wall'], null])
  })

  it('keeps what is typed and pressed over a new build, and the find box where it is', async () => {
    const { el } = await many()
    const box = findBox(el)
    type(el, 'wall')
    count(el, 'brief').fire('click')
    list = { ...structuredClone(MANY), build: 4 }
    rebuilt!({ number: 4 })
    await settled()
    expect([findBox(el), findBox(el).value, shownNames(el)]).toEqual([box, 'wall', ['wall_gap']])
  })

  it('goes to the find box on / while the keys are in the panel, and leaves it on Escape with the panel keeping them', async () => {
    const { el } = await many()
    const panel = classed(el, 'torno-params')[0]!
    expect([panel.tabIndex, findBox(el).getAttribute('aria-keyshortcuts')]).toEqual([-1, '/'])
    let kept = 0
    const press = (key: string, target: FakeElement, more: object = {}): void => panel.fire('keydown', { key, target, preventDefault: () => kept++, stopPropagation: () => {}, ...more })
    press('/', findBox(el))
    press('/', panel, { ctrlKey: true })
    expect([kept, el.ownerDocument.activeElement]).toEqual([0, null])
    press('/', rowOf(el, 'lip'))
    expect([kept, el.ownerDocument.activeElement]).toEqual([1, findBox(el)])
    type(el, 'lip')
    findBox(el).fire('keydown', { key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} })
    expect([findBox(el).value, shownNames(el).length, el.ownerDocument.activeElement]).toEqual(['', 4, panel])
    // Nothing is heard of the whole page: elsewhere, / is not the panel's.
    expect(el.ownerDocument.listening()).toBe(2)
  })

  it('gathers the tried values in a band with Reset all, and has none without a try', async () => {
    const { el } = await many()
    expect(classed(el, 'torno-params-band')).toEqual([])
    list.rows[0] = row({ name: 'wall', editable: 'float', value: 3, file: '2' })
    rebuilt!({ number: 4 })
    await settled()
    const [band] = classed(el, 'torno-params-band')
    expect([band!.getAttribute('role'), band!.getAttribute('aria-label'), band!.children[0]!.textContent]).toEqual(['group', 'Values you are trying', '1 value tried, kept by torno'])
    band!.by('aria-label', 'Reset all values').fire('click')
    await settled()
    expect(asked('params.reset')).toEqual([{ item: 'box' }])
    list.rows[1] = row({ name: 'wall_gap', editable: 'float', value: 1, file: '2' })
    rebuilt!({ number: 5 })
    await settled()
    expect(classed(el, 'torno-params-band')[0]!.children[0]!.textContent).toBe('2 values tried, kept by torno')
  })

  it('has no find box and no counts where there is no field to find', async () => {
    list = { build: 1, rows: [], dropped: [] }
    const { el } = mount()
    await settled()
    expect(el.all().filter((one) => one.getAttribute('aria-label') === 'Find a value' || one.getAttribute('data-filter') !== null)).toEqual([])
  })
})

describe('what a value drives', () => {
  const lit = { ok: true, build: 3, nudged: 2.9, faces: ['placeholder/F1'], parts: [] }
  const mounted = async (): Promise<FakeElement> => {
    const { el } = mount()
    await settled()
    vi.useFakeTimers()
    return el
  }
  const wait = async (ms: number): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms)
  }

  it('is asked for once the pointer has rested half a second on a row that can be tried, and tinted', async () => {
    answers['params.drives'] = () => lit
    const el = await mounted()
    expect(REST_MS).toBe(500)
    rowOf(el, 'wall').fire('pointerenter')
    await wait(REST_MS - 1)
    expect(asked('params.drives')).toEqual([])
    await wait(1)
    expect(asked('params.drives')).toEqual([{ item: 'box', name: 'wall' }])
    expect(driven.get()).toEqual({ project: 'p1', item: 'box', build: 3, faces: ['placeholder/F1'], parts: [] })
    rowOf(el, 'wall').fire('pointerleave')
    expect(driven.get()).toBeNull()
  })

  it('is not asked for when the pointer leaves first, nor of a row that is text', async () => {
    const el = await mounted()
    rowOf(el, 'wall').fire('pointerenter')
    await wait(200)
    rowOf(el, 'wall').fire('pointerleave')
    rowOf(el, 'label').fire('pointerenter')
    await wait(2000)
    expect(asked('params.drives')).toEqual([])
  })

  it('says it is at it, asks again while it is, and drops an answer that comes after the pointer left', async () => {
    let times = 0
    answers['params.drives'] = () => (++times < 3 ? { ok: false, message: 'Working out what this drives…', again: true } : lit)
    const el = await mounted()
    rowOf(el, 'wall').fire('focusin')
    await wait(REST_MS)
    expect(rowOf(el, 'wall').textContent).toContain('Working out what this drives…')
    await wait(5000)
    expect(times).toBe(3)
    expect(driven.get()).not.toBeNull()
    rowOf(el, 'wall').fire('focusout', { relatedTarget: null })
    let resolve!: (answer: unknown) => void
    answers['params.drives'] = () => new Promise((done) => (resolve = done))
    rowOf(el, 'count').fire('pointerenter')
    await wait(REST_MS)
    rowOf(el, 'count').fire('pointerleave')
    resolve(lit)
    await wait(10)
    expect(driven.get()).toBeNull()
    expect(rowOf(el, 'count').textContent).not.toContain('Working out')
  })

  it("says why it could not be worked out, and when nothing changes", async () => {
    answers['params.drives'] = () => ({ ok: false, message: 'box is being built again.' })
    const el = await mounted()
    rowOf(el, 'wall').fire('pointerenter')
    await wait(REST_MS)
    expect(rowOf(el, 'wall').textContent).toContain('box is being built again.')
    rowOf(el, 'wall').fire('pointerleave')
    expect(rowOf(el, 'wall').textContent).not.toContain('built again')
    answers['params.drives'] = () => ({ ...lit, faces: [] })
    rowOf(el, 'lid').fire('pointerenter')
    await wait(REST_MS)
    expect(rowOf(el, 'lid').textContent).toContain('No face changes with this value.')
  })

  it('goes out at a new build', async () => {
    answers['params.drives'] = () => lit
    const el = await mounted()
    rowOf(el, 'wall').fire('pointerenter')
    await wait(REST_MS)
    rebuilt!({ number: 4 })
    expect(driven.get()).toBeNull()
  })
})
