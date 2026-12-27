// Making a page from a photo of paper: its shape, its turn and its look; and telling one page from another.
import { describe, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import type { Corners } from '../src/lib/flattenPhoto'
import type { Pixels } from '../src/lib/scanClean'
import { CARD, lookAt, makePage, parted, printOf, type PageJob } from '../src/lib/scanPage'
import { SAME, TWIN, alike } from '../src/lib/scanSteady'

const [W, H] = [600, 800]
const ON: Corners = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.95], [0.1, 0.95]]

/** A sheet lying on a wooden table, seen from above, with writing and one blue stamp. `light` dims it. */
function photo(words: readonly string[], { on = ON, light = 1, grain = 0, paper = '#e4e0d6' } = {}): Pixels {
  const c = createCanvas(W, H)
  const x = c.getContext('2d')
  x.fillStyle = '#6b4a30'
  x.fillRect(0, 0, W, H)
  const [left, top, right, bottom] = [on[0][0] * W, on[0][1] * H, on[2][0] * W, on[2][1] * H]
  x.fillStyle = paper
  x.fillRect(left, top, right - left, bottom - top)
  x.fillStyle = '#2b2b30'
  x.font = '20px sans-serif'
  words.forEach((w, i) => x.fillText(w, left + 40, top + 60 + i * 30))
  x.fillStyle = '#2048c0'
  x.fillRect(right - 110, bottom - 110, 60, 60)
  const { data } = x.getImageData(0, 0, W, H)
  let seed = 9
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    for (let k = 0; k < 3; k++) data[i + k] = data[i + k] * light + (seed / 2 ** 32 - 0.5) * grain
  }
  return { data: new Uint8ClampedArray(data), width: W, height: H }
}
const LETTER = ['Dear Asha,', 'Thank you for the rent.', 'It arrived on Monday.', '', 'The garden is well, and', 'the mangoes are early.', '', 'Your cousin']
const job = (over: Partial<PageJob> = {}): PageJob => ({ corners: ON, paper: 'auto', look: 'colour', ink: 0, turns: 0, longest: 1000, ...over })
const at = (p: Pixels, u: number, v: number) => [...p.data.subarray((Math.floor(v * p.height) * p.width + Math.floor(u * p.width)) * 4, (Math.floor(v * p.height) * p.width + Math.floor(u * p.width)) * 4 + 3)]
const STAMP = [0.833, 0.882] as const

describe('the page', () => {
  it('is whitened, keeps its colours, and has no table in it', () => {
    const page = makePage(photo(LETTER), job())
    expect(page.points).toEqual([595.28, 841.89])
    expect(Math.min(...at(page, 0.5, 0.75))).toBeGreaterThan(248)
    const [r, , b] = at(page, ...STAMP)
    expect(b - r).toBeGreaterThan(80)
    for (const [u, v] of [[0.01, 0.01], [0.99, 0.01], [0.99, 0.99], [0.01, 0.99]]) expect(Math.min(...at(page, u, v)), `${u},${v}`).toBeGreaterThan(200)
  })
  it('in grey and in black and white has no colour; as taken, it is left alone', () => {
    for (const look of ['grey', 'mono'] as const) {
      const [r, g, b] = at(makePage(photo(LETTER), job({ look })), ...STAMP)
      expect([r === g, g === b], look).toEqual([true, true])
    }
    const taken = at(makePage(photo(LETTER), job({ look: 'photo' })), 0.5, 0.75)
    expect(Math.abs(taken[0] - 0xe4)).toBeLessThanOrEqual(1)
  })
  it('black and white leaves little between black and white', () => {
    const middling = (p: Pixels) => p.data.filter((v, i) => i % 4 === 0 && v > 60 && v < 195).length
    expect(middling(makePage(photo(LETTER), job({ look: 'mono' })))).toBeLessThan(middling(makePage(photo(LETTER), job({ look: 'grey' }))) * 0.75)
  })
  it('turns a quarter at a time, and back round to where it was', () => {
    const p = photo(LETTER)
    const upright = makePage(p, job())
    const [w, h] = upright.points
    const spots: [number, [number, number], [number, number]][] = [
      [1, [h, w], [1 - STAMP[1], STAMP[0]]],
      [2, [w, h], [1 - STAMP[0], 1 - STAMP[1]]],
      [3, [h, w], [STAMP[1], 1 - STAMP[0]]],
    ]
    for (const [turns, points, spot] of spots) {
      const page = makePage(p, job({ turns }))
      expect(page.points, `${turns}`).toEqual(points)
      expect([page.width, page.height]).toEqual(turns % 2 ? [upright.height, upright.width] : [upright.width, upright.height])
      const [r, , b] = at(page, ...spot)
      expect(b - r, `${turns}`).toBeGreaterThan(80)
    }
    expect(Buffer.compare(Buffer.from(makePage(p, job({ turns: 4 })).data.buffer), Buffer.from(upright.data.buffer))).toBe(0)
  })
  it('writing goes darker or lighter, and the paper stays white', () => {
    const [light, normal, dark] = [-1, 0, 1].map((ink) => makePage(photo(LETTER), job({ look: 'grey', ink })))
    const tone = (p: Pixels) => p.data.reduce((s, v, i) => s + (i % 4 ? 0 : v), 0)
    expect(tone(light)).toBeGreaterThan(tone(normal))
    expect(tone(normal)).toBeGreaterThan(tone(dark))
    expect(Math.min(...at(dark, 0.5, 0.75))).toBeGreaterThan(245)
  })
  it('knows the same page when it is scanned twice, whatever its turn, and not another', () => {
    const one = makePage(photo(LETTER), job()).print
    const askew: Corners = [[0.105, 0.1], [0.9, 0.104], [0.896, 0.95], [0.1, 0.946]]
    expect(alike(one, makePage(photo(LETTER, { light: 0.8, grain: 20 }), job({ turns: 1, corners: askew })).print)).toBeGreaterThan(TWIN)
    expect(alike(one, makePage(photo(['TAX INVOICE', '', 'Two chairs', 'One table', '', '', 'Total 4,500']), job()).print)).toBeLessThan(TWIN)
    const blank = makePage(photo([]), job()).print
    expect(alike(one, blank)).toBeLessThan(TWIN)
  })
  it('with no corners is the whole picture', () => {
    const page = makePage(photo(LETTER), job({ corners: null, look: 'photo' }))
    expect(at(page, 0.02, 0.5)).toEqual([0x6b, 0x4a, 0x30])
  })
})

describe('an open book', () => {
  /** Two pages on a table, with the shadow of the fold `at` this share of the way across, or none. */
  const spread = (fold: number, shadow: number): Pixels => {
    const c = createCanvas(1000, 800)
    const x = c.getContext('2d')
    x.fillStyle = '#6b4a30'
    x.fillRect(0, 0, 1000, 800)
    x.fillStyle = '#e4e0d6'
    x.fillRect(80, 120, 840, 594)
    const mid = 80 + 840 * fold
    const g = x.createLinearGradient(mid - 14, 0, mid + 14, 0)
    g.addColorStop(0, 'rgb(0 0 0 / 0)')
    g.addColorStop(0.5, `rgb(0 0 0 / ${shadow})`)
    g.addColorStop(1, 'rgb(0 0 0 / 0)')
    x.fillStyle = g
    x.fillRect(mid - 14, 120, 28, 594)
    x.fillStyle = '#2b2b30'
    x.font = '20px sans-serif'
    for (let i = 0; i < 14; i++) for (const left of [120, mid + 40]) x.fillText('It was a bright cold day', left, 180 + i * 34)
    const { data } = x.getImageData(0, 0, 1000, 800)
    return { data: new Uint8ClampedArray(data), width: 1000, height: 800 }
  }
  for (const [fold, shadow] of [[0.5, 0.75], [0.46, 0.5], [0.54, 0.3]] as const)
    it(`is found whole and parted at its fold (${fold}, shadow ${shadow})`, () => {
      const [left, right] = lookAt(spread(fold, shadow), true).halves!
      const mid = (80 + 840 * fold) / 1000
      for (const x of [left[1][0], left[2][0]]) expect(mid - x).toBeGreaterThan(-0.004), expect(mid - x).toBeLessThan(0.03)
      for (const x of [right[0][0], right[3][0]]) expect(x - mid).toBeGreaterThan(-0.004), expect(x - mid).toBeLessThan(0.03)
      // No strip of the shadow is left on the page.
      const page = makePage(spread(fold, shadow), job({ corners: left }))
      expect(Math.min(...at(page, 0.985, 0.03))).toBeGreaterThan(235)
      expect(left[0][0]).toBeLessThan(0.1)
      expect(right[1][0]).toBeGreaterThan(0.9)
      for (const c of [left, right]) {
        const [w, h] = makePage(spread(fold, shadow), job({ corners: c })).points
        expect(h).toBeGreaterThan(w)
      }
    })
  it('with no shadow is parted in the middle, as seen at a slant', () => {
    const c: Corners = [[0.2, 0.2], [0.8, 0.2], [0.95, 0.9], [0.05, 0.9]]
    const white: Pixels = { data: new Uint8ClampedArray(1000 * 800 * 4).fill(230), width: 1000, height: 800 }
    const [left] = parted(white, c)
    expect(left[1][0]).toBeCloseTo(0.5, 2)
    expect(left[2]).toEqual([expect.closeTo(0.5, 2), expect.closeTo(0.9, 2)])
  })
  it('one page of it alone isn’t taken for both', () => {
    expect(lookAt(photo(LETTER), true)).toEqual({ corners: null, guess: null, print: null, halves: null })
  })
})

describe('a card', () => {
  const lying: Corners = [[0.1, 0.3], [0.9, 0.3], [0.9, 0.3 + (0.8 * W * (CARD[1] / CARD[0])) / H], [0.1, 0.3 + (0.8 * W * (CARD[1] / CARD[0])) / H]]
  it('has a card’s own size, lying or standing', () => {
    const p = photo(['ID'], { on: lying })
    expect(makePage(p, job({ corners: lying, paper: 'card' })).points).toEqual(CARD)
    expect(makePage(p, job({ corners: [[0.3, 0.1], [0.7, 0.1], [0.7, 0.6], [0.3, 0.6]], paper: 'card' })).points).toEqual([CARD[1], CARD[0]])
    const { width, height } = makePage(p, job({ corners: lying, paper: 'card' }))
    expect(width / height).toBeCloseTo(CARD[0] / CARD[1], 1)
  })
})

describe('telling pages apart from the same place', () => {
  const print = (words: readonly string[], o = {}) => printOf(photo(words, o), ON)
  const first = print(LETTER)
  it('the same page, darker or with a poor camera, is the same', () => {
    for (const o of [{ light: 0.6 }, { grain: 40 }, { light: 0.75, grain: 30 }]) expect(alike(first, print(LETTER, o)), JSON.stringify(o)).toBeGreaterThan(SAME)
  })
  it('another page isn’t', () => {
    expect(alike(first, print(['Dear Ravi,', 'The parcel never came, so', 'please send', 'another one when', 'you can.', 'Thank you.']))).toBeLessThan(0.8)
  })
  it('looking gives the corners and the print together, or neither', () => {
    const seen = lookAt(photo(LETTER))
    seen.corners!.forEach(([x, y], i) => {
      expect(Math.abs(x - ON[i][0])).toBeLessThan(0.02)
      expect(Math.abs(y - ON[i][1])).toBeLessThan(0.02)
    })
    expect(alike(seen.print!, first)).toBeGreaterThan(0.6)
    expect(lookAt(photo([], { on: [[0, 0], [0, 0], [0, 0], [0, 0]] }))).toEqual({ corners: null, guess: null, print: null, halves: null })
  })
})
