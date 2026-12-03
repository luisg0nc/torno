// Scans: the kind `scan` (`kind.ts`), its import (`import.ts`), the agent's tools (`tools.ts`), and what the panels ask:
// how a scan stands, an import started, the unit and up chosen, and the two ways of placing a scan that the person does
// with clicks. "Floor" is three points on the scan's floor, which is set level on z 0. "Pairs" is 3 to 8 points of the
// scan, each with the point of a part where it belongs. Both end in the item's frame (`align.ts`). A nudge afterwards is
// the app's `item_place`.

import { type Frame, type ItemInfo, ORIGIN, type ProjectRef, applyFrame, type Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { TornoCtx } from '../context'
import { FLOOR_POINTS, floorPlacement, pairPlacement } from './align'
import { checkSource, goneWords, sourceState, startImport } from './import'
import { type Imported, ORIGINS, type Placed, readImported, readScanJson, readSettings, SCAN_KIND, scanKind, shownSource, sourcePath, standingOf, UNITS, UPS, writePlaced, writeSettings } from './kind'
import { partItem, partOfBuild, Refusal, scanTools, statusOf } from './tools'

const point = z.tuple([z.number(), z.number(), z.number()])
const itemBody = z.object({ item: z.string() })
const setBody = z.object({ item: z.string(), unit: z.enum(UNITS).optional(), up: z.enum(UPS).optional(), origin: z.enum(ORIGINS).optional() })
const floorBody = z.object({ item: z.string(), points: z.array(point).length(FLOOR_POINTS) })
const pointBody = z.object({ ref: z.string().max(200) })
/** `scan` is in the scan's own frame, and `point` in the frame of the part's item. */
const pairsBody = z.object({ item: z.string(), pairs: z.array(z.object({ scan: point, ref: z.string().max(200), point })).max(64) })

function scanItem(ctx: TornoCtx, project: ProjectRef, id: string): ItemInfo {
  const item = ctx.host.items.get(project, id)
  if (!item || item.toolkit !== ctx.host.toolkit.id || item.kind !== SCAN_KIND) throw new Refusal(`${id} is not a mesh of torno’s.`)
  return item
}

/** The scan named, imported, with no import under way: what is placed is what is drawn. */
async function placeable(ctx: TornoCtx, project: ProjectRef, id: string): Promise<{ scan: ItemInfo; read: Imported }> {
  const scan = scanItem(ctx, project, id)
  if (ctx.host.jobs.state(project, id)) throw new Refusal(`${id} is being imported: place it when that is done.`)
  const read = await readImported(ctx, project, scan)
  if (!read) throw new Refusal(`${id} is not imported: press Import again.`)
  return { scan, read }
}

/** The part of an item a clicked ref is on, if a scan may be paired with it: where it is drawn is the model's place, in the project. */
async function pairPart(ctx: TornoCtx, project: ProjectRef, ref: string): Promise<{ part: string; frame: Frame }> {
  const [id, name] = ref.split('/')
  const item = partItem(ctx, project, id)
  if (name === undefined) throw new Refusal(`Click on a part of ${id}.`)
  await partOfBuild(ctx, project, item, name)
  const frame = ctx.host.items.frame(project, id)
  if (!frame) throw new Refusal(`${id} is not placed, and a mesh is placed in the project: place ${id} first (Place in the Assembly).`)
  return { part: `${id}/${name}`, frame }
}

async function placed(ctx: TornoCtx, project: ProjectRef, scan: ItemInfo, how: Omit<Placed, 'read'>) {
  await ctx.host.items.place(project, scan.id, how.frame)
  await writePlaced(ctx, project, scan, how)
  ctx.host.ui.send('scans', { item: scan.id })
  return standingOf(ctx, project, scan)
}

/** Where the scan's source is, once it is a file torno would read; throws, in words, when it is not. */
async function sourceOf(project: ProjectRef, scan: ItemInfo): Promise<string> {
  const path = sourcePath(project, scan.dir, (await readScanJson(scan)).source)
  await checkSource(path, goneWords(shownSource(project, path).path))
  return path
}

function handlers(ctx: TornoCtx): Record<string, (project: ProjectRef, body: unknown) => Promise<unknown>> {
  /** An import the person asked for: a source that cannot be read is said now, not by a job that fails. */
  const importNow = async (project: ProjectRef, scan: ItemInfo): Promise<void> => {
    await sourceOf(project, scan)
    await startImport(ctx, project, scan)
  }

  return {
    'scans.state': async (project, body) => {
      const scan = scanItem(ctx, project, itemBody.parse(body).item)
      const parts = ctx.host.items.list(project).filter((one) => one.toolkit === ctx.host.toolkit.id && one.kind === 'part')
      return { ...(await statusOf(ctx, project, scan)), parts: parts.map((one) => one.id) }
    },
    'scans.import': async (project, body) => {
      await importNow(project, scanItem(ctx, project, itemBody.parse(body).item))
      return null
    },
    'scans.set': async (project, body) => {
      const { item, origin, ...chosen } = setBody.parse(body)
      const scan = scanItem(ctx, project, item)
      // What the mesh is changes nothing of how it was read: no import, and no need of the source being there.
      if (origin) {
        await writeSettings(ctx, project, scan, { ...(await readSettings(ctx, project, scan)), origin })
        ctx.host.ui.send('scans', { item })
        if (!chosen.unit && !chosen.up) return null
      }
      if (ctx.host.jobs.state(project, item)) throw new Refusal(`${item} is being imported: change it when that is done.`)
      const path = await sourceOf(project, scan)
      // Another unit imports the source again: bytes that have changed come in only by Import again.
      const read = await readImported(ctx, project, scan)
      if (read && (await sourceState(path, read)) === 'changed') {
        throw new Refusal('The source has changed since it was imported: press Import again first, then change how it is read.')
      }
      await writeSettings(ctx, project, scan, { ...(await readSettings(ctx, project, scan)), ...chosen })
      await startImport(ctx, project, scan)
      return null
    },
    'scans.floor': async (project, body) => {
      const { item, points } = floorBody.parse(body)
      const { scan, read } = await placeable(ctx, project, item)
      const middle = read.bbox.min.map((low, axis) => (low + read.bbox.max[axis]) / 2) as Vec3
      const made = floorPlacement(ctx.host.items.frame(project, item) ?? ORIGIN, points, middle)
      if ('error' in made) throw new Refusal(`The mesh was not placed: ${made.error}.`)
      return placed(ctx, project, scan, { by: 'floor', frame: made.frame })
    },
    'scans.point': async (project, body) => {
      const { part } = await pairPart(ctx, project, pointBody.parse(body).ref)
      return { part }
    },
    'scans.pairs': async (project, body) => {
      const { item, pairs } = pairsBody.parse(body)
      const { scan } = await placeable(ctx, project, item)
      const model = await Promise.all(pairs.map(async ({ ref, point }) => applyFrame((await pairPart(ctx, project, ref)).frame, point)))
      const made = pairPlacement(pairs.map((pair) => pair.scan), model)
      if ('error' in made) throw new Refusal(`The mesh was not placed: ${made.error}.`)
      const standing = await placed(ctx, project, scan, { by: 'pairs', pairs: pairs.length, rms: made.rms, rough: made.rough, frame: made.frame })
      return { ...standing, rms: made.rms, rough: made.rough }
    }
  }
}

export function registerScans(ctx: TornoCtx): void {
  const { host } = ctx
  host.items.registerKind(scanKind(ctx))
  for (const tool of scanTools(ctx)) host.tools.register(tool)
  for (const [op, run] of Object.entries(handlers(ctx))) {
    host.ui.handle(op, async (body, { project }) => {
      if (!project) throw new Error('No project is open.')
      return run(project, body)
    })
  }
}
