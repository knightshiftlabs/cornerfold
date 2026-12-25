// Asking for iPhone photos to be decoded: the browser first, then the decoder here, one photo at a time, which goes away
// when there are no more.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class Pretend {
  static all: Pretend[] = []
  asked: { id: number; bytes: Uint8Array }[] = []
  ended = false
  onmessage: ((e: { data: object }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    Pretend.all.push(this)
  }
  postMessage = (m: { id: number; bytes: Uint8Array }) => void this.asked.push(m)
  terminate = () => void (this.ended = true)
  answer = (more: object, which = this.asked.length - 1) => this.onmessage!({ data: { id: this.asked[which].id, ...more } })
}
vi.mock('../src/lib/platform', () => ({ heicWorker: () => new Pretend() }))
const { decodePicture, NoDecoderError } = await import('../src/lib/heic')
const { cancelWork, clearCancel, isCancelled } = await import('../src/lib/cancel')

const heic = (n = 0) => new Blob([readFileSync('tests/fixtures/photo-see-through.heic'), new Uint8Array(n)])
const settle = () => vi.advanceTimersByTimeAsync(5)
const now = () => Pretend.all.at(-1)!

describe('decoding a picture', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Pretend.all = []
    vi.stubGlobal('createImageBitmap', async () => {
      throw new DOMException('no', 'InvalidStateError')
    })
  })
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(10_000)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    clearCancel()
  })

  it('is the browser’s work when it can do it', async () => {
    vi.stubGlobal('createImageBitmap', async (_: Blob, o: object) => ({ by: 'browser', o }))
    expect(await decodePicture(heic())).toEqual({ by: 'browser', o: { imageOrientation: 'from-image' } })
    expect(Pretend.all).toEqual([])
  })
  it('a picture of another kind that the browser refuses is refused', async () => {
    await expect(decodePicture(new Blob(['not a picture at all']))).rejects.toThrow('no')
    expect(Pretend.all).toEqual([])
  })
  it('one photo at a time, with one decoder, ended a little after the last', async () => {
    const [a, b] = [decodePicture(heic(1)), decodePicture(heic(2))]
    await settle()
    expect([Pretend.all.length, now().asked.length]).toEqual([1, 1])
    now().answer({ bitmap: 'first' })
    expect(await a).toBe('first')
    await settle()
    expect(now().asked.map((m) => m.bytes.length)).toEqual([5242, 5243])
    now().answer({ bitmap: 'second' })
    expect(await b).toBe('second')
    await vi.advanceTimersByTimeAsync(3000)
    expect(now().ended).toBe(false)
    const c = decodePicture(heic()) // one more, before it was let go
    await vi.advanceTimersByTimeAsync(3000)
    expect([Pretend.all.length, now().ended]).toEqual([1, false])
    now().answer({ bitmap: 'third' })
    await c
    await vi.advanceTimersByTimeAsync(4100)
    expect(now().ended).toBe(true)
  })
  it('a photo that is broken doesn’t stop the next', async () => {
    const [a, b] = [decodePicture(heic()), decodePicture(heic())]
    const said = expect(a).rejects.toThrow('This picture')
    await settle()
    now().answer({ error: 'This picture can’t be decoded.' })
    await said
    await settle()
    now().answer({ bitmap: 'fine' })
    expect(await b).toBe('fine')
  })
  it('a decoder that can’t be fetched is told apart from a broken photo', async () => {
    for (const fail of [() => now().answer({ missing: true }), () => now().onerror!()]) {
      const said = expect(decodePicture(heic())).rejects.toBeInstanceOf(NoDecoderError)
      await settle()
      fail()
      await said
    }
  })
  it('Cancel ends it, and the next photo gets a fresh one', async () => {
    const a = decodePicture(heic())
    const said = expect(a).rejects.toSatisfy(isCancelled)
    await settle()
    cancelWork()
    await said
    expect(now().ended).toBe(true)
    const b = decodePicture(heic())
    await settle()
    expect(Pretend.all.length).toBe(2)
    now().answer({ bitmap: 'fresh' })
    expect(await b).toBe('fresh')
  })
})
