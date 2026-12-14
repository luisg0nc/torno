// What a part needs to be made (`KindDef.needs`, SDK 1.4), from what one of its builds kept in `facts.json`: a line to
// make each part that is torno's to make, and a line of filament for each material it prints in. The grams are the parts as solids at a high
// density, since a build keeps no slicer's estimate: infill uses less, supports, brim and purge are extra. Nothing else is
// bought by these lines: a material of no density here, or of another process, is not guessed at, and a build keeps
// nothing of which screw or bearing a `references(p)` part is.

import { createHash } from 'node:crypto'
import type { Need } from '@molda/sdk'
import type { Facts } from './kind'
import type { PartMaking } from './making'

interface Filament {
  /** Of the material, the same in every item: `material:<slug>`. */
  slug: string
  name: string
  /** g/cm³, at the high end of the common filaments of that plastic, so that the grams stay a ceiling for it. */
  density: number
}

const NYLON: Filament = { slug: 'nylon', name: 'Nylon', density: 1.16 }

/** By what `making.json` calls them, in small letters. */
const FILAMENTS = new Map<string, Filament>([
  ['pla', { slug: 'pla', name: 'PLA', density: 1.25 }],
  ['petg', { slug: 'petg', name: 'PETG', density: 1.29 }],
  ['abs', { slug: 'abs', name: 'ABS', density: 1.07 }],
  ['asa', { slug: 'asa', name: 'ASA', density: 1.08 }],
  ['tpu', { slug: 'tpu', name: 'TPU', density: 1.25 }],
  ['pc', { slug: 'pc', name: 'PC', density: 1.22 }],
  ['nylon', NYLON],
  ['pa', NYLON],
  ['pa6', { slug: 'pa6', name: 'PA6', density: 1.16 }],
  ['pa12', { slug: 'pa12', name: 'PA12', density: 1.03 }]
])

const CEILING = 'At most for the parts as solids. Infill uses less; supports, brim and purge are extra.'

/** A part's name is its key where it can be one; else a hash of it stands in, behind another prefix. */
const keyOf = (part: string): string => (/^[\x21-\x7e]{1,95}$/.test(part) ? `make:${part}` : `make#${createHash('sha256').update(part).digest('hex').slice(0, 32)}`)

function plain(part: string): string {
  const words = part.split(/[\s_-]+/).filter(Boolean).join(' ')
  return words === '' ? part : words.charAt(0).toUpperCase() + words.slice(1)
}

function printSettings({ walls_mm, top_bottom_mm, infill, layer_mm }: NonNullable<PartMaking['print']>): string {
  const said = [
    walls_mm === undefined ? null : `${walls_mm} mm walls`,
    top_bottom_mm === undefined ? null : `${top_bottom_mm} mm top and bottom`,
    infill === undefined ? null : `${infill.percent}%${infill.pattern === 'other' ? '' : ` ${infill.pattern}`} infill`,
    layer_mm === undefined ? null : `${layer_mm} mm layers`
  ].filter(Boolean)
  return said.length === 0 ? '' : ` ${said.join(', ')}.`
}

function howMade(making: PartMaking | null): string {
  if (!making) return 'How it is made is not said.'
  const { process, material, print, sheet } = making
  const unsaid = material === null ? ' The material is not said.' : ''
  switch (process) {
    case 'print': return `${material === null ? 'Printed.' : `Printed in ${material}.`}${unsaid}${print ? printSettings(print) : ''}`
    case 'machined': return material === null ? `Machined.${unsaid}` : `Machined from ${material}.`
    case 'cast': return material === null ? `Cast.${unsaid}` : `Cast in ${material}.`
    case 'sheet': {
      const from = `Made from ${sheet ? `${sheet.thickness_mm} mm ` : ''}sheet`
      return material === null ? `${from}.${unsaid}` : `${from} in ${material}.`
    }
    default: return material === null ? howMade(null) : `Made of ${material}.`
  }
}

/** The lines of a build whose facts are these: the filament first, so that no limit on the lines cuts it off. */
export function needsOf(item: string, { parts, making }: Facts): Need[] {
  const make: Need[] = []
  /** The volume printed in each filament, mm³; null once a part of it has none to add, which leaves no ceiling to say. */
  const printed = new Map<Filament, number | null>()
  for (const [name, { reference, hollow, volume }] of Object.entries(parts)) {
    // Bought, or with no solid: nothing to make.
    if (reference || hollow) continue
    const how = making && Object.hasOwn(making.parts, name) ? making.parts[name] : null
    make.push({ key: keyOf(name), ref: `${item}/${name}`, group: 'make', count: 1, name: plain(name), words: howMade(how) })
    const filament = how?.process === 'print' ? FILAMENTS.get(how.material?.trim().toLowerCase() ?? '') : undefined
    if (!filament) continue
    const before = printed.has(filament) ? printed.get(filament)! : 0
    printed.set(filament, before !== null && typeof volume === 'number' && volume > 0 ? before + volume : null)
  }
  const buy = [...printed].flatMap(([{ slug, name, density }, volume]): Need[] => {
    if (volume === null) return []
    const id = `material:${slug}`
    // Not a gram more for the last digits of a sum.
    const grams = Math.max(1, Math.ceil((volume / 1000) * density - 1e-6))
    return [{ key: id, same: id, group: 'buy', count: grams, unit: 'g', name: `${name} filament`, words: CEILING }]
  })
  return [...buy, ...make]
}
