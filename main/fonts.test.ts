import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FONT_FOLDERS_ENV, fontFolders, fontReads } from './fonts'

describe('fontFolders', () => {
  it("names the system's folders and the person's own, as fontconfig looks in them here", () => {
    expect(fontFolders({ home: '/home/ana' })).toEqual({
      system: ['/usr/share/fonts', '/usr/local/share/fonts'],
      own: ['/home/ana/.local/share/fonts', '/home/ana/.fonts']
    })
  })

  it("takes the data folder from XDG_DATA_HOME where it is set, and names a folder once", () => {
    expect(fontFolders({ home: '/home/ana', xdgDataHome: '/data/ana' }).own).toEqual(['/data/ana/fonts', '/home/ana/.local/share/fonts', '/home/ana/.fonts'])
    expect(fontFolders({ home: '/home/ana', xdgDataHome: '/home/ana/.local/share/' }).own).toEqual(['/home/ana/.local/share/fonts', '/home/ana/.fonts'])
    // fontconfig ignores a relative XDG_DATA_HOME, as the spec says to.
    expect(fontFolders({ home: '/home/ana', xdgDataHome: 'share' }).own).toEqual(['/home/ana/.local/share/fonts', '/home/ana/.fonts'])
  })
})

describe('fontReads', () => {
  // By its real path: a Mac's temporary folder is behind a link, and a folder reached through one is left out.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'torno-fonts-')))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const folder = (...parts: string[]): string => {
    const path = join(root, ...parts)
    mkdirSync(path, { recursive: true })
    return path
  }

  it('reads each folder that is there, and hands the engine the person’s own by name', () => {
    const system = folder('usr', 'share', 'fonts')
    const own = folder('home', '.local', 'share', 'fonts')
    const answer = fontReads({ system: [system, join(root, 'usr', 'local', 'fonts')], own: [own, join(root, 'home', '.fonts')] })
    expect(answer).toEqual({ reads: [system, own], env: { [FONT_FOLDERS_ENV]: own } })
  })

  it('hands nothing to register where the person has no folder of their own', () => {
    const system = folder('only', 'fonts')
    expect(fontReads({ system: [system], own: [join(root, 'only', 'none')] })).toEqual({ reads: [system], env: {} })
  })

  // MOLDA refuses a read with a link on the way, or a colon, and would start no engine at all: such a folder is left out.
  it('leaves out a folder reached through a link, one that is a file, and one with a colon in its path', () => {
    const real = folder('real', 'fonts')
    symlinkSync(join(root, 'real'), join(root, 'linked'))
    const colon = folder('a:b', 'fonts')
    writeFileSync(join(root, 'plain'), '')
    expect(fontReads({ system: [join(root, 'linked', 'fonts'), colon, join(root, 'plain'), join(root, 'nowhere')], own: [real] })).toEqual({
      reads: [real],
      env: { [FONT_FOLDERS_ENV]: real }
    })
  })

  it('joins several folders of the person’s with the path separator', () => {
    const [one, two] = [folder('two', 'a'), folder('two', 'b')]
    expect(fontReads({ system: [], own: [one, two] }).env).toEqual({ [FONT_FOLDERS_ENV]: `${one}:${two}` })
  })
})
