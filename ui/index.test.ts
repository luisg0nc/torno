import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { SceneToolDef, UiHost } from '@molda/sdk/ui'
import { expect, test } from 'vitest'
import manifest from '../toolkit.json'
import { activate } from './index'

const TOOLKIT = join(__dirname, '..')

type Panel = Parameters<UiHost['panels']['register']>[2]
type SceneLayer = Parameters<UiHost['scene']['layers']['register']>[1]

function activated(run: (host: UiHost) => unknown = activate) {
  const panels: Array<{ kind: string; id: string; def: Panel }> = []
  const layers: Array<{ kind: string; def: SceneLayer }> = []
  const tools: Array<{ kind: string; def: SceneToolDef }> = []
  void run({
    // What the section's layer hears from the main side, whatever scenes there are.
    on: () => () => {},
    panels: { register: (kind: string, id: string, def: Panel) => void panels.push({ kind, id, def }) },
    scene: {
      layers: { register: (kind: string, def: SceneLayer) => void layers.push({ kind, def }) },
      tools: { register: (kind: string, def: SceneToolDef) => void tools.push({ kind, def }) }
    }
  } as unknown as UiHost)
  return { panels, layers, tools }
}

const named = (list: Array<{ kind: string; id: string }>) => list.map(({ kind, id }) => ({ kind, id }))

test('activate registers the panels the manifest lists, in its order, and no other', () => {
  expect(named(activated().panels)).toEqual(named(manifest.panels))
})

test("activate registers each area's layers: dimensions and section on a part, align on a part and on a scan", () => {
  // The first is the Layout choice's offer, the second the bed's outline under "As printed"; the last is of what a value
  // drives, which the Parameters panel lights.
  expect(activated().layers.map((one) => one.kind)).toEqual(['part', 'part', 'part', 'part', 'part', 'scan', 'part'])
})

test("activate registers Layout alone on a part's bar: cutting, measuring and exploding are the viewer's own", () => {
  expect(activated().tools.map(({ kind, def }) => [kind, def.id, def.type, def.key])).toEqual([['part', 'layout', 'choice', 'y']])
})

test('icons/tools holds the icons of the tools that are registered, and no other', () => {
  expect(readdirSync(join(TOOLKIT, 'icons', 'tools'))).toEqual(activated().tools.map(({ def }) => def.icon.replace('dist/icons/', '')))
})

test('the build makes dist/ui.js, one file that activates as the module does, with each tool’s icon beside it', async () => {
  await promisify(execFile)(process.execPath, ['build.mjs'], { cwd: TOOLKIT })
  const built = (await import(/* @vite-ignore */ pathToFileURL(join(TOOLKIT, manifest.ui)).href)) as { activate: (host: UiHost) => void }
  const { panels, tools } = activated(built.activate)
  expect(named(panels)).toEqual(named(manifest.panels))
  // A packed toolkit holds `dist/` and what its manifest names, which no tool's icon is.
  for (const { def } of tools) {
    expect(def.icon.startsWith('dist/')).toBe(true)
    const svg = readFileSync(join(TOOLKIT, def.icon), 'utf8')
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24"/)
    // One colour: the host draws its shape alone, as a mask.
    expect([...new Set([...svg.matchAll(/#[0-9a-fA-F]{3,6}\b/g)].map((m) => m[0]))]).toEqual(['#000'])
    expect(Buffer.byteLength(svg)).toBeLessThan(16 * 1024)
    expect(svg).not.toMatch(/<script|<style|<image|<text|href=|url\(|\son[a-z]+=/)
  }
}, 60_000)
