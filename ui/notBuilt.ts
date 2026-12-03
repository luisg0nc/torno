// What a panel shows until its area is built.

import type { UiHost } from '@molda/sdk/ui'

export type PanelDef = Parameters<UiHost['panels']['register']>[2]

export const notBuiltPanel = (): PanelDef => ({
  mount(el) {
    const words = el.ownerDocument.createElement('p')
    words.textContent = 'Not built yet'
    words.style.margin = '0'
    words.style.color = 'var(--muted)'
    el.append(words)
    return () => words.remove()
  }
})
