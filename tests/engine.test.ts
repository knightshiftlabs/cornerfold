// The messages between the page and the PDF engine, including when the browser can't deliver one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Message = { id: number; sources: { id: string }[] }
class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  sent: Message[] = []
  failNext = false
  constructor() {
    FakeWorker.all.push(this)
  }
  postMessage(message: Message) {
    if (this.failNext) {
      this.failNext = false
      throw new Error('out of memory')
    }
    this.sent.push(message)
  }
  terminated = false
  terminate() {
    this.terminated = true
  }
}

let engine: typeof import('../src/lib/engine')
let cancel: typeof import('../src/lib/cancel')
const page = { id: 'p1', sourceId: 'a', index: 0, rotation: 0 }
const MB = 1024 * 1024
const worker = () => engine.getWorker() as unknown as FakeWorker
const answer = (message: Message) => worker().onmessage?.({ data: { id: message.id, ok: true, files: [] } })

beforeEach(async () => {
  vi.resetModules() // a fresh engine each time, remembering nothing about earlier tests
  FakeWorker.all = []
  vi.stubGlobal('Worker', FakeWorker)
  engine = await import('../src/lib/engine')
  cancel = await import('../src/lib/cancel')
  const { useStore } = await import('../src/lib/store')
  useStore.setState({ sources: { a: { id: 'a', name: 'a', kind: 'pdf', bytes: new Uint8Array(10), pageCount: 1 } }, pages: [page] })
})

describe('sending a job to the PDF engine', () => {
  it('sends each file once, however many jobs use it', async () => {
    const first = engine.runJob('merge', [page], 'out')
    answer(worker().sent[0])
    await first
    const second = engine.runJob('merge', [page], 'out')
    answer(worker().sent[1])
    await second
    expect(worker().sent.map((m) => m.sources.length)).toEqual([1, 0])
  })

  it('when the browser can’t send it: says so, and sends the files again next time, since the engine never got them (regression)', async () => {
    worker().failNext = true
    await expect(engine.runJob('merge', [page], 'out')).rejects.toThrow('out of memory')
    expect(worker().sent).toHaveLength(0)

    const retry = engine.runJob('merge', [page], 'out')
    expect(worker().sent[0].sources.map((s) => s.id)).toEqual(['a']) // before the fix this was empty, and the job failed
    answer(worker().sent[0])
    await expect(retry).resolves.toMatchObject({ files: [] })
  })

  it('a password check that can’t be sent fails cleanly too', async () => {
    worker().failNext = true
    await expect(engine.unlockInWorker(new Uint8Array(4), 'secret')).rejects.toThrow('out of memory')
  })
})

describe('stopping a job: Cancel, and a job that never finishes', () => {
  const settled = (p: Promise<unknown>) => p.then(() => 'resolved', (e) => (e as Error).name + ': ' + (e as Error).message)

  it('Cancel ends the engine, tells the job it was stopped, and gives the memory back', async () => {
    const job = engine.runJob('merge', [page], 'out')
    const first = worker()
    cancel.cancelWork()
    expect(await settled(job)).toBe('CancelledError: Stopped.')
    expect(first.terminated).toBe(true)
  })

  it('the next job after a cancel starts a fresh engine and sends its files again', async () => {
    const stopped = engine.runJob('merge', [page], 'out')
    const first = worker()
    cancel.cancelWork()
    await settled(stopped)
    cancel.clearCancel() // the job’s bar closes, as it does when its code finishes
    const next = engine.runJob('merge', [page], 'out')
    const second = worker()
    expect(second).not.toBe(first)
    expect(second.sent[0].sources.map((s) => s.id)).toEqual(['a'])
    answer(second.sent[0])
    await expect(next).resolves.toMatchObject({ files: [] })
  })

  it('closing a window (stopAll) stops the work but does not count as a Cancel press', async () => {
    const job = engine.runJob('compress', [page], 'out')
    cancel.stopAll()
    expect(await settled(job)).toBe('CancelledError: Stopped.')
    expect(cancel.cancelRequested()).toBe(false)
  })

  it('a job started after Cancel was pressed, by a loop that did not notice, does not start', async () => {
    cancel.cancelWork()
    await expect(engine.runJob('merge', [page], 'out')).rejects.toMatchObject({ name: 'CancelledError' })
    expect(FakeWorker.all).toHaveLength(0) // not even an engine was made
  })

  it('Cancel with nothing running leaves the idle engine alone', async () => {
    const job = engine.runJob('merge', [page], 'out')
    const w = worker()
    answer(w.sent[0])
    await job
    cancel.stopAll()
    expect(w.terminated).toBe(false)
  })

  describe('the time limit', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it('gives up on a job that never answers, with a message that says what to try', async () => {
      const job = settled(engine.runJob('merge', [page], 'out'))
      const w = worker()
      await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(10) - 1)
      expect(w.terminated).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      expect(await job).toBe('Error: ' + cancel.TOO_SLOW)
      expect(w.terminated).toBe(true)
      expect(cancel.TOO_SLOW).toMatch(/fewer pages or a smaller file/)
    })

    it('says how far a watched job has come, and still waits for its answer', async () => {
      const heard: number[] = []
      const job = engine.runJob('merge', [page], 'out', undefined, (part) => heard.push(part))
      const w = worker()
      const { id, watched } = w.sent[0] as unknown as { id: number; watched?: boolean }
      expect(watched).toBe(true)
      w.onmessage!({ data: { id, part: 0.25 } } as MessageEvent)
      w.onmessage!({ data: { id, part: 0.5 } } as MessageEvent)
      expect(heard).toEqual([0.25, 0.5])
      answer(w.sent[0])
      await expect(job).resolves.toBeDefined()
    })

    it('a job that finishes in time is never cut off afterwards', async () => {
      const job = engine.runJob('merge', [page], 'out')
      const w = worker()
      answer(w.sent[0])
      await job
      await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(10) * 2)
      expect(w.terminated).toBe(false)
    })

    it('big files get longer: a 100 MB file is still working when a small one would have been stopped', async () => {
      const { useStore } = await import('../src/lib/store')
      useStore.setState({ sources: { a: { id: 'a', name: 'a', kind: 'pdf', bytes: { length: 100 * MB, slice: () => new Uint8Array(1) } as unknown as Uint8Array, pageCount: 1 } } })
      const job = settled(engine.runJob('merge', [page], 'out'))
      const w = worker()
      await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(10) + 1000)
      expect(w.terminated).toBe(false)
      await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(100 * MB))
      expect(await job).toBe('Error: ' + cancel.TOO_SLOW)
    })

    it('a stuck password check is given up on too, and the engine is replaced', async () => {
      const check = settled(engine.unlockInWorker(new Uint8Array(4), 'x'))
      const w = worker()
      await vi.advanceTimersByTimeAsync(cancel.jobLimitMs(4) + 1)
      expect(await check).toBe('Error: ' + cancel.TOO_SLOW)
      expect(w.terminated).toBe(true)
    })
  })
})
