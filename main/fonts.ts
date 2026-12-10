// The font folders of this computer, for an engine that runs in a container (MOLDA 1.2). A model may name a font by its
// family, and natively OpenCascade finds it through fontconfig. In a container the engine sees only what MOLDA mounts,
// so each of these folders that is there is named as a read, at its own path, and the model builds with the same file.
// The image's fontconfig looks in the system's folders as it does here. The person's own it would look for under the
// container's HOME, which is MOLDA's and not theirs, so the engine is handed those by name and registers them itself
// (`engine/src/torno_kernel/fonts.py`).

import { realpathSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'

/** Where the engine is told the person's own folders, joined with the path separator. */
export const FONT_FOLDERS_ENV = 'TORNO_FONT_FOLDERS'

/** The folders fontconfig looks in on Linux, as the image's own `fonts.conf` and a usual one here name them. */
export function fontFolders({ home, xdgDataHome }: { home: string; xdgDataHome?: string }): { system: string[]; own: string[] } {
  // fontconfig, as the XDG spec says, takes no relative XDG_DATA_HOME.
  const data = xdgDataHome && isAbsolute(xdgDataHome) ? resolve(xdgDataHome) : join(home, '.local', 'share')
  return {
    system: ['/usr/share/fonts', '/usr/local/share/fonts'],
    own: [...new Set([join(data, 'fonts'), join(home, '.local', 'share', 'fonts'), join(home, '.fonts')])]
  }
}

/**
 * Whether MOLDA can mount the folder: one that is there, with no link on the way to it, which MOLDA refuses, and no colon,
 * which no mount can name. A refused read would start no engine at all, so such a folder is left out.
 */
function mountable(path: string): boolean {
  if (path.includes(':')) return false
  try {
    return statSync(path).isDirectory() && realpathSync(path) === resolve(path)
  } catch {
    return false
  }
}

/** The reads of the folders that are there, and the engine's word of the person's own among them. */
export function fontReads(folders: { system: string[]; own: string[] }): { reads: string[]; env: Record<string, string> } {
  const own = folders.own.filter(mountable)
  return {
    reads: [...folders.system.filter(mountable), ...own],
    env: own.length > 0 ? { [FONT_FOLDERS_ENV]: own.join(delimiter) } : {}
  }
}
