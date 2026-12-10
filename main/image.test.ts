// The image torno's engine may run in (`engine/Containerfile`), as MOLDA's guide asks of it: a base pinned by its digest,
// the engine's environment at /opt/venv made from the lock with uv at the version MOLDA pins, the lock's hash as a
// label, no entrypoint, none of the engine's code, no fonts of its own, and the licences with where each program's
// source is.

import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

const at = (path: string): URL => new URL(path, import.meta.url)
const text = (path: string): string => readFileSync(at(path), 'utf8')
const FILE = text('../engine/Containerfile')
const SOURCES = text('../engine/image/SOURCES')

/** The Containerfile's instructions, a line each: continuations joined, comments and blank lines left out. */
const instructions = FILE.replace(/\\\n/g, ' ')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))
const named = (word: string): string[] => instructions.filter((line) => line.split(/\s+/)[0]!.toUpperCase() === word)

const UV_JSON = '../../../scripts/uv.json'

describe('engine/Containerfile', () => {
  test("starts from Ubuntu's image by its digest, and every other stage from one before it", () => {
    const froms = named('FROM')
    expect(froms[0]).toMatch(/^FROM ubuntu:24\.04@sha256:[0-9a-f]{64} AS base$/)
    const stages = new Set<string>()
    for (const from of froms) {
      const [, image, stage] = /^FROM (\S+)(?: AS (\S+))?$/.exec(from) ?? []
      expect(image, from).toBeDefined()
      if (!stages.has(image!)) expect(image).toMatch(/@sha256:[0-9a-f]{64}$/)
      if (stage) stages.add(stage)
    }
  })

  test('has no entrypoint and no user: MOLDA names the engine at each run, as the person', () => {
    expect(named('ENTRYPOINT')).toEqual([])
    expect(named('USER')).toEqual([])
  })

  test("copies the lock and the project's file, never the engine's code", () => {
    const copied = [...named('COPY'), ...named('ADD')].join('\n')
    expect(copied).not.toMatch(/engine\/src|engine\/tests|\bmain\/|\bui\/|\bskill\//)
    expect(copied).toContain('engine/pyproject.toml engine/uv.lock')
    expect(FILE).not.toMatch(/^\s*COPY \.\s/m)
  })

  test('makes /opt/venv from the lock alone, frozen, with no project installed, as MOLDA syncs it natively', () => {
    const sync = instructions.find((line) => line.includes(' sync '))!
    expect(sync).toMatch(/uv sync --frozen --no-install-project(\s|$)/)
    expect(sync).toContain('UV_PROJECT_ENVIRONMENT=/opt/venv')
    expect(sync).toContain('UV_PYTHON_DOWNLOADS=never')
  })

  test('takes uv by its checksum, at the version MOLDA pins where MOLDA is at hand', () => {
    const version = /^ARG UV_VERSION=(\d+\.\d+\.\d+)$/m.exec(FILE)?.[1]
    const add = named('ADD').find((line) => line.includes('astral-sh/uv'))!
    const [, sha, url] = /^ADD --checksum=sha256:([0-9a-f]{64}) (\S+) /.exec(add) ?? []
    expect(version).toBeDefined()
    expect(url).toBe('https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-unknown-linux-musl.tar.gz')
    // Inside MOLDA's tree the pin is at hand: the image's uv is the one a package of MOLDA carries.
    if (!existsSync(at(UV_JSON))) return
    type File = { url: string; sha256: string }
    const pin = JSON.parse(text(UV_JSON)) as { version: string; platforms?: Record<string, File> } & Partial<File>
    const linux = (pin.platforms?.['linux-x64'] ?? pin) as File
    expect(version).toBe(pin.version)
    expect(url!.replace('${UV_VERSION}', version!)).toBe(linux.url)
    expect(sha).toBe(linux.sha256)
  })

  test("labels the image with the lock's hash, and refuses to build with a hash that is not the lock's", () => {
    expect(named('LABEL').join('\n')).toMatch(/\bme\.luisg\.molda\.lock="?\$\{LOCK_SHA256\}"?/)
    expect(FILE).toMatch(/echo "\$\{LOCK_SHA256\}  \/opt\/engine\/uv\.lock" \| sha256sum -c/)
  })

  test('works as any user: what it holds is readable by all', () => {
    expect(FILE).toMatch(/chmod -R a\+rX \/opt\/venv \/licenses \/etc\/fonts/)
  })

  // A model's fonts are this computer's, mounted at their own paths (`main/fonts.ts`): the image brings none, so that
  // none of its own is found in their place.
  test('installs no font, and gives fontconfig the folders of this computer that torno mounts', () => {
    const installed = instructions.filter((line) => line.includes('apt-get install')).join(' ')
    expect(installed).not.toMatch(/\bfonts?-|fontconfig/)
    expect(FILE).toContain('COPY engine/image/fonts.conf /etc/fonts/fonts.conf')
    const dirs = [...text('../engine/image/fonts.conf').matchAll(/<dir>([^<]+)<\/dir>/g)].map((found) => found[1])
    expect(dirs).toEqual(['/usr/share/fonts', '/usr/local/share/fonts'])
  })

  test('carries the licences and says where the source of each copyleft program is', () => {
    expect(FILE).toContain('engine/image/SOURCES engine/image/OCCT_LGPL_EXCEPTION.txt /licenses/')
    for (const licence of ['LGPL-2.1', 'GPL-2', 'GPL-3', 'MPL-2.0']) expect(FILE).toContain(`/usr/share/common-licenses/${licence} `)
    const digest = /@(sha256:[0-9a-f]{64})/.exec(named('FROM')[0]!)![1]!
    expect(SOURCES).toContain(digest)
    const ocp = /name = "cadquery-ocp-novtk"\nversion = "(\d+)\.(\d+)\.(\d+)\.(\d+)\.\d+"/.exec(text('../engine/uv.lock'))!
    expect(SOURCES).toContain(`Open CASCADE Technology ${ocp[1]}.${ocp[2]}.${ocp[3]}`)
    expect(SOURCES).toContain(`tag V${ocp[1]}_${ocp[2]}_${ocp[3]}`)
    expect(SOURCES).toMatch(/apt-get source/)
  })

  test('is for amd64 alone, and says why', () => {
    expect(FILE).toMatch(/dpkg --print-architecture/)
    expect(FILE).toMatch(/lib3mf has no wheel for it/)
  })
})
