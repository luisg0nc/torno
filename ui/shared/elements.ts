// The few elements torno's list of shown sizes is made of, in the app's kit.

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
  return { make, button, line, box }
}
