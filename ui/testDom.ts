// The little of a page that torno's panels draw on, for their tests, which run with no DOM. Not part of the module.

export interface FakeEvent {
  type: string
  target: FakeElement
  relatedTarget?: FakeElement | null
  preventDefault?: () => void
  stopPropagation?: () => void
  key?: string
  ctrlKey?: boolean
}

/** As much of a document as the panels use: what they make, who has the keys, and what they hear of the whole page. */
function fakeDocument() {
  const heard = new Map<string, Set<() => void>>()
  const made = {
    createElement: (tag: string): FakeElement => new FakeElement(tag, made),
    activeElement: null as FakeElement | null,
    addEventListener: (type: string, fn: () => void): void => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: () => void): void => void heard.get(type)?.delete(fn),
    fire: (type: string): void => [...(heard.get(type) ?? [])].forEach((fn) => fn()),
    listening: (): number => [...heard.values()].reduce((sum, one) => sum + one.size, 0)
  }
  return made
}

export class FakeElement {
  children: FakeElement[] = []
  parent: FakeElement | null = null
  private text = ''
  className = ''
  value = ''
  type = ''
  min = ''
  max = ''
  step = ''
  disabled = false
  selected = false
  hidden = false
  tabIndex = 0
  placeholder = ''
  readonly style: Record<string, string> = {}
  readonly attributes = new Map<string, string>()
  private readonly listeners = new Map<string, Array<(event: FakeEvent) => void>>()
  readonly ownerDocument: ReturnType<typeof fakeDocument>

  constructor(
    readonly tagName: string = 'div',
    doc?: ReturnType<typeof fakeDocument>
  ) {
    this.ownerDocument = doc ?? fakeDocument()
  }

  /** Its own words and all those under it that a person reads: a `<style>`'s rules are not among them. */
  get textContent(): string {
    return this.text + this.children.map((one) => (one.tagName === 'style' ? '' : one.textContent)).join('')
  }

  set textContent(words: string) {
    for (const child of this.children) child.parent = null
    this.children = []
    this.text = words
  }

  append(...more: FakeElement[]): void {
    for (const child of more) {
      child.remove()
      child.parent = this
      this.children.push(child)
    }
  }

  replaceChildren(...more: FakeElement[]): void {
    this.textContent = ''
    this.append(...more)
  }

  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((one) => one !== this)
    this.parent = null
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  contains(other: FakeElement | null): boolean {
    for (let at = other; at; at = at.parent) if (at === this) return true
    return false
  }

  focus(): void {
    this.ownerDocument.activeElement = this
  }

  addEventListener(type: string, fn: (event: FakeEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }

  fire(type: string, more: Partial<FakeEvent> = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ type, target: this, ...more })
  }

  /** Every element under this one, itself with them. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((one) => one.all())]
  }

  /** The elements of this tag. */
  tags(tag: string): FakeElement[] {
    return this.all().filter((one) => one.tagName === tag)
  }

  /** The element with this attribute and value, which there has to be one of. */
  by(name: string, value: string): FakeElement {
    const found = this.all().filter((one) => one.getAttribute(name) === value)
    if (found.length !== 1) throw new Error(`${found.length} elements with ${name}="${value}"`)
    return found[0]!
  }
}
