// A Word file is a zip. These are zips built to do harm: small files that unpack to more than a device can hold.
import { describe, expect, it } from 'vitest'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { boundedZip, ZipTooLargeError } from '../src/lib/safeZip'
import { readWord } from '../src/lib/wordRead'
import { sampleDocx } from './helpers/word'

/** Rewrites every place the zip states the size `from`, so it claims to unpack to `to`. */
function lie(zip: Uint8Array, from: number, to: number) {
  const out = zip.slice()
  const v = new DataView(out.buffer)
  let changed = 0
  for (let i = 0; i + 4 <= out.length; i++)
    if (v.getUint32(i, true) === from) {
      v.setUint32(i, to, true)
      changed++
    }
  expect(changed).toBeGreaterThan(0)
  return out
}

describe('unpacking a Word file under a limit', () => {
  it('leaves an ordinary file’s contents exactly as they were', async () => {
    const original = await sampleDocx()
    expect(unzipSync(boundedZip(original))).toEqual(unzipSync(original))
  })

  it('refuses a zip bomb from its stated size, before unpacking any of it', () => {
    const bomb = zipSync({ 'word/document.xml': strToU8('<x/>'), 'word/media/a.bin': new Uint8Array(30_000_000) }, { level: 9 })
    expect(bomb.length).toBeLessThan(100_000) // 30 MB in under 100 KB
    expect(() => boundedZip(bomb, { total: 20_000_000, xml: 20_000_000 })).toThrow(ZipTooLargeError)
  })

  it('adds the parts up, so many small ones can’t get round the limit', () => {
    const parts = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${i}.bin`, new Uint8Array(1_000_000)]))
    expect(() => boundedZip(zipSync(parts, { level: 9 }), { total: 20_000_000, xml: 20_000_000 })).toThrow(ZipTooLargeError)
  })

  it('a zip that lies about its size never gets more room than it asked for', () => {
    const real = 5_000_000
    const liar = lie(zipSync({ 'word/document.xml': new Uint8Array(real).fill(32) }, { level: 9 }), real, 100)
    let most = 0
    try {
      most = Math.max(...Object.values(unzipSync(boundedZip(liar))).map((p) => p.length))
    } catch (e) {
      expect(String(e)).not.toMatch(/memory|allocation/i)
    }
    expect(most).toBeLessThanOrEqual(100)
  })

  it('refuses one enormous text part, though the whole would fit', () => {
    const zip = zipSync({ 'word/document.xml': new Uint8Array(3_000_000) }, { level: 9 })
    expect(() => boundedZip(zip, { total: 100_000_000, xml: 1_000_000 })).toThrow(ZipTooLargeError)
  })

  it('reading a Word file says so, rather than calling it damaged', async () => {
    const bomb = zipSync({ 'word/document.xml': new Uint8Array(70 * 1024 * 1024) }, { level: 9 })
    await expect(readWord(bomb)).rejects.toBeInstanceOf(ZipTooLargeError)
  })
})
