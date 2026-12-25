// Word files built to keep the engine busy without end, or to claim more than can be held.
import { describe, expect, it } from 'vitest'
import { layOut, mostThatFit } from '../src/lib/wordLayout'
import { formatNumber } from '../src/lib/wordNumbering'
import { TOO_LONG } from '../src/lib/fileTrouble'
import type { Block, Setup } from '../src/lib/wordRead'
import { pdfText } from './helpers/word'
import { installBrowserImageApis } from './helpers/canvas'

installBrowserImageApis()
const section = { size: [612, 792], margins: { top: 72, right: 72, bottom: 72, left: 72 }, header: 36, footer: 36, start: 'page', titlePage: false, columns: [], headers: {}, footers: {} }
const setup = { size: [612, 792], margins: section.margins, base: 11, serif: false, evenAndOdd: false, sections: [section] } as unknown as Setup
const para = (text: string): Block => ({ kind: 'para', level: 0, spans: [{ text }] }) as unknown as Block

describe('the most that fits', () => {
  it('is what trying every length would give, and takes few tries', () => {
    for (const count of [0, 1, 2, 3, 7, 8, 9, 100, 5_000_000])
      for (const limit of [0, 1, 2, 3, 4, 7, 8, 9, 63, 64, 65, 99, 100, 101]) {
        let tries = 0
        expect(mostThatFit(count, (n) => (tries++, expect(n).toBeLessThanOrEqual(count), n <= limit))).toBe(Math.min(count, limit))
        expect(tries).toBeLessThan(17)
      }
  })
})

describe('Word files made to have no end', () => {
  it('a word of 200,000 letters is broken over lines and pages, none lost, in seconds: each line used to be found by trying every length, longest first', async () => {
    const word = Array.from({ length: 200_000 }, (_, i) => 'abcdefghij'[i % 10]).join('')
    const t = performance.now()
    const { bytes } = await layOut([para(`Start ${word} end.`)], setup)
    expect(performance.now() - t).toBeLessThan(20_000)
    const text = (await pdfText(bytes)).join('').replace(/\s/g, '')
    expect(text).toBe(`Start${word}end.`)
  }, 60_000)

  it('a long word in another script too, where every line is measured by the device', async () => {
    const { bytes } = await layOut([para('漢字'.repeat(3000))], setup)
    expect(bytes.length).toBeGreaterThan(1000)
  }, 60_000)

  it('gives up at the page limit', async () => {
    await expect(layOut(Array.from({ length: 10_001 }, () => ({ kind: 'break' }) as unknown as Block).flatMap((b) => [b, para('x')]), setup)).rejects.toThrow(TOO_LONG)
  }, 60_000)

  it('leaves out a picture that claims 60,000 × 60,000 pixels, and counts it as lost', async () => {
    const png = new Uint8Array(64)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60, 8, 2])
    const { notes } = await layOut([{ kind: 'image', bytes: png, type: 'image/png' }], setup)
    expect(notes.pictures).toBe(1)
  })

  it('writes a list number of two billion in figures, not two hundred million letters', () => {
    expect(formatNumber(2_000_000_000, 'lowerLetter')).toBe('2000000000')
    expect(formatNumber(2_000_000_000, 'upperRoman')).toBe('2000000000')
    expect(formatNumber(28, 'lowerLetter')).toBe('bb')
    expect(formatNumber(780, 'upperLetter')).toBe('Z'.repeat(30))
  })
})
