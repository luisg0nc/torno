import { describe, expect, it } from 'vitest'
import { encodeFrame, FrameDecoder } from './frames'

describe('frames', () => {
  it('lays a frame out as two big-endian lengths, the JSON header and the blob', () => {
    const frame = encodeFrame({ a: 1 }, new Uint8Array([9, 8, 7]))
    expect(frame.readUInt32BE(0)).toBe(7)
    expect(frame.readUInt32BE(4)).toBe(3)
    expect(frame.toString('utf8', 8, 15)).toBe('{"a":1}')
    expect([...frame.subarray(15)]).toEqual([9, 8, 7])
  })

  it('round-trips a header and a blob', () => {
    const header = { id: 3, op: 'build', dir: '/tmp/peça' }
    const frames = new FrameDecoder().push(encodeFrame(header, new Uint8Array([1, 2, 3, 4, 5])))
    expect(frames).toHaveLength(1)
    expect(frames[0].header).toEqual(header)
    expect([...frames[0].blob]).toEqual([1, 2, 3, 4, 5])
  })

  it('reassembles a frame split across chunks, even inside its prefix', () => {
    const frame = encodeFrame({ id: 1, ok: true }, new Uint8Array(100).fill(7))
    const decoder = new FrameDecoder()
    expect(decoder.push(frame.subarray(0, 5))).toEqual([])
    expect(decoder.push(frame.subarray(5, 40))).toEqual([])
    const frames = decoder.push(frame.subarray(40))
    expect(frames.map((f) => f.header)).toEqual([{ id: 1, ok: true }])
    expect(frames[0].blob.length).toBe(100)
    expect(frames[0].blob.every((b) => b === 7)).toBe(true)
  })

  it('decodes the frames of one chunk and keeps the start of the next', () => {
    const [a, b, c] = [encodeFrame({ n: 1 }, new Uint8Array([1])), encodeFrame({ n: 2 }), encodeFrame({ n: 3 }, new Uint8Array([4, 5]))]
    const decoder = new FrameDecoder()
    const first = decoder.push(Buffer.concat([a, b, c.subarray(0, 3)]))
    expect(first.map((f) => f.header)).toEqual([{ n: 1 }, { n: 2 }])
    expect(first.map((f) => f.blob.length)).toEqual([1, 0])
    const second = decoder.push(c.subarray(3))
    expect(second.map((f) => f.header)).toEqual([{ n: 3 }])
    expect([...second[0].blob]).toEqual([4, 5])
  })

  it('writes a blob length of 0 for no blob, given or omitted', () => {
    for (const frame of [encodeFrame({ e: 'x' }), encodeFrame({ e: 'x' }, new Uint8Array(0))]) {
      expect(frame.readUInt32BE(4)).toBe(0)
      expect(new FrameDecoder().push(frame)[0].blob.length).toBe(0)
    }
  })

  it('gives a header that is not JSON as null and carries on', () => {
    // What Python writes for a NaN unless told not to is refused the same way.
    for (const words of ['{x', '{"seconds":NaN}']) {
      const prefix = Buffer.alloc(8)
      prefix.writeUInt32BE(words.length, 0)
      const frames = new FrameDecoder().push(Buffer.concat([prefix, Buffer.from(words), encodeFrame({ n: 2 })]))
      expect(frames.map((f) => f.header)).toEqual([null, { n: 2 }])
    }
  })
})
