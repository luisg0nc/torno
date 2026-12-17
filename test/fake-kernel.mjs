// A stand-in for the engine, for the tests of the toolkit's main side and of the app. It speaks the same frames as
// `engine/src/torno_kernel` and answers fixed builds and queries: every build is one placeholder cube of 20 mm.
// A model of comments alone, with no `stand-in:` in it, builds to nothing, as an empty one does.
//
// What it answers is of the real engine's shapes, taken from it on this cube, and is the same every time:
//   build, trial  `params` is one field, `size` (a float, 20, 5 to 50), or the fields the model lists in a line
//                 `# stand-in-params: [<json>, …]`, each over those of a float with no range and no comment. An override
//                 a field takes is `applied`, and any other is `dropped`, with why. A build asked with overrides tells
//                 them back as `sentOverrides`, and one with a timeout as `timeout`. `checks` is empty. A trial answers
//                 the scene with no glb, `face_prints`, and `answers` to its queries; it is refused while a build or a
//                 trial runs, and ended by `cancel_trial` or by a build. In the face prints of a build or a trial, the
//                 numbers that are not their defaults move face +X by as much in all (a choice by 1), and a flag turned
//                 adds a face; nothing else of the cube changes.
//   describe, outline, nearest, measure
//                 as the engine tells them of the cube, whose faces are in the order -X, +X, -Y, +Y, -Z, +Z.
//   check         of `a` (and `b`): nothing shared, 0.2 mm apart, no pair, a watertight mesh of 12 triangles, no
//                 overhang, no thin wall (thinnest 20 mm); `bed` fits when `size` is 20 or more along each axis.
//   section       one loop for each part, the square from -10 to 10, area 400, whatever the plane.
//   refind        a member within `within` of the cube's surface is `nearest`: a face by where its point is, an edge
//                 `placeholder/E0`. Any other is `lost`.
//   face_prints   six prints of the cube's faces.
//                 A build of a model with a line `# stand-in-faces: [<0 to 5>, …]` has those of the cube's faces alone,
//                 numbered in that order: its `faceCount`, `face_prints` and `refind` go by it, so that an edit can
//                 number faces otherwise or take one away. What it draws and measures stays the whole cube.
//                 One with a line `# stand-in-colour: #rrggbb` draws the cube in that colour.
//   selectors     of a face, `part.faces().sort_by(Axis.<axis>)[<0 or -1>]`; of an edge, null.
//   try_fillet    works below a radius of 20 mm, and from 20 on does not, naming the first edge.
//   bed           the face that looks along `down` when that is an axis, area 400; else null, in the engine's words.
//   face          the plane of a face, with its outline and two triangles.
//   faces         the cube's faces the build has, filtered by direction and least area, all of area 400.
//   surfaces      the plane of each face the build has, and of `round` a cylinder for face F4.
//   export        the file is the text `stand-in <format> of <parts>`, with a line `down <part>=<x,y,z>` for each part
//                 asked to be turned.
//   export_check  passes when the file at `path` holds that text.
//   laid_out      one piece, the cube standing on the bed, with the cube's `.glb` as the blob.
//   solids        writes `index.json` of the build's parts in `args.dir`, as the engine writes the solids of a build; a
//                 model with a line `# stand-in-nosolids` cannot. A query with `solidsIn`, such a folder, is answered as
//                 any other, and refused when the folder or a part asked about is not there.
//   scan_clash    3 points inside, 1 mm deep, under F5; nearest 2 mm. It tells back the scan it was handed as `handed`.
//   scan_deviation  100 samples, every distance 0.5 mm; `handed` as above.
//   scan_section  one closed triangle; `handed` as above.
// With `scans` as its first argument it is the import process, `python -m torno_kernel.scans`: see `scans` below. With
// `library` it is the library's process, `python -m torno_kernel.libserve`, which `fake-library.mjs` stands in for.
//
// A build whose model file is named, or holds `stand-in: <word>` with, one of these does that instead:
//   bad    fails with a Python error      die  the process exits with status 3
//   hang   is never answered              slow is answered after 200 ms
//   nan    is answered with a frame that is not JSON
//   long   is answered after 3 s: time for the app to be seen building
//   wedged is never answered, nor is a cancel of it
//   fillet fails in a fillet, with a diagnosis of it
//   checked  builds, with two model checks: `one solid` passes and `walls` fails
//   no_room  a trial of it is refused for want of memory
// These build, and are different when they are measured:
//   rough        no value is exact                    garbled      the reply has no value
//   deaf         no measurement is answered           busy         the engine says it is still busy with an earlier one
//   slow_answer  a measurement is answered after 300 ms
//   moved        the build has a second part, `lid`, which was moved for display: its box is x from 20 to 40
//   grouped      the build has `lid` (x from 20 to 40) and `key` (x from 60 to 80) beside the cube, and a group `shell`
//                of the cube and the lid, as the engine tells a model's `groups(p)`
//   holed        the centre of a face is not on it
//   many         the build has 3000 parts more than the cube: too many to tell of in a build record's `data`
//   drilled      the cube is told as having a face and three edges more, and less volume
//   round        face F4 is told as a cylinder about the Z axis, which has no outline
//   (any)        a line `# stand-in-reads: <id>` reads that item as `read_item` does: a build or a trial fails as the real
//                engine's does when it is not handed the item's folder, or the folder has no solids in it
//   (any)        a line `# stand-in-tags` names, as `tags(p, parts)` does, `top` (the cube's face 5), `ends` (its faces 0 and 1) and
//                `rim` (its edge 3) on the cube, by the numbers its faces have (`# stand-in-faces`)
//   (any)        with that, a line `# stand-in-unnamed: top` says the ref map has no range for the faces of that tag, as for a model
//                too big for it: the tag has no alias (the ref map of a tagged build has the others as aliases of the faces they name)
//   (any)        a line `# stand-in-layouts: a, b` gives the build the layouts `a` and `b` after the others, each with a
//                `.glb` of the cube after the build's (`layoutGlbs` of the scene); `unmeshed` has none, and `layoutProblems` says why
//   plated       the model has a `print` layout beside the assembly, as one with a line `# stand-in-print` has
//   unlaid       as plated, and its print layout cannot be laid out
//   misfiled     no file passes its check             unfusable    no STL is made: the part's solids touch
//
// The first argument is a mode, for the tests of the client: die-at-start, hang-at-start, stubborn, env, noisy.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'

const mode = process.argv[2]

function frame(json, blob = Buffer.alloc(0)) {
  const prefix = Buffer.alloc(8)
  prefix.writeUInt32BE(json.length, 0)
  prefix.writeUInt32BE(blob.length, 4)
  process.stdout.write(Buffer.concat([prefix, json, blob]))
}
const send = (header, blob) => frame(Buffer.from(JSON.stringify(header)), blob)
const fail = (id, kind, message, extra = {}) => send({ id, ok: false, error: { kind, message, ...extra } })
const log = (line) => process.stderr.write(`${line}\n`)

// The cube: its 8 corners and 12 triangles, two a face, the faces in the order -X, +X, -Y, +Y, -Z, +Z.
const CORNERS = [-10, 10].flatMap((x) => [-10, 10].flatMap((y) => [-10, 10].flatMap((z) => [x, y, z])))
const TRIANGLES = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3]
const BLOB = Buffer.concat([Buffer.from(new Float32Array(CORNERS).buffer), Buffer.from(new Uint32Array(TRIANGLES).buffer), Buffer.from(new Uint32Array(6).fill(2).buffer)])
const BOX = { min: [-10, -10, -10], max: [10, 10, 10] }
const LID_BOX = { min: [20, -10, -10], max: [40, 10, 10] }
// What the app's scene draws of the cube, as the engine's `glb.py` writes it: its tests hold these two files to it.
const GLB = readFileSync(new URL('placeholder.glb', import.meta.url))
const REF_MAP = JSON.parse(readFileSync(new URL('placeholder.refs.json', import.meta.url), 'utf8'))
// Of a `grouped` build: the cube, a lid beside it and a key farther off, the cube and the lid in the group `shell`.
const KEY_BOX = { min: [60, -10, -10], max: [80, 10, 10] }
const GROUPS = [{ name: 'shell', node: 'shell', ref: 'shell/*', parts: ['placeholder', 'lid'] }]
const GROUPED_REF_MAP = { ...REF_MAP, nodes: { ...REF_MAP.nodes, lid: 'lid', key: 'key', 'shell/*': 'shell/*' } }
const BLOB_WITH_GLB = Buffer.concat([BLOB, GLB])

/** The cube's `.glb` with its faces in this colour (`#rrggbb`, sRGB), as `glb.py` writes a coloured part's. */
function colouredGlb(colour) {
  const length = GLB.readUInt32LE(12)
  const document = JSON.parse(GLB.toString('utf8', 20, 20 + length))
  const linear = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  // The edges' material is the first, and the one colour of the faces follows it.
  document.materials[1].pbrMetallicRoughness.baseColorFactor = [...linear, 1]
  const text = Buffer.from(JSON.stringify(document))
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
  const rest = GLB.subarray(20 + length)
  const head = Buffer.alloc(20)
  GLB.copy(head, 0, 0, 20)
  head.writeUInt32LE(20 + json.length + rest.length, 8)
  head.writeUInt32LE(json.length, 12)
  return Buffer.concat([head, json, rest])
}

/** The colour the model's `stand-in-colour:` line gives the cube; null for none. */
function colourOf(dir, model) {
  try {
    return /stand-in-colour: (#[0-9a-f]{6})/i.exec(readFileSync(join(dir, model), 'utf8'))?.[1] ?? null
  } catch {
    return null
  }
}

const SIZE = { name: 'size', type: 'float', default: 20, value: 20, literal: true, editable: 'float', choices: null, metadata: { min: 5, max: 50, step: 1 }, unit: null, doc: 'the side of the cube, mm' }

/** The fields of the model's Params: those its `stand-in-params:` line lists, each over a float's, else `size` alone. */
function fieldsOf(dir, model) {
  let source = ''
  try {
    source = readFileSync(join(dir, model), 'utf8')
  } catch {
    // The tests of the client build folders that are not there.
  }
  const line = /stand-in-params: (.*)/.exec(source)?.[1]
  if (line === undefined) return [SIZE]
  return JSON.parse(line).map((field) => ({ ...SIZE, metadata: {}, doc: null, ...field, value: field.default }))
}

/** Why a field does not take `value`, in the words of `apply_overrides`; null when it does. */
function refusal({ name, type, editable, choices }, value) {
  if (editable === null) return `${name}: ${type} is not offered; only a number, a bool or a Literal with a literal default is`
  if (editable === 'bool') return typeof value === 'boolean' ? null : `${name} is a bool; ${JSON.stringify(value)} is not`
  if (editable === 'int') return Number.isInteger(value) ? null : `${name} is an int; ${JSON.stringify(value)} is not a whole number`
  if (editable === 'float') return typeof value === 'number' ? null : `${name} is a float; ${JSON.stringify(value)} is not a finite number`
  return choices.includes(value) ? null : `${name} is one of ${JSON.stringify(choices)}; ${JSON.stringify(value)} is not`
}

/** What a build says of the model's Params, given the overrides it was asked with. The cube stays 20 mm whatever they are. */
function paramsOf(overrides = {}, fields = [SIZE]) {
  const applied = {}
  const dropped = []
  for (const [name, value] of Object.entries(overrides)) {
    const field = fields.find((one) => one.name === name)
    const why = field ? refusal(field, value) : "the model's Params has no such field"
    if (why === null) applied[name] = value
    else dropped.push({ name, reason: why })
  }
  return { params: fields.map((field) => ({ ...field, value: applied[field.name] ?? field.default })), applied, dropped }
}

/**
 * What the values of a build do to the cube's face prints: its numbers move face +X by how far they are from their
 * defaults, in all, a choice by 1, and a flag turned gives the part a face more. The mesh and the measures stay as they
 * are.
 */
function valuesDo({ params }) {
  let moved = 0
  let more = false
  for (const { default: was, value } of params) {
    if (value === was) continue
    if (typeof value === 'number') moved += value - was
    else if (typeof value === 'boolean') more = true
    else moved += 1
  }
  return { moved, more }
}

const CHECKS = [
  { name: 'one solid', kind: 'solids', args: { a: 'placeholder', equals: 1 }, value: 1, unit: 'solids', bounds: { min: 1, max: 1 }, pass: true, status: 'pass', layout: 'assembly', exact: true, how: 'solids the part has' },
  { name: 'walls', kind: 'thin', args: { a: 'placeholder', min: 25 }, value: 20, unit: 'mm', bounds: { min: 25, max: null }, pass: false, status: 'fail', layout: 'assembly', exact: false, how: 'thinnest wall found by sampling; none found is not none there' }
]

/** The edge a diagnosis and a failed trial fillet name. */
const EDGE = { type: 'line', length: 20, lengthExact: true, start: [-10, -10, -10], end: [-10, -10, 10], along: 'Z', between: ['plane', 'plane'] }
const filletFailed = (radius, frame, edge) => ({ operation: 'fillet', size: radius, edgeCount: 1, frame, step: 0.001, alone: { tried: 0, failing: [] }, together: { worksUpTo: 19.999, failsAt: 20 }, edges: [{ ...edge, ...EDGE }], complete: true, seconds: 0.02 })

/** What a model with `# stand-in-tags` names on the cube: its top, its two ends and the rim of its top, by the numbers its faces have. */
const tagsOf = (faces) => ({ top: { faces: [faces.indexOf(5)] }, ends: { faces: [faces.indexOf(0), faces.indexOf(1)] }, rim: { edges: [3] } })

/**
 * The ref map's aliases of those tags, as the engine makes them: a tag of faces leads to the faces of the map it names. `left`
 * lists the tags whose faces the map has no range for, as a model too big for the map has: they get none.
 */
const aliasesOf = (faces, left) => {
  const named = tagsOf(faces)
  return Object.fromEntries(
    Object.entries(named)
      .filter(([tag, { faces: of }]) => of && !left.includes(tag))
      .map(([tag, { faces: of }]) => [`placeholder/@${tag}`, of.map((face) => `placeholder/F${face}`)])
  )
}

const scene = (model, extra, word, faces = ALL_FACES, tagged = false, left = []) => ({
  model,
  ...paramsOf(),
  checks: word === 'checked' ? CHECKS : [],
  layouts: word === 'plated' || word === 'unlaid' ? ['assembly', 'print'] : ['assembly'],
  parts: [
    ...(word === 'many' ? Array.from({ length: 3000 }, (_, i) => ({ name: `a-part-with-a-long-name-${i}`, layout: 'assembly', faceCount: 6, edgeCount: 12 })) : []),
    ...(word === 'moved' ? [{ name: 'lid', layout: 'assembly', faceCount: 6, edgeCount: 12, volume: 8000, volumeExact: true, arranged: [30, 0, 0], bbox: LID_BOX }] : []),
    ...(word === 'grouped' ? [{ name: 'lid', layout: 'assembly', faceCount: 6, edgeCount: 12, volume: 8000, volumeExact: true, bbox: LID_BOX }, { name: 'key', layout: 'assembly', faceCount: 6, edgeCount: 12, volume: 8000, volumeExact: true, bbox: KEY_BOX }] : []),
    {
      key: 'assembly:placeholder', name: 'placeholder', layout: 'assembly', bbox: BOX, bboxExact: true,
      volume: 8000, volumeExact: true, faceCount: faces.length, edgeCount: 12, triangleCount: 12, valid: true,
      mesh: { vertices: { offset: 0, length: 24 }, triangles: { offset: 96, length: 36 }, trianglesPerFace: { offset: 240, length: 6 } },
      ...(word === 'drilled' ? { faceCount: 7, edgeCount: 15, volume: 7600.25 } : {}),
      ...(tagged ? { tags: tagsOf(faces) } : {})
    }
  ],
  glb: { offset: BLOB.length, length: GLB.length },
  refMap: { ...(word === 'grouped' ? GROUPED_REF_MAP : REF_MAP), ...(tagged ? { aliases: aliasesOf(faces, left) } : {}) },
  ...(word === 'grouped' ? { groups: GROUPS } : {}),
  layout: 'assembly',
  seconds: 0.1,
  output: '',
  ...extra
})

const NORMALS = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]]
// In the shapes of `engine/src/torno_kernel/measure.py`.
const MEASURES = {
  distance: { value: 20, unit: 'mm', how: 'between planes', points: [[-10, 0, 0], [10, 0, 0]] },
  angle: { value: 90, unit: 'deg', how: 'between the outward normals' },
  radius: { value: 1, unit: 'mm', how: 'of the surface' },
  diameter: { value: 2, unit: 'mm', how: 'of the surface' },
  thickness: { value: 20, unit: 'mm', how: 'wall, along the normal' },
  bbox: { ...BOX, size: [20, 20, 20], unit: 'mm', how: 'axis-aligned box' },
  volume: { value: 8000, unit: 'mm3', how: 'of the solid' },
  area: { value: 2400, unit: 'mm2', how: 'surface of the part' },
  mass: { value: 9.92, unit: 'g', how: 'PLA 1.24 g/cm³ (default)', density: 1.24, volume: 8000 }
}

/** What `ref` names on the cube, or why it names nothing, in the engine's words. */
function resolve(ref, word) {
  const [, key, letter, digits] = /^(.*?)(?:\/([FE])(\d+))?$/.exec(String(ref))
  if (key !== 'assembly:placeholder' && !((word === 'moved' || word === 'grouped') && key === 'assembly:lid') && !(word === 'grouped' && key === 'assembly:key')) return { error: `no part '${key}'; the parts are assembly:placeholder` }
  if (letter === undefined) return { key, kind: 'part' }
  const [count, plural] = letter === 'F' ? [6, 'faces'] : [12, 'edges']
  const index = Number(digits)
  if (index >= count) return { error: `${key} has ${count} ${plural}, ${letter}0 to ${letter}${count - 1}; there is no ${letter}${index}` }
  return { key, kind: letter === 'F' ? 'face' : 'edge', index }
}

function measure(id, dir, args) {
  const word = built.get(dir)
  if (word === 'deaf') return
  if (word === 'busy') return fail(id, 'timeout', `the build of ${dir} is still busy with a query it did not answer within 30 s; ask again when it has`)
  for (const target of [args.a, args.b]) {
    const found = target?.ref === undefined ? {} : resolve(target.ref, word)
    if (found.error) return fail(id, 'bad_ref', found.error)
  }
  let told = MEASURES[args.kind]
  if (!told) return fail(id, 'bad_request', `measure has no kind '${args.kind}'`)
  if (args.kind === 'thickness') {
    // As the real one: of a face, at a point of it.
    if (resolve(args.a.ref, word).kind !== 'face' || !args.a.point) return fail(id, 'bad_request', 'thickness needs a.ref, a face, and a.point, a point on it')
    // Of `holed`, the middle of a face (where `describe` says its centre is) is not on it, nor is what is off the cube.
    const off = args.a.point.some((c) => Math.abs(c) > 10) || args.a.point.filter((c) => c === 0).length === 2
    if (word === 'holed' && off) return fail(id, 'bad_request', `the point is 3 mm from ${args.a.ref}: give a point on the face`)
    told = { ...told, points: [args.a.point, args.a.point] }
  }
  if (args.kind === 'mass' && args.density !== undefined) told = { ...told, value: (8 * args.density), how: `at ${args.density} g/cm³`, density: args.density }
  const result = { kind: args.kind, exact: true, ...told }
  if (word === 'rough') result.exact = false
  if (word === 'garbled') delete result.value
  const reply = () => send({ id, ok: true, result })
  if (word === 'slow_answer') setTimeout(reply, 300)
  else reply()
}

/** The four corners of face `index`, in order round it. */
function cornersOf(index) {
  const along = Math.floor(index / 2)
  const [u, v] = [0, 1, 2].filter((axis) => axis !== along)
  return [[-10, -10], [10, -10], [10, 10], [-10, 10]].map(([a, b]) => {
    const point = NORMALS[index].map((c) => c * 10)
    point[u] = a
    point[v] = b
    return point
  })
}

const isRound = (found, word) => word === 'round' && found.kind === 'face' && found.index === 4

/** Which face of the cube looks along `direction`, or -1 when it is no axis. */
function facing(direction) {
  const length = Math.hypot(...direction)
  return NORMALS.findIndex((normal) => normal.every((c, i) => Math.abs(c - direction[i] / length) < 1e-9))
}

/** A way down in the engine's words. */
function said(down) {
  const at = facing(down)
  if (at >= 0) return `${at % 2 ? '+' : '-'}${'xyz'[Math.floor(at / 2)]}`
  const length = Math.hypot(...down)
  return `(${down.map((c) => Number((c / length).toFixed(3))).join(', ')})`
}

const printOf = (index) => {
  const corners = cornersOf(index)
  const box = [0, 1].map((end) => [0, 1, 2].map((axis) => (end ? Math.max : Math.min)(...corners.map((c) => c[axis]))))
  const center = NORMALS[index].map((c) => c * 10)
  return { type: 'plane', area: 400, center, normal: NORMALS[index], box, at: center, atNormal: NORMALS[index] }
}

/** The cube's twelve edges: four along X, four along Y and four along Z. */
const EDGE_PRINTS = [0, 1, 2].flatMap((along) =>
  [[-10, -10], [10, -10], [-10, 10], [10, 10]].map((sides) => {
    const [u, v] = [0, 1, 2].filter((axis) => axis !== along)
    const at = [0, 0, 0]
    at[u] = sides[0]
    at[v] = sides[1]
    const box = [-10, 10].map((end) => at.map((c, axis) => (axis === along ? end : c)))
    return { type: 'line', length: 20, at, box }
  })
)

const ALL_FACES = [0, 1, 2, 3, 4, 5]

/** The cube's faces the part of this build has, in the order of its numbers. */
function facesOf(dir, model) {
  try {
    const line = /stand-in-faces: (.*)/.exec(readFileSync(join(dir, model), 'utf8'))?.[1]
    return line === undefined ? ALL_FACES : JSON.parse(line)
  } catch {
    // The tests of the client build folders that are not there.
    return ALL_FACES
  }
}

const printsOf = (word, { moved = 0, more = false } = {}, faces = ALL_FACES) => {
  const parts = {
    placeholder: faces.map((index) => (index === 1 && moved !== 0 ? { ...printOf(index), center: [10 + moved, 0, 0] } : printOf(index)))
  }
  if (more || word === 'drilled') parts.placeholder.push({ type: 'cylinder', area: 251.3, center: [2, 0, 0], normal: [-1, 0, 0], box: [[-2, -2, -10], [2, 2, 10]] })
  if (word === 'moved') parts.lid = NORMALS.map((_, index) => printOf(index))
  return { parts, edges: Object.fromEntries(Object.keys(parts).map((name) => [name, EDGE_PRINTS])) }
}

/** A face's geometry, as `face.py` tells it. */
function faceOf(index) {
  const corners = cornersOf(index)
  const { box } = printOf(index)
  return { type: 'plane', area: 400, centre: NORMALS[index].map((c) => c * 10), normal: NORMALS[index], box: { min: box[0], max: box[1] }, outline: corners, mesh: { positions: corners.flat(), triangles: [0, 1, 2, 0, 2, 3] } }
}

function checked(args) {
  const { kind, layout, a } = args
  if (kind === 'overlap') return { volume: 0, volumeExact: true, how: 'of what the two share', bbox: null, bboxExact: null }
  if (kind === 'clearance') return { distance: 0.2, overlapping: false, points: [[10, 0, 0], [10.2, 0, 0]], how: 'least distance between the parts' }
  if (kind === 'interference') return { layout, parts: 1, pairs: 0, interfering: [], touching: [], clear: 0, sampling: { measured: 0, of: 0, complete: true } }
  if (kind === 'mesh') return { watertight: true, openEdges: 0, where: [], triangles: 12 }
  if (kind === 'overhang') return { part: a, angle: args.angle ?? 45, faces: [], count: 0, area: 0, exact: true, how: 'faces facing down steeper than the angle from vertical; faces on the bed left out' }
  if (kind === 'thin') return { part: a, min: args.min, faces: [], count: 0, thinnest: { value: 20, ref: 'placeholder/F0', points: [[-10, 0, 0], [10, 0, 0]] }, exact: false, how: 'approximate: walls along the inward normal', sampling: { faces: 6, of: 6, points: 150, measured: 150, complete: true } }
  if (kind === 'bed') {
    const over = args.size.map((length) => Math.max(0, 20 - length))
    return { layout, parts: ['placeholder'], bed: args.size, size: [20, 20, 20], bbox: BOX, fits: over.every((c) => c === 0), over, exact: true, how: "the box of the layout's parts as placed, against the bed" }
  }
  return null
}

/** What a member of `refind` is found as. */
function refound({ part, kind, point, within }, faces) {
  const outside = Math.max(...point.map((c) => Math.abs(c))) - 10
  const along = [0, 1, 2].find((axis) => Math.abs(Math.abs(point[axis]) - 10) <= within)
  if (part !== 'placeholder' || outside > within || along === undefined) return { found: 'lost', why: `no ${kind} of ${part} within ${within} mm of the stored point` }
  if (kind === 'edge') return { found: 'nearest', ref: 'placeholder/E0', point, normal: null, type: 'LINE' }
  const index = along * 2 + (point[along] > 0 ? 1 : 0)
  const number = faces.indexOf(index)
  if (number < 0) return { found: 'lost', why: `no face of ${part} within ${within} mm of the stored point` }
  return { found: 'nearest', ref: `placeholder/F${number}`, point, normal: NORMALS[index], type: 'PLANE' }
}

function selected(ref) {
  const [, letter, digits] = /\/([FE])(\d+)$/.exec(ref)
  const index = Number(digits)
  if (index >= (letter === 'F' ? 6 : 12)) return { ref, selector: null, selectorWhy: `the part has no ${letter === 'F' ? 'face' : 'edge'} ${letter}${index}` }
  if (letter === 'E') return { ref, type: 'LINE', center: [-10, -10, 0], selector: null, selectorWhy: 'no selector picks it alone' }
  const expression = `part.faces().sort_by(Axis.${'XYZ'[Math.floor(index / 2)]})[${index % 2 ? -1 : 0}]`
  return { ref, type: 'PLANE', center: NORMALS[index].map((c) => c * 10), normal: NORMALS[index], selector: { expression, robust: 'by geometry', checked: 'this build only' } }
}

const fileOf = ({ format, parts, down = {} }) => {
  const turned = Object.entries(down).map(([part, way]) => `down ${part}=${way.join(',')}\n`)
  return Buffer.from(`stand-in ${format} of ${parts.join(', ')}\n${turned.join('')}`)
}

function exported(id, args, word) {
  if (word === 'unfusable' && args.format === 'stl') return fail(id, 'bad_request', `${args.parts[0]} is 2 solids that touch: fuse them in the model, or export 3MF`)
  const meshed = args.format !== 'step'
  const parts = args.parts.map((name) => ({ name, solids: 1, volume: 8000, volumeExact: true, ...(meshed ? { triangles: 12 } : {}) }))
  const file = fileOf(args)
  const result = { format: args.format, layout: args.layout, parts, ...(meshed ? { triangles: 12 * parts.length, tolerance: args.tolerance ?? 0.01, angle: args.angle ?? 5 } : {}), bytes: file.length }
  const reply = () => send({ id, ok: true, result }, file)
  if (word === 'slow_answer') setTimeout(reply, 300)
  else reply()
}

function exportChecked({ path, ...args }) {
  let held = null
  try {
    held = readFileSync(path)
  } catch {
    // A file that is not there is a problem of the file's, as the engine tells it.
  }
  const passed = held !== null && held.equals(fileOf(args))
  return { passed, format: args.format, problems: passed ? [] : ['the file is not the one that was made'], objects: [], volumeDeviation: passed ? 0 : null }
}

function scanned(name, args) {
  const { part, scan, plane } = args
  if (name === 'scan_clash') {
    const at = [-5, -5, 9]
    const deepest = { depth: 1, at, under: 'placeholder/F5' }
    return {
      part, scan: scan.id, points: { scan: 4, candidates: 4, checked: 4, ignored: 0, touching: 0 },
      inside: { count: 3, crossing: 3, crossingAtLeast: false, clusters: [{ count: 3, centre: at, bbox: { min: at, max: at }, ...deepest }], clustersOmitted: 0 },
      crossings: { triangles: { candidates: 3, checked: 3, every: 1 }, clusters: [], clustersOmitted: 0 },
      deepest, nearest: { distance: 2, at: [0, 0, 12], on: [0, 0, 10], face: 'placeholder/F5' },
      sampling: { every: 1, partial: false }, how: 'scan vertices inside the part', exact: false, handed: scan
    }
  }
  if (name === 'scan_deviation') {
    const distance = { min: 0.5, mean: 0.5, max: 0.5, rms: 0.5, p50: 0.5, p90: 0.5, p95: 0.5 }
    return {
      part, faces: args.faces ?? null, scan: scan.id, from: args.from ?? 'part', samples: 100, compared: 100, beyond: 0, distance,
      signed: { min: -0.5, mean: -0.5, max: -0.5, inside: 100 }, worst: { distance: 0.5, at: [0, 0, 10.5], on: [0, 0, 10], face: 'placeholder/F5' },
      sampling: { partial: false }, how: 'from points of the part to the triangles of the scan', exact: false, handed: scan
    }
  }
  return {
    scan: scan.id, plane: { ...plane, x: [1, 0, 0], y: [0, 1, 0] }, polylines: [{ points: [[-4, -4], [4, -4], [0, 4]], closed: true }],
    resolution: 0.1, omitted: 0, segments: 3, pointsFound: 3, pointsTold: 3, thinned: false, bounds: { min: [-4, -4], max: [4, 4] }, exact: false, handed: scan
  }
}

/** The queries that are of the whole build or a layout: `{ result }`, or `{ kind, why }` where one is refused. */
function ofTheCube(name, args, word, faces = ALL_FACES) {
  if (name === 'check') {
    const result = checked(args)
    return result ? { result } : { kind: 'bad_request', why: `check has no kind '${args.kind}'` }
  }
  if (name === 'section') {
    const names = args.parts ?? Object.keys(printsOf(word).parts)
    const loop = { points: [[10, 10], [-10, 10], [-10, -10], [10, -10]], closed: true, area: 400, areaExact: true, deflection: 0.05 }
    const parts = names.map((part) => ({ part, loops: [loop], area: 400, areaExact: true, open: 0, how: 'cross-section of the solid' }))
    return { result: { plane: { ...args.plane, x: [1, 0, 0], y: [0, 1, 0] }, parts, bounds: { min: [-10, -10], max: [10, 10] } } }
  }
  if (name === 'refind') return { result: { members: args.members.map((member) => refound(member, faces)) } }
  if (name === 'face_prints') return { result: printsOf(word, {}, faces) }
  if (name === 'selectors') return { result: { selectors: args.refs.map(selected) } }
  if (name === 'try_fillet') {
    const kind = args.kind ?? 'fillet'
    const result = args.radius < 20
      ? { operation: kind, size: args.radius, edgeCount: args.edges.length, works: true, frame: 'object' }
      : { works: false, ...filletFailed(args.radius, 'object', { ref: args.edges[0] }), operation: kind, edgeCount: args.edges.length }
    return { result }
  }
  if (name === 'bed') {
    const at = isRound({ kind: 'face', index: facing(args.down) }, word) ? -1 : facing(args.down)
    return { result: at >= 0 ? { face: at, area: 400 } : { face: null, area: 0, why: `No flat face of ${args.part} lies on the bed with ${said(args.down)} down` } }
  }
  if (name === 'export_check') return { result: exportChecked(word === 'misfiled' ? { ...args, path: '' } : args) }
  if (name.startsWith('scan_')) return { result: scanned(name, args) }
  return null
}

/** The faces the build has, as `facelist.py` tells them: all of one area, so in the order of their numbers. */
function listedFaces({ direction, within = 5, minArea = 0, limit = 50 }, faces = ALL_FACES) {
  const length = direction ? Math.hypot(...direction) : 1
  const along = (normal) => !direction || normal.reduce((sum, c, i) => sum + (c * direction[i]) / length, 0) >= Math.cos((within * Math.PI) / 180) - 1e-9
  const found = faces
    .map((index, number) => {
      const { type, area, centre, normal } = faceOf(index)
      return { ref: `placeholder/F${number}`, type, area, areaExact: true, centre, normal }
    })
    .filter((one) => along(one.normal) && one.area >= minArea)
  return { total: faces.length, matched: found.length, faces: found.slice(0, limit) }
}

/**
 * The faces the build has, as `surfaces.py` tells them: the cube's planes, and of `round` a cylinder for face F4. Of
 * `moved`, the planes of the lid too, where it is drawn.
 */
function surfacesOf(word, faces = ALL_FACES) {
  const told = faces.map((index, number) => [
    String(number),
    isRound({ kind: 'face', index }, word)
      ? { type: 'cylinder', at: [0, 0, 0], direction: [0, 0, 1], radius: 10 }
      : { type: 'plane', at: NORMALS[index].map((c) => c * 10), normal: NORMALS[index] }
  ])
  const parts = { placeholder: Object.fromEntries(told) }
  if (word === 'moved') parts.lid = Object.fromEntries(NORMALS.map((normal, index) => [String(index), { type: 'plane', at: normal.map((c, i) => c * 10 + (i === 0 ? 30 : 0)), normal }]))
  return parts
}

function answer(id, dir, name, args) {
  const word = built.get(dir)
  if (name === 'faces') return send({ id, ok: true, result: listedFaces(args, builtFaces.get(dir)) })
  if (name === 'surfaces') return send({ id, ok: true, result: { parts: surfacesOf(word, builtFaces.get(dir)) } })
  if (name === 'face') {
    const found = resolve(`${args.layout}:${args.ref}`, word)
    if (found.error) return fail(id, 'bad_ref', found.error)
    if (found.kind !== 'face') return fail(id, 'bad_request', `${args.ref} is not a face: its ref is part/F<i>`)
    if (!isRound(found, word)) return send({ id, ok: true, result: faceOf(found.index) })
    const { mesh, box, area, centre } = faceOf(found.index)
    return send({ id, ok: true, result: { type: 'cylinder', area, centre, box, mesh, axis: { at: [0, 0, 0], direction: [0, 0, 1] }, radius: 10 } })
  }
  if (name === 'export') return exported(id, args, word)
  if (name === 'laid_out') {
    if (word === 'unlaid') return fail(id, 'bad_request', 'the pieces would not be laid out')
    const boxes = { placeholder: { min: [-10, -10, 0], max: [10, 10, 20] } }
    return send({ id, ok: true, result: { pieces: ['placeholder'], turned: [], boxes } }, GLB)
  }
  if (name === 'solids') {
    if (builtNoSolids.get(dir)) return fail(id, 'bad_request', 'the solids could not be written')
    mkdirSync(args.dir, { recursive: true })
    const names = Object.keys(printsOf(word).parts)
    writeFileSync(join(args.dir, 'index.json'), JSON.stringify({ format: 1, layout: args.layout, parts: names.map((name) => ({ name, file: `${name}.brep` })) }))
    return send({ id, ok: true, result: { parts: names } })
  }
  if (name === 'face_prints') return send({ id, ok: true, result: printsOf(word, builtValues.get(dir), builtFaces.get(dir)) })
  const told = ofTheCube(name, args, word, builtFaces.get(dir))
  if (told) return told.result ? send({ id, ok: true, result: told.result }) : fail(id, told.kind, told.why)
  if (name === 'outline') {
    const found = resolve(args.ref, word)
    if (found.error) return fail(id, 'bad_ref', found.error)
    if (found.kind !== 'face') return fail(id, 'bad_request', `${args.ref} is not a face: only a flat face has an outline`)
    if (isRound(found, word)) return fail(id, 'bad_request', `${args.ref} is not flat (it is a cylinder): only a flat face has an outline`)
    return send({ id, ok: true, result: { points: cornersOf(found.index), normal: NORMALS[found.index] } })
  }
  if (name === 'describe') {
    const found = resolve(args.ref, word)
    if (found.error) return fail(id, 'bad_ref', found.error)
    if (isRound(found, word)) {
      const axis = { at: [0, 0, 0], direction: [0, 0, 1] }
      return send({ id, ok: true, result: { kind: 'face', ref: args.ref, type: 'cylinder', area: 400, normal: [1, 0, 0], center: [10, 0, 0], radius: 10, axis, descriptor: 'cylinder, radius 10' } })
    }
    const told =
      found.kind === 'part'
        ? { kind: 'part', key: found.key, bbox: BOX, faceCount: 6, edgeCount: 12, volume: 8000, area: 2400, valid: true, descriptor: 'part, 20 × 20 × 20 mm, 8000 mm³, 6 faces' }
        : found.kind === 'face'
          ? { kind: 'face', ref: args.ref, type: 'plane', area: 400, normal: NORMALS[found.index], center: NORMALS[found.index].map((c) => c * 10), radius: null, axis: null, descriptor: 'flat face, 400 mm²' }
          : { kind: 'edge', ref: args.ref, type: 'line', length: 20, center: [0, 0, 10], descriptor: 'straight edge, 20 mm' }
    return send({ id, ok: true, result: told })
  }
  if (name === 'nearest') {
    const anchors = (args.anchors ?? []).map(({ part, point }) =>
      part === 'placeholder'
        ? { part, found: true, ref: 'placeholder/F5', point: [point[0], point[1], 10], normal: [0, 0, 1], distance: Math.abs(point[2] - 10), descriptor: 'flat face, 400 mm²', support: 'face' }
        : { part, found: false }
    )
    return send({ id, ok: true, result: { anchors } })
  }
  if (name === 'measure') return measure(id, dir, args)
  // For the tests of the client: anything else is told back.
  return send({ id, ok: true, result: { dir, name, args, pid: process.pid } })
}

let building = null
/** By folder, the word of its last good build. */
const built = new Map()
/** By folder, what the values of that build do to its face prints. */
const builtValues = new Map()
/** By folder, the faces that build's part has. */
const builtFaces = new Map()
/** By folder, whether its model says `# stand-in-nosolids`: the solids of its build cannot be written. */
const builtNoSolids = new Map()
const refused = new Set() // query names already refused once

/** A model with no statement, as the engine reads one; here, only blank lines and comments. */
const saysNothing = (source) => source.split('\n').every((line) => line.trim() === '' || line.trimStart().startsWith('#'))

const marker = (dir, model) => {
  let source = null
  try {
    source = readFileSync(join(dir, model), 'utf8')
  } catch {
    // The tests of the client build folders that are not there.
  }
  const word = /stand-in: (\w+)/.exec(source ?? '')?.[1]
  if (word === undefined && source !== null && saysNothing(source)) return 'empty'
  return word ?? model.replace(/\.py$/, '')
}

/** The tags a model says the map has no range for the faces of: `# stand-in-unnamed: top, ends`. */
const unnamedOf = (dir, model) => {
  try {
    const line = /^# stand-in-unnamed: (.*)$/m.exec(readFileSync(join(dir, model), 'utf8'))?.[1]
    return line === undefined ? [] : line.split(',').map((tag) => tag.trim())
  } catch {
    return []
  }
}

/** Whether the model's source has a line like this: false of a model that is not there. */
const says = (dir, model, line) => {
  try {
    return line.test(readFileSync(join(dir, model), 'utf8'))
  } catch {
    return false
  }
}

/** The layouts a model says it has after the others: `# stand-in-layouts: a, b`. */
const layoutsOf = (dir, model) => {
  try {
    const line = /^# stand-in-layouts: (.*)$/m.exec(readFileSync(join(dir, model), 'utf8'))
    return line ? line[1].split(',').map((one) => one.trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

const hasPrintLine = (dir, model) => {
  try {
    return /^# stand-in-print$/m.test(readFileSync(join(dir, model), 'utf8'))
  } catch {
    return false
  }
}

/** Why the model's `read_item` of its `# stand-in-reads:` line fails, in the engine's words; null when it does not. */
function unread(dir, model, reads = {}) {
  let item
  try {
    item = /^# stand-in-reads: (\S+)$/m.exec(readFileSync(join(dir, model), 'utf8'))?.[1]
  } catch {
    // The tests of the client build folders that are not there.
  }
  if (item === undefined) return null
  if (!Object.hasOwn(reads, item)) return `torno_kernel.items.ReadError:\nread_item('${item}') is not an item this part reads`
  return existsSync(join(reads[item], 'index.json')) ? null : `torno_kernel.items.ReadError:\n${item} has no solids to read yet: it has to be built again`
}

/** The trial that runs. */
let trying = null

function endTrial(kind, message) {
  if (!trying) return
  clearTimeout(trying.timer)
  fail(trying.id, kind, message)
  trying = null
}

function trial({ id, dir, model, overrides = {}, queries = [], reads }) {
  if (building) return fail(id, 'busy', 'a build is running; a trial waits for it')
  if (trying) return fail(id, 'busy', 'another trial is running')
  const word = marker(dir, model)
  if (word === 'no_room') return fail(id, 'no_room', `there is not memory to build ${dir} a second time for a trial without letting a built project go`)
  trying = { id }
  send({ id, event: 'trial.started', pid: process.pid })
  const done = () => {
    trying = null
    if (word === 'bad') return fail(id, 'exception', "name 'WAL' is not defined", { output: '' })
    const why = unread(dir, model, reads)
    if (why !== null) return fail(id, 'exception', why, { output: '' })
    const told = paramsOf(overrides, fieldsOf(dir, model))
    // As the real one: a trial draws nothing, so its scene names no layout as drawn.
    const { glb, refMap, layout, ...tried } = scene(model, told, word)
    const answers = queries.map(({ name, args = {} }) => {
      if (name === 'measure' && MEASURES[args.kind]) return { ok: true, result: { kind: args.kind, exact: true, ...MEASURES[args.kind] } }
      const told = name === 'face' ? null : ofTheCube(name, args, word)
      return told?.result ? { ok: true, result: told.result } : { ok: false, error: { kind: 'bad_request', message: `the stand-in answers no '${name}' in a trial` } }
    })
    send({ id, ok: true, scene: tried, face_prints: word === 'empty' ? { parts: {} } : printsOf(word, valuesDo(told)), answers })
  }
  if (word === 'die') process.exit(3)
  if (word === 'hang') return
  if (word === 'slow') return void (trying.timer = setTimeout(done, 200))
  if (word === 'long') return void (trying.timer = setTimeout(done, 3000))
  done()
}

function build({ id, dir, model, timeout, overrides, reads }) {
  endTrial('cancelled', 'a build started')
  if (building) {
    clearTimeout(building.timer)
    fail(building.id, 'cancelled', 'replaced by a newer build')
  }
  building = { id }
  send({ id, event: 'build.started', pid: process.pid, retired: [] })
  log(`building ${model}`)
  const word = marker(dir, model)
  // Read as the build is asked for, as the word is.
  const told = paramsOf(overrides, fieldsOf(dir, model))
  const faces = facesOf(dir, model)
  const done = () => {
    building = null
    built.set(dir, word)
    builtValues.set(dir, valuesDo(told))
    builtFaces.set(dir, faces)
    builtNoSolids.set(dir, says(dir, model, /^# stand-in-nosolids$/m))
    // An empty model builds to no layout, no part and no glb.
    if (word === 'empty') return send({ id, ok: true, scene: { model, layouts: [], parts: [], ...told, checks: [], seconds: 0.1, output: '' } })
    const asked = { ...told, ...(timeout === undefined ? {} : { timeout }), ...(overrides === undefined ? {} : { sentOverrides: overrides }), ...(reads === undefined ? {} : { sentReads: reads }), ...(hasPrintLine(dir, model) || layoutsOf(dir, model).length > 0 ? { layouts: [...(hasPrintLine(dir, model) ? ['assembly', 'print'] : scene(model, {}, word, faces).layouts), ...layoutsOf(dir, model)] } : {}) }
    const colour = colourOf(dir, model)
    const glb = colour === null ? GLB : colouredGlb(colour)
    // The layouts after the first that the model says, each a `.glb` after the first one in the blob, but `unmeshed`.
    const extra = layoutsOf(dir, model)
    const drawn = extra.filter((layout) => layout !== 'unmeshed')
    const layoutGlbs = Object.fromEntries(drawn.map((layout, at) => [layout, { offset: BLOB.length + glb.length * (at + 1), length: glb.length }]))
    const layoutProblems = extra.includes('unmeshed') ? { unmeshed: 'the layout would not be drawn' } : {}
    const more = extra.length > 0 ? { layoutGlbs, layoutProblems } : {}
    send(
      { id, ok: true, scene: { ...scene(model, asked, word, faces, says(dir, model, /^# stand-in-tags$/m), unnamedOf(dir, model)), glb: { offset: BLOB.length, length: glb.length }, ...more } },
      Buffer.concat([BLOB, glb, ...drawn.map(() => glb)])
    )
  }
  if (word === 'die') process.exit(3)
  const why = unread(dir, model, reads)
  if (why !== null) {
    building = null
    return fail(id, 'exception', why, { output: '' })
  }
  if (word === 'fillet') {
    building = null
    const diagnosis = filletFailed(30, 'local', { index: 0 })
    return fail(id, 'exception', 'Failed creating a fillet with radius of 30', { traceback: 'ValueError: Failed creating a fillet with radius of 30\n', output: '', diagnosis })
  }
  if (word === 'wedged') building.wedged = true
  if (word === 'hang' || word === 'wedged') return
  if (word === 'slow') return void (building.timer = setTimeout(done, 200))
  if (word === 'long') return void (building.timer = setTimeout(done, 3000))
  // What Python's json writes for float('nan') unless told not to: not JSON.
  if (word === 'nan') return void ((building = null), frame(Buffer.from(`{"id":${id},"ok":true,"scene":{"seconds":NaN}}`)))
  if (word === 'bad') {
    building = null
    const traceback = `Traceback (most recent call last):\n  File "${join(dir, model)}", line 3, in <module>\nNameError: name 'WAL' is not defined\n`
    return fail(id, 'exception', "name 'WAL' is not defined", { traceback, output: '' })
  }
  done()
}

/** The engine's queries, each of which is of a build. */
const QUERIES = ['describe', 'nearest', 'measure', 'outline', 'check', 'section', 'refind', 'face_prints', 'selectors', 'try_fillet', 'bed', 'laid_out', 'solids', 'face', 'faces', 'surfaces', 'export','export_check', 'scan_clash', 'scan_deviation', 'scan_section']

/**
 * The import process, `node fake-kernel.mjs scans import <source> <out> [--unit u] [--up a]` or
 * `scans convert <mesh> --from-unit … --to-unit … --from-up … --to-up …`: one line of JSON, its last on stdout, and
 * status 1 where it says no. An import reads only the source's size and bytes: what it writes is a `mesh.bin` of the
 * cube (`engine/src/torno_kernel/scanfile.py`), whatever the source holds. A source that holds `stand-in: cloud` has no
 * triangles.
 */
function scans([command, ...rest]) {
  const flags = {}
  const paths = []
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i]
    else paths.push(rest[i])
  }
  const say = (line) => {
    process.stdout.write(`${JSON.stringify(line)}\n`)
    process.exitCode = line.ok ? 0 : 1
  }
  const refuse = (kind, message) => say({ ok: false, error: { kind, message } })
  const about = (unit, up, assumed) => ({ ok: true, unit, up, assumed, vertices: 8, triangles: 12, bbox: BOX, area: 2400, colours: 'none', reduced: null, seconds: 0.1 })
  if (command === 'convert') return say(about(flags['to-unit'], flags['to-up'], { unit: false, up: false }))
  const [source, out] = paths
  const name = source.split('/').at(-1)
  if (!['.glb', '.gltf', '.obj', '.ply', '.stl'].includes(extname(source).toLowerCase())) return refuse('bad_request', `${name} is not a mesh torno reads: .glb, .gltf, .obj, .ply or .stl`)
  let bytes
  try {
    bytes = readFileSync(source)
  } catch {
    return refuse('unreadable', `${name} could not be read`)
  }
  if (bytes.includes('stand-in: cloud')) return refuse('unreadable', `${name} has no triangles: it is a cloud of points`)
  const head = Buffer.alloc(64)
  head.write('TORNOSCN')
  // The version, the flags (no colours), the vertices and the triangles.
  for (const [i, value] of [1, 0, 8, 12].entries()) head.writeUInt32LE(value, 8 + 4 * i)
  for (const [i, value] of [...BOX.min, ...BOX.max].entries()) head.writeFloatLE(value, 24 + 4 * i)
  for (const stage of ['hashing', 'reading', 'converting', 'writing']) log(`stage: ${stage}`)
  writeFileSync(out, Buffer.concat([head, BLOB.subarray(0, 96 + 144)]))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  say({ ...about(flags.unit ?? 'mm', flags.up ?? 'z', { unit: flags.unit === undefined, up: flags.up === undefined }), source: { bytes: bytes.length, sha256 } })
}

/** Whether a folder of kept solids is there, with each part a query names (`args.parts`). */
function kept({ solidsIn, parts = [] }) {
  try {
    const names = JSON.parse(readFileSync(join(solidsIn, 'index.json'), 'utf8')).parts.map((part) => part.name)
    return parts.every((part) => names.includes(part))
  } catch {
    return false
  }
}

function handle(request) {
  const { id, op, dir, name, args = {} } = request
  if (op === 'build') build(request)
  else if (op === 'trial') trial(request)
  else if (op === 'cancel_trial') endTrial('cancelled', 'cancelled by request')
  else if (op === 'query') {
    if (name === 'always-cancelled' || (name === 'cancelled-once' && !refused.has(name))) {
      refused.add(name)
      fail(id, 'cancelled', 'a newer build replaced the one this query was sent to')
    } else if (name === 'hang') return
    else if (QUERIES.includes(name) && !built.has(dir)) fail(id, 'no_build', `there is no build of ${dir} to query`)
    else if (args.solidsIn !== undefined && !kept(args)) fail(id, 'bad_request', `there are no solids kept in ${args.solidsIn} of the parts asked about`)
    else answer(id, dir, name, args)
  } else if (op === 'cancel') {
    if (!building || building.wedged) return
    clearTimeout(building.timer)
    log('cancelled the running build')
    fail(building.id, 'cancelled', 'cancelled by request')
    building = null
  } else if (op === 'shutdown') {
    if (mode !== 'stubborn') process.exit(0)
  } else fail(id, 'bad_request', `unknown op '${op}'`)
}

if (mode === 'scans') {
  scans(process.argv.slice(3))
  // The rest of this file is the kernel's. What is written to a pipe is gone by now: on Linux those writes do not wait.
  process.exit()
}

if (mode === 'library') {
  // The library's process, `python -m torno_kernel.libserve`: its stand-in is `fake-library.mjs`, which serves until stdin ends.
  await import('./fake-library.mjs')
  await new Promise(() => {})
}

log(`stand-in kernel ${process.pid} starting`)
if (mode === 'die-at-start') {
  log('ModuleNotFoundError: no module named build123d')
  process.exit(1)
}
if (mode === 'env') {
  const { MOLDA_SESSION, MOLDA_SESSION_ID, PYTHONDONTWRITEBYTECODE, UV_PROJECT_ENVIRONMENT } = process.env
  log(`session=${MOLDA_SESSION ?? 'none'} id=${MOLDA_SESSION_ID ?? 'none'} bytecode=${PYTHONDONTWRITEBYTECODE} environment=${UV_PROJECT_ENVIRONMENT}`)
}
if (mode === 'noisy') {
  for (let i = 0; i < 500; i++) log(`line ${i}`)
  process.stderr.write('no newline at the end')
}
if (mode === 'stubborn') {
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
  log(`child ${spawn('sleep', ['30'], { stdio: 'ignore' }).pid}`)
}
if (mode === 'hang-at-start') setInterval(() => {}, 1000)
else send({ event: 'ready', versions: { build123d: '0.13.0', python: '3.12.0' } })

let data = Buffer.alloc(0)
process.stdin.on('data', (chunk) => {
  data = Buffer.concat([data, chunk])
  while (data.length >= 8) {
    const end = 8 + data.readUInt32BE(0) + data.readUInt32BE(4)
    if (data.length < end) break
    const request = JSON.parse(data.toString('utf8', 8, 8 + data.readUInt32BE(0)))
    data = data.subarray(end)
    handle(request)
  }
})
process.stdin.on('end', () => {
  if (mode !== 'stubborn') process.exit(0)
})
