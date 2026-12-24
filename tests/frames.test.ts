// Drawing goes on when a tab gets no frames.
import { describe, expect, it, vi } from 'vitest'
import { keepDrawing } from '../src/lib/frames'

const tab = (hidden: boolean, frames: boolean) => {
  const asked: FrameRequestCallback[] = []
  const w = {
    document: { hidden },
    performance,
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
    requestAnimationFrame: (f: FrameRequestCallback) => (frames && setTimeout(() => f(1), 5), asked.push(f)),
    cancelAnimationFrame: vi.fn(),
  }
  keepDrawing(w as never)
  return { w, asked }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('steps of drawing', () => {
  it('run once, with a frame, in a tab that is seen', async () => {
    const step = vi.fn()
    tab(false, true).w.requestAnimationFrame(step)
    await wait(320)
    expect(step).toHaveBeenCalledTimes(1)
  })
  it('run straight away in a hidden tab, and soon in one that gets no frames', async () => {
    const [hidden, starved] = [vi.fn(), vi.fn()]
    tab(true, false).w.requestAnimationFrame(hidden)
    tab(false, false).w.requestAnimationFrame(starved)
    await wait(50)
    expect(hidden).toHaveBeenCalledTimes(1)
    expect(starved).not.toHaveBeenCalled()
    await wait(300)
    expect(starved).toHaveBeenCalledTimes(1)
  })
  it('do not run once called off', async () => {
    for (const hidden of [true, false]) {
      const { w } = tab(hidden, true)
      const step = vi.fn()
      w.cancelAnimationFrame(w.requestAnimationFrame(step))
      await wait(320)
      expect(step).not.toHaveBeenCalled()
    }
  })
})
