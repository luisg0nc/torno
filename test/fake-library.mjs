// A stand-in for the library's process, `python -m torno_kernel.libserve`, which `fake-kernel.mjs library` runs. It
// speaks the same frames as `engine/src/torno_kernel/libserve.py` and answers a library of four families that is the same
// every time.
//
//   search        every word of the query must be in a family's name, line or group; an empty query lists them all, in this
//                 order. `limit` cuts the answer and `more` counts what it left out.
//                 A query of `hang` is never answered, and one of `die` ends the process with status 3.
//   describe      the words and the sentence of a family; an entry it has none of is a `no_entry`.
//   preview       the placeholder cube as `preview.glb` in `out`. `pipe/Pipe` is `failed`, and `bearing/Bearing` writes
//                 nothing but is answered all the same.
//   preview_part  the same for a shelf part, unless its `part.py` says `stand-in: bad`.
//   shutdown      leaves.
// Every request it is asked is written to stderr as one line, `asked <op> <json>`.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const GLB = readFileSync(new URL('placeholder.glb', import.meta.url))

const FAMILIES = [
  { id: 'fastener/SocketHeadCapScrew', name: 'Socket head cap screw', line: 'High-strength screw with a hex socket. Sizes M1.6 to M64 (M5 among them) and #0 to 1 in.', group: 'Screws' },
  { id: 'fastener/HexNut', name: 'Hex nut', line: 'A six-sided nut. Sizes M1.6 to M64.', group: 'Nuts' },
  { id: 'bearing/SingleRowDeepGrooveBallBearing', name: 'Single row deep groove ball bearing', line: 'A radial ball bearing. Sizes M3-10-4 to M120-180-28.', group: 'Bearings' },
  { id: 'pipe/Pipe', name: 'Pipe', line: 'A pipe of a standard size along a path.', group: 'Pipes' }
]

const WORDS = {
  'fastener/SocketHeadCapScrew': [
    'Socket head cap screw, a family of bd_warehouse fastener module.',
    'Parameters (lengths in millimetres):',
    '- size, text, one of the sizes of the type chosen (for iso4762: M1.6-0.35, M2-0.4, M5-0.8, M6-1)',
    '- length, number, in millimetres',
    '- fastener_type, one of asme_b18.3, iso4762, default iso4762'
  ].join('\n')
}

function frame(header, blob = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(header), 'utf8')
  const prefix = Buffer.alloc(8)
  prefix.writeUInt32BE(json.length, 0)
  prefix.writeUInt32BE(blob.length, 4)
  process.stdout.write(Buffer.concat([prefix, json, blob]))
}

const reply = (id, result) => frame({ id, ok: true, result })
const fail = (id, kind, message) => frame({ id, ok: false, error: { kind, message } })

function handle(request) {
  const { id, op } = request
  process.stderr.write(`asked ${op} ${JSON.stringify(request)}\n`)
  if (op === 'search') {
    if (request.query === 'hang') return
    if (request.query === 'die') process.exit(3)
    const words = request.query.toLowerCase().split(/\s+/).filter(Boolean)
    const matched = FAMILIES.filter((one) => words.every((word) => `${one.name} ${one.line} ${one.group}`.toLowerCase().includes(word)))
    const entries = matched.slice(0, request.limit).map(({ id: entry, name, line, group }) => ({ id: entry, name, line, group }))
    return reply(id, { entries, more: Math.max(0, matched.length - request.limit) })
  }
  if (op === 'describe') {
    const one = FAMILIES.find((family) => family.id === request.entry)
    if (!one) return fail(id, 'no_entry', `the library has no entry '${request.entry}'`)
    return reply(id, { words: WORDS[one.id] ?? `${one.name}.`, use: `Model it with bd_warehouse: \`${one.id}\`.` })
  }
  if (op === 'preview') {
    if (request.entry === 'pipe/Pipe') return fail(id, 'failed', 'ValueError: No pipe data')
    if (request.entry === 'bearing/Bearing') return reply(id, { glb: 'preview.glb' })
    if (!FAMILIES.some((family) => family.id === request.entry)) return fail(id, 'no_entry', `the library has no entry '${request.entry}'`)
    writeFileSync(join(request.out, 'preview.glb'), GLB)
    return reply(id, { glb: 'preview.glb' })
  }
  if (op === 'preview_part') {
    if (readFileSync(join(request.dir, 'part.py'), 'utf8').includes('stand-in: bad')) return fail(id, 'failed', 'RuntimeError: no')
    writeFileSync(join(request.out, 'preview.glb'), GLB)
    return reply(id, { glb: 'preview.glb' })
  }
  if (op === 'shutdown') process.exit(0)
  fail(id, 'bad_request', `unknown op '${op}'`)
}

frame({ event: 'ready' })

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
process.stdin.on('end', () => process.exit(0))
