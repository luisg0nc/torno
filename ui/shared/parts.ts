// What the section and the explode of the window go by: the parts of a part's newest good build.

import type { Box } from './cut'
import type { ExplodePart } from './explode'

/** The box round the parts' boxes. */
export const boxOf = (parts: readonly ExplodePart[]): Box => ({
  min: [0, 1, 2].map((i) => Math.min(...parts.map((part) => part.bbox.min[i]))) as Box['min'],
  max: [0, 1, 2].map((i) => Math.max(...parts.map((part) => part.bbox.max[i]))) as Box['max']
})
