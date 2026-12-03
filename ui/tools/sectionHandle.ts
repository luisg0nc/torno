// The Section handle switch of a part, in the bar on its view: whether the rule of a cut across an axis has the handle
// that a drag moves the plane by. Off, a plain mark says where the plane is, as on a cut at an angle. It is on for a part
// until the person switches it off: a switch of the app's starts off, so the section's layer, which reads it, turns it
// on the first time a scene draws the part.

import type { SceneToolDef } from '@molda/sdk/ui'

export const sectionHandleTool: SceneToolDef = {
  id: 'handle',
  name: 'Section handle',
  icon: 'dist/icons/handle.svg',
  key: 'h',
  type: 'switch'
}
