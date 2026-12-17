// torno's side in the app's window: the panels beside a part and a scan, and what it draws over them in 3D. It imports
// the SDK's UI side and its own files only: all it reaches the app through is the host `activate` is handed. Cutting,
// measuring and exploding by hand are the viewer's own tools, and torno registers none of them.

import type { UiHost } from '@molda/sdk/ui'
import { createAlign, registerAlignLayers } from './layers/align'
import { registerBedLayer } from './layers/bed'
import { registerDimensionsLayer } from './layers/dimensions'
import { createDriven, registerDrivesLayer } from './layers/drives'
import { registerSectionLayer } from './layers/section'
import { checksPanel } from './panels/checks'
import { paramsPanel } from './panels/params'
import { scanPanel } from './panels/scan'
import { withShownSizes } from './shownSizes'
import { layoutAttach, layoutTool } from './tools/layout'

export function activate(host: UiHost): void {
  /** What the Parameters panel lights, for its layer to draw. */
  const driven = createDriven()
  // One for a scan's panel and the layers: a pair's second point is clicked on a part's page, where that panel is not.
  const align = createAlign(host)

  // As the manifest lists them, in its order.
  host.panels.register('part', 'params', paramsPanel(host, driven))
  host.panels.register('part', 'checks', withShownSizes(host, checksPanel(host)))
  host.panels.register('scan', 'scan', scanPanel(host, align))

  // The one tool of torno's on a part's bar. Its choice has the build's layouts as its options, offered for each part by
  // a layer that listens to its builds.
  host.scene.tools.register('part', layoutTool(host))
  host.scene.layers.register('part', { attach: layoutAttach(host) })

  registerBedLayer(host)
  registerDimensionsLayer(host)
  // The faces of a cut Claude shows (`torno_view`).
  registerSectionLayer(host)
  registerAlignLayers(host, align)
  registerDrivesLayer(host, driven)
}
