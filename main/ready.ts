// What torno needs on this computer, found before it fails: uv, the engine's Python environment, and an engine that
// starts. The app says whether uv is there and how the environment stands, and the engine is started only once it is
// made. Making it is the person's action (`index.ts`, with the app's `host.engine.sync`): nothing else ever fetches
// anything.
//
// Where the person chose to run the engine in a container (MOLDA 1.2), uv and the environment are not asked about: the
// SDK's checks say whether Docker or Podman answers and whether the image is here, the same action gets the image, and
// the engine is started in it once both pass.

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ReadinessCheck } from '@molda/sdk'

/** The id of the environment check's action. */
export const MAKE = 'make'
const CURRENT_CHECK = 'environment-current'
/** The checks that may fail with torno working. Every answer has all of them. */
export const OPTIONAL = [CURRENT_CHECK]
const MAKE_ACTION = { id: MAKE, label: 'Make it now' }

const NO_UV = 'Not found on PATH. Install it from docs.astral.sh/uv, then reopen MOLDA.'
const NOT_MADE = 'Not made yet: about 900 MB is fetched the first time, so the first run needs the network.'
const COULD_NOT_MAKE = "Could not make torno's Python environment:"

/** The version of build123d in the environment in `dir`; undefined when there is none to read. */
function build123dIn(dir: string): string | undefined {
  try {
    const lib = join(dir, 'lib')
    for (const python of readdirSync(lib).filter((name) => name.startsWith('python'))) {
      for (const name of readdirSync(join(lib, python, 'site-packages'))) {
        const version = /^build123d-(.+)\.dist-info$/.exec(name)?.[1]
        if (version) return version
      }
    }
  } catch {
    // No such folder.
  }
  return undefined
}

const lastLine = (words: string): string => words.trim().split('\n').at(-1)!.trim()

export interface ReadyDeps {
  /** Whether uv is there, as the app tells it (`host.engine.uv`). */
  uv: { found: boolean; version?: string; bundled?: true }
  /** The engine's environment, as the app tells it (`host.engine.environment`). */
  environment: { made: boolean; current: boolean; dir: string }
  /** Starts an engine, hears its versions and ends it. */
  probe(): Promise<Record<string, string>>
  /** Why the environment could not be made, or the image got, the last time it was tried. */
  failed?: string
  /**
   * What the SDK's `containerChecks` answered: nothing natively, and in a container the runtime's check and the image's.
   * Then `uv` and `environment` are not read.
   */
  container?: ReadinessCheck[]
}

export async function checkReady(deps: ReadyDeps): Promise<ReadinessCheck[]> {
  if (deps.container && deps.container.length > 0) return checkContained(deps, deps.container)
  const { found, version, bundled } = deps.uv
  // Which uv is in use is said when it is not the computer's own.
  const says = version && bundled ? `${version}, comes with MOLDA` : version
  const uv: ReadinessCheck = { id: 'uv', label: 'uv', ok: found, ...(says ? { found: says } : {}), ...(found ? {} : { fix: NO_UV }) }

  const { made, current, dir } = deps.environment
  const build123d = build123dIn(dir)
  // With uv there, one that is not made is a first-run step the button does. With no uv there is nothing to press.
  const button = found ? { setup: true as const, action: MAKE_ACTION } : {}
  const environment: ReadinessCheck = made
    ? { id: 'environment', label: 'Python environment', ok: true, ...(build123d ? { found: `build123d ${build123d}` } : {}) }
    : { id: 'environment', label: 'Python environment', ok: false, fix: deps.failed === undefined ? NOT_MADE : `${COULD_NOT_MAKE} ${deps.failed}`, ...button }

  /** What keeps the engine from starting, by the id of its check. */
  const missing = !made ? 'environment' : !found ? 'uv' : undefined
  return [uv, environment, currentCheck(found, made, current), await engineCheck(missing, deps.probe, deps.failed)]
}

/** What each of the SDK's checks is waited for as, by its id. */
const WAITING_FOR: Record<string, string> = { container: 'Docker or Podman answers', image: 'the image is here' }

/** In a container: the SDK's checks, then the engine started in the image once both pass. */
async function checkContained(deps: ReadyDeps, given: ReadinessCheck[]): Promise<ReadinessCheck[]> {
  // Why the last press of the action failed says more than that the image is not here. With no action, MOLDA could
  // not ask about the image, and its own reason is the one that holds.
  const container = given.map((check) => (check.id === 'image' && !check.ok && check.action && deps.failed !== undefined ? { ...check, fix: `The image could not be got: ${deps.failed}` } : check))
  const engine = { id: 'engine', label: 'Engine' }
  const failing = container.find((check) => !check.ok)
  if (failing) {
    const once = WAITING_FOR[failing.id] ?? `${failing.label.replace(/\.$/, '')} passes`
    return [
      ...container,
      { id: CURRENT_CHECK, label: "Python environment's version is not known yet", ok: false, fix: 'It is looked at once the image is here.', waitsFor: failing.id },
      { ...engine, ok: false, fix: `It starts once ${once}.`, waitsFor: failing.id }
    ]
  }
  // The image's check holds it to the engine's lock already: once it passes, the environment is the lock's.
  const current: ReadinessCheck = { id: CURRENT_CHECK, label: 'Python environment is up to date', ok: true }
  try {
    const { build123d, python } = await deps.probe()
    const versions = [build123d && `build123d ${build123d}`, python && `Python ${python}`, 'in the image'].filter(Boolean).join(', ')
    return [...container, current, { ...engine, ok: true, found: versions }]
  } catch (e) {
    const why = lastLine(e instanceof Error ? e.message : String(e)).replace(/\.$/, '')
    const fix = `Did not start in the engine's image: ${why}. Nothing to install mends it, since it all came with the image: run the engine on this computer instead, in the Toolkits room.`
    return [...container, current, { ...engine, ok: false, fix }]
  }
}

/**
 * Whether the environment was made from the engine's lock as it is now. It is optional, and no tool needs it: the
 * engine may still run in an older one.
 */
export function currentCheck(uv: boolean, made: boolean, current: boolean): ReadinessCheck {
  const check = { id: CURRENT_CHECK }
  if (!made) {
    return { ...check, label: "Python environment's version is not known yet", ok: false, fix: 'It is looked at once the Python environment is made.', waitsFor: 'environment' }
  }
  if (current) return { ...check, label: 'Python environment is up to date', ok: true }
  return { ...check, label: 'Python environment is made for an older version', ok: false, fix: 'Make it again.', ...(uv ? { action: MAKE_ACTION } : {}) }
}

async function engineCheck(missing: string | undefined, probe: ReadyDeps['probe'], failed: ReadyDeps['failed']): Promise<ReadinessCheck> {
  const check = { id: 'engine', label: 'Engine' }
  // Not tried without them: `uv run` would make an empty environment where there is none.
  if (missing !== undefined) return { ...check, ok: false, fix: 'It starts once uv is there and the Python environment is made.', waitsFor: missing }
  try {
    const { build123d, python } = await probe()
    const versions = [build123d && `build123d ${build123d}`, python && `Python ${python}`].filter(Boolean).join(', ')
    return { ...check, ok: true, ...(versions ? { found: versions } : {}) }
  } catch (e) {
    // An environment that is there and whose engine does not start may be broken. Making it again puts back a package
    // that is not recorded as installed and replaces an environment whose Python is gone; uv does not look into the
    // files of a package it has recorded.
    const why = `Did not start: ${lastLine(e instanceof Error ? e.message : String(e))}`
    const fix = failed === undefined ? why : `${why.replace(/\.$/, '')}. ${COULD_NOT_MAKE} ${failed}`
    return { ...check, ok: false, fix, action: MAKE_ACTION }
  }
}
