// A check by hand against the real engine, which no test and no CI job runs: the torno-model skill's `example.py` is built through `Kernel`,
// and the `.glb` and the ref map are held to what the app draws and picks by. Then two folders are built at once, in one
// engine and in two, which is why `engines.ts` gives each item its own.
//
// The environment is made first, in the checkout, with uv's cache under the system's temporary folder. From the
// repository root:
//
//   export UV_CACHE_DIR=<a folder under the temporary folder>
//   export UV_PROJECT_ENVIRONMENT="$PWD/toolkits/torno/engine/.venv"
//   uv sync --frozen --no-install-project --project toolkits/torno/engine
//   node toolkits/torno/test/real-build.mjs

import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as bundle } from 'esbuild'

const toolkit = fileURLToPath(new URL('..', import.meta.url))
const project = join(toolkit, 'engine')
assert(process.env.UV_PROJECT_ENVIRONMENT, 'set UV_PROJECT_ENVIRONMENT to the environment made for this check')

const work = await mkdtemp(join(tmpdir(), 'molda-real-build-'))
/** One of the toolkit's modules of TypeScript, as one file Node reads. */
async function load(name) {
  const outfile = join(work, `${name}.mjs`)
  await bundle({ bundle: true, format: 'esm', platform: 'node', logLevel: 'warning', entryPoints: [join(toolkit, 'main', `${name}.ts`)], outfile })
  return import(pathToFileURL(outfile).href)
}
const { Kernel } = await load('kernel')
// In place of the app's `host.engine.start`.
const { testEngine } = await load('testEngine')

// As `host.engine.python` answers it with `sync: false`.
const spec = () => ({
  command: ['uv', 'run', '--no-sync', '--project', project, 'python', '-m', 'torno_kernel'],
  env: { UV_PROJECT_ENVIRONMENT: process.env.UV_PROJECT_ENVIRONMENT, PYTHONPATH: join(project, 'src'), UV_OFFLINE: '1' }
})
const start = () => new Kernel({ engine: testEngine, spec, cwd: project })

/** A folder of an item with the skill's example as its model. */
async function item(name) {
  const dir = join(work, name)
  await mkdir(dir)
  await copyFile(join(toolkit, 'skill', 'torno-model', 'example.py'), join(dir, `${name}.py`))
  return dir
}

const never = new AbortController().signal
const how = (result) => (result.ok ? `ok in ${result.scene.seconds.toFixed(2)} s` : `${result.error.kind}: ${result.error.message}`)

/** The JSON and the binary chunk of a glTF binary, its framing checked. */
function chunksOf(glb) {
  assert.equal(glb.toString('latin1', 0, 4), 'glTF')
  assert.equal(glb.readUInt32LE(4), 2)
  assert.equal(glb.readUInt32LE(8), glb.length, 'the length in the header')
  const chunks = []
  for (let at = 12; at < glb.length; ) {
    const length = glb.readUInt32LE(at)
    assert.equal(length % 4, 0)
    chunks.push([glb.toString('latin1', at + 4, at + 8), glb.subarray(at + 8, at + 8 + length)])
    at += 8 + length
  }
  assert.deepEqual(chunks.map(([kind]) => kind), ['JSON', 'BIN\0'])
  return { json: JSON.parse(chunks[0][1].toString('utf8')), binary: chunks[1][1] }
}

const engines = []
try {
  const engine = start()
  engines.push(engine)
  console.log('ready:', JSON.stringify((await engine.ready).versions))

  const box = await item('box')
  const result = await engine.build(box, 'box.py', never)
  assert(result.ok, how(result))
  const { scene, blob } = result
  console.log(`built example.py:${how(result)}, layout ${scene.layout}, parts ${scene.parts.map((p) => `${p.name} (${p.faceCount} faces, ${p.edgeCount} edges, ${p.volume.toFixed(1)} mm3)`).join(', ')}`)
  assert.deepEqual(await readdir(box), ['box.py'], "Python wrote nothing into the item's folder")

  const glb = blob.subarray(scene.glb.offset, scene.glb.offset + scene.glb.length)
  const { json, binary } = chunksOf(glb)
  assert.equal(json.buffers[0].byteLength <= binary.length, true)
  assert.deepEqual(json.nodes.map((node) => node.name), ['placeholder'])
  for (const view of json.bufferViews) assert(view.byteOffset + view.byteLength <= binary.length, 'a view past the binary chunk')
  const [faces, edges] = json.meshes[json.nodes[0].mesh].primitives
  assert.equal(edges.mode, 1, 'the edges are lines')
  const position = json.accessors[faces.attributes.POSITION]
  // A cube of 20 mm about the origin, Z up, in millimetres.
  for (const [i, at] of position.min.entries()) assert(Math.abs(at + 10) < 0.01 && Math.abs(position.max[i] - 10) < 0.01, `bounds ${position.min} ${position.max}`)
  const triangles = json.accessors[faces.indices].count / 3
  console.log(`glb: ${glb.length} bytes, ${triangles} triangles, ${json.accessors[edges.attributes.POSITION].count / 2} edge segments, bounds ${position.min.map((n) => n.toFixed(3))} to ${position.max.map((n) => n.toFixed(3))}`)

  const { refMap } = scene
  assert.equal(refMap.format, 1)
  assert.deepEqual(refMap.nodes, { placeholder: 'placeholder' })
  assert.equal(refMap.ranges.length, scene.parts[0].faceCount, 'a range for each face')
  let next = 0
  for (const [i, range] of refMap.ranges.entries()) {
    assert.deepEqual([range.node, range.ref, range.from], ['placeholder', `placeholder/F${i}`, next])
    assert(range.to > range.from)
    next = range.to
  }
  assert.equal(next, triangles, 'the ranges cover the triangles, each once')
  console.log(`ref map: ${refMap.ranges.length} face ranges, covering triangles 0 to ${next} in order`)

  const measured = await engine.query('measure', { kind: 'bbox', a: { ref: `${scene.layout}:placeholder` } }, { dir: box })
  console.log('measure bbox:', JSON.stringify(measured))
  const described = await engine.query('describe', { ref: `${scene.layout}:placeholder/F0` }, { dir: box })
  console.log('describe F0:', described.descriptor)

  // What the features of a face are made of, for the app's link checks: a cube's face has four corners.
  const wire = await engine.query('outline', { ref: `${scene.layout}:placeholder/F0` }, { dir: box })
  console.log('outline F0:', JSON.stringify(wire))
  assert.equal(wire.points.length, 4)
  assert.deepEqual(described.axis, null)

  // A hole's wall tells the axis it turns about, and has no outline.
  const drilled = join(work, 'drilled')
  await mkdir(drilled)
  await writeFile(join(drilled, 'drilled.py'), 'from build123d import Box, Cylinder, Pos\n\nplate = Box(40, 30, 5) - Pos(7, -4, 0) * Cylinder(2, 20)\n')
  const third = start()
  engines.push(third)
  const holed = await third.build(drilled, 'drilled.py', never)
  assert(holed.ok, how(holed))
  const of = `${holed.scene.layout}:${holed.scene.parts[0].name}`
  const walls = []
  for (let i = 0; i < holed.scene.parts[0].faceCount; i++) walls.push(await third.query('describe', { ref: `${of}/F${i}` }, { dir: drilled }))
  const wall = walls.find((one) => one.type === 'cylinder')
  console.log('describe the hole:', JSON.stringify(wall.axis))
  assert(Math.abs(wall.axis.at[0] - 7) < 1e-6 && Math.abs(wall.axis.at[1] + 4) < 1e-6)
  await assert.rejects(third.query('outline', { ref: wall.ref }, { dir: drilled }), /is not flat \(it is a cylinder\)/)
  const top = walls.find((one) => one.type === 'plane' && one.normal[2] > 0.999)
  const outer = await third.query('outline', { ref: top.ref }, { dir: drilled })
  assert.equal(outer.points.length, 4, 'the hole is left out of the outline')

  // A model with groups: a node for each group with its parts under it, the ref map naming it by a rest no part has, and
  // every part's refs as they are with no groups.
  const grouped = join(work, 'grouped')
  await mkdir(grouped)
  const model = (groups) =>
    [
      'from dataclasses import dataclass',
      'from build123d import Box, Pos',
      '',
      '@dataclass(frozen=True)',
      'class Params:',
      '    side: float = 10.0  # the side, mm',
      '',
      'def assembly(p):',
      '    return {"flat a": Box(p.side, p.side, 2), "flat b": Pos(20, 0, 0) * Box(p.side, p.side, 2), "key": Pos(0, 30, 0) * Box(4, 4, 4)}',
      '',
      ...(groups ? ['def groups(p):', '    return {"flat parts": ["flat a", "flat b"]}', ''] : [])
    ].join('\n')
  await writeFile(join(grouped, 'grouped.py'), model(true))
  const gathering = start()
  engines.push(gathering)
  const together = await gathering.build(grouped, 'grouped.py', never)
  assert(together.ok, how(together))
  const [parts, ranges] = [together.scene.parts.map((part) => part.name), together.scene.refMap]
  assert.deepEqual(parts, ['flat-a', 'flat-b', 'key'])
  assert.deepEqual(together.scene.groups, [{ name: 'flat parts', node: 'flat-parts', ref: 'flat-parts/*', parts: ['flat-a', 'flat-b'] }])
  const inGlb = chunksOf(together.blob.subarray(together.scene.glb.offset, together.scene.glb.offset + together.scene.glb.length)).json
  const group = inGlb.nodes.findIndex((node) => node.name === 'flat-parts/*')
  assert.deepEqual(inGlb.nodes[group].children.map((i) => inGlb.nodes[i].name), ['flat-a', 'flat-b'])
  assert.equal(inGlb.nodes[group].mesh, undefined, 'a group has no mesh of its own')
  assert.deepEqual(inGlb.scenes[0].nodes.map((i) => inGlb.nodes[i].name), ['flat-parts/*', 'key'])
  assert.equal(ranges.nodes['flat-parts/*'], 'flat-parts/*')
  const alone = join(work, 'alone')
  await mkdir(alone)
  await writeFile(join(alone, 'alone.py'), model(false))
  const lonely = start()
  engines.push(lonely)
  const ungrouped = await lonely.build(alone, 'alone.py', never)
  assert(ungrouped.ok, how(ungrouped))
  assert.deepEqual(ungrouped.scene.refMap.ranges, ranges.ranges, "a part's refs are the same in a group and out of one")
  assert.deepEqual(ungrouped.scene.groups, [])
  console.log(`groups: ${JSON.stringify(together.scene.groups)}; nodes ${inGlb.nodes.map((node) => node.name)}; ${ranges.ranges.length} face ranges as with no groups`)

  // A model with Params and checks: overrides, what the build tells of both, and a trial that keeps nothing.
  const sized = join(work, 'sized')
  await mkdir(sized)
  await writeFile(
    join(sized, 'sized.py'),
    [
      'from dataclasses import dataclass',
      'from build123d import Box, Pos',
      '',
      '@dataclass(frozen=True)',
      'class Params:',
      '    side: float = 20.0  # the side, mm',
      '',
      'def assembly(p):',
      '    return {"the block": Pos(0, 0, 3) * Box(p.side, p.side, 6)}',
      '',
      'def checks(p):',
      '    return [{"name": "weight", "kind": "volume", "a": "the block", "max": 3000}]',
      ''
    ].join('\n')
  )
  const fourth = start()
  engines.push(fourth)
  const first = await fourth.build(sized, 'sized.py', never, { side: 30, gone: 1 })
  assert(first.ok, how(first))
  console.log('params:', JSON.stringify(first.scene.params), 'dropped:', JSON.stringify(first.scene.dropped))
  assert.deepEqual(first.scene.applied, { side: 30 })
  assert.deepEqual(first.scene.dropped.map((one) => one.name), ['gone'])
  assert.deepEqual([first.scene.params[0].value, first.scene.params[0].default], [30, 20])
  const [weight] = first.scene.checks
  assert.deepEqual([weight.pass, weight.status, weight.args], [false, 'fail', { a: 'the-block', max: 3000 }])

  const volume = { name: 'measure', args: { kind: 'volume', a: { ref: 'assembly:the-block' } } }
  const tried = await fourth.trial(sized, 'sized.py', { side: 10 }, never, [volume])
  assert(tried.ok, tried.ok ? '' : tried.error.message)
  assert.equal(tried.scene.glb, undefined)
  assert.equal(tried.facePrints.parts['the-block'].length, 6)
  assert(Math.abs(tried.answers[0].result.value - 600) < 1e-6)
  const held = await fourth.query(volume.name, volume.args, { dir: sized })
  assert(Math.abs(held.value - 5400) < 1e-6, 'the build before the trial is the one still held')
  console.log('trial: 600 mm3 tried, 5400 mm3 still held')

  const stop = new AbortController()
  const abandoned = fourth.trial(sized, 'sized.py', {}, stop.signal)
  stop.abort()
  assert.deepEqual(await abandoned, { ok: false, error: { kind: 'cancelled', message: 'the trial was cancelled' } })
  assert((await fourth.trial(sized, 'sized.py', {}, never)).ok, 'the engine tries again after a trial is cancelled')

  const block = { layout: 'assembly', part: 'the-block' }
  const lying = await fourth.query('bed', { ...block, down: [0, 0, -1] }, { dir: sized })
  const under = await fourth.query('face', { layout: 'assembly', ref: `the-block/F${lying.face}` }, { dir: sized })
  console.log('bed and face:', JSON.stringify(lying), under.type, JSON.stringify(under.normal), `${under.mesh.triangles.length / 3} triangles`)
  assert.deepEqual([under.type, under.normal, under.outline.length, under.mesh.triangles.length], ['plane', [0, 0, -1], 4, 6])

  for (const format of ['step', 'stl', '3mf']) {
    const asked = { format, layout: 'assembly', parts: ['the-block'] }
    const { result: made, blob: file } = await fourth.queryFile('export', asked, { dir: sized })
    assert.equal(made.bytes, file.length)
    const path = join(work, `block.${format}`)
    await writeFile(path, file)
    const said = await fourth.query('export_check', { ...asked, path }, { dir: sized })
    assert(said.passed, said.problems.join(' '))
    console.log(`export ${format}: ${file.length} bytes, checked`)
  }
  assert.deepEqual(await readdir(sized), ['sized.py'], "the engine wrote nothing into the item's folder")

  await writeFile(join(sized, 'sized.py'), 'from build123d import Box, fillet\n\nblock = Box(10, 10, 2)\nplate = fillet(block.edges(), 3)\n')
  const broken = await fourth.build(sized, 'sized.py', never)
  assert(!broken.ok && broken.error.diagnosis?.operation === 'fillet', how(broken))
  console.log('diagnosis:', broken.error.diagnosis.operation, `of ${broken.error.diagnosis.edgeCount} edges, together`, JSON.stringify(broken.error.diagnosis.together))

  // A model of two layouts, the torno-model skill's box and lid, laid out as printed: the lid by the way down making.json
  // would say of it as assembled, the tub as printables(p) has it.
  const lidded = join(work, 'lidded')
  await mkdir(lidded)
  const skill = await readFile(join(toolkit, 'skill', 'torno-model', 'SKILL.md'), 'utf8')
  const template = /\n## Template\r?\n[\s\S]*?```py\w*\r?\n([\s\S]*?)```/.exec(skill)[1]
  await writeFile(join(lidded, 'lidded.py'), template)
  const fifth = start()
  engines.push(fifth)
  const two = await fifth.build(lidded, 'lidded.py', never)
  assert(two.ok, how(two))
  assert.deepEqual([two.scene.layout, two.scene.layouts], ['assembly', ['assembly', 'print']])
  const { result: laid, blob: printed } = await fifth.queryFile('laid_out', { downs: { lid: [0, 0, 1] }, bed: [120, 120] }, { dir: lidded })
  console.log('laid_out:', JSON.stringify(laid))
  assert.deepEqual([laid.pieces, laid.turned], [['tub', 'lid'], ['lid']])
  const pieces = chunksOf(printed).json
  assert.deepEqual(pieces.nodes.map((node) => node.name), ['tub', 'lid'])
  const spans = pieces.nodes.map((node) => {
    const all = pieces.meshes[node.mesh].primitives.map((one) => pieces.accessors[one.attributes.POSITION])
    return { min: [0, 1, 2].map((i) => Math.min(...all.map((one) => one.min[i]))), max: [0, 1, 2].map((i) => Math.max(...all.map((one) => one.max[i]))) }
  })
  for (const { min } of spans) assert(Math.abs(min[2]) < 0.01, `a piece is not on the bed: ${min}`)
  // 60 and 60 do not fit across a bed of 120 with the gap between them: the lid begins a second row.
  assert(spans[1].min[1] >= spans[0].max[1] + 9.99, 'the pieces are not apart')
  // Turned over, the lid is its 4 mm high with the plate down.
  assert(Math.abs(spans[1].max[2] - 4) < 0.01, `the lid stands ${spans[1].max[2]} high`)
  const colours = (json, name) => json.meshes[json.nodes.find((node) => node.name === name).mesh].primitives.filter((one) => one.mode !== 1).map((one) => json.materials[one.material].pbrMetallicRoughness.baseColorFactor)
  const main = chunksOf(two.blob.subarray(two.scene.glb.offset, two.scene.glb.offset + two.scene.glb.length)).json
  for (const name of ['tub', 'lid']) assert.deepEqual(colours(pieces, name), colours(main, name), `${name} is not in the main content's colours`)
  console.log(`as printed: ${printed.length} bytes, ${spans.map((one, i) => `${pieces.nodes[i].name} ${one.min.map((n) => n.toFixed(1))} to ${one.max.map((n) => n.toFixed(1))}`).join('; ')}`)

  // A part reads another item: its solids as its newest good build wrote them, in that item's own frame.
  const source = join(work, 'source')
  await mkdir(source)
  await writeFile(join(source, 'source.py'), 'from dataclasses import dataclass\nfrom build123d import Box, Pos\n\n@dataclass(frozen=True)\nclass Params:\n    x: float = 1\n\ndef assembly(p):\n    return {"block": Pos(30, 0, 5) * Box(20, 10, 4)}\n')
  const reader = join(work, 'reader')
  await mkdir(reader)
  await writeFile(
    join(reader, 'reader.py'),
    'from dataclasses import dataclass\nfrom build123d import Box, Pos\nfrom torno_items import read_item\n\n@dataclass(frozen=True)\nclass Params:\n    x: float = 1\n\ndef assembly(p):\n    block = read_item("source")["block"]\n    return {"block": block, "cover": Pos(30, 0, 12) * Box(24, 14, 2)}\n'
  )
  const seen = start()
  engines.push(seen)
  const made = await seen.build(source, 'source.py', never)
  assert(made.ok, how(made))
  const kept = join(work, 'source-build', 'solids')
  console.log('solids:', JSON.stringify(await seen.query('solids', { layout: made.scene.layout, dir: kept }, { dir: source })), JSON.stringify((await readdir(kept)).sort()))
  const reading = start()
  engines.push(reading)
  const read = await reading.build(reader, 'reader.py', never, {}, { source: kept })
  assert(read.ok, how(read))
  const taken = read.scene.parts.find((part) => part.name === 'block')
  assert(Math.abs(taken.volume - 20 * 10 * 4) < 1e-3, `the volume ${taken.volume}`)
  // Where the source stands in its own frame (30, 0, 5), not where it is in an Assembly.
  assert(Math.abs(taken.bbox.min[0] - 20) < 1e-3 && Math.abs(taken.bbox.min[2] - 3) < 1e-3, `the box ${JSON.stringify(taken.bbox)}`)
  const bare = start()
  engines.push(bare)
  const unread = await bare.build(reader, 'reader.py', never)
  assert(!unread.ok && /read_item\('source'\)/.test(unread.error.message), 'a part that is handed nothing says what to do')
  console.log(`reads: the reader's block is ${taken.volume} mm3, box ${JSON.stringify(taken.bbox)}; with nothing handed over: ${unread.error.message}`)

  // Two items at once, as the app builds them.
  const [lid, tray] = [await item('lid'), await item('tray')]
  const shared = await Promise.all([engine.build(lid, 'lid.py', never), engine.build(tray, 'tray.py', never)])
  console.log(`two folders at once in ONE engine: lid ${how(shared[0])}; tray ${how(shared[1])}`)
  assert.equal(shared[0].ok, false)
  assert.equal(shared[0].error.kind, 'cancelled')
  assert(shared[1].ok, how(shared[1]))

  const other = start()
  engines.push(other)
  await other.ready
  const apart = await Promise.all([engine.build(lid, 'lid.py', never), other.build(tray, 'tray.py', never)])
  console.log(`two folders at once in TWO engines: lid ${how(apart[0])}; tray ${how(apart[1])}`)
  assert(apart.every((one) => one.ok))
  console.log('PASS')
} finally {
  await Promise.all(engines.map((one) => one.dispose()))
  await rm(work, { recursive: true, force: true })
}
