import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { lookAt } from './find'

const FIXTURE = join(__dirname, '../../test/fixtures/workspace')
const NOT_A_NAME = 'is not a name an item can have: small letters, digits and hyphens, a letter first'

let root: string
let dir: string
const signal = new AbortController().signal

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-torno-find-'))
  dir = join(root, 'ws')
  mkdirSync(dir)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const files = (...paths: string[]): void => {
  for (const path of paths) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), '')
  }
}

describe('Review Focus 2: what of a workspace is taken', () => {
  test("the fixture's: bracket is taken, and what does not fit is left with why", async () => {
    cpSync(FIXTURE, dir, { recursive: true })
    expect(await lookAt(dir, signal)).toEqual({
      parts: ['bracket'],
      skipped: [
        { folder: 'My_Thing', why: `My_Thing ${NOT_A_NAME}` },
        { folder: 'two', why: 'two has a.py and b.py, and none is two.py' }
      ]
    })
  })

  test('a folder with no pyproject.toml is none', async () => {
    files('box/box.py')
    expect(await lookAt(dir, signal)).toBeNull()
  })

  test('one whose pyproject.toml is a folder is none', async () => {
    files('pyproject.toml/x', 'box/box.py')
    expect(await lookAt(dir, signal)).toBeNull()
  })

  test('one with no object folder is none, and so is one with none that can be taken', async () => {
    files('pyproject.toml', 'main.py', 'docs/a.md')
    expect(await lookAt(dir, signal)).toBeNull()
    files('My_Thing/thing.py')
    expect(await lookAt(dir, signal)).toBeNull()
  })

  test('dot, underscore, common, tests and out are no objects, nor is a folder with no Python at its top', async () => {
    files('pyproject.toml', 'box/box.py', '.venv/venv.py', '_old/old.py', 'common/common.py', 'tests/tests.py', 'out/out.py', 'src/pkg/pkg.py', 'photos/a.png', 'pkg/__init__.py')
    expect(await lookAt(dir, signal)).toEqual({ parts: ['box'], skipped: [] })
  })

  test('the file named after the folder is the model, whatever else is there; tests are no models', async () => {
    files('pyproject.toml', 'box/box.py', 'box/helpers.py', 'lid/lid.py', 'lid/test_lid.py', 'lid/conftest.py', 'lid/lid_test.py')
    expect(await lookAt(dir, signal)).toEqual({ parts: ['box', 'lid'], skipped: [] })
  })

  test('why each other folder is left', async () => {
    files(
      'pyproject.toml', 'ok/ok.py', '2-gears/2-gears.py', 'helmet-stand/helmet_stand.py', 'many/c.py', 'many/a.py', 'many/b.py', 'only/test_only.py', 'shelf/shelf.py', `${'a'.repeat(41)}/x.py`
    )
    const found = await lookAt(dir, signal)
    expect(found?.parts).toEqual(['ok'])
    expect(found?.skipped).toEqual([
      { folder: '2-gears', why: `2-gears ${NOT_A_NAME}` },
      { folder: 'a'.repeat(41), why: `${'a'.repeat(41)} ${NOT_A_NAME}, 40 at most` },
      { folder: 'helmet-stand', why: 'its model file is helmet_stand.py, and a part here is built from helmet-stand.py: torno does not rename your file' },
      { folder: 'many', why: 'many has a.py, b.py and c.py, and none is many.py' },
      { folder: 'only', why: 'it has no model file, only tests' },
      { folder: 'shelf', why: '"shelf" is a name MOLDA keeps, so no item can have it' }
    ])
  })

  test('a folder that is a link is left, since an item has a folder of its own', async () => {
    files('pyproject.toml', 'box/box.py')
    mkdirSync(join(root, 'elsewhere'))
    writeFileSync(join(root, 'elsewhere', 'far.py'), '')
    symlinkSync(join(root, 'elsewhere'), join(dir, 'far'))
    expect(await lookAt(dir, signal)).toEqual({ parts: ['box'], skipped: [{ folder: 'far', why: 'it is a link, and a part has a folder of its own' }] })
  })

  test('a model that is a link is left: the app builds no link that leads out', async () => {
    files('pyproject.toml', 'box/box.py')
    mkdirSync(join(dir, 'far'))
    writeFileSync(join(root, 'far.py'), '')
    symlinkSync(join(root, 'far.py'), join(dir, 'far', 'far.py'))
    expect((await lookAt(dir, signal))?.parts).toEqual(['box'])
  })

  test('an aborted look rejects', async () => {
    files('pyproject.toml', 'box/box.py')
    await expect(lookAt(dir, AbortSignal.abort())).rejects.toThrow()
  })
})
