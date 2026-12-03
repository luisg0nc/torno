// torno's side in the app's window: the panels beside a part and a scan, and what it draws over them in 3D. It imports
// the SDK's UI side and its own files only: all it reaches the app through is the host `activate` is handed.

import type { UiHost } from '@molda/sdk/ui'
import { createAlign, registerAlignLayers } from './layers/align'
import { registerBedLayer } from './layers/bed'
import { registerDimensionsLayer } from './layers/dimensions'
import { createDriven, registerDrivesLayer } from './layers/drives'
import { createLooking, registerSectionLayer } from './layers/section'
import { createMeasure, measureTool, withShownSizes } from './measureTool'
import { checksPanel } from './panels/checks'
import { paramsPanel } from './panels/params'
import { scanPanel } from './panels/scan'
import { createExplode } from './tools/explode'
import { layoutAttach, layoutTool } from './tools/layout'
import { sectionTool } from './tools/section'
import { sectionHandleTool } from './tools/sectionHandle'

export function activate(host: UiHost): void {
  // One for the panel that starts it and the layer that hears its clicks.
  const measure = createMeasure(host)
  /** What the Parameters panel lights, for its layer to draw. */
  const driven = createDriven()
  // One for a scan's panel and the layers: a pair's second point is clicked on a part's page, where that panel is not.
  const align = createAlign(host)

  // Where the scenes' cameras look from: noted by the section's layer, for the Section tool's new cut.
  const looks = createLooking()

  // As the manifest lists them, in its order.
  host.panels.register('part', 'params', paramsPanel(host, driven))
  host.panels.register('part', 'checks', withShownSizes(host, checksPanel(host)))
  host.panels.register('scan', 'scan', scanPanel(host, align))

  // The tools of the bar on a part's view, in the bar's order.
  host.scene.tools.register('part', measureTool(host, measure))
  host.scene.tools.register('part', sectionTool(host, looks))
  host.scene.tools.register('part', sectionHandleTool)
  // One for the switch, its card and the layer that watches each part.
  const explode = createExplode(host, (project, item) => looks.alternate(`${project} ${item}`) !== null)
  host.scene.tools.register('part', explode.tool)
  // The choice has the build's layouts as its options, offered for each part by a layer that listens to its builds.
  host.scene.tools.register('part', layoutTool(host))
  host.scene.layers.register('part', { attach: layoutAttach(host) })

  registerBedLayer(host)
  registerDimensionsLayer(host, measure)
  registerSectionLayer(host, looks)
  host.scene.layers.register('part', { attach: explode.attach })
  registerAlignLayers(host, align)
  registerDrivesLayer(host, driven)
}
