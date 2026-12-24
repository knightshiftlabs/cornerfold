import { describe, expect, it } from 'vitest'
import { boxFromPhoto, boxesOnPhoto, pixelBoxes } from '../src/lib/redactGeometry'

describe('redaction boxes on a picture', () => {
  it('turns fractions into whole pixels, a pixel larger on every side so no edge is left', () => {
    expect(pixelBoxes([{ x: 0.1, y: 0.2, w: 0.5, h: 0.25 }], 1000, 800)).toEqual([[99, 159, 502, 202]])
  })
  it('never goes outside the picture', () => {
    expect(pixelBoxes([{ x: 0, y: 0, w: 1, h: 1 }], 100, 50)).toEqual([[0, 0, 100, 50]])
    expect(pixelBoxes([{ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }], 100, 100)).toEqual([[89, 89, 11, 11]])
  })
  it('drops a box with nothing inside the picture', () => {
    expect(pixelBoxes([{ x: 1.2, y: 0.1, w: 0.1, h: 0.1 }], 100, 100)).toEqual([])
  })
  it('drops a box with no width or no height, even right inside the picture', () => {
    expect(pixelBoxes([{ x: 0.5, y: 0.2, w: 0, h: 0.1 }], 100, 100, 0)).toEqual([])
    expect(pixelBoxes([{ x: 0.2, y: 0.5, w: 0.1, h: 0 }], 100, 100, 0)).toEqual([])
  })
})

describe('boxes placed on a page, mapped onto a photo on it', () => {
  // A4-ish page, photo drawn 400 x 300 points with its bottom left at (100, 200): so its top is 842 - 500 = 342 from the page top.
  const page: [number, number] = [595, 842]
  const photo = { x: 100, y: 200, width: 400, height: 300 }
  it('maps a box inside the photo to the same place on the photo', () => {
    // the photo's own top-left quarter: x 100..300, y 342..492 as points from the page's top
    const [b] = boxesOnPhoto([{ x: 100 / 595, y: 342 / 842, w: 200 / 595, h: 150 / 842 }], page, photo)
    expect(b.x).toBeCloseTo(0, 5)
    expect(b.y).toBeCloseTo(0, 5)
    expect(b.w).toBeCloseTo(0.5, 5)
    expect(b.h).toBeCloseTo(0.5, 5)
  })
  it('clips a box that hangs over the photo’s edge, and drops one in the margin', () => {
    const [b] = boxesOnPhoto([{ x: 0, y: 0, w: 1, h: 1 }], page, photo)
    expect(b).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(boxesOnPhoto([{ x: 0.01, y: 0.01, w: 0.05, h: 0.05 }], page, photo)).toEqual([])
  })
  const near = (b: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number) =>
    [b.x, b.y, b.w, b.h].forEach((v, i) => expect(v).toBeCloseTo([x, y, w, h][i], 5))
  it('maps a box away from the photo’s corner to its exact place on the photo', () => {
    // points from the page top: x 200..300, y 392..492, i.e. a quarter to a half across the photo, a sixth to a half down
    const [b] = boxesOnPhoto([{ x: 200 / 595, y: 392 / 842, w: 100 / 595, h: 100 / 842 }], page, photo)
    near(b, 0.25, 50 / 300, 0.25, 100 / 300)
  })
  it('a box on a photo goes to its place on the page, and back to where it was', () => {
    const on = { x: 0.25, y: 50 / 300, w: 0.25, h: 100 / 300 }
    const b = boxFromPhoto(on, page, photo)
    near(b, 200 / 595, 392 / 842, 100 / 595, 100 / 842)
    const [back] = boxesOnPhoto([b], page, photo)
    near(back, on.x, on.y, on.w, on.h)
  })
  it('clips a box that overlaps the photo’s top-left corner to the part on the photo', () => {
    // x 50..200 and y 300..400 from the page top: the photo starts at x 100 and y 342
    const [b] = boxesOnPhoto([{ x: 50 / 595, y: 300 / 842, w: 150 / 595, h: 100 / 842 }], page, photo)
    near(b, 0, 0, 0.25, 58 / 300)
  })
  it('drops a box that lines up with the photo one way but misses it the other, and one with no size', () => {
    expect(boxesOnPhoto([{ x: 200 / 595, y: 800 / 842, w: 100 / 595, h: 40 / 842 }], page, photo)).toEqual([]) // below it
    expect(boxesOnPhoto([{ x: 0.5 / 595, y: 392 / 842, w: 60 / 595, h: 100 / 842 }], page, photo)).toEqual([]) // left of it
    expect(boxesOnPhoto([{ x: 200 / 595, y: 392 / 842, w: 0, h: 100 / 842 }], page, photo)).toEqual([])
    expect(boxesOnPhoto([{ x: 200 / 595, y: 392 / 842, w: 100 / 595, h: 0 }], page, photo)).toEqual([])
  })
})
