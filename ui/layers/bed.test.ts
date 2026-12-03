import type * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type UiRig, uiRig } from '../uiRig'
import { registerBedLayer } from './bed'

let one: UiRig
let attach: Parameters<UiRig['attach']>[0]
let bed: [number, number] | null

beforeEach(() => {
  one = uiRig()
  bed = [220, 200]
  one.answers.layout = () => ({ build: 1, printed: { bed, parts: [] } })
  Object.assign(one.host.scene, { layers: { register: (kind: string, def: { attach: typeof attach }) => (expect(kind).toBe('part'), (attach = def.attach)) } })
  registerBedLayer(one.host)
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
const scene = (alternate: string | null) => one.attach(attach, undefined, alternate)
const corners = (group: THREE.Group): number[][] => {
  const at = (group.getObjectByName('bed') as THREE.Line).geometry.getAttribute('position')
  return Array.from({ length: at.count }, (_, i) => [at.getX(i), at.getY(i), at.getZ(i)])
}

describe('the bed outline', () => {
  it("draws the bed's outline about the origin, at z = 0, where the scene draws As printed", async () => {
    const { group, detach } = scene('printables')
    await settled()
    expect(corners(group)).toEqual([[-110, -100, 0], [110, -100, 0], [110, 100, 0], [-110, 100, 0]])
    detach()
    expect(group.children).toEqual([])
  })

  it('draws none on the main content, and none with no bed size known', async () => {
    const main = scene(null)
    await settled()
    expect(main.group.children).toEqual([])
    bed = null
    const unsized = scene('printables')
    await settled()
    expect(unsized.group.children).toEqual([])
  })

  it('has it at once in a scene that comes after, which a picture waits for nothing of', async () => {
    scene(null)
    await settled()
    expect(scene('printables').group.getObjectByName('bed')).toBeDefined()
  })

  it("follows a newer build's bed", async () => {
    const drawn = scene('printables')
    await settled()
    bed = [100, 100]
    drawn.built(2)
    await vi.waitFor(() => expect(corners(drawn.group)[0]).toEqual([-50, -50, 0]))
    expect(drawn.group.children).toHaveLength(1)
  })
})
