// What torno's areas are handed. Each area is a module with one `register<Area>(ctx)`, which `index.ts` calls once.

import type { MainHost, ProjectRef } from '@molda/sdk'
import type { Engines } from './engines'
import type { LibraryEngine } from './libraryEngine'

export interface TornoCtx {
  host: MainHost
  engines: Engines
  /** Each area adds its lines for a prompt here; `prompt.ts` joins them in this order, within the host's 2000. */
  lines: Array<(project: ProjectRef) => Promise<string[]>>
  /**
   * Told of each good build of a part the kind makes, once its files are written and before the app has recorded it.
   * `signal` is the build's: it aborts if the app makes no record of it. Whoever adds one does not make the build wait.
   */
  built?: Array<(project: ProjectRef, item: string, number: number, signal: AbortSignal) => void>
  /** The library's process (`libraryEngine.ts`): the library's search and descriptions, and the pictures of both it and the shelf. */
  library?: LibraryEngine
}
