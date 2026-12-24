// Making a page from a photo of paper: its shape, its turn and its look; and telling one page from another.
import { describe, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import type { Corners } from '../src/lib/flattenPhoto'
import type { Pixels } from '../src/lib/scanClean'
import { CARD, lookAt, makePage, printOf, type PageJob } from '../src/lib/scanPage'
import { SAME, alike } from '../src/lib/scanSteady'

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
const job = (over: Partial<PageJob> = {}): PageJob => ({ corners: ON, paper: 'auto', look: 'colour', turns: 0, longest: 1000, ...over })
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
  it('with no corners is the whole picture', () => {
    const page = makePage(photo(LETTER), job({ corners: null, look: 'photo' }))
    expect(at(page, 0.02, 0.5)).toEqual([0x6b, 0x4a, 0x30])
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
    expect(lookAt(photo([], { on: [[0, 0], [0, 0], [0, 0], [0, 0]] }))).toEqual({ corners: null, print: null })
  })
})
