// torno's main side: the kind of item it makes, the tool that measures one, its areas, what it adds to each prompt,
// and what it needs on this computer. Its engine is the Python package in `engine/`, run on this computer or, where the
// person chose it in MOLDA's Toolkits room, in the image `engine/Containerfile` makes.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { containerChecks, type MainHost, type ReadinessCheck } from '@molda/sdk'
import { tornoApi } from './api'
import { registerChecks } from './checks'
import type { TornoCtx } from './context'
import { registerDimensions } from './dimensions'
import { Engines } from './engines'
import { registerExports } from './exports'
import { fontFolders, fontReads } from './fonts'
import { type EngineSpec, Kernel } from './kernel'
import { partKind } from './kind'
import { registerLibrary } from './library'
import { LibraryEngine } from './libraryEngine'
import { registerMaking } from './making'
import { measureTool } from './measure'
import { registerParams } from './params'
import { contributePrompt } from './prompt'
import { checkReady, currentCheck, MAKE, OPTIONAL } from './ready'
import { registerScans } from './scans/index'
import { registerShelf } from './shelf'
import { facesTool } from './tools/faces'
import { registerView } from './view'
import { registerWorkspace } from './workspace/index'

const ENGINE = 'engine'
const MODULE = 'torno_kernel'
/** The library's process, which is no part of the kernel (`engine/src/torno_kernel/libserve.py`). */
const LIBRARY_MODULE = 'torno_kernel.libserve'
/** How long an engine has to say it is ready: with the 4 s the app may take to end it, within the time it gives a check. */
const PROBE_MS = 15_000

/** What deactivating ends: the engines that probe, those of the items, and the runs that make the environment. */
const probing = new Set<Kernel>()
const pools = new Set<Engines>()
const making = new Set<AbortController>()
const libraries = new Set<LibraryEngine>()

/**
 * For the tests of the app: a Node program that speaks as the engine does (`test/fake-kernel.mjs`), run in its place.
 * It is heard under `MOLDA_TEST=1` alone.
 */
const standIn = (): string | undefined => (process.env.MOLDA_TEST === '1' ? process.env.MOLDA_TORNO_KERNEL : undefined)

export function activate(host: MainHost): void {
  const project = join(host.toolkit.dir, ENGINE)
  const stand = standIn()
  /** Whether the engines run in a container now (MOLDA 1.2): asked at each start, since the person may change it. */
  const contained = (): boolean => host.engine.where?.() === 'container'
  /**
   * A Python module of the engine, run by the host. With nothing synced, a build never downloads anything: until the
   * environment is made, by the person's action (`ready.ts`), the app refuses, in words. In a container the engine is
   * also handed this computer's font folders, so that a model that names a font finds it there as it does here.
   */
  const python = (module: string): EngineSpec => {
    const spec = host.engine.python({ project: ENGINE, module, sync: false })
    if (!contained()) return spec
    const fonts = fontReads(fontFolders({ home: homedir(), ...(process.env.XDG_DATA_HOME ? { xdgDataHome: process.env.XDG_DATA_HOME } : {}) }))
    return { ...spec, env: { ...spec.env, ...fonts.env }, reads: [...(spec.reads ?? []), ...fonts.reads] }
  }
  /** What the engine is run with. `process.execPath` is the app's own Electron, which runs as Node when told to. */
  const spec = (): EngineSpec => (stand ? { command: [process.execPath, stand], env: { ELECTRON_RUN_AS_NODE: '1' } } : python(MODULE))
  /** Why the environment could not be made the last time it was tried. */
  let failed: string | undefined

  const startEngine = (): Kernel => new Kernel({ engine: host.engine, spec, cwd: project, contained })
  const engines = new Engines(startEngine)
  pools.add(engines)
  // The library's own process: it is started by the first search or picture, and not before.
  const library = new LibraryEngine({
    engine: host.engine,
    spec: () =>
      stand
        ? { command: [process.execPath, stand, 'library'], env: { ELECTRON_RUN_AS_NODE: '1' } }
        : python(LIBRARY_MODULE),
    cwd: project
  })
  libraries.add(library)
  const ctx: TornoCtx = { host, engines, lines: [], library }
  host.items.registerKind(partKind(ctx))
  host.tools.register(measureTool(host, engines))
  host.tools.register(facesTool(host, engines))
  host.provide(tornoApi(ctx))
  // In the order their lines are said in a prompt.
  const areas = [registerMaking, registerParams, registerChecks, registerDimensions, registerView, registerScans, registerExports, registerShelf, registerLibrary, registerWorkspace]
  for (const register of areas) register(ctx)
  contributePrompt(ctx)

  const probe = async (): Promise<Record<string, string>> => {
    const engine = startEngine()
    probing.add(engine)
    let timer: NodeJS.Timeout | undefined
    try {
      const slow = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`it did not answer in ${PROBE_MS / 1000} s`)), PROBE_MS)
      })
      return (await Promise.race([engine.ready, slow])).versions
    } finally {
      clearTimeout(timer)
      await engine.dispose()
      probing.delete(engine)
    }
  }

  /** The stand-in needs no uv and no environment, so the one thing that can be wrong is that it does not start. */
  const standInReady = async (): Promise<ReadinessCheck[]> => {
    const check = { id: 'engine', label: 'Engine' }
    try {
      const { build123d, python } = await probe()
      return [{ ...check, ok: true, found: `build123d ${build123d}, Python ${python} (a stand-in)` }]
    } catch (e) {
      return [{ ...check, ok: false, fix: `Did not start: ${e instanceof Error ? e.message : String(e)}` }]
    }
  }

  host.readiness.register(
    async () => {
      if (stand) return [currentCheck(true, true, true), ...(await standInReady())]
      // In a container Docker or Podman and the image are asked about in place of uv and the environment, and the
      // action that makes the environment gets the image: `host.engine.sync` pulls it there.
      const container = await containerChecks(host, { imageAction: MAKE })
      if (container.length > 0) return checkReady({ uv: { found: false }, environment: { made: false, current: false, dir: '' }, probe, failed, container })
      return checkReady({ uv: await host.engine.uv(), environment: await host.engine.environment(), probe, failed })
    },
    { optional: OPTIONAL }
  )
  host.readiness.onAction(MAKE, async (say, signal) => {
    const stop = new AbortController()
    making.add(stop)
    const ends = AbortSignal.any([signal, stop.signal])
    failed = undefined
    try {
      await host.engine.sync({ project: ENGINE }, say, ends)
    } catch (e) {
      if (!ends.aborted) failed = e instanceof Error ? e.message : String(e)
      throw e
    } finally {
      making.delete(stop)
    }
  })
}

export async function deactivate(): Promise<void> {
  for (const stop of making) stop.abort()
  await Promise.all([...probing, ...pools, ...libraries].map((engine) => engine.dispose()))
  libraries.clear()
  probing.clear()
  pools.clear()
}
