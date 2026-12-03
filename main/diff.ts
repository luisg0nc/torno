// What changed between two builds of a part, in words, from what each kept of its parts: those added, those removed, and
// those whose face or edge counts or volume are others.

import type { Facts } from './kind'

type Part = Facts['parts'][string]

/** A volume as it is said: to a hundredth of a mm³, so that no difference too small to be said is told of. */
const volumeSaid = (volume: number): string => String(Number(volume.toFixed(2)))

const marked = ({ rough }: Part, volume: number): string => `${rough ? '≈' : ''}${volumeSaid(volume)}`

const whole = (part: Part): string =>
  [`${part.faces} faces`, `${part.edges} edges`, ...(typeof part.volume === 'number' ? [`${marked(part, part.volume)} mm³`] : [])].join(', ')

function changed(from: Part, to: Part): string[] {
  const said: string[] = []
  if (from.faces !== to.faces) said.push(`faces ${from.faces} to ${to.faces}`)
  if (from.edges !== to.edges) said.push(`edges ${from.edges} to ${to.edges}`)
  // A build made before volumes were kept has none to compare.
  if (typeof from.volume === 'number' && typeof to.volume === 'number' && volumeSaid(from.volume) !== volumeSaid(to.volume)) {
    said.push(`volume ${marked(from, from.volume)} to ${marked(to, to.volume)} mm³`)
  }
  return said
}

export function changesBetween(from: Facts, to: Facts): string[] {
  const before = new Map(Object.entries(from.parts))
  const after = new Map(Object.entries(to.parts))
  const names = (parts: Map<string, Part>): string[] => [...parts.keys()].sort()
  const lines = [
    ...names(after).filter((name) => !before.has(name)).map((name) => `Added ${name}: ${whole(after.get(name)!)}.`),
    ...names(before).filter((name) => !after.has(name)).map((name) => `Removed ${name}: ${whole(before.get(name)!)}.`),
    ...names(after).flatMap((name) => {
      const was = before.get(name)
      const said = was ? changed(was, after.get(name)!) : []
      return said.length ? [`${name}: ${said.join(', ')}.`] : []
    })
  ]
  return lines.length ? lines : ['No part was added or removed, and none has other face or edge counts or another volume.']
}
