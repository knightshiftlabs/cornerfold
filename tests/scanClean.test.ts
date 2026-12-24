import { describe, expect, it } from 'vitest'
import { cleanPixels, findPaper, speckle, type CleanOptions, type Pixels } from '../src/lib/scanClean'

const ALL: CleanOptions = { straighten: true, whiten: true, edges: true, look: 'colour' }
const W = 850
const H = 1100
type Rgb = [number, number, number]

/** A page whose colour at each spot is given by `at`. */
function page(at: (x: number, y: number) => Rgb, w = W, h = H): Pixels {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...at(x, y), 255], (y * w + x) * 4)
  return { data, width: w, height: h }
}
const grey = (v: number): Rgb => [v, v, v]
const px = (p: Pixels, x: number, y: number) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)]

/** Lines of "words" tilted clockwise by `deg`, on paper of a given colour. */
const writing = (deg: number, paper: (x: number, y: number) => Rgb = () => grey(255), ink: Rgb = grey(20)) => {
  const [s, c] = [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)]
  return (x: number, y: number): Rgb => {
    const [dx, dy] = [x - W / 2, y - H / 2]
    const u = dx * c + dy * s + W / 2
    const v = -dx * s + dy * c + H / 2
    const inLine = u > 110 && u < 740 && v > 130 && v < 960 && (v - 130) % 32 < 11
    return inLine && Math.floor(u) % 53 < 42 && Math.floor(u) % 9 < 6 ? ink : paper(x, y)
  }
}

describe('straightening', () => {
  for (const tilt of [-6, -2.5, -0.6, 0.6, 1.3, 4, 7])
    it(`finds a tilt of ${tilt} degrees and turns the other way`, () => {
      const plan = cleanPixels(page(writing(tilt)), ALL)!
      expect(plan.angle).toBeCloseTo(-tilt, 0)
      expect(Math.abs(plan.angle + tilt)).toBeLessThan(0.2)
    })
  it('leaves a straight page alone', () => {
    expect(cleanPixels(page(writing(0)), ALL)).toEqual({ angle: 0, scale: 1 })
  })
  it('leaves a blank page alone', () => {
    expect(cleanPixels(page(() => grey(230)), ALL)).toEqual({ angle: 0, scale: 1 })
  })
  it('leaves a page alone when it is tilted further than it can be sure of', () => {
    expect(cleanPixels(page(writing(14)), ALL)!.angle).toBe(0)
  })
  it('straightens a page scanned on its side', () => {
    const on = writing(2)
    // The same page turned a quarter: its lines run up and down, and it leans the same way.
    const p = page((x, y) => on(y, H === W ? 0 : H - 1 - x), H, W)
    expect(Math.abs(cleanPixels(p, ALL)!.angle + 2)).toBeLessThan(0.2)
  })
  it('turns nothing when not asked to', () => {
    expect(cleanPixels(page(writing(3)), { ...ALL, straighten: false })!.angle).toBe(0)
  })
  it('shrinks the page a little rather than push writing near the edge off it', () => {
    const base = writing(4)
    const p = page((x, y) => (y > H - 14 && y < H - 6 && x > 20 && x < W - 20 && x % 9 < 6 ? grey(20) : base(x, y)))
    const plan = cleanPixels(p, { ...ALL, edges: false })!
    expect(plan.angle).toBeLessThan(-3)
    expect(plan.scale).toBeLessThan(1)
    expect(plan.scale).toBeGreaterThanOrEqual(0.85)
  })
})

describe('whitening', () => {
  it('turns grey paper white and keeps ink dark', () => {
    const p = page(writing(0, () => grey(190), grey(40)))
    cleanPixels(p, ALL)
    expect(px(p, 20, 60)).toEqual([255, 255, 255])
    expect(px(p, 108, 135)).toEqual([255, 255, 255])
    expect(Math.max(...px(p, 120, 135))).toBeLessThan(70)
  })
  it('evens out a shadow that falls across the page', () => {
    const p = page(writing(0, (x) => grey(Math.round(120 + (x / W) * 125)), grey(15)))
    cleanPixels(p, ALL)
    for (const x of [30, 300, 600, 820]) expect(Math.min(...px(p, x, 60)), `at ${x}`).toBeGreaterThan(240)
  })
  it('takes the yellow out of yellowed paper, and keeps a red stamp red', () => {
    const base = writing(0, () => [235, 220, 180])
    const p = page((x, y) => (x > 600 && x < 680 && y > 1000 && y < 1050 ? [200, 30, 40] : base(x, y)))
    cleanPixels(p, ALL)
    expect(px(p, 20, 60)).toEqual([255, 255, 255])
    const [r, g, b] = px(p, 640, 1025)
    expect(r).toBeGreaterThan(180)
    expect(Math.max(g, b)).toBeLessThan(90)
  })
  it('keeps a solid dark heading solid', () => {
    const base = writing(0)
    const p = page((x, y) => (x > 80 && x < 770 && y > 40 && y < 110 ? [20, 40, 120] : base(x, y)))
    cleanPixels(p, ALL)
    for (const x of [100, 420, 750]) expect(px(p, x, 75)[2], `at ${x}`).toBeLessThan(170)
    expect(px(p, 420, 75)[0]).toBeLessThan(60)
  })
  it('makes colour grey in black and white', () => {
    const p = page(writing(0, () => [235, 220, 180], [20, 40, 160]))
    cleanPixels(p, { ...ALL, look: 'grey' })
    const [r, g, b] = px(p, 120, 135)
    expect([g, b]).toEqual([r, r])
  })
})

describe('speckle', () => {
  const noisy = (amount: number) => {
    let seed = 5
    const base = writing(0)
    return page((x, y) => {
      seed = (seed * 48271) % 2147483647
      const n = (seed / 2147483647 - 0.5) * 2 * amount
      return base(x, y).map((v) => v + n) as Rgb
    })
  }
  it('is taken off the paper, with the ink still dark', () => {
    const p = noisy(90)
    cleanPixels(p, ALL)
    let marks = 0
    for (let y = 40; y < 110; y++) for (let x = 40; x < 800; x++) if (px(p, x, y)[0] < 200) marks++
    expect(marks).toBeLessThan(20)
    expect(Math.max(...px(p, 121, 135))).toBeLessThan(130)
  })
  it('a good scan is not softened', () => {
    const p = page(writing(0))
    cleanPixels(p, ALL)
    expect(px(p, 119, 135)).toEqual(px(p, 119, 136))
    expect(speckle(page(writing(0)))).toBeLessThan(1)
    expect(speckle(noisy(90))).toBeGreaterThan(20)
  })
})

describe('dark edges', () => {
  it('clears the strip a scanner leaves, and nothing beside it', () => {
    const base = writing(0)
    const p = page((x, y) => (x < 22 || y > H - 16 ? grey(10) : base(x, y)))
    cleanPixels(p, ALL)
    expect(px(p, 8, 500)).toEqual([255, 255, 255])
    expect(px(p, 400, H - 5)).toEqual([255, 255, 255])
    expect(Math.max(...px(p, 120, 135))).toBeLessThan(70)
  })
  it('leaves them when not asked to', () => {
    const p = page((x, y) => (x < 22 ? grey(10) : writing(0)(x, y)))
    cleanPixels(p, { ...ALL, edges: false })
    expect(Math.max(...px(p, 8, 500))).toBeLessThan(60)
  })
  it('keeps a wide dark band, which is part of the design', () => {
    const p = page((x, y) => (y < 130 ? grey(20) : writing(0)(x, y)))
    cleanPixels(p, ALL)
    expect(Math.max(...px(p, 400, 40))).toBeLessThan(90)
  })
  it('keeps a thin dark band that has white lettering in it', () => {
    const p = page((x, y) => (y < 50 ? (y > 16 && y < 32 && x > 100 && x < 700 && x % 12 < 7 ? grey(255) : grey(20)) : writing(0)(x, y)))
    cleanPixels(p, ALL)
    expect(Math.max(...px(p, 400, 6))).toBeLessThan(90)
  })
  it('keeps a line that only touches the edge', () => {
    const p = page((x, y) => (y > 1000 && y < 1006 ? grey(20) : writing(0)(x, y)))
    cleanPixels(p, ALL)
    expect(Math.max(...px(p, 4, 1003))).toBeLessThan(90)
  })
})

describe('pictures that are not paper', () => {
  it('leaves a photo exactly as it was', () => {
    const photo = page((x, y) => [(x * 7 + y * 3) % 256, (x * y) % 256, (y * 5) % 200])
    const before = photo.data.slice()
    expect(cleanPixels(photo, ALL)).toBeNull()
    expect(photo.data).toEqual(before)
  })
  it('leaves a dark picture and a strongly coloured one', () => {
    expect(findPaper(page(() => grey(40)))).toBeNull()
    expect(findPaper(page(() => [240, 60, 40]))).toBeNull()
  })
  it('copes with a picture of a few pixels', () => {
    for (const [w, h] of [[1, 1], [3, 2], [1, 400], [900, 2]]) expect(() => cleanPixels(page(() => grey(250), w, h), ALL)).not.toThrow()
  })
})
