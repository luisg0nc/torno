import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LibraryDef, MainHost, ShelfKindDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TornoCtx } from './context'
import { registerLibrary } from './library'
import { LibraryEngine, LibraryError } from './libraryEngine'
import { registerShelf } from './shelf'
import { type RawSpec, testEngine } from './testEngine'

const FAKE = join(__dirname, '../test/fake-kernel.mjs')
const GLB = join(__dirname, '../test/placeholder.glb')

let root: string
let engine: LibraryEngine
let starts: RawSpec[]
let library: LibraryDef
let shelfKind: ShelfKindDef

const idle = (): AbortSignal => new AbortController().signal

function makeEngine(idleMs?: number, command: string[] = [process.execPath, FAKE, 'library']): LibraryEngine {
  return new LibraryEngine({
    engine: { start: (spec: RawSpec) => (starts.push(spec), testEngine.start({ ...spec, env: { ...spec.env, ELECTRON_RUN_AS_NODE: '1' } })) },
    spec: () => ({ command }),
    cwd: root,
    ...(idleMs === undefined ? {} : { idleMs })
  })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-torno-library-'))
  starts = []
  engine = makeEngine()
  const ctx = {
    host: {
      library: { register: (def: LibraryDef) => void (library = def) },
      shelf: { registerKind: (def: ShelfKindDef) => void (shelfKind = def) }
    } as unknown as MainHost,
    library: engine
  } as TornoCtx
  registerLibrary(ctx)
  registerShelf(ctx)
})
afterEach(async () => {
  await engine.dispose()
  rmSync(root, { recursive: true, force: true })
})

const out = (): string => {
  const dir = mkdtempSync(join(root, 'out-'))
  return dir
}

describe("torno's library of standard parts", () => {
  it('is one library, `warehouse`, which has the readiness of the toolkit and none of its own', () => {
    expect(library).toMatchObject({ id: 'warehouse', name: 'Standard parts' })
    expect(library.needs).toBeUndefined()
  })

  it('finds the socket head family for "M5 screw", as one line under a heading', async () => {
    const { entries, more } = await library.search('M5 screw', { limit: 50, signal: idle() })
    expect(entries[0]).toMatchObject({ id: 'fastener/SocketHeadCapScrew', name: 'Socket head cap screw', group: 'Screws' })
    expect(more).toBe(0)
  })

  it('hands the limit on, and says how many it left out', async () => {
    const { entries, more } = await library.search('', { limit: 3, signal: idle() })
    expect(entries.map((one) => one.id)).toEqual(['fastener/SocketHeadCapScrew', 'fastener/HexNut', 'bearing/SingleRowDeepGrooveBallBearing'])
    expect(more).toBe(1)
  })

  it('finds nothing for a word nothing answers to', async () => {
    expect((await library.search('zebra', { limit: 50, signal: idle() })).entries).toEqual([])
  })

  it('describes a family with its parameters as text, and how to ask the toolkit for it', async () => {
    const said = await library.describe('fastener/SocketHeadCapScrew', idle())
    for (const words of ['- size, text', '- length, number, in millimetres', '- fastener_type, one of asme_b18.3, iso4762']) expect(said.words).toContain(words)
    expect(said.use).toContain('bd_warehouse')
  })

  it('says in words that an entry is not there, with no word of the process', async () => {
    await expect(library.describe('fastener/Nothing', idle())).rejects.toThrow("the library has no entry 'fastener/Nothing'")
  })

  it('makes a preview that is a glb inside the folder it was handed, and nothing else there', async () => {
    const folder = out()
    const preview = await library.preview!('fastener/SocketHeadCapScrew', folder, idle())
    expect(preview).toEqual({ glb: join(folder, 'preview.glb') })
    expect(readFileSync(join(folder, 'preview.glb')).equals(readFileSync(GLB))).toBe(true)
    expect(readdirSync(folder)).toEqual(['preview.glb'])
  })

  it('has no preview, so the logo stands in, for a family that cannot be made, and for one that is not there', async () => {
    expect(await library.preview!('pipe/Pipe', out(), idle())).toBeNull()
    expect(await library.preview!('fastener/Nothing', out(), idle())).toBeNull()
  })

  it('has none when the engine says it made a picture and wrote none', async () => {
    // The host is the one that finds there is no file; torno answers the one name the engine writes.
    const folder = out()
    expect(await library.preview!('bearing/Bearing', folder, idle())).toEqual({ glb: join(folder, 'preview.glb') })
    expect(existsSync(join(folder, 'preview.glb'))).toBe(false)
  })
})

describe("the shelf kind's preview of a part", () => {
  const part = (text = '"""M3 insert\nBrass.\n"""\n'): string => {
    const dir = mkdtempSync(join(root, 'part-'))
    writeFileSync(join(dir, 'part.py'), text)
    return dir
  }

  it('is a glb inside out, made of the folder, which it leaves as it was', async () => {
    const dir = part()
    const folder = out()
    expect(await shelfKind.preview!(dir, folder, idle())).toEqual({ glb: join(folder, 'preview.glb') })
    expect(existsSync(join(folder, 'preview.glb'))).toBe(true)
    expect(readdirSync(dir)).toEqual(['part.py'])
  })

  it('is none, so the logo stands in, for a part that does not make a shape', async () => {
    expect(await shelfKind.preview!(part('# stand-in: bad\n'), out(), idle())).toBeNull()
  })

  it('is none where there is no library process to ask', async () => {
    const kinds: ShelfKindDef[] = []
    registerShelf({ host: { shelf: { registerKind: (def: ShelfKindDef) => void kinds.push(def) } } as unknown as MainHost } as TornoCtx)
    expect(await kinds[0].preview!(part(), out(), idle())).toBeNull()
  })

  it('goes on being a kind of part that reads its folder as before', () => {
    expect(shelfKind).toMatchObject({ kind: 'part', into: ['part'] })
    expect(typeof shelfKind.read).toBe('function')
  })
})

describe("the library's process", () => {
  it('is started by the first request, once, and answers each after it', async () => {
    expect(engine.running).toBe(false)
    await library.search('screw', { limit: 5, signal: idle() })
    await library.search('nut', { limit: 5, signal: idle() })
    await library.describe('fastener/HexNut', idle())
    expect(starts).toHaveLength(1)
    expect(starts[0].env).toMatchObject({ PYTHONDONTWRITEBYTECODE: '1' })
    expect(engine.running).toBe(true)
  })

  it('hands the host the reads its spec names, which a container mounts', async () => {
    engine = new LibraryEngine({
      engine: { start: (spec: RawSpec) => (starts.push(spec), testEngine.start({ ...spec, env: { ...spec.env, ELECTRON_RUN_AS_NODE: '1' } })) },
      spec: () => ({ command: [process.execPath, FAKE, 'library'], reads: ['/usr/share/fonts'] }),
      cwd: root
    })
    await engine.call({ op: 'search', query: 'screw', limit: 5 }, idle())
    expect(starts[0]).toMatchObject({ reads: ['/usr/share/fonts'] })
  })

  it('answers requests made together one at a time, each its own', async () => {
    const all = await Promise.all(['screw', 'nut', 'pipe', 'bearing'].map((query) => library.search(query, { limit: 5, signal: idle() })))
    expect(all.map(({ entries }) => entries[0]?.id)).toEqual(['fastener/SocketHeadCapScrew', 'fastener/HexNut', 'pipe/Pipe', 'bearing/SingleRowDeepGrooveBallBearing'])
    expect(starts).toHaveLength(1)
  })

  it('is ended when nothing is asked for a while, and started again by the next request', async () => {
    engine = makeEngine(50)
    const again = (): Promise<unknown> => engine.call({ op: 'search', query: 'screw', limit: 5 }, idle())
    await again()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(engine.running).toBe(false)
    await again()
    expect(starts).toHaveLength(2)
  })

  it('is ended by a request that is given up on, and the next request is answered by another process', async () => {
    const stop = new AbortController()
    const stuck = engine.call({ op: 'search', query: 'hang', limit: 5 }, stop.signal)
    const result = expect(stuck).rejects.toMatchObject({ kind: 'aborted' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    stop.abort()
    await result
    expect(engine.running).toBe(false)
    expect((await library.search('screw', { limit: 5, signal: idle() })).entries).not.toHaveLength(0)
    expect(starts).toHaveLength(2)
  })

  it('does not ask for what was given up on before its turn', async () => {
    const stop = new AbortController()
    const first = engine.call({ op: 'search', query: 'screw', limit: 5 }, idle())
    const second = engine.call({ op: 'search', query: 'nut', limit: 5 }, stop.signal)
    stop.abort()
    await first
    await expect(second).rejects.toMatchObject({ kind: 'aborted' })
    expect(starts).toHaveLength(1)
  })

  it('gives a request that was ended while the process was starting no wait for it', async () => {
    const stop = new AbortController()
    const asked = engine.call({ op: 'search', query: 'screw', limit: 5 }, stop.signal)
    stop.abort()
    await expect(asked).rejects.toMatchObject({ kind: 'aborted' })
  })

  it('says why when the process stops while it is asked, and starts another for the next', async () => {
    await expect(engine.call({ op: 'search', query: 'die', limit: 5 }, idle())).rejects.toBeInstanceOf(LibraryError)
    expect((await library.search('screw', { limit: 5, signal: idle() })).entries).not.toHaveLength(0)
    expect(starts).toHaveLength(2)
  })

  it('says why when the process cannot be run at all', async () => {
    engine = new LibraryEngine({
      engine: testEngine,
      spec: () => {
        throw new Error('torno’s Python environment is not made yet')
      },
      cwd: root
    })
    await expect(engine.call({ op: 'search', query: 'a', limit: 5 }, idle())).rejects.toMatchObject({ kind: 'not_ready', message: 'torno’s Python environment is not made yet' })
  })

  it('says the last words of a process that did not start', async () => {
    engine = makeEngine(undefined, [process.execPath, '-e', 'console.error("ModuleNotFoundError: no module named bd_warehouse"); process.exit(1)'])
    await expect(engine.call({ op: 'search', query: 'a', limit: 5 }, idle())).rejects.toMatchObject({ kind: 'crash', message: 'ModuleNotFoundError: no module named bd_warehouse' })
  })

  it('refuses what is asked after it was disposed', async () => {
    await engine.dispose()
    await expect(engine.call({ op: 'search', query: 'a', limit: 5 }, idle())).rejects.toMatchObject({ kind: 'cancelled' })
  })
})
