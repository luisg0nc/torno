// The few elements the cards of torno's tools and its list of shown sizes are made of, in the app's kit.

export function elements(doc: Document) {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, words = '', className = ''): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag)
    if (words) made.textContent = words
    if (className) made.className = className
    return made
  }
  const button = (words: string, click: () => void, variant = ''): HTMLButtonElement => {
    const made = make('button', words, `molda-button${variant ? ` ${variant}` : ''}`)
    made.type = 'button'
    made.addEventListener('click', click)
    return made
  }
  const line = (words = ''): HTMLParagraphElement => {
    const made = make('p', words)
    made.style.margin = '0'
    return made
  }
  const box = (direction: 'row' | 'column'): HTMLDivElement => {
    const made = make('div')
    made.style.display = 'flex'
    made.style.flexDirection = direction
    made.style.flexWrap = direction === 'row' ? 'wrap' : 'nowrap'
    made.style.gap = '8px'
    made.style.alignItems = direction === 'row' ? 'center' : 'flex-start'
    return made
  }
  const labelled = (words: string, field: HTMLElement): HTMLLabelElement => {
    const label = make('label', words, 'molda-field-label')
    label.append(field)
    return label
  }
  /** A row of buttons of which one is pressed. */
  const choice = <T extends string | number>(name: string, options: ReadonlyArray<[T, string]>, choose: (value: T) => void) => {
    const row = box('row')
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', name)
    const buttons = options.map(([value, words]) => [value, button(words, () => choose(value), 'molda-button-line')] as const)
    row.append(...buttons.map(([, made]) => made))
    return {
      row,
      show(pressed: T | null, disabled = false): void {
        for (const [value, made] of buttons) {
          made.setAttribute('aria-pressed', String(value === pressed))
          made.disabled = disabled
        }
      }
    }
  }
  return { make, button, line, box, labelled, choice }
}
