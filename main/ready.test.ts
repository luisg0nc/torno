import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { checkReady, MAKE, OPTIONAL, type ReadyDeps } from './ready'

const root = mkdtempSync(join(tmpdir(), 'molda-torno-ready-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const folder = (label: string): string => mkdtempSync(join(root, `${label}-`))

/** An environment as uv leaves it, and the app's word that it is made, from the lock as it is now. */
function made(dir = folder('env')): ReadyDeps['environment'] {
  mkdirSync(join(dir, 'lib', 'python3.12', 'site-packages', 'build123d-0.13.0.dist-info'), { recursive: true })
  return { made: true, current: true, dir }
}

const notMade = (): ReadyDeps['environment'] => ({ made: false, current: false, dir: folder('empty') })

const NOT_MADE = 'Not made yet: about 900 MB is fetched the first time, so the first run needs the network.'

function deps(over: Partial<ReadyDeps> = {}): ReadyDeps {
  return { uv: { found: true, version: '0.9.1' }, environment: made(), probe: async () => ({ build123d: '0.13.0', python: '3.12.4' }), ...over }
}

describe('checkReady', () => {
  const byId = (checks: Awaited<ReturnType<typeof checkReady>>, id: string) => checks.find((one) => one.id === id)!
  const MAKE_IT = { id: MAKE, label: 'Make it now' }

  it('says when the uv in use is the one that came with MOLDA', async () => {
    const checks = await checkReady(deps({ uv: { found: true, version: '0.13.10', bundled: true } }))
    expect(byId(checks, 'uv')).toEqual({ id: 'uv', label: 'uv', ok: true, found: '0.13.10, comes with MOLDA' })
  })

  // The engine may still run in one: the check that says so is optional, and no tool needs it.
  it('says of an environment made for another lock that it is not current, in a check of its own, and starts the engine', async () => {
    const checks = await checkReady(deps({ environment: { ...made(), current: false } }))
    expect(byId(checks, 'environment')).toEqual({ id: 'environment', label: 'Python environment', ok: true, found: 'build123d 0.13.0' })
    expect(byId(checks, 'environment-current')).toEqual({
      id: 'environment-current', label: 'Python environment is made for an older version', ok: false, fix: 'Make it again.', action: MAKE_IT
    })
    expect(checks.filter((check) => !check.ok).map((check) => check.id)).toEqual(['environment-current'])
    expect(byId(checks, 'engine')).toMatchObject({ ok: true })
  })

  it('offers nothing to press for it with uv missing', async () => {
    const checks = await checkReady(deps({ uv: { found: false }, environment: { ...made(), current: false } }))
    expect(byId(checks, 'environment-current')).not.toHaveProperty('action')
  })

  it('offers nothing to press for one that is current', async () => {
    const checks = await checkReady(deps())
    expect(byId(checks, 'environment')).not.toHaveProperty('action')
    expect(byId(checks, 'environment-current')).not.toHaveProperty('action')
  })

  it('answers every optional check, in every state', async () => {
    expect(OPTIONAL).toEqual(['environment-current'])
    for (const state of [{}, { uv: { found: false } }, { environment: notMade() }, { probe: async (): Promise<never> => Promise.reject(new Error('no')) }]) {
      expect((await checkReady(deps(state))).map((one) => one.id)).toContain('environment-current')
    }
  })

  it("takes the host's word for whether the environment is made", async () => {
    const probe = vi.fn()
    // Packages in the folder, and the host says no.
    const checks = await checkReady(deps({ environment: { ...made(), made: false, current: false }, probe }))
    expect(checks[1]).toMatchObject({ ok: false })
    expect(probe).not.toHaveBeenCalled()
    // Made, with no version of build123d to read.
    const bare = { made: true, current: true, dir: folder('bare') }
    expect((await checkReady(deps({ environment: bare })))[1]).toEqual({ id: 'environment', label: 'Python environment', ok: true })
  })

  it('finds uv, the environment with its build123d, and an engine that starts', async () => {
    expect(await checkReady(deps())).toEqual([
      { id: 'uv', label: 'uv', ok: true, found: '0.9.1' },
      { id: 'environment', label: 'Python environment', ok: true, found: 'build123d 0.13.0' },
      { id: 'environment-current', label: 'Python environment is up to date', ok: true },
      { id: 'engine', label: 'Engine', ok: true, found: 'build123d 0.13.0, Python 3.12.4' }
    ])
  })

  it('on a fresh computer, with uv and no environment, answers one first-run step and the rest waiting for it', async () => {
    const probe = vi.fn()
    expect(await checkReady(deps({ environment: notMade(), probe }))).toStrictEqual([
      { id: 'uv', label: 'uv', ok: true, found: '0.9.1' },
      { id: 'environment', label: 'Python environment', ok: false, fix: NOT_MADE, setup: true, action: MAKE_IT },
      { id: 'environment-current', label: "Python environment's version is not known yet", ok: false, fix: 'It is looked at once the Python environment is made.', waitsFor: 'environment' },
      { id: 'engine', label: 'Engine', ok: false, fix: 'It starts once uv is there and the Python environment is made.', waitsFor: 'environment' }
    ])
    expect(probe).not.toHaveBeenCalled()
  })

  it('with uv missing says where to get it, offers nothing to press and starts no engine', async () => {
    const probe = vi.fn()
    const checks = await checkReady(deps({ uv: { found: false }, environment: notMade(), probe }))
    expect(checks).toEqual([
      { id: 'uv', label: 'uv', ok: false, fix: 'Not found on PATH. Install it from docs.astral.sh/uv, then reopen MOLDA.' },
      { id: 'environment', label: 'Python environment', ok: false, fix: NOT_MADE },
      { id: 'environment-current', label: "Python environment's version is not known yet", ok: false, fix: 'It is looked at once the Python environment is made.', waitsFor: 'environment' },
      { id: 'engine', label: 'Engine', ok: false, fix: 'It starts once uv is there and the Python environment is made.', waitsFor: 'environment' }
    ])
    expect(checks[1]).not.toHaveProperty('setup')
    expect(probe).not.toHaveBeenCalled()
  })

  it('with uv missing does not start the engine of an environment that is made, which waits for uv', async () => {
    const probe = vi.fn()
    const checks = await checkReady(deps({ uv: { found: false }, probe }))
    expect(checks.map((c) => [c.id, c.ok])).toEqual([['uv', false], ['environment', true], ['environment-current', true], ['engine', false]])
    expect(byId(checks, 'engine').waitsFor).toBe('uv')
    expect(probe).not.toHaveBeenCalled()
  })

  it('with the environment not made offers to make it, and starts no engine', async () => {
    const probe = vi.fn()
    const checks = await checkReady(deps({ environment: notMade(), probe }))
    expect(checks[1]).toEqual({ id: 'environment', label: 'Python environment', ok: false, fix: NOT_MADE, setup: true, action: { id: MAKE, label: 'Make it now' } })
    expect(byId(checks, 'engine')).toMatchObject({ ok: false })
    expect(probe).not.toHaveBeenCalled()
  })

  it('says why the environment could not be made the last time, and offers it again', async () => {
    const checks = await checkReady(deps({ environment: notMade(), failed: 'No route to host' }))
    expect(checks[1]).toMatchObject({ ok: false, fix: "Could not make torno's Python environment: No route to host", action: { id: MAKE } })
  })

  const broken = async (): Promise<never> => Promise.reject(new Error('Traceback:\n  ModuleNotFoundError: no module named build123d'))

  it('says why the engine did not start, on one line, and offers to make the environment again, which repairs it', async () => {
    const checks = await checkReady(deps({ probe: broken }))
    expect(checks[1]).toMatchObject({ ok: true })
    expect(byId(checks, 'engine')).toEqual({
      id: 'engine', label: 'Engine', ok: false, fix: 'Did not start: ModuleNotFoundError: no module named build123d', action: { id: MAKE, label: 'Make it now' }
    })
  })

  it('says why a repair that was tried could not be made', async () => {
    const checks = await checkReady(deps({ probe: broken, failed: 'No route to host' }))
    expect(byId(checks, 'engine')).toMatchObject({
      fix: "Did not start: ModuleNotFoundError: no module named build123d. Could not make torno's Python environment: No route to host",
      action: { id: MAKE }
    })
  })

  it('counts a uv that does not say its version as there', async () => {
    expect((await checkReady(deps({ uv: { found: true } })))[0]).toEqual({ id: 'uv', label: 'uv', ok: true })
  })
})
