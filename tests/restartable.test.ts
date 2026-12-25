// An engine that may stop answering: every wait ends, a fresh engine is tried, and Cancel really stops it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cancelWork, CancelledError, clearCancel, TOO_SLOW } from '../src/lib/cancel'
import { restartable } from '../src/lib/restartable'

const LIMITS = [1000, 5000]
const never = () => new Promise<never>(() => {})
function engines() {
  const started: number[] = []
  const stopped: number[] = []
  const r = restartable(
    () => (started.push(started.length + 1), started.length),
    (n) => void stopped.push(n),
    LIMITS,
  )
  return { ...r, started, stopped }
}
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  clearCancel()
})

describe('an engine that may stop answering', () => {
  it('is started once, when first needed, and kept', async () => {
    const e = engines()
    expect([e.peek(), e.started.length]).toEqual([null, 0])
    expect(await e.use(async (n) => n * 10)).toBe(10)
    expect(await e.use(async (n) => n * 10)).toBe(10)
    expect([e.started, e.stopped]).toEqual([[1], []])
  })
  it('that goes silent is replaced, and the step done again', async () => {
    const e = engines()
    const answer = e.use((n) => (n === 1 ? never() : Promise.resolve(`from ${n}`)))
    await vi.advanceTimersByTimeAsync(999)
    expect(e.stopped).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(await answer).toBe('from 2')
    expect(e.stopped).toEqual([1])
  })
  it('that goes silent twice is given up on, and says so', async () => {
    const e = engines()
    const answer = e.use(never).catch((x: Error) => x.message)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await answer).toBe(TOO_SLOW)
    expect(e.stopped).toEqual([1, 2])
    expect(await e.use(async (n) => n)).toBe(3) // and the next thing asked of it works
  })
  it('ends at once on Cancel, for everyone waiting, without another try', async () => {
    const e = engines()
    const waiting = [e.use(never), e.use(never)].map((p) => p.catch((x) => x))
    cancelWork()
    for (const w of await Promise.all(waiting)) expect(w).toBeInstanceOf(CancelledError)
    expect([e.started, e.stopped]).toEqual([[1], [1]])
  })
  it('a step that only lost its engine to another one’s trouble is done again, however often', async () => {
    const e = engines()
    const stuck = e.use(never).catch((x: Error) => x.message)
    await vi.advanceTimersByTimeAsync(900)
    let tries = 0
    const other = e.use((n) => (tries++, n < 3 ? new Promise<number>((done) => setTimeout(() => done(n), 100_000)) : Promise.resolve(n)))
    await vi.advanceTimersByTimeAsync(7000)
    expect(await stuck).toBe(TOO_SLOW)
    expect(await other).toBe(3)
    expect(tries).toBe(3)
  })
  it('can be ended by whoever uses it, and a step can have limits of its own', async () => {
    const e = engines()
    const waiting = e.use(never).catch((x: Error) => x.message)
    e.end(new Error('closed'))
    expect(await waiting).toBe('closed')
    e.end(new Error('nothing to close'))
    const quick = e.use(never, [10, 20]).catch((x: Error) => x.message)
    await vi.advanceTimersByTimeAsync(31)
    expect(await quick).toBe(TOO_SLOW)
  })
  it('its ordinary errors come through as they are, and don’t cost the engine', async () => {
    const e = engines()
    await expect(e.use(() => Promise.reject(new Error('bad page')))).rejects.toThrow('bad page')
    expect([e.started, e.stopped]).toEqual([[1], []])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(e.stopped).toEqual([]) // no timer is left running
  })
})
