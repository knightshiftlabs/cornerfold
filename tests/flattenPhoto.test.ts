// Flattening a photo of a page, on made-up photos: a light sheet with dark lines, lying at an angle on a darker table.
import { describe, expect, it } from 'vitest'
import { findCorners, flatSize, guessCorners, inOrder, isSheet, onPhoto, pullFlat, trueShape, WHOLE, type Corners, type Point } from '../src/lib/flattenPhoto'
import type { Pixels } from '../src/lib/scanClean'

const W = 900
const H = 1200
type Rgb = [number, number, number]
const TABLE: Rgb = [96, 70, 48]
function photo(at: (x: number, y: number) => Rgb): Pixels {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...at(x, y), 255], (y * W + x) * 4)
  return { data, width: W, height: H }
}
/** Whether a point is inside the sheet, and how far down it, roughly. */
const inside = (c: Corners, x: number, y: number) => c.every((q, i) => {
  const r = c[(i + 1) % 4]
  return (r[0] - q[0]) * (y - q[1]) - (r[1] - q[1]) * (x - q[0]) >= 0
})
const sheetOn = (c: Corners, table: (x: number, y: number) => Rgb = () => TABLE, light = 215) =>
  photo((x, y) => {
    const [u, v] = [x / W, y / H]
    if (!inside(c, u, v)) return table(x, y)
    const dark = light - (x / W) * 45
    return y % 40 < 8 && u > c[0][0] + 0.08 && u < c[2][0] - 0.12 && x % 11 < 7 ? [40, 40, 44] : [dark, dark, dark - 6]
  })
const near = (a: Corners, b: Corners, by = 0.02) => a.forEach((q, i) => {
  expect(Math.abs(q[0] - b[i][0]), `corner ${i} across`).toBeLessThan(by)
  expect(Math.abs(q[1] - b[i][1]), `corner ${i} down`).toBeLessThan(by)
})

describe('finding the paper', () => {
  const shapes: [string, Corners][] = [
    ['straight on', [[0.12, 0.1], [0.88, 0.1], [0.88, 0.9], [0.12, 0.9]]],
    ['leaning away', [[0.25, 0.15], [0.75, 0.16], [0.93, 0.9], [0.07, 0.88]]],
    ['turned a little', [[0.22, 0.08], [0.92, 0.2], [0.78, 0.93], [0.08, 0.8]]],
  ]
  for (const [name, c] of shapes) it(name, () => near(findCorners(sheetOn(c))!, c))
  it('on a table with a pattern', () => {
    const c = shapes[1][1]
    near(findCorners(sheetOn(c, (x, y) => ((x >> 5) + (y >> 5)) % 2 ? [120, 84, 50] : [70, 48, 30]))!, c)
  })
  it('running off the photo at the bottom', () => near(findCorners(sheetOn([[0.2, 0.2], [0.8, 0.2], [0.9, 1], [0.1, 1]]))!, [[0.2, 0.2], [0.8, 0.2], [0.9, 1], [0.1, 1]], 0.03))
  it('says it can’t tell, rather than guess', () => {
    expect(findCorners(photo(() => [205, 203, 200]))).toEqual(null) // nothing but white
    expect(findCorners(photo((x, y) => [(x * 7 + y * 3) % 256, (x * y) % 256, (y * 5) % 200]))).toBeNull()
    expect(findCorners(photo((x, y) => (Math.hypot(x - 450, y - 600) < 380 ? [230, 230, 230] : TABLE)))).toBeNull() // a plate
    // Lamplight on a white table, with white paper on it.
    expect(findCorners(photo((x, y) => { const v = 235 - Math.hypot(x - 250, y - 350) * 0.11; return [v, v, v - 4] }))).toBeNull()
    expect(findCorners({ data: new Uint8ClampedArray(16), width: 2, height: 2 })).toBeNull()
  })
})

describe('white paper on a white table', () => {
  const c: Corners = [[0.18, 0.12], [0.86, 0.15], [0.82, 0.88], [0.13, 0.85]]
  const table = (x: number, y: number): Rgb => {
    const v = 228 - Math.hypot(x - 250, y - 300) * 0.05
    return [v, v, v - 4]
  }
  /** Its edge is only a thin line of shadow; `frame` rules two lines on it. */
  const faint = (frame: boolean) =>
    photo((x, y) => {
      const on = inside(c, x / W, y / H)
      const base = table(x, y)
      if (on !== inside(c, (x - 5) / W, (y - 6) / H)) return base.map((t) => t - 26) as Rgb
      if (frame && on && (Math.abs(x - 260) < 3 || Math.abs(x - 620) < 3) && y > 250 && y < 950) return [30, 30, 30]
      return on ? (base.map((t) => t + 3) as Rgb) : base
    })
  it('is guessed at from its edges, and never called certain', () => {
    for (const frame of [false, true]) {
      expect(findCorners(faint(frame))).toBeNull()
      near(guessCorners(faint(frame))!, c, 0.03)
    }
  })
  it('isn’t guessed at where there is none', () => {
    expect(guessCorners(photo(table))).toBeNull()
    let s = 5
    const grain = (): Rgb => {
      s = (s * 1664525 + 1013904223) >>> 0
      const v = 200 + (s / 2 ** 32) * 50
      return [v, v, v]
    }
    expect(guessCorners(photo(grain))).toBeNull()
    expect(guessCorners({ data: new Uint8ClampedArray(16), width: 2, height: 2 })).toBeNull()
  })
})

describe('pulling it flat', () => {
  it('says where a spot on the flat page is in the photo', () => {
    const q: Corners = [[0.25, 0.15], [0.75, 0.16], [0.93, 0.9], [0.07, 0.88]]
    const spots: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
    spots.forEach((p, i) => onPhoto(q, p).forEach((v, k) => expect(v).toBeCloseTo(q[i][k], 6)))
  })
  const c: Corners = [[0.25, 0.15], [0.75, 0.16], [0.93, 0.9], [0.07, 0.88]]
  it('puts each corner of the paper in a corner, and no table is left', () => {
    const out: Pixels = { data: new Uint8ClampedArray(300 * 424 * 4), width: 300, height: 424 }
    pullFlat(sheetOn(c), c, out)
    for (const [x, y] of [[4, 4], [295, 4], [4, 419], [295, 419], [150, 4]]) expect(out.data[(y * 300 + x) * 4 + 2], `${x},${y}`).toBeGreaterThan(140)
  })
  it('with the whole photo chosen, gives the photo back', () => {
    const p = photo((x, y) => [x % 256, y % 256, 90])
    const out: Pixels = { data: new Uint8ClampedArray(W * H * 4), width: W, height: H }
    pullFlat(p, WHOLE, out)
    for (const i of [0, 5000, 400_000, 2_000_000]) expect(Math.abs(out.data[i * 2] - p.data[i * 2])).toBeLessThanOrEqual(1)
  })
  it('knows the usual papers in spite of the angle, and leaves other shapes alone', () => {
    const at = (w: number, h: number): Corners => [[0, 0], [w / 1000, 0], [w / 1000, h / 1000], [0, h / 1000]]
    expect(flatSize(at(500, 690), 1000, 1000, 5000).points).toEqual([595.28, 841.89])
    expect(flatSize(at(690, 500), 1000, 1000, 5000).points).toEqual([841.89, 595.28])
    expect(flatSize(at(600, 780), 1000, 1000, 5000).points).toEqual([612, 792])
    const receipt = flatSize(at(200, 800), 1000, 1000, 5000)
    expect(receipt.points[1] / receipt.points[0]).toBeCloseTo(4, 1)
    expect(flatSize(at(500, 700), 10_000, 10_000, 3600).height).toBeLessThanOrEqual(3600)
  })
  it('finds a page’s true shape at any angle a person would hold a phone', () => {
    // A page seen by a camera with a 26 mm lens, leaning away or towards it.
    const seen = (shape: number, lean: number): Corners => {
      const lens = 0.61 * Math.hypot(3000, 4000)
      const [s, c] = [Math.sin(lean), Math.cos(lean)]
      return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Point[]).map(([px, py]): Point => {
        const y = py * shape
        const far = 4.2 - y * s
        return [(lens * px) / far / 3000 + 0.5, (lens * (y * c)) / far / 4000 + 0.5]
      }) as Corners
    }
    for (const shape of [Math.SQRT2, 11 / 8.5, 2.5]) for (const lean of [0, 0.3, 0.6, -0.4]) expect(trueShape(seen(shape, lean), 3000, 4000), `${shape} leaning ${lean}`).toBeCloseTo(shape, 2)
  })
  it('puts corners in order, and refuses a folded shape', () => {
    const four: Point[] = [[0.9, 0.9], [0.1, 0.1], [0.1, 0.9], [0.9, 0.1]]
    expect(inOrder(four)).toEqual([[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]])
    expect(isSheet(inOrder(four))).toBe(true)
    expect(isSheet([[0.1, 0.1], [0.9, 0.9], [0.9, 0.1], [0.1, 0.9]])).toBe(false)
    expect(isSheet([[0.1, 0.1], [0.12, 0.1], [0.12, 0.12], [0.1, 0.12]])).toBe(false)
  })
})
