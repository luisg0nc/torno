import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ItemInfo, MainHost, ShelfEntry, ShelfKindDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TornoCtx } from './context'
import { registerShelf } from './shelf'

let dir: string
let kinds: ShelfKindDef[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'molda-torno-shelf-'))
  kinds = []
  registerShelf({ host: { shelf: { registerKind: (def: ShelfKindDef) => void kinds.push(def) } } as unknown as MainHost } as TornoCtx)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const PART = `"""M3 heat-set insert
Brass, knurled.
For a 4.0 mm hole.
"""

from dataclasses import dataclass

from build123d import Cylinder


@dataclass
class Params:
    length: float = 5.7  # mm | datasheet


def body(p: Params):
    return Cylinder(2.1, p.length)


def cutout(p):
    return Cylinder(2.0, p.length)
`

function file(name: string, text = 'x'): void {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
}

const read = () => kinds[0].read(dir, { signal: new AbortController().signal })
const problemsOf = async (source: string) => {
  file('part.py', source)
  return (await read())!.problems
}

describe("torno's kind of shelf entry", () => {
  it('is `part`, which goes into parts, in a folder named by the id', () => {
    expect(kinds).toHaveLength(1)
    expect(kinds[0]).toMatchObject({ kind: 'part', name: 'Part', into: ['part'] })
    expect(kinds[0].place({ id: 'm3_insert' } as ShelfEntry, {} as ItemInfo)).toBe('shelf/m3_insert')
  })

  it("reads a part's folder: the docstring's first line is its name and the rest what it is", async () => {
    file('part.py', PART)
    file('datasheet.pdf')
    file('photo.JPG')
    file('vendor.step')
    expect(await read()).toEqual({ name: 'M3 heat-set insert', line: 'Brass, knurled. For a 4.0 mm hole.', problems: [] })
  })

  it('says what a part with no body lacks', async () => {
    expect(await problemsOf(PART.replace('def body(', 'def shape('))).toEqual(['part.py has no body(p): the part as bought.'])
  })

  it('says what else is missing', async () => {
    expect(await problemsOf('x = 1\n')).toEqual([
      "part.py has no docstring: its first line is the part's name.",
      'part.py has no Params.',
      'part.py has no body(p): the part as bought.'
    ])
  })

  it('names a part with no docstring or a one-line one by what there is', async () => {
    file('part.py', 'class Params:\n    pass\ndef body(p):\n    pass\n')
    expect(await read()).toMatchObject({ name: 'part', line: 'A part with no name.' })
    file('part.py', "# a comment first\n'''A switch'''\nclass Params:\n    pass\ndef body(p):\n    pass\n")
    expect(await read()).toEqual({ name: 'A switch', line: 'A switch', problems: [] })
  })

  it('takes no name from a comment or from inside a string, and none from a function that is not at the top', async () => {
    const hidden = '"""A part\n\nclass Params:\ndef body(p):\n"""\n# def body(p):\nTEXT = """\ndef body(p):\n"""\nclass Other:\n    def body(self, p):\n        pass\n    class Params:\n        pass\n'
    expect(await problemsOf(hidden)).toEqual(['part.py has no Params.', 'part.py has no body(p): the part as bought.'])
  })

  it('wants a body that takes p', async () => {
    expect(await problemsOf(PART.replace('def body(p: Params):', 'def body():'))).toEqual(['part.py has no body(p): the part as bought.'])
  })

  it('takes at most 8 other files, of PDF, pictures and STEP', async () => {
    file('part.py', PART)
    for (let i = 0; i < 8; i++) file(`${i}.pdf`)
    expect((await read())!.problems).toEqual([])
    file('notes.txt')
    file('more/drawing.stp')
    expect((await read())!.problems).toEqual(['10 files are beside part.py: a part keeps at most 8.', 'notes.txt is not a PDF, a picture or a STEP file.'])
  })

  it('does not count what is hidden or Python leaves behind', async () => {
    file('part.py', PART)
    file('.shelf.json')
    file('__pycache__/part.cpython-313.pyc')
    expect((await read())!.problems).toEqual([])
  })

  it('is none of its kind for a folder with no part.py, or one that is a link or too large to be a part', async () => {
    expect(await read()).toBeNull()
    file('other.py', PART)
    expect(await read()).toBeNull()
    symlinkSync(join(dir, 'other.py'), join(dir, 'part.py'))
    expect(await read()).toBeNull()
    rmSync(join(dir, 'part.py'))
    file('part.py', `${PART}#${'x'.repeat(300_000)}\n`)
    expect(await read()).toBeNull()
  })

  it('stops when its signal aborts', async () => {
    file('part.py', PART)
    const stop = new AbortController()
    stop.abort()
    await expect(kinds[0].read(dir, { signal: stop.signal })).rejects.toThrow()
  })
})
