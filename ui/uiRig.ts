// For the tests of what torno does in the window: as much of the UI's host as they ask for, over the real three.js, and
// as much of an element as the list of shown sizes draws with. These tests run with no DOM.

import type { BriefEntry, SceneControls } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, LayerRay, SceneToolDef, SceneToolOffer, SceneToolState, UiHost, ViewContext } from '@molda/sdk/ui'
import * as THREE from 'three'

export interface UiRig {
  host: UiHost
  /** The item's entries, as `brief.list` answers them. */
  entries: BriefEntry[]
  /** Every call to the toolkit's main side. */
  calls: Array<[string, unknown]>
  /** What the entries added with `brief.add` were. */
  added: unknown[]
  /** What the main side answers, by op. */
  answers: Record<string, (body: Record<string, string>) => unknown>
  /** The main side sends, and the brief tells. */
  send(event: string, body: unknown): void
  briefChanged(): void
  /** How many listeners are left. */
  listening(): number
  /** The window's controls of the item `box`, and each change a panel made of them. */
  controls: { get(): SceneControls; set(change: Partial<SceneControls>): void; changes: Array<Partial<SceneControls>> }
  /**
   * The alternates of the item's build to draw, by name, and the choice for its own view. As in the app, `show` throws
   * for a name the build does not have, and `built` with other names puts a choice that is gone back to the main content.
   */
  alternates: { shown(): string | null; built(names: string[]): void }
  /**
   * One layer of the item `box`, attached, in a scene with its own controls: the window's, unless given others. The
   * scene draws the main content, unless an alternate is named, of build 1 unless another is given, as a side of
   * Compare draws its own.
   */
  attach(
    attach: (layer: Layer, ctx: LayerContext) => () => void,
    scene?: LayerContext['controls'],
    alternate?: string | null,
    build?: number
  ): { group: THREE.Group; targets: Set<THREE.Object3D>; pointer(e: Pointed): void; built(number: number): void; detach(): void }
  /**
   * The scene tools, held to what of the host's rules these tests go by: one hold at a time, a switch off and a choice
   * on its first option at first, and `changed` and the listeners told of every change, whoever made it.
   */
  tools: Map<string, SceneToolDef>
  /** A tool's state of an item, as `scene.tools.state` gives it. */
  tool(id: string, item?: string): ReturnType<UiHost['scene']['tools']['state']>
  /** What the person is shown of a tool for an item: drawn or not, its words if dimmed, and the options of a choice. */
  offered(id: string, item?: string): { shown: boolean; off?: string; options?: Array<{ id: string; name: string }> }
  /** What the chat's box was handed (`chat.insert`), in order; `insert` throws while this is false. */
  chat: { inserted: string[]; pressed: boolean }
}

/** What these layers read of a pointer event. */
export type Pointed = Pick<LayerPointer, 'type' | 'ref' | 'point'> & { target?: THREE.Object3D | null; ray?: LayerRay; capture?(): void }

export function uiRig(): UiRig {
  /** The listeners of what the main side sends, each with its event. */
  const events = new Set<{ event: string; fn: (body: unknown) => void }>()
  const briefs = new Set<(entries: BriefEntry[]) => void>()
  let held: SceneControls = { clip: null, offsets: {}, hidden: [] }
  const watching = new Set<(controls: SceneControls) => void>()
  const put = (change: Partial<SceneControls>): void => {
    held = structuredClone({ ...held, ...change })
    for (const fn of [...watching]) fn(structuredClone(held))
  }
  const window_: LayerContext['controls'] = {
    get: () => structuredClone(held),
    on: (fn) => (watching.add(fn), () => void watching.delete(fn))
  }
  const tools = new Map<string, SceneToolDef>()
  /** By item and tool. */
  const states = new Map<string, SceneToolState>()
  const hearing = new Map<string, Set<(state: SceneToolState) => void>>()
  /** By item and tool: what the toolkit said of it (`state(...).offer`). */
  const offers = new Map<string, SceneToolOffer>()
  let hold: { id: string; item: string } | null = null
  function toolState(id: string, item: string): ReturnType<UiHost['scene']['tools']['state']> {
    const def = tools.get(id)
    if (!def) throw new Error(`there is no tool "${id}"`)
    const key = `${item} ${id}`
    const first = (): string | undefined => (offers.get(key)?.options ?? def.options)?.[0]?.id
    const get = (): SceneToolState => {
      const kept = states.get(key)
      const choice = def.type === 'choice' ? (kept?.choice ?? first()) : undefined
      return { active: kept?.active ?? false, ...(choice === undefined ? {} : { choice }) }
    }
    return {
      get,
      set(change) {
        const was = get()
        const next = { ...was, ...change }
        if (next.active === was.active && next.choice === was.choice) return
        if (def.type === 'hold' && next.active) {
          if (hold) toolState(hold.id, hold.item).set({ active: false })
          hold = { id, item }
        } else if (hold?.id === id && hold.item === item) hold = null
        states.set(key, next)
        def.changed?.({ ...next }, { project: { id: 'p1', dir: '/p', name: 'lamp' }, item: { id: item, toolkit: 'torno', kind: 'part' } })
        for (const fn of [...(hearing.get(key) ?? [])]) fn(get())
      },
      offer(offered) {
        const options = offered?.options
        if (options !== undefined && (def.type !== 'choice' || options.length < 2)) throw new Error('an offer of options is for a choice, and has two or more')
        const was = get()
        offers.set(key, offered ?? {})
        // A choice whose option is not offered any more goes to the first, as a change.
        if (def.type === 'choice' && was.choice !== undefined && !(options ?? def.options ?? []).some(({ id }) => id === was.choice)) {
          states.delete(key)
          def.changed?.(get(), { project: { id: 'p1', dir: '/p', name: 'lamp' }, item: { id: item, toolkit: 'torno', kind: 'part' } })
          for (const fn of [...(hearing.get(key) ?? [])]) fn(get())
        }
      },
      on(fn) {
        let heard = hearing.get(key)
        if (!heard) hearing.set(key, (heard = new Set()))
        heard.add(fn)
        return () => void heard.delete(fn)
      }
    }
  }
  let alternate: string | null = null
  let built: string[] = []
  const choosing = new Set<(name: string | null) => void>()
  const chosen = (name: string | null): void => {
    if (name === alternate) return
    alternate = name
    for (const fn of [...choosing]) fn(name)
  }
  const alternates: UiHost['scene']['alternates'] = {
    get: () => alternate,
    show: (_item, name) => {
      if (name !== null && !built.includes(name)) throw new Error(`the build has no alternate "${name}"`)
      chosen(name)
    },
    on: (_item, fn) => (choosing.add(fn), () => void choosing.delete(fn))
  }
  const one: UiRig = {
    alternates: {
      shown: () => alternate,
      built(names) {
        built = names
        if (alternate !== null && !names.includes(alternate)) chosen(null)
      }
    },
    tools,
    tool: (id, item = 'box') => toolState(id, item),
    offered(id, item = 'box') {
      const def = tools.get(id)
      const offer = offers.get(`${item} ${id}`) ?? {}
      const options = offer.options ?? def?.options
      return { shown: offer.shown !== false && !(def?.type === 'choice' && (options?.length ?? 0) < 2), ...(offer.off === undefined ? {} : { off: offer.off }), ...(options === undefined ? {} : { options }) }
    },
    chat: { inserted: [], pressed: true },
    host: undefined as unknown as UiHost,
    controls: { get: window_.get, set: put, changes: [] },
    entries: [],
    calls: [],
    added: [],
    answers: {},
    send: (event, body) => [...events].filter((one) => one.event === event).forEach(({ fn }) => fn(body)),
    briefChanged: () => [...briefs].forEach((fn) => fn(structuredClone(one.entries))),
    listening: () => events.size + briefs.size + watching.size,
    attach(attach, scene = window_, drawn = null, first = 1) {
      const group = new THREE.Group()
      const pointers = new Set<(e: LayerPointer) => void>()
      const targets = new Set<THREE.Object3D>()
      const builds = new Set<(build: { number: number }) => void>()
      let newest = first
      const detach = attach(
        {
          group,
          onPointer: (fn) => (pointers.add(fn), () => void pointers.delete(fn)),
          targets: { add: (object) => void targets.add(object), remove: (object) => void targets.delete(object) },
          redraw: () => {}
        },
        {
          project: { id: 'p1', dir: '/p', name: 'lamp' },
          item: { id: 'box', toolkit: 'torno', kind: 'part' },
          controls: scene,
          alternate: drawn,
          get build() {
            return { number: newest }
          },
          onBuild: (fn) => (builds.add(fn), () => void builds.delete(fn))
        }
      )
      return { group, targets, pointer: (e) => [...pointers].forEach((fn) => fn(e as LayerPointer)), built: (number) => ((newest = number), [...builds].forEach((fn) => fn({ number }))), detach }
    }
  }
  one.host = {
    toolkit: { id: 'torno', version: '0.1.0' },
    call: async (op: string, body: unknown) => {
      one.calls.push([op, body])
      const answer = one.answers[op]
      return answer ? structuredClone(answer(body as Record<string, string>)) : null
    },
    on: (event: string, fn: (body: unknown) => void) => {
      const heard = { event, fn }
      events.add(heard)
      return () => void events.delete(heard)
    },
    scene: {
      three: THREE,
      alternates,
      tools: {
        register: (_kind: string, def: SceneToolDef) => void tools.set(def.id, def),
        state: (item: string, id: string) => toolState(id, item)
      },
      controls: {
        get: () => window_.get(),
        set: (_item: string, change: Partial<SceneControls>) => (one.controls.changes.push(structuredClone(change)), put(change)),
        on: (_item: string, fn: (controls: SceneControls) => void) => window_.on(fn)
      }
    },
    chat: {
      insert(text: string): void {
        if (!one.chat.pressed) throw new Error('chat.insert is for the handler of a press or a key of the person')
        if (text.length < 1 || text.length > 2000) throw new Error('chat.insert takes 1 to 2000 characters')
        one.chat.inserted.push(text)
      }
    },
    brief: {
      list: () => structuredClone(one.entries),
      on: (_item: string, fn: (entries: BriefEntry[]) => void) => (briefs.add(fn), () => void briefs.delete(fn)),
      add: async (entry: unknown) => (one.added.push(entry), { id: 'E1' })
    }
  } as unknown as UiHost
  return one
}

/** As much of an element as torno's cards and lists draw with. */
export class Element {
  children: Element[] = []
  parent: Element | null = null
  textContent = ''
  value = ''
  type = ''
  disabled = false
  hidden = false
  className = ''
  readonly style: Record<string, string> = {}
  readonly attributes: Record<string, string> = {}
  private readonly heard: Record<string, Array<(detail?: object) => void>> = {}
  readonly ownerDocument = { createElement: (tag: string): Element => new Element(tag) }
  constructor(readonly tag = 'div') {}
  get parentElement(): Element | null {
    return this.parent
  }
  append(...children: Element[]): void {
    for (const child of children) {
      child.parent = this
      this.children.push(child)
    }
  }
  replaceChildren(...children: Element[]): void {
    for (const child of this.children) child.parent = null
    this.children = []
    this.append(...children)
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((one) => one !== this)
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value
  }
  addEventListener(event: string, fn: (detail?: object) => void): void {
    ;(this.heard[event] ??= []).push(fn)
  }
  fire(event: string, detail?: object): void {
    if (event === 'click' && this.disabled) return
    for (const fn of this.heard[event] ?? []) fn(detail)
  }
  /** This and all inside it that shows. As in the window, a `display` of its own style wins over `hidden`. */
  all(): Element[] {
    return this.hidden && !this.style.display ? [] : [this, ...this.children.flatMap((child) => child.all())]
  }
  /** The words of all that shows. */
  words(): string[] {
    return this.all().flatMap((one) => (one.textContent ? [one.textContent] : []))
  }
  button(name: string): Element | undefined {
    return this.all().find((one) => one.tag === 'button' && one.textContent === name)
  }
  /** The field whose label says `name`. */
  field(name: string): Element | undefined {
    const label = this.all().find((one) => one.tag === 'label' && one.textContent === name)
    return label?.children.find((one) => one.tag === 'input' || one.tag === 'select')
  }
}

export const mountContext = (builds?: { on?: (fn: () => void) => void }): ViewContext =>
  ({
    project: { id: 'p1', dir: '/p', name: 'lamp' },
    item: { id: 'box', toolkit: 'torno', kind: 'part' },
    build: { number: 1 },
    onBuild: (fn: () => void) => (builds?.on?.(fn), () => {})
  }) as unknown as ViewContext
