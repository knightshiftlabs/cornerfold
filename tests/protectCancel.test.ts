// Locking a file can be stopped, and gives up on its own if it never finishes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  terminated = false
  constructor() {
    FakeWorker.all.push(this)
  }
  postMessage() {}
  terminate() {
    this.terminated = true
  }
}

let protect: typeof import('../src/lib/protect')
let cancel: typeof import('../src/lib/cancel')
const OPTIONS = { password: 'secret' }
const settled = (p: Promise<unknown>) => p.then(() => 'resolved', (e) => (e as Error).name + ': ' + (e as Error).message)

beforeEach(async () => {
  vi.resetModules()
  FakeWorker.all = []
  vi.stubGlobal('Worker', FakeWorker)
  protect = await import('../src/lib/protect')
  cancel = await import('../src/lib/cancel')
})
afterEach(() => void vi.useRealTimers())

describe('locking a file with a password: stopping it', () => {
  it('Cancel ends the locking engine and tells the caller it was stopped', async () => {
    const job = protect.protectPdf(new Uint8Array(10), OPTIONS)
    cancel.cancelWork()
    expect(await settled(job)).toBe('CancelledError: Stopped.')
    expect(FakeWorker.all[0].terminated).toBe(true)
  })

  it('a finished job is not stopped by a later Cancel, and takes itself off the list', async () => {
    const job = protect.protectPdf(new Uint8Array(10), OPTIONS)
    const w = FakeWorker.all[0]
    w.onmessage?.({ data: { ok: true, bytes: new Uint8Array([1, 2, 3]) } })
    await expect(job).resolves.toEqual(new Uint8Array([1, 2, 3]))
    expect(w.terminated).toBe(true) // ended after answering, as before
    cancel.cancelWork() // must not throw or reject anything
  })

  it('an error from the engine still reaches the caller, and ends it', async () => {
    const job = protect.protectPdf(new Uint8Array(10), OPTIONS)
    FakeWorker.all[0].onmessage?.({ data: { ok: false, error: 'bad file' } })
    expect(await settled(job)).toBe('Error: bad file')
    expect(FakeWorker.all[0].terminated).toBe(true)
  })

  it('an engine that cannot start says so', async () => {
    const job = protect.protectPdf(new Uint8Array(10), OPTIONS)
    FakeWorker.all[0].onerror?.()
    expect(await settled(job)).toMatch(/could not start/)
  })

  it('gives up on a job that never finishes', async () => {
    vi.useFakeTimers()
    const job = settled(protect.protectPdf(new Uint8Array(10), OPTIONS))
    await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(10) + 1)
    expect(await job).toBe('Error: ' + cancel.TOO_SLOW)
    expect(FakeWorker.all[0].terminated).toBe(true)
  })

  it('a job that answers in time is not cut off afterwards (no second answer, no error)', async () => {
    vi.useFakeTimers()
    const job = protect.protectPdf(new Uint8Array(10), OPTIONS)
    FakeWorker.all[0].onmessage?.({ data: { ok: true, bytes: new Uint8Array(1) } })
    await job
    await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(10) * 2)
    expect(FakeWorker.all[0].terminated).toBe(true)
  })
})
