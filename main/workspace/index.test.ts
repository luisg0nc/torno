import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MainHost } from '@molda/sdk'
import { afterEach, expect, test } from 'vitest'
import { registerWorkspace } from './index'

const FIXTURE = join(__dirname, '../../test/fixtures/workspace')
const signal = new AbortController().signal
const root = mkdtempSync(join(tmpdir(), 'molda-torno-workspace-'))
afterEach(() => rmSync(root, { recursive: true, force: true }))

type Recognize = Parameters<MainHost['folders']['recognize']>[0]

function recognizer(): Recognize {
  let held: Recognize | undefined
  const host = { folders: { recognize: (fn: Recognize) => void (held = fn) } } as unknown as MainHost
  registerWorkspace({ host, engines: undefined as never, lines: [] })
  return held!
}

test('offers the parts of a torno workspace, each as a part item', async () => {
  cpSync(FIXTURE, root, { recursive: true })
  const offer = await recognizer()(root, { signal })
  expect(offer).toMatchObject({ says: 'A torno workspace of 1 part', items: [{ id: 'bracket', kind: 'part' }] })
  expect(offer?.skipped.map((one) => one.folder)).toEqual(['My_Thing', 'two'])
  expect(typeof offer?.adopt).toBe('function')
})

test('counts them', async () => {
  cpSync(FIXTURE, root, { recursive: true })
  cpSync(join(FIXTURE, 'My_Thing/thing.py'), join(root, 'two/two.py'))
  expect((await recognizer()(root, { signal }))?.says).toBe('A torno workspace of 2 parts')
})

test('a folder with no pyproject.toml is no offer', async () => {
  cpSync(join(FIXTURE, 'bracket'), join(root, 'bracket'), { recursive: true })
  expect(await recognizer()(root, { signal })).toBeNull()
})
