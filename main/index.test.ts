import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { type KindDef, parseManifest, type MainHost, type ReadinessCheck, type SessionPart } from '@molda/sdk'
import { afterEach, expect, test, vi } from 'vitest'
import manifest from '../toolkit.json'
import { registerChecks } from './checks'
import { registerDimensions } from './dimensions'
import { Engines } from './engines'
import { registerExports } from './exports'
import { activate, deactivate } from './index'
import { registerLibrary } from './library'
import { registerMaking } from './making'
import { registerParams } from './params'
import { registerScans } from './scans/index'
import { registerShelf } from './shelf'
import { type RawSpec, testEngine } from './testEngine'
import { registerView } from './view'
import { registerWorkspace } from './workspace/index'

vi.mock('./checks', { spy: true })
vi.mock('./dimensions', { spy: true })
vi.mock('./exports', { spy: true })
vi.mock('./library', { spy: true })
vi.mock('./making', { spy: true })
vi.mock('./params', { spy: true })
vi.mock('./scans/index', { spy: true })
vi.mock('./shelf', { spy: true })
vi.mock('./view', { spy: true })
vi.mock('./workspace/index', { spy: true })

// By its real path: a Mac's temporary folder is behind a link, and a font folder reached through one is left out.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'molda-torno-main-')))
afterEach(async () => {
  await deactivate()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

/** A MainHost that only writes down what is asked of it. */
function recording() {
  const checks: Array<() => Promise<ReadinessCheck[]>> = []
  const optional: string[] = []
  const actions = new Map<string, Parameters<MainHost['readiness']['onAction']>[1]>()
  const kinds: KindDef[] = []
  const tools: string[] = []
  /** The fields each tool takes, by name. */
  const fields = new Map<string, string[]>()
  /** What torno answers its own window with. */
  const handled: string[] = []
  const parts: SessionPart[] = []
  const environment = join(root, 'envs', 'torno')
  /** What the host says of the environment and of uv, and what its sync does. */
  const state = {
    made: false,
    uv: { found: true, version: '0.9.1' },
    sync: (async () => {}) as (say: (line: string) => void, signal: AbortSignal) => Promise<void>
  }
  /** Every environment torno asked the host to make. */
  const synced: Array<{ project: string }> = []
  /** Every engine torno asked the host to start. */
  const started: RawSpec[] = []
  /** What torno published for other toolkits. */
  const provided: object[] = []
  const unused = (): never => {
    throw new Error('not used yet')
  }
  /** The exports, the shelf kinds and the libraries torno registered, by their ids and names. */
  const registered = { exports: [] as string[], shelf: [] as string[], library: [] as string[] }
  const host: MainHost = {
    toolkit: { id: 'torno', dir: '/toolkits/torno', version: manifest.version },
    items: { registerKind: (kind) => void kinds.push(kind), get: unused, list: unused, place: unused, frame: unused },
    scene: { changed: unused, look: unused, show: unused },
    exports: { register: (def) => void registered.exports.push(def.id) },
    shelf: { registerKind: (def) => void registered.shelf.push(def.kind) },
    library: { register: (def) => void registered.library.push(def.id) },
    folders: { recognize: () => {} },
    ui: { handle: (op) => void handled.push(op), send: unused },
    views: { captureOptions: unused },
    readiness: { register: (check, opts) => void (checks.push(check), optional.push(...(opts?.optional ?? []))), onAction: (id, run) => void actions.set(id, run) },
    builds: { latest: unused, request: unused, state: unused, current: unused, out: unused, hold: unused },
    jobs: { run: unused, state: unused },
    provide: (api) => void provided.push(api),
    use: unused,
    tools: { register: (tool) => void (tools.push(tool.name), fields.set(tool.name, Object.keys(tool.input))) },
    brief: { registerCheck: () => {}, list: unused, checkAgain: unused },
    session: { contribute: (part) => void parts.push(part) },
    storage: { dir: unused },
    cache: { dir: unused },
    engine: {
      start: (spec: RawSpec) => (started.push(spec), testEngine.start(spec)),
      python: ({ project, module, sync }) => {
        if (sync === false && !state.made) throw new Error("torno's Python environment is not made: press Make it now in the Toolkits room.")
        const command = ['uv', 'run', ...(sync === false ? ['--no-sync'] : []), '--project', `/toolkits/torno/${project}`, 'python', '-m', module]
        return { command, env: { UV_PROJECT_ENVIRONMENT: environment } }
      },
      environment: async () => ({ made: state.made, current: state.made, dir: environment }),
      sync: (spec, say, signal) => (synced.push(spec), state.sync(say, signal)),
      uv: async () => state.uv
    },
    log: () => {}
  }
  return { host, checks, optional, actions, kinds, tools, fields, handled, parts, provided, registered, environment, state, started, synced }
}

test('activate registers the exports STEP, STL and 3MF, the shelf kind part and the library of standard parts', () => {
  const seen = recording()
  activate(seen.host)
  expect(seen.registered).toEqual({ exports: ['step', 'stl', 'plate-3mf'], shelf: ['part'], library: ['warehouse'] })
  // As the contract has an export's id (`ExportDef.id`): the app fails a toolkit that registers another.
  for (const id of seen.registered.exports) expect(id).toMatch(/^[a-z][a-z0-9-]*$/)
})

/** Puts a `uv` of this script alone on the PATH. */
function uvOnPath(body: string): void {
  const bin = join(root, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'uv'), `#!/bin/sh\n${body}\n`)
  chmodSync(join(bin, 'uv'), 0o755)
  vi.stubEnv('PATH', `${bin}${delimiter}/usr/bin${delimiter}/bin`)
}

test('the manifest is one the contract takes: a UI module, a part and a scan, and the panels of each', () => {
  const items = [{ kind: 'part', name: 'Part' }, { kind: 'scan', name: 'Mesh' }]
  const parsed = parseManifest(manifest)
  expect(parsed).toMatchObject({ ok: true, manifest: { id: 'torno', name: 'torno', sdk: '^1.2.0', items, main: 'dist/main.js', ui: 'dist/ui.js', skill: 'skill', container: { image: 'ghcr.io/luisg0nc/torno-engine' } } })
  // A key of `container` the host does not know would be left out with a warning.
  expect((parsed as { warnings?: string[] }).warnings ?? []).toEqual([])
  expect(manifest.panels.map(({ id, kind }) => `${kind}/${id}`)).toEqual(['part/params', 'part/checks', 'scan/scan'])
})

// lib3mf has no wheel for Linux on arm64, so there is no image for it. The engine reaches no network, and a fork needs
// no more shared memory than a container has. The digest is written by a release, from what the image workflow printed.
test('the manifest offers the engine image for amd64 alone, by digest, with no network and no more shared memory', () => {
  const container = (manifest as { container?: Record<string, unknown> }).container
  expect(container).toStrictEqual({
    image: 'ghcr.io/luisg0nc/torno-engine',
    digests: { 'linux/amd64': expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
    megabytes: expect.any(Number)
  })
  expect(container!.megabytes).toBeGreaterThan(100)
})

test('activate registers each area once, all with one context, and contributes one part to the session', async () => {
  const seen = recording()
  await activate(seen.host)
  const areas = [registerMaking, registerParams, registerChecks, registerDimensions, registerView, registerScans, registerExports, registerShelf, registerLibrary, registerWorkspace]
  for (const area of areas) expect(area).toHaveBeenCalledTimes(1)
  const [ctx] = vi.mocked(registerMaking).mock.calls[0]
  expect(ctx).toMatchObject({ host: seen.host, engines: expect.any(Engines), lines: expect.any(Array) })
  for (const area of areas) expect(vi.mocked(area).mock.calls[0][0]).toBe(ctx)
  expect(seen.parts).toHaveLength(1)
  // What an area adds is what the session is told.
  ctx.lines.push(async () => ['box: a line'])
  expect(await seen.parts[0].promptContext!({ id: 'p1', dir: root, name: 'lamp' }, '')).toBe('box: a line')
})

test("activate publishes torno's api, once and before it returns", () => {
  const seen = recording()
  activate(seen.host)
  expect(seen.provided).toHaveLength(1)
  expect(seen.provided[0]).toMatchObject({ api: 1, latest: expect.any(Function), making: expect.any(Function), step: expect.any(Function), face: expect.any(Function), carry: expect.any(Function) })
})

test("activate registers torno's tools, and what the Parameters panel asks", async () => {
  const seen = recording()
  await activate(seen.host)
  expect(seen.tools).toEqual(['measure', 'faces', 'try_params','check', 'try_fillet', 'dimension_show', 'view', 'section', 'scans', 'scan_clash', 'scan_deviation'])
  expect(seen.handled.filter((op) => op.startsWith('params.'))).toEqual(['params.list', 'params.set', 'params.reset', 'params.drives'])
})

// One way to name an item: every tool that acts on one item takes `item`, and the part names are of it. A tool added
// without one has to be named here, on purpose.
const ITEMLESS: Record<string, string> = {
  scans: 'it lists every mesh of the project and acts on no one item'
}

test('every torno tool that acts on one item takes item, so a new tool cannot miss it', async () => {
  const seen = recording()
  await activate(seen.host)
  expect(Object.keys(ITEMLESS).every((name) => seen.tools.includes(name))).toBe(true)
  for (const name of seen.tools) {
    if (Object.hasOwn(ITEMLESS, name)) expect(seen.fields.get(name), name).not.toContain('item')
    else expect(seen.fields.get(name), name).toContain('item')
  }
})

test('activate registers one readiness check and what makes the environment, and runs nothing', async () => {
  const seen = recording()
  await activate(seen.host)
  expect(seen.checks).toHaveLength(1)
  expect(seen.optional).toEqual(['environment-current'])
  expect([...seen.actions.keys()]).toEqual(['make'])
  expect([seen.synced, seen.started]).toEqual([[], []])
})

/** A sync that ends only when its signal aborts, as the host's does. */
const untilAborted = (say: (line: string) => void, signal: AbortSignal): Promise<void> =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('making the environment was cancelled')), { once: true })
    say('started')
  })

test("the action has the host sync the engine's project, says what uv says, and after a failure the check says why", async () => {
  const seen = recording()
  seen.state.sync = async (say) => {
    say('No route to host')
    throw new Error('No route to host')
  }
  await activate(seen.host)
  const lines: string[] = []
  await expect(seen.actions.get('make')!((line) => lines.push(line), new AbortController().signal)).rejects.toThrow('No route to host')
  expect(seen.synced).toEqual([{ project: 'engine' }])
  expect(lines).toEqual(['No route to host'])
  const checks = await seen.checks[0]()
  expect(checks[1].fix).toBe("Could not make torno's Python environment: No route to host")
})

test('an action the person cancels leaves no failure to tell of', async () => {
  const seen = recording()
  seen.state.sync = untilAborted
  await activate(seen.host)
  const stop = new AbortController()
  const done = seen.actions.get('make')!(() => stop.abort(), stop.signal)
  await expect(done).rejects.toThrow('cancelled')
  expect((await seen.checks[0]())[1].fix).toContain('Not made yet')
})

test('deactivate ends a run of the action', async () => {
  const seen = recording()
  seen.state.sync = untilAborted
  await activate(seen.host)
  let started!: () => void
  const said = new Promise<void>((done) => (started = done))
  const done = seen.actions.get('make')!(() => started(), new AbortController().signal)
  const refused = expect(done).rejects.toThrow('cancelled')
  await said
  await deactivate()
  await refused
})

test('activate registers the kind part, which builds, and the kind scan', async () => {
  const seen = recording()
  await activate(seen.host)
  expect(seen.kinds.map((kind) => kind.kind)).toEqual(['part', 'scan'])
  expect(seen.kinds[0]).toMatchObject({ kind: 'part', name: 'Part', sources: ['**/*.py', '**/*.{s,S}{t,T}{e,E}{p,P}', '**/*.{s,S}{t,T}{p,P}', 'making.json'] })
  expect(seen.kinds[0].build).toBeTypeOf('function')
})

const STAND_IN = join(__dirname, '../test/fake-kernel.mjs')

/** The recording host, with the toolkit's folder the real one: the engine is started in its `engine/`. */
function realFolder() {
  const seen = recording()
  return { ...seen, host: { ...seen.host, toolkit: { ...seen.host.toolkit, dir: join(__dirname, '..') } } }
}

test('under test, MOLDA_TORNO_KERNEL names a stand-in for the engine, and torno is ready with it', async () => {
  // No uv at all: the stand-in needs neither it nor an environment.
  vi.stubEnv('PATH', join(root, 'nothing'))
  vi.stubEnv('MOLDA_TEST', '1')
  vi.stubEnv('MOLDA_TORNO_KERNEL', STAND_IN)
  const seen = realFolder()
  await activate(seen.host)
  expect(await seen.checks[0]()).toEqual([
    { id: 'environment-current', label: 'Python environment is up to date', ok: true },
    { id: 'engine', label: 'Engine', ok: true, found: 'build123d 0.13.0, Python 3.12.0 (a stand-in)' }
  ])
  expect(seen.started).toMatchObject([{ command: [process.execPath, STAND_IN], env: { ELECTRON_RUN_AS_NODE: '1' } }])
})

test("the engine is the host's, run by uv with nothing synced, once the host says the environment is made", async () => {
  // A uv whose `run` is the stand-in.
  uvOnPath(`exec '${process.execPath}' '${STAND_IN}'`)
  const seen = realFolder()
  await activate(seen.host)
  expect((await seen.checks[0]()).map((check) => check.ok)).toEqual([true, false, false, false])
  expect(seen.started).toEqual([])
  seen.state.made = true
  expect((await seen.checks[0]()).map((check) => check.ok)).toEqual([true, true, true, true])
  expect(seen.started).toMatchObject([
    { command: ['uv', 'run', '--no-sync', '--project', '/toolkits/torno/engine', 'python', '-m', 'torno_kernel'], cwd: join(__dirname, '..', 'engine') }
  ])
})

test('a stand-in that does not start is not ready', async () => {
  vi.stubEnv('MOLDA_TEST', '1')
  vi.stubEnv('MOLDA_TORNO_KERNEL', join(root, 'no-such-file.mjs'))
  const seen = realFolder()
  await activate(seen.host)
  expect((await seen.checks[0]())[1]).toEqual({ id: 'engine', label: 'Engine', ok: false, fix: expect.stringContaining('Did not start') })
})

test('outside a test, MOLDA_TORNO_KERNEL is not heard', async () => {
  vi.stubEnv('MOLDA_TEST', '')
  vi.stubEnv('MOLDA_TORNO_KERNEL', STAND_IN)
  const seen = realFolder()
  await activate(seen.host)
  expect((await seen.checks[0]()).map((check) => [check.id, check.ok])).toEqual([['uv', true], ['environment', false], ['environment-current', false], ['engine', false]])
})

/** The recording host, with its engines where the person chose a container and Docker answering. */
function inContainer(seen: ReturnType<typeof recording>, megabytes = 420) {
  Object.assign(seen.host.engine, {
    where: () => 'container',
    runtime: async () => ({ found: true, kind: 'docker', version: '29.8.1', usable: true }),
    environment: async () => ({
      made: false,
      current: false,
      dir: '/opt/venv',
      problem: 'The image is not here yet: press Get the image.',
      image: { ref: `ghcr.io/luisg0nc/torno-engine@sha256:${'0'.repeat(64)}`, megabytes }
    }),
    // In a container the host's python answers the image's interpreter and throws for nothing.
    python: ({ module }: { module: string }) => ({ command: ['/opt/venv/bin/python', '-m', module], env: { PYTHONPATH: '/toolkits/torno/engine/src' } })
  })
  return seen
}

test('in a container, Docker and the image are asked about in place of uv, and the same action gets the image', async () => {
  const seen = inContainer(recording())
  const uv = vi.spyOn(seen.host.engine, 'uv')
  await activate(seen.host)
  const checks = await seen.checks[0]()
  expect(checks.map((one) => one.id)).toEqual(['container', 'image', 'environment-current', 'engine'])
  expect(checks[1]).toMatchObject({ ok: false, setup: true, action: { id: 'make', label: 'Get the image, about 420 MB' } })
  expect(checks[3]).toMatchObject({ ok: false, waitsFor: 'image' })
  expect(uv).not.toHaveBeenCalled()
  expect(seen.started).toEqual([])
  await seen.actions.get('make')!(() => {}, new AbortController().signal)
  expect(seen.synced).toEqual([{ project: 'engine' }])
})

test("in a container, the engine is handed this computer's font folders to read, and the person's own by name; natively neither", async () => {
  const home = join(root, 'home')
  const own = join(home, '.local', 'share', 'fonts')
  mkdirSync(own, { recursive: true })
  vi.stubEnv('HOME', home)
  vi.stubEnv('XDG_DATA_HOME', '')
  // A python that is the stand-in, as the image's would be.
  const seen = inContainer(realFolder())
  Object.assign(seen.host.engine, {
    environment: async () => ({ made: true, current: true, dir: '/opt/venv', image: { ref: 'r', megabytes: 420, bytes: 1 } }),
    python: () => ({ command: [process.execPath, STAND_IN], env: { ELECTRON_RUN_AS_NODE: '1' } })
  })
  await activate(seen.host)
  expect((await seen.checks[0]()).find((one) => one.id === 'engine')).toMatchObject({ ok: true })
  const [spec] = seen.started
  expect(spec!.reads).toContain(own)
  expect(spec!.env).toMatchObject({ TORNO_FONT_FOLDERS: own })

  const native = realFolder()
  uvOnPath(`exec '${process.execPath}' '${STAND_IN}'`)
  native.state.made = true
  await activate(native.host)
  await native.checks[0]()
  expect(native.started[0]).not.toHaveProperty('reads')
  expect(native.started[0]!.env).not.toHaveProperty('TORNO_FONT_FOLDERS')
})
