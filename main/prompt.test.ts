import type { MainHost, ProjectRef, SessionPart } from '@molda/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { TornoCtx } from './context'
import { contributePrompt, PROMPT_LIMIT, tornoPrompt } from './prompt'

const project: ProjectRef = { id: 'p1', dir: '/projects/lamp', name: 'lamp' }

function setUp(...lines: TornoCtx['lines']) {
  const parts: SessionPart[] = []
  const log = vi.fn()
  const host = { session: { contribute: (part: SessionPart) => void parts.push(part) }, log } as unknown as MainHost
  const ctx = { host, lines } as unknown as TornoCtx
  return { ctx, parts, log }
}

const say =
  (...words: string[]) =>
  async (): Promise<string[]> =>
    words

describe("torno's lines in a prompt", () => {
  it('is nothing while no area says anything', async () => {
    expect(await tornoPrompt(setUp().ctx, project)).toBe('')
    expect(await tornoPrompt(setUp(say(), say('')).ctx, project)).toBe('')
  })

  it('joins the lines of two areas in the order they were added, however long each takes', async () => {
    let finish!: () => void
    const held = new Promise<void>((done) => (finish = done))
    const slow = async (): Promise<string[]> => {
      await held
      return ['first, one', 'first, two']
    }
    const { ctx } = setUp(slow, say('second'))
    const told = tornoPrompt(ctx, project)
    finish()
    expect(await told).toBe('first, one\nfirst, two\nsecond')
  })

  it('hands each area the project', async () => {
    const area = vi.fn(say('x'))
    await tornoPrompt(setUp(area).ctx, project)
    expect(area).toHaveBeenCalledWith(project)
  })

  it("is cut at 2000 characters, the host's limit for a toolkit", async () => {
    expect(PROMPT_LIMIT).toBe(2000)
    const whole = await tornoPrompt(setUp(say('a'.repeat(1500)), say('b'.repeat(499))).ctx, project)
    expect(whole).toBe(`${'a'.repeat(1500)}\n${'b'.repeat(499)}`)
    const cut = await tornoPrompt(setUp(say('a'.repeat(1500)), say('b'.repeat(500))).ctx, project)
    expect(cut).toHaveLength(2000)
    expect(cut.endsWith('b…')).toBe(true)
  })

  it("loses only the lines of an area that fails, and logs why", async () => {
    const broken = async (): Promise<string[]> => {
      throw new Error('no such file')
    }
    const { ctx, log } = setUp(say('before'), broken, say('after'))
    expect(await tornoPrompt(ctx, project)).toBe('before\nafter')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('no such file'))
  })

  it("is contributed to the session, with the lines added after it was", async () => {
    const { ctx, parts } = setUp()
    contributePrompt(ctx)
    ctx.lines.push(say('later'))
    expect(parts).toHaveLength(1)
    expect(await parts[0].promptContext!(project, 'make a box')).toBe('later')
  })
})
