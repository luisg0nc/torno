// The Mesh panel of a mesh (kind `scan`): what it is, which the person may change, its source and whether it is there
// and the same, how it was read, Import again, and the two ways of placing it with clicks. A mesh is brought in with New
// item on the Map, which asks for the file: no panel of a part does it.

import type { UiHost } from '@molda/sdk/ui'
import type { ScanOrigin } from '../../main/scans/kind'
import type { ScanStatus } from '../../main/scans/tools'
import type { Align } from '../layers/align'
import type { PanelDef } from '../notBuilt'

type State = ScanStatus & { parts: string[] }

const ORIGIN_SAID: Record<ScanOrigin, string> = { scan: 'A scan of the real thing.', model: 'A model someone drew: it may itself be off.' }
const UNITS = ['mm', 'cm', 'm', 'in']
const UPS = [
  ['z', 'Z'],
  ['y', 'Y']
]
const ORIGIN_CHOICES = [
  ['scan', 'A scan of the real thing'],
  ['model', 'A model someone drew']
]

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const count = (n: number): string => n.toLocaleString('en-US')

/** The elements the two panels are made of, in the look's classes. */
function kit(doc: Document) {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, words = '', className = ''): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag)
    if (words) made.textContent = words
    if (className) made.className = className
    return made
  }
  return {
    make,
    button(words: string, click: () => void, { variant = '', disabled = false } = {}): HTMLButtonElement {
      const made = make('button', words, `molda-button${variant ? ` ${variant}` : ''}`)
      made.type = 'button'
      made.disabled = disabled
      made.addEventListener('click', click)
      return made
    },
    line(words: string, colour?: string): HTMLParagraphElement {
      const made = make('p', words)
      made.style.margin = '0'
      made.style.overflowWrap = 'anywhere'
      if (colour) made.style.color = `var(${colour})`
      return made
    },
    heading(words: string): HTMLHeadingElement {
      const made = make('h3', words)
      made.style.margin = '0'
      return made
    },
    row(...children: HTMLElement[]): HTMLDivElement {
      const made = make('div')
      made.style.display = 'flex'
      made.style.flexWrap = 'wrap'
      made.style.gap = '8px'
      made.append(...children)
      return made
    },
    column(): HTMLDivElement {
      const made = make('div')
      made.style.display = 'flex'
      made.style.flexDirection = 'column'
      made.style.gap = '8px'
      made.style.alignItems = 'flex-start'
      return made
    }
  }
}

export function scanPanel(host: UiHost, align: Align): PanelDef {
  return {
    mount(el, ctx) {
      const item = ctx.item.id
      const ui = kit(el.ownerDocument)
      const root = ui.column()
      el.append(root)
      let state: State | null = null
      /** Why the last thing asked of the main side was not done. */
      let problem: string | undefined
      let live = true
      let asked = 0

      const doing = (work: Promise<unknown>): void => {
        problem = undefined
        work.catch((e: unknown) => {
          problem = whyOf(e)
          if (live) draw()
        })
      }

      const choice = (label: string, values: string[][], value: string, set: (chosen: string) => void): HTMLLabelElement => {
        const field = ui.make('select', '', 'molda-field')
        for (const [of, words] of values) {
          const option = ui.make('option', words)
          option.value = of
          field.append(option)
        }
        field.value = value
        field.addEventListener('change', () => set(field.value))
        const made = ui.make('label', label, 'molda-field-label')
        made.append(field)
        return made
      }

      function source({ source, origin, imported, importing, failed, problem: broken }: State): HTMLElement[] {
        const assumed = (yes: boolean): string => (yes ? ' (assumed)' : '')
        const set = (body: object): void => doing(host.call('scans.set', { item, ...body }))
        const mesh = imported
          ? `${count(imported.triangles)} triangles${imported.reduced ? `, reduced from ${count(imported.reduced.from)}` : ''}`
          : 'Not imported'
        // No heading of its own: the app draws the panel's name over it.
        return [
          ...(origin
            ? [
                ui.line(ORIGIN_SAID[origin], '--ink-2'),
                // What the mesh is changes no import: it only says how much the numbers taken from it are worth.
                choice('What it is', ORIGIN_CHOICES, origin, (chosen) => doing(host.call('scans.set', { item, origin: chosen })))
              ]
            : []),
          ...(source ? [ui.line(source.path)] : []),
          ...(source?.outside ? [ui.line('The mesh is outside the project, which depends on that file.', '--warn')] : []),
          ...(imported?.missing ? [ui.line(`Not beside it: ${imported.missing.join(', ')}.`, '--warn')] : []),
          ...(source?.words ? [ui.line(source.words, '--warn')] : []),
          ...(broken ? [ui.line(broken, '--fail')] : []),
          ui.line(mesh),
          ...(importing ? [ui.line('Importing…', '--muted')] : []),
          ...(failed && !importing ? [ui.line(`The last import failed: ${failed}`, '--fail')] : []),
          ...(imported
            ? [
                choice(`Unit${assumed(imported.assumed.unit)}`, UNITS.map((one) => [one, one]), imported.unit, (unit) => set({ unit })),
                choice(`Up axis${assumed(imported.assumed.up)}`, UPS, imported.up, (up) => set({ up }))
              ]
            : []),
          ui.button('Import again', () => doing(host.call('scans.import', { item })), {
            variant: 'molda-button-line',
            disabled: importing || !source || source.state === 'missing'
          })
        ]
      }

      function placement({ imported, importing, standing, parts }: State): HTMLElement[] {
        const placing = align.get()
        const mine = placing?.project === ctx.project.id && placing.item === item ? placing : null
        const head = [ui.heading('Placement'), ui.line(`${standing.words[0].toUpperCase()}${standing.words.slice(1)}.`, standing.rough ? '--warn' : undefined)]
        if (!mine) {
          const disabled = !imported || importing
          const start = (mode: 'floor' | 'pairs') => () => align.start(ctx.project.id, item, mode)
          return [...head, ui.row(ui.button('Floor', start('floor'), { disabled }), ui.button('Pairs', start('pairs'), { disabled }))]
        }
        const cancel = ui.button('Cancel', () => align.cancel(), { variant: 'molda-button-quiet' })
        const said = mine.problem ? [ui.line(mine.problem, '--fail')] : []
        if (mine.mode === 'floor') {
          const hint = mine.busy ? 'Placing…' : `Click three points on the mesh’s floor, well apart: ${mine.floor.length} of 3.`
          return [...head, ui.line(hint), ...said, cancel]
        }
        const n = mine.pairs.length
        const hint = mine.busy ? 'Working…' : mine.pending ? 'Now click the same spot on a part.' : n < 8 ? `Pair ${n + 1}: click a point on the mesh.` : 'Eight pairs is the most.'
        return [
          ...head,
          ...mine.pairs.map((pair, i) => ui.line(`Pair ${i + 1}: on ${pair.part}`, '--ink-2')),
          ui.line(hint),
          ...(mine.pending && !mine.busy ? [ui.row(...parts.map((part) => ui.button(`Pick on ${part}`, () => void align.goTo(part), { variant: 'molda-button-line' })))] : []),
          ...(mine.pending && parts.length === 0 ? [ui.line('The project has no part to pair with.', '--warn')] : []),
          ...said,
          ui.row(
            ui.button('Fit', () => void align.fit(), { variant: 'molda-button-ink', disabled: mine.busy || n < 3 }),
            ui.button('Remove last', () => align.undo(), { variant: 'molda-button-quiet', disabled: mine.busy || n === 0 }),
            cancel
          )
        ]
      }

      function draw(): void {
        const said = problem ? [ui.line(problem, '--fail')] : []
        root.replaceChildren(...(state ? [...source(state), ...placement(state)] : []), ...said)
      }

      async function read(): Promise<void> {
        const turn = ++asked
        try {
          const next = await host.call<State>('scans.state', { item })
          if (turn !== asked || !live) return
          state = next
        } catch (e) {
          if (turn !== asked || !live) return
          problem = whyOf(e)
        }
        draw()
      }

      const off = [
        host.on('scans', (body) => {
          if ((body as { item?: unknown })?.item !== item) return
          problem = undefined
          void read()
        }),
        align.on(draw)
      ]
      draw()
      void read()
      return () => {
        // What is picked is kept: a pair's second point is on another page, where this panel is not.
        live = false
        for (const stop of off) stop()
        root.remove()
      }
    }
  }
}
