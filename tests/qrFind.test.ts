// Finding QR codes to cover, on made-up pages: codes of many sizes, turned, shaded and blurred, and pages with none.
import { describe, expect, it } from 'vitest'
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas'
import { findQrCodes } from '../src/lib/qrFind'
import { qrLike } from './helpers/qr'

function page(w: number, h: number, draw: (x: SKRSContext2D) => void) {
  const c = createCanvas(w, h)
  const x = c.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, w, h)
  draw(x)
  return x.getImageData(0, 0, w, h)
}
/** A code with its top left at 0, 0 of the drawing as it stands, `unit` pixels to a little square. */
const code = (x: SKRSContext2D, size: number, unit: number, ink = '#000', seed = 7) => {
  x.fillStyle = ink
  qrLike(size, seed).forEach((row, r) => row.forEach((on, c) => on && x.fillRect(c * unit, r * unit, unit, unit)))
}
const text = (x: SKRSContext2D, w: number, h: number, size = 22) => {
  x.fillStyle = '#222'
  x.font = `${size}px sans-serif`
  for (let y = 60; y < h - 20; y += size * 1.5) x.fillText('Government of India, Unique Identification Authority: ||| 11 III lll HHH 0123456789 '.repeat(3), 40, y, w - 80)
}
/** The code's own square, as fractions, must lie inside the box found, and the box must not be much larger. */
const covers = (box: { x: number; y: number; w: number; h: number }, x: number, y: number, side: number, w: number, h: number) => {
  expect(box.x * w).toBeLessThanOrEqual(x)
  expect(box.y * h).toBeLessThanOrEqual(y)
  expect((box.x + box.w) * w).toBeGreaterThanOrEqual(x + side)
  expect((box.y + box.h) * h).toBeGreaterThanOrEqual(y + side)
  expect(box.w * w).toBeLessThan(side * 1.6)
}

describe('finds the code and covers all of it', () => {
  for (const [size, unit] of [[21, 4], [25, 12], [45, 5], [57, 30], [97, 4], [125, 3], [177, 3]])
    it(`${size} squares wide, ${unit} pixels each, among text`, () => {
      const [w, h, side] = [2000, 2400, size * unit]
      const p = page(w, h, (x) => {
        text(x, w, h)
        x.fillStyle = '#fff'
        x.fillRect(150 - 20, 300 - 20, side + 40, side + 40)
        x.translate(150, 300)
        code(x, size, unit)
      })
      const found = findQrCodes(p)
      expect(found).toHaveLength(1)
      covers(found[0], 150, 300, side, w, h)
    })
  it('about two pixels to a square, as on a whole page of an Aadhaar letter', () => {
    const [w, h] = [2546, 3600]
    const p = page(w, h, (x) => {
      text(x, w, h, 30)
      x.fillStyle = '#fff'
      x.fillRect(1700, 2500, 330, 330)
      x.translate(1720, 2520)
      code(x, 125, 2.3)
    })
    const found = findQrCodes(p)
    expect(found).toHaveLength(1)
    covers(found[0], 1720, 2520, 125 * 2.3, w, h)
  })
  for (const turn of [3, 17, 45, 90, 180, 262])
    it(`turned ${turn} degrees`, () => {
      const p = page(1200, 1200, (x) => {
        x.translate(600, 600)
        x.rotate((turn * Math.PI) / 180)
        x.translate(-45 * 3.5, -45 * 3.5)
        code(x, 45, 7)
      })
      const found = findQrCodes(p)
      expect(found).toHaveLength(1)
      const a = (turn * Math.PI) / 180
      const reach = 45 * 3.5 * (Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)))
      covers(found[0], 600 - reach, 600 - reach, 2 * reach, 1200, 1200)
    })
  it('in the shade, on tinted card, printed grey, and out of focus', () => {
    const p = page(1400, 1000, (x) => {
      const shade = x.createLinearGradient(0, 0, 1400, 1000)
      shade.addColorStop(0, '#e8d8b0')
      shade.addColorStop(1, '#6b6150')
      x.fillStyle = shade
      x.fillRect(0, 0, 1400, 1000)
      // Drawn sharp first and blurred once as a whole: blurring each little square by itself takes twenty seconds.
      const sharp = createCanvas(380, 380)
      const on = sharp.getContext('2d')
      on.translate(10, 10)
      code(on, 45, 8, '#33312c')
      x.filter = 'blur(1.6px)'
      x.drawImage(sharp, 790, 440)
    })
    const found = findQrCodes(p)
    expect(found).toHaveLength(1)
    covers(found[0], 800, 450, 360, 1400, 1000)
  })
  it('every one of several', () => {
    const p = page(1600, 900, (x) => {
      for (const [i, [cx, cy, size, unit]] of [[80, 80, 29, 6], [700, 100, 45, 5], [1100, 480, 33, 8]].entries()) {
        x.save()
        x.translate(cx, cy)
        code(x, size, unit, '#000', 11 + i)
        x.restore()
      }
    })
    expect(findQrCodes(p)).toHaveLength(3)
  })
})

describe('finds nothing where there is none', () => {
  it('text, tables, bar codes, targets on their own, and noise', () => {
    const [w, h] = [1700, 2200]
    expect(findQrCodes(page(w, h, (x) => text(x, w, h)))).toEqual([])
    expect(findQrCodes(page(w, h, (x) => text(x, w, h, 11)))).toEqual([])
    expect(findQrCodes(page(w, h, (x) => {
      x.strokeStyle = '#000'
      for (let k = 0; k < 40; k++) x.strokeRect(100, 100 + k * 40, 1400, 40), x.strokeRect(100 + k * 35, 100, 35, 1600)
    }))).toEqual([])
    expect(findQrCodes(page(900, 400, (x) => {
      x.fillStyle = '#000'
      for (let k = 0, at = 60; at < 820; k++) x.fillRect(at, 80, [3, 6, 9, 3][k % 4], 200), (at += [3, 6, 9, 3][k % 4] + [3, 9, 3, 6][(k * 7) % 4])
    }))).toEqual([])
    // Three targets with nothing between them: a printer's registration marks, not a code.
    expect(findQrCodes(page(800, 800, (x) => {
      for (const [cx, cy] of [[100, 100], [600, 100], [100, 600]]) {
        for (const [r, c] of [[35, '#000'], [25, '#fff'], [15, '#000']] as const) (x.fillStyle = c), x.fillRect(cx - r, cy - r, 2 * r, 2 * r)
      }
    }))).toEqual([])
    let seed = 3
    expect(findQrCodes(page(700, 700, (x) => {
      for (let i = 0; i < 9000; i++) (seed = (seed * 48271) % 2147483647), (x.fillStyle = seed % 2 ? '#000' : '#fff'), x.fillRect(seed % 700, (seed >> 8) % 700, 6, 6)
    }))).toEqual([])
  })
  it('a picture of a few pixels, or all one colour', () => {
    for (const [w, h] of [[1, 1], [30, 3], [400, 400]]) expect(findQrCodes(page(w, h, () => {}))).toEqual([])
  })
})
