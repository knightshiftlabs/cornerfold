// @vitest-environment jsdom
// When the PDF engines start: at the first sign of use, or a few seconds after the page has loaded, and only once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WARM_AFTER_LOAD_MS, warmUpSoon } from '../src/lib/warm'

describe('starting the PDF engines', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('waits a few seconds after the page has loaded, not just for the first idle moment', () => {
    const start = vi.fn()
    warmUpSoon(start) // in the test page, loading is already complete
    vi.advanceTimersByTime(WARM_AFTER_LOAD_MS - 1)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it.each(['pointerdown', 'touchstart', 'keydown', 'dragenter'])('starts at once on %s, and only once', (sign) => {
    const start = vi.fn()
    warmUpSoon(start)
    window.dispatchEvent(new Event(sign))
    expect(start).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(WARM_AFTER_LOAD_MS * 2)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('counts the seconds from when the page finishes loading', () => {
    const start = vi.fn()
    const win = Object.assign(new EventTarget(), { document: { readyState: 'loading' } }) as unknown as Window
    warmUpSoon(start, win)
    vi.advanceTimersByTime(WARM_AFTER_LOAD_MS * 2)
    expect(start).not.toHaveBeenCalled()
    win.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(WARM_AFTER_LOAD_MS)
    expect(start).toHaveBeenCalledTimes(1)
  })
})
