import { describe, expect, it } from 'vitest'
import { plain } from '../src/lib/bytes'

describe('plain: bytes typed for Blob, ImageData and crypto', () => {
  it('hands back the very same array when it sits in an ordinary buffer (no copy)', () => {
    const b = new Uint8Array([1, 2, 3])
    expect(plain(b)).toBe(b)
    const c = new Uint8ClampedArray([4, 5])
    expect(plain(c)).toBe(c)
  })

  it('copies bytes out of shared memory, keeping the kind of array and every byte', () => {
    const shared = new Uint8Array(new SharedArrayBuffer(3))
    shared.set([7, 8, 9])
    const out = plain(shared)
    expect(out).not.toBe(shared)
    expect(out.buffer).toBeInstanceOf(ArrayBuffer)
    expect([...out]).toEqual([7, 8, 9])
    const clamped = new Uint8ClampedArray(new SharedArrayBuffer(2))
    clamped.set([250, 1])
    const outC = plain(clamped)
    expect(outC).toBeInstanceOf(Uint8ClampedArray)
    expect([...outC]).toEqual([250, 1])
  })
})
