// The geometry and wording of page numbers and watermarks.
import { describe, expect, it } from 'vitest'
import { bandText, labelsFor, numberLabel, roman, seenSize, toPageSpace, unsupportedCharacters, watermarkPlaces, type NumberOptions, type Spot } from '../src/lib/stampText'

const opts = (o: Partial<NumberOptions>): NumberOptions => ({ position: 'bottom-center', format: 'n', start: 1, size: 11, skipFirst: false, ...o })

describe('page number wording', () => {
  it('has four formats', () => {
    expect(numberLabel('n', 3, 12)).toBe('3')
    expect(numberLabel('page-n', 3, 12)).toBe('Page 3')
    expect(numberLabel('page-n-of-total', 3, 12)).toBe('Page 3 of 12')
    expect(numberLabel('n-of-total', 3, 12)).toBe('3 / 12')
  })

  it('writes Bates numbers: a prefix and the number padded with zeros, with no total', () => {
    expect(numberLabel('bates', 42, 900, { prefix: 'ACME', digits: 6 })).toBe('ACME000042')
    expect(numberLabel('bates', 7, 9, { digits: 4 })).toBe('0007')
    expect(numberLabel('bates', 3, 9)).toBe('000003') // six digits unless asked otherwise
    expect(numberLabel('bates', 123456, 9, { prefix: 'X-', digits: 4 })).toBe('X-123456') // never cut a number short
    expect(labelsFor(3, { position: 'bottom-right', format: 'bates', start: 100, size: 9, skipFirst: true, prefix: 'DOC', digits: 4 })).toEqual([null, 'DOC0100', 'DOC0101'])
  })

  it('numbers every page from the start number', () => {
    expect(labelsFor(3, opts({ format: 'page-n-of-total' }))).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3'])
    expect(labelsFor(3, opts({ start: 5 }))).toEqual(['5', '6', '7'])
  })

  it('can leave the first page, such as a cover, unnumbered: the next page gets the start number', () => {
    expect(labelsFor(4, opts({ skipFirst: true, format: 'n-of-total' }))).toEqual([null, '1 / 3', '2 / 3', '3 / 3'])
    expect(labelsFor(3, opts({ skipFirst: true, start: 10, format: 'n-of-total' }))).toEqual([null, '10 / 11', '11 / 11'])
  })

  it('a one-page document with the first page skipped gets no number at all', () => {
    expect(labelsFor(1, opts({ skipFirst: true }))).toEqual([null])
  })
})

describe('numbers in other ways', () => {
  it('roman numerals, and plain ones where there are none', () => {
    expect([1, 4, 9, 14, 40, 99, 1990, 2026, 3999].map(roman)).toEqual(['i', 'iv', 'ix', 'xiv', 'xl', 'xcix', 'mcmxc', 'mmxxvi', 'mmmcmxcix'])
    expect([0, -1, 4000, 2.5].map(roman)).toEqual(['0', '-1', '4000', 'ii'])
  })
  it('own words, with what is filled in', () => {
    expect(numberLabel('words', 3, 12, { words: 'Sheet {page} of {PAGES}, {roman} {date}' })).toBe('Sheet 3 of 12, iii {date}')
    expect(bandText('{page}{pages}{roman}', 2, 5)).toBe('25ii')
  })
  it('only the pages asked for are numbered, and counted', () => {
    expect(labelsFor(5, opts({ only: [1, 3, 4], start: 7, format: 'n-of-total' }))).toEqual([null, '7 / 9', null, '8 / 9', '9 / 9'])
    expect(labelsFor(3, opts({ only: [0, 1], skipFirst: true }))).toEqual([null, '1', null])
  })
})

describe('where a watermark goes', () => {
  const SPOTS = ['top', 'middle', 'bottom'].flatMap((d) => ['left', 'center', 'right'].map((a) => `${d}-${a}` as Spot))
  /** How far the mark reaches from its middle, across and up. */
  const reach = (shape: { width: number; height: number }, angle: number, scale: number) => {
    const t = (angle * Math.PI) / 180
    return [(Math.abs(shape.width * Math.cos(t)) + Math.abs(shape.height * Math.sin(t))) * scale * 0.5, (Math.abs(shape.width * Math.sin(t)) + Math.abs(shape.height * Math.cos(t))) * scale * 0.5]
  }
  it('never off the page, whatever its shape, size, angle and place', () => {
    for (const [w, h] of [[595, 842], [842, 595], [100, 3000], [40, 40]])
      for (const shape of [{ width: 600, height: 72 }, { width: 100, height: 100 }, { width: 5, height: 900 }])
        for (const angle of [0, 45, 90, 180, 270, 315, 17])
          for (const size of [0.05, 0.5, 1])
            for (const spot of SPOTS) {
              const { scale, at } = watermarkPlaces(w, h, shape, { angle, spot, size })
              const [x, y] = reach(shape, angle, scale)
              expect(at).toHaveLength(1)
              expect(at[0][0] - x >= -0.01 && at[0][0] + x <= w + 0.01 && at[0][1] - y >= -0.01 && at[0][1] + y <= h + 0.01, JSON.stringify({ w, h, shape, angle, size, spot, at, scale })).toBe(true)
            }
  })
  it('all over the page leaves no large part bare, and never comes to thousands', () => {
    for (const size of [0.05, 0.5, 1]) {
      const { at, scale } = watermarkPlaces(595, 842, { width: 300, height: 72 }, { angle: 45, spot: 'all-over', size })
      expect(at.length).toBeGreaterThan(4)
      expect(at.length).toBeLessThan(320)
      expect(at[0]).toEqual([297.5, 421])
      const [x, y] = reach({ width: 300, height: 72 }, 45, scale)
      for (const corner of [[0, 0], [595, 0], [0, 842], [595, 842]]) expect(Math.min(...at.map((p) => Math.max(Math.abs(p[0] - corner[0]) / x, Math.abs(p[1] - corner[1]) / y)))).toBeLessThan(3)
    }
  })
})

describe('what the built-in font can show', () => {
  it('English, accented letters, curly quotes and the euro sign', () => {
    expect(unsupportedCharacters('CONFIDENTIAL')).toEqual([])
    expect(unsupportedCharacters('Brouillon – Café “final” €5')).toEqual([])
  })

  it('names the characters it can’t show, once each', () => {
    expect(unsupportedCharacters('गोपनीय')).toEqual(['ग', 'ो', 'प', 'न', 'ी', 'य'])
    expect(unsupportedCharacters('Draft 😀😀')).toEqual(['😀'])
    expect(unsupportedCharacters('机密 Secret')).toEqual(['机', '密'])
  })
})

describe('turning a point as seen into the page’s own coordinates', () => {
  const box = { x: 0, y: 0, width: 600, height: 800 }

  it('swaps width and height for a page turned a quarter', () => {
    expect(seenSize(box, 0)).toEqual([600, 800])
    expect(seenSize(box, 90)).toEqual([800, 600])
    expect(seenSize(box, 180)).toEqual([600, 800])
    expect(seenSize(box, 270)).toEqual([800, 600])
    expect(seenSize(box, -90)).toEqual([800, 600]) // the same as 270
    expect(seenSize(box, 450)).toEqual([800, 600]) // the same as 90
  })

  it('maps the corner seen at the bottom left to the right corner of the page for each turn', () => {
    // A page with /Rotate 90 is shown a quarter turn clockwise: its own bottom-right corner ends up at the bottom left.
    expect(toPageSpace(box, 0, 0, 0)).toEqual({ x: 0, y: 0 })
    expect(toPageSpace(box, 90, 0, 0)).toEqual({ x: 600, y: 0 })
    expect(toPageSpace(box, 180, 0, 0)).toEqual({ x: 600, y: 800 })
    expect(toPageSpace(box, 270, 0, 0)).toEqual({ x: 0, y: 800 })
  })

  it('maps the corner seen at the top right too', () => {
    expect(toPageSpace(box, 0, 600, 800)).toEqual({ x: 600, y: 800 })
    expect(toPageSpace(box, 90, 800, 600)).toEqual({ x: 0, y: 800 })
    expect(toPageSpace(box, 180, 600, 800)).toEqual({ x: 0, y: 0 })
    expect(toPageSpace(box, 270, 800, 600)).toEqual({ x: 600, y: 0 })
  })

  it('respects a page whose visible area does not start at zero', () => {
    expect(toPageSpace({ x: 20, y: 30, width: 600, height: 800 }, 0, 10, 10)).toEqual({ x: 30, y: 40 })
    expect(toPageSpace({ x: 20, y: 30, width: 600, height: 800 }, 90, 0, 0)).toEqual({ x: 620, y: 30 })
  })
})
