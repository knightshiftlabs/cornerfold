import { describe, expect, it } from 'vitest'
import { findInPieces, MAX_HITS, wordsClear, type Piece } from '../src/lib/findText'

// A page 600 x 800 points whose top left is the viewer's top left; every letter is 10 points wide.
const measure = (s: string) => [...s].length * 10
const toFraction = (x: number, y: number): [number, number] => [x / 600, (800 - y) / 800]
const piece = (str: string, x: number, y: number, extra: Partial<Piece> = {}): Piece => ({
  str,
  transform: [10, 0, 0, 10, x, y],
  width: [...str].length * 10,
  height: 10,
  ...extra,
})
const find = (pieces: Piece[], q: string, o = {}) => findInPieces(pieces, q, o, measure, toFraction)

describe('finding words', () => {
  it('finds a word and boxes just its letters', () => {
    const [hit] = find([piece('Hello John Smith', 100, 700)], 'john')
    expect(hit.text).toBe('John')
    expect(hit.before).toBe('Hello ')
    expect(hit.after).toBe(' Smith')
    expect(hit.boxes).toHaveLength(1)
    const b = hit.boxes[0]
    // letters 6..10 of the run start 60 points in and end 100 in, with a little room (0.2 of the height) either side
    expect(b.x * 600).toBeCloseTo(100 + 60 - 2, 5)
    expect(b.x * 600 + b.w * 600).toBeCloseTo(100 + 100 + 2, 5)
    expect(b.y).toBeGreaterThan(0)
    expect(b.y + b.h).toBeLessThan(1)
    expect(hit.upright && hit.startsWord && hit.endsWord).toBe(true)
  })

  it('matches across runs, and across a line break as a space', () => {
    const pieces = [piece('account', 50, 700), piece('number', 130, 700), piece('12345', 50, 680)]
    expect(find(pieces, 'account number')).toHaveLength(1)
    const lines = [piece('account', 50, 700, { hasEOL: true }), piece('12345', 50, 680)]
    const [hit] = find(lines, 'account 12345')
    expect(hit.boxes).toHaveLength(2) // one box per line
    expect(hit.boxes[0].y).toBeLessThan(hit.boxes[1].y)
  })

  it('treats any run of whitespace as one space', () => {
    expect(find([piece('a   b', 0, 700)], 'a b')).toHaveLength(1)
    expect(find([piece('a b', 0, 700)], '  a \n\t b ')).toHaveLength(1)
  })

  it('ignores capitals unless asked, and can insist on whole words', () => {
    const p = [piece('Cat concat CAT', 0, 700)]
    expect(find(p, 'cat')).toHaveLength(3)
    expect(find(p, 'cat', { matchCase: true })).toHaveLength(1)
    const whole = find(p, 'cat', { wholeWord: true })
    expect(whole.map((h) => h.text)).toEqual(['Cat', 'CAT'])
    const part = find(p, 'cat').find((h) => h.text === 'cat')!
    expect(part.startsWord).toBe(false)
    expect(part.endsWord).toBe(true)
  })

  it('finds nothing for an empty search or an absent word', () => {
    expect(find([piece('abc', 0, 700)], '   ')).toEqual([])
    expect(find([piece('abc', 0, 700)], 'xyz')).toEqual([])
    expect(find([], 'abc')).toEqual([])
  })

  it('stops at the limit so one letter cannot flood the list', () => {
    const many = Array.from({ length: MAX_HITS + 50 }, (_, i) => piece('e', (i % 50) * 10, 700 - Math.floor(i / 50)))
    expect(find(many, 'e')).toHaveLength(MAX_HITS)
  })

  it('keeps positions right after letters that change length when lower-cased', () => {
    const [hit] = find([piece('İİ target', 0, 700)], 'target')
    expect(hit.text).toBe('target')
    expect(hit.boxes[0].x * 600).toBeCloseTo(30 - 2, 5)
  })

  it('does not widen the boxes of sideways text', () => {
    const up: Piece = { str: 'secret', transform: [0, 10, -10, 0, 300, 100], width: 60, height: 10 }
    const [hit] = find([up], 'secret')
    expect(hit.upright).toBe(false)
    expect(hit.boxes).toHaveLength(1)
  })

  it('upside-down text is not upright either', () => {
    const flipped: Piece = { str: 'secret', transform: [-10, 0, 0, -10, 300, 400], width: 60, height: 10 }
    expect(find([flipped], 'secret')[0].upright).toBe(false)
  })

  it('skips runs with no size rather than failing', () => {
    expect(find([{ ...piece('abc', 0, 700), width: 0, height: 0, transform: [0, 0, 0, 0, 0, 0] }], 'abc')).toEqual([])
  })
})

describe('the words a redacted page keeps', () => {
  // Lines of 12-point text, 22 points apart, from 60 points in: as in the redaction tests' report.
  const line = (n: number, str = `Line ${n}: some words here`): Piece => ({ str, transform: [12, 0, 0, 12, 60, 760 - n * 22], width: [...str].length * 6, height: 12 })
  const lines = Array.from({ length: 8 }, (_, i) => line(i + 1))
  const keep = (boxes: { x: number; y: number; w: number; h: number }[], pieces = lines) => wordsClear(pieces, boxes, measure, toFraction)
  const text = (words: ReturnType<typeof keep>) => words.map((w) => w.text).join(' ')

  it('keeps every word when nothing is covered, one by one, in place', () => {
    const words = keep([])
    expect(words).toHaveLength(8 * 5)
    expect(words[0]).toMatchObject({ text: 'Line', height: 12 })
    expect(words[0].from[0]).toBeCloseTo(60 / 600, 3)
    expect(words[0].to[0]).toBeGreaterThan(words[0].from[0])
  })

  it('drops a whole line any part of which a box comes near, even words well to the side of the box', () => {
    // A small box over the end of line 2 only.
    const y2 = (800 - (760 - 2 * 22)) / 800
    const words = keep([{ x: 0.3, y: y2 - 0.01, w: 0.05, h: 0.012 }])
    expect(text(words)).not.toContain('2:')
    expect(text(words)).toContain('1:')
    expect(text(words)).toContain('3:')
  })

  it('drops the lines just above and below a box too, when they come within its margin', () => {
    const y3 = (800 - (760 - 3 * 22)) / 800
    const words = text(keep([{ x: 0, y: y3 - 0.018, w: 1, h: 0.022 }]))
    expect(words).not.toContain('3:')
    expect(words).toContain('1:')
    expect(words).toContain('5:')
  })

  it('drops text that lies off the page, and runs with no size', () => {
    const off = { ...line(1, 'hidden off page'), transform: [12, 0, 0, 12, -400, 500] }
    const flat = { ...line(2, 'no size'), width: 0, height: 0, transform: [0, 0, 0, 0, 60, 500] }
    expect(keep([], [off, flat, line(3)]).map((w) => w.text)).toEqual(['Line', '3:', 'some', 'words', 'here'])
  })

  describe('exactly where the line between kept and dropped lies', () => {
    // "ab cd" at 10 points a letter from (100, 400): its roomy box runs 97 to 153 across and 396.5 to 411 up, which
    // is 0.16167 to 0.255 across and 0.48625 to 0.504375 down the page.
    const run: Piece = { str: 'ab cd', transform: [10, 0, 0, 10, 100, 400], width: 50, height: 10 }
    const L = 97 / 600
    const R = 153 / 600
    const T = (800 - 411) / 800
    const B = (800 - 396.5) / 800
    const kept = (box: { x: number; y: number; w: number; h: number }, margin = 0.01) => wordsClear([run], [box], measure, toFraction, margin).length > 0
    const g = 0.004 // closer than the margin
    const far = 0.016 // further than the margin

    it('a box near any side, within the margin, drops the run; just beyond it, keeps it', () => {
      expect(kept({ x: R + g, y: T, w: 0.1, h: 0.01 })).toBe(false) // right
      expect(kept({ x: R + far, y: T, w: 0.1, h: 0.01 })).toBe(true)
      expect(kept({ x: L - g - 0.1, y: T, w: 0.1, h: 0.01 })).toBe(false) // left
      expect(kept({ x: L - far - 0.1, y: T, w: 0.1, h: 0.01 })).toBe(true)
      expect(kept({ x: L, y: B + g, w: 0.05, h: 0.1 })).toBe(false) // below
      expect(kept({ x: L, y: B + far, w: 0.05, h: 0.1 })).toBe(true)
      expect(kept({ x: L, y: T - g - 0.1, w: 0.05, h: 0.1 })).toBe(false) // above
      expect(kept({ x: L, y: T - far - 0.1, w: 0.05, h: 0.1 })).toBe(true)
    })

    it('with no margin, only a box over the run’s own roomy box drops it', () => {
      expect(kept({ x: R + 0.001, y: T, w: 0.1, h: 0.01 }, 0)).toBe(true)
      expect(kept({ x: R - 0.001, y: T, w: 0.1, h: 0.01 }, 0)).toBe(false)
      expect(kept({ x: L - 0.101, y: T, w: 0.1, h: 0.01 }, 0)).toBe(true)
      expect(kept({ x: L - 0.099, y: T, w: 0.1, h: 0.01 }, 0)).toBe(false)
      expect(kept({ x: L, y: B + 0.001, w: 0.05, h: 0.1 }, 0)).toBe(true)
      expect(kept({ x: L, y: B - 0.001, w: 0.05, h: 0.1 }, 0)).toBe(false)
      expect(kept({ x: L, y: T - 0.101, w: 0.05, h: 0.1 }, 0)).toBe(true)
      expect(kept({ x: L, y: T - 0.099, w: 0.05, h: 0.1 }, 0)).toBe(false)
    })

    it('a box anywhere else on the page leaves the run, and two boxes count as two', () => {
      expect(kept({ x: 0.8, y: 0.8, w: 0.1, h: 0.1 })).toBe(true)
      expect(wordsClear([run], [{ x: 0.8, y: 0.8, w: 0.1, h: 0.1 }, { x: L, y: T, w: 0.01, h: 0.01 }], measure, toFraction).length).toBe(0)
    })

    it('places each word along its run, from where it starts to where it ends', () => {
      const [ab, cd] = wordsClear([run], [], measure, toFraction)
      expect(ab).toEqual({ text: 'ab', from: [100 / 600, 0.5], to: [120 / 600, 0.5], height: 10 })
      expect(cd).toEqual({ text: 'cd', from: [130 / 600, 0.5], to: [150 / 600, 0.5], height: 10 })
    })

    it('stretches the letters to the run’s real width, and falls back to its matrix for a missing size', () => {
      const [, cd] = wordsClear([{ ...run, width: 100 }], [], measure, toFraction)
      expect(cd.from[0]).toBeCloseTo(160 / 600, 6)
      expect(cd.to[0]).toBeCloseTo(200 / 600, 6)
      const [w] = wordsClear([{ ...run, height: 0, width: 0 }], [], measure, toFraction)
      expect(w.height).toBe(10)
      expect(w.to[0] - w.from[0]).toBeCloseTo((2 / 5) * 25 / 600, 6)
      // Without a way to measure, letters are taken as equally wide.
      const [, even] = wordsClear([run], [], () => 0, toFraction)
      expect(even.from[0]).toBeCloseTo(130 / 600, 6)
    })

    it('measures letters by their real proportions, and keeps runs of spaces between words', () => {
      const narrow = (t: string) => [...t].reduce((n, c) => n + (c === 'i' ? 2 : 10), 0)
      const [ii, ww] = wordsClear([{ str: 'ii  ww', transform: [10, 0, 0, 10, 100, 400], width: 44, height: 10 }], [], narrow, toFraction)
      expect(ii).toMatchObject({ text: 'ii', from: [100 / 600, 0.5], to: [104 / 600, 0.5] })
      expect(ww).toMatchObject({ text: 'ww', from: [124 / 600, 0.5], to: [144 / 600, 0.5] })
    })

    it('a run with no height or no length at all is left out', () => {
      expect(wordsClear([{ str: 'ab', transform: [10, 0, 0, 0, 100, 400], width: 20, height: 0 }], [], measure, toFraction)).toEqual([])
      expect(wordsClear([{ str: 'ab', transform: [0, 0, 0, 10, 100, 400], width: 0, height: 10 }], [], measure, toFraction)).toEqual([])
    })

    it('a run whose matrix gives no direction is read left to right, upright', () => {
      const flat: Piece = { str: 'ab', transform: [0, 0, 0, 0, 300, 400], width: 20, height: 10 }
      expect(wordsClear([flat], [], measure, toFraction)).toEqual([{ text: 'ab', from: [0.5, 0.5], to: [320 / 600, 0.5], height: 10 }])
      // Upright on the page however it was drawn: a box just above its baseline still drops it.
      expect(wordsClear([flat], [{ x: 0.5, y: 0.49, w: 0.01, h: 0.005 }], measure, toFraction, 0)).toEqual([])
      // With no height in the matrix either, its own height still makes it tall.
      const thin: Piece = { str: 'ab', transform: [10, 0, 0, 0, 300, 400], width: 20, height: 10 }
      expect(wordsClear([thin], [{ x: 0.5, y: 0.49, w: 0.01, h: 0.005 }], measure, toFraction, 0)).toEqual([])
      expect(wordsClear([thin], [{ x: 0.5, y: 0.505, w: 0.01, h: 0.005 }], measure, toFraction, 0)).toHaveLength(1) // and not below it
      // A run turned upright by its matrix gets its height across the page.
      const side: Piece = { str: 'ab', transform: [0, 10, 0, 0, 300, 400], width: 20, height: 10 }
      expect(wordsClear([side], [{ x: 0.485, y: 0.48, w: 0.01, h: 0.005 }], measure, toFraction, 0)).toEqual([])
      expect(wordsClear([side], [{ x: 0.507, y: 0.48, w: 0.01, h: 0.005 }], measure, toFraction, 0)).toHaveLength(1)
    })

    it('follows a run that turns: words down the page stay in its direction', () => {
      const up: Piece = { str: 'ab', transform: [0, 10, -10, 0, 300, 300], width: 20, height: 10 }
      const [w] = wordsClear([up], [], measure, toFraction)
      expect(w.from).toEqual([0.5, 0.625])
      expect(w.to).toEqual([0.5, 0.6])
    })

    it('keeps nothing of blank runs, runs with broken numbers, or runs any edge of which is off the page', () => {
      const none = (p: Partial<Piece>) => wordsClear([{ ...run, ...p }], [], measure, toFraction)
      expect(none({ str: '   ' })).toEqual([])
      expect(none({ transform: [10, 0, 0, 10, NaN, 400] })).toEqual([])
      expect(none({ transform: [10, 0, 0, 10, -1, 400] })).toEqual([]) // its roomy box starts left of the page
      expect(none({ transform: [10, 0, 0, 10, 553, 400] })).toEqual([]) // runs off the right
      expect(none({ transform: [10, 0, 0, 10, 100, 795] })).toEqual([]) // off the top
      expect(none({ transform: [10, 0, 0, 10, 100, -1] })).toEqual([]) // off the bottom
      expect(none({ transform: [10, 0, 0, 10, 4, 400] })).toHaveLength(2) // inside, close to the edge
      expect(none({ transform: [10, 0, 0, 10, 100, 4] })).toHaveLength(2)
      expect(none({ transform: [10, 0, 0, 10, 545, 400] })).toHaveLength(2)
      expect(none({ transform: [10, 0, 0, 10, 100, 787] })).toHaveLength(2)
    })
  })
})

