// What face a ref is (`KindDef.surface`), which makes a size the person measures in MOLDA's view exact: a flat face by a
// point of it and its normal, a round one by its axis and radius. The engine tells them (`surfaces.py`), and each build
// writes them into its folder, `faces.json`, by part and face number, so that nothing has to hold the build to answer.
// A build of a torno before 1.4 has none, and then the engine is asked, built again quietly first if need be.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckBuild, ItemInfo, MainHost, ProjectRef, Ref, Surface } from '@molda/sdk'
import type { Engines } from './engines'
import { ofBuild } from './features'
import { factsIn, REST, untag } from './kind'
import { unlessAborted } from './unlessAborted'

export const FACES_FILE = 'faces.json'

/** By part, the faces that are flat or round, by their number. */
export type Surfaces = Record<string, Record<string, Surface>>

/** What the folder of a build says its faces are; null when it says nothing that can be read. */
export async function surfacesIn(out: string): Promise<Surfaces | null> {
  try {
    const told = JSON.parse(await readFile(join(out, FACES_FILE), 'utf8')) as unknown
    return typeof told === 'object' && told !== null ? (told as Surfaces) : null
  } catch {
    return null
  }
}

/** The face `F<index>` of a part in what a build's folder or the engine says; null when it says nothing of it. */
export function faceIn(surfaces: Surfaces, part: string, index: number): Surface | null {
  const faces = Object.hasOwn(surfaces, part) ? surfaces[part] : undefined
  return faces?.[String(index)] ?? null
}

/** The part and the number of the face a rest names, or a tag of one face; null for anything else. */
export function faceOfRest(facts: Parameters<typeof untag>[0], rest: string): { part: string; index: number } | null {
  let named: string
  try {
    named = untag(facts, rest)
  } catch {
    // A tag the build lacks, or one of several faces, is no one face.
    return null
  }
  const [, part, letter, digits] = REST.exec(named) ?? []
  if (letter !== 'F' || !Object.hasOwn(facts.parts, part) || Number(digits) >= facts.parts[part].faces) return null
  return { part, index: Number(digits) }
}

export async function partSurface(
  host: MainHost,
  engines: Engines,
  ref: Ref,
  item: ItemInfo,
  context: { project: ProjectRef; build: CheckBuild; signal: AbortSignal }
): Promise<Surface | null> {
  const { build, signal } = context
  if (!ref.startsWith(`${item.id}/`)) return null
  const facts = await factsIn(build.out)
  if (!facts) throw new Error(`what is known of ${item.id}'s build #${build.number} cannot be read`)
  const face = faceOfRest(facts, ref.slice(item.id.length + 1))
  // A part torno moved for display is not where the model has it: no size on it is exact.
  if (!face || facts.parts[face.part].moved) return null

  const written = await surfacesIn(build.out)
  if (written) return faceIn(written, face.part, face.index)

  const asked = ofBuild(host, engines, item, context, async (engine) => {
    const told = (await engine.query('surfaces', { layout: facts.layout }, { dir: item.dir })) as { parts?: Surfaces }
    return told.parts ?? {}
  })
  try {
    const told = await unlessAborted(asked, signal, 'not in time')
    return faceIn(told, face.part, face.index)
  } catch (e) {
    // What is being built is there for the next asking.
    if (signal.aborted) return null
    throw e
  }
}
