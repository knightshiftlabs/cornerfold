// The old Windows drawings (EMF and WMF) in Office files, played from instructions written here one by one.
import { describe, expect, it } from 'vitest'
import { gzipSync } from 'fflate'
import { PDFDocument } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { drawMetafile, isMetafile, readDots } from '../src/lib/metafile'
import { Pen, Pictures } from '../src/lib/paint'
import { Type } from '../src/lib/textSet'
import { look, near, pngOf } from './helpers/office'

installBrowserImageApis()
type Part = number[] | Uint8Array
const i32 = (...v: number[]) => v.flatMap((x) => [x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >>> 24) & 255])
const i16 = (...v: number[]) => v.flatMap((x) => [x & 255, (x >> 8) & 255])
const f32 = (...v: number[]) => [...new Uint8Array(new Float32Array(v).buffer)]
const rgb = (r: number, g: number, b: number) => r | (g << 8) | (b << 16)
const wide = (s: string) => [...s].flatMap((c) => i16(c.charCodeAt(0)))

/** An EMF of 200 by 100 dots, on a screen of one dot to 0.254 millimetres (100 to the inch). */
function emf(...records: [number, Part][]): Uint8Array {
  const body = records.map(([kind, data]) => { const pad = (4 - (data.length % 4)) % 4; return [...i32(kind, 8 + data.length + pad), ...data, ...Array<number>(pad).fill(0)] }) // prettier-ignore
  const eof = i32(14, 20, 0, 16, 20)
  const size = 108 + body.reduce((n, r) => n + r.length, 0) + eof.length
  const head = [...i32(1, 108), ...i32(0, 0, 199, 99), ...i32(0, 0, 5080, 2540), ...i32(0x464d4520, 0x10000, size, records.length + 2), ...i16(9, 0), ...i32(0, 0, 0), ...i32(1000, 1000), ...i32(254, 254), ...i32(0, 0, 0, 0, 0)]
  return new Uint8Array([...head, ...body.flat(), ...eof])
}
/** A WMF whose window is 200 by 100, with a header saying so. */
function wmf(placed: boolean, ...records: [number, number[]][]): Uint8Array {
  const body = records.flatMap(([kind, words]) => [...i32(3 + words.length), ...i16(kind), ...i16(...words)])
  const head = i16(1, 9, 0x300, 0, 0, 5, 0, 0, 0)
  const place = placed ? [...i32(0x9ac6cdd7), ...i16(0, 0, 0, 200, 100, 100), ...i32(0), ...i16(0)] : []
  return new Uint8Array([...place, ...head, ...body, ...i32(3), ...i16(0)])
}
/** A picture kept as plain dots, 24 bits each, bottom row first. */
const dib = (w: number, h: number, at: (x: number, y: number) => [number, number, number]) => {
  const stride = ((w * 24 + 31) >> 5) * 4
  const bits = new Array<number>(stride * h).fill(0)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = at(x, y); bits.splice((h - 1 - y) * stride + x * 3, 3, b, g, r) } // prettier-ignore
  return { head: [...i32(40, w, h), ...i16(1, 24), ...i32(0, 0, 0, 0, 0, 0)], bits }
}
const BRUSH = (n: number, r: number, g: number, b: number): [number, Part][] => [[39, i32(n, 0, rgb(r, g, b), 0)], [37, i32(n)]]
const NO_PEN: [number, Part] = [37, i32(0x80000008 | 0)]
const BOX = (l: number, t: number, r: number, b: number): [number, Part] => [43, i32(l, t, r, b)]

/** Draws one on a page of its own size and shows it. */
async function play(bytes: Uint8Array) {
  const doc = await PDFDocument.create()
  const type = new Type(doc)
  const image = await drawMetafile(bytes, doc, type, async (b) => new Pictures(doc, type).get('inside', b))
  if (!image) return null
  const pen = new Pen(doc, doc.addPage([400, 200]), type)
  pen.picture({ image }, { x: 0, y: 0, w: 400, h: 200 })
  pen.finish()
  return (await look(await doc.save()))[0]
}

describe('EMF', () => {
  it('is known by its first bytes, as WMF is, with a header of its own or without', () => {
    expect([isMetafile(emf()), isMetafile(wmf(true)), isMetafile(wmf(false)), isMetafile(pngOf(2, 2, () => [0, 0, 0])), isMetafile(new Uint8Array(3))]).toEqual([true, true, true, false, false])
  })
  it('fills and outlines boxes and ellipses where they are', async () => {
    const p = (await play(emf(...BRUSH(1, 255, 0, 0), NO_PEN, BOX(10, 10, 60, 60), ...BRUSH(2, 0, 0, 255), [42, i32(100, 10, 180, 90)])))!
    expect(await p.colour(60, 60)).toBe('ff0000')
    expect(await p.colour(280, 100)).toBe('0000ff')
    expect(await p.colour(205, 25)).toBe('ffffff')
    expect(await p.colour(130, 60)).toBe('ffffff')
  })
  it('joins lines, draws curves, and fills shapes with holes', async () => {
    const poly = (kind: number, pts: number[]): [number, Part] => [kind, [...i32(0, 0, 0, 0, pts.length / 2), ...i16(...pts)]]
    const p = (await play(emf([38, i32(1, 0, 6, 0, rgb(0, 128, 0))], [37, i32(1)], [27, i32(10, 50)], [54, i32(90, 50)], [54, i32(90, 90)], NO_PEN, ...BRUSH(2, 200, 0, 200), poly(86, [110, 10, 190, 10, 190, 40, 110, 40]), [91, [...i32(0, 0, 0, 0, 2, 8, 4, 4), ...i16(110, 50, 190, 50, 190, 95, 110, 95), ...i16(140, 60, 160, 60, 160, 80, 140, 80)]])))!
    expect(near(await p.colour(100, 100), '008000')).toBe(true)
    expect(near(await p.colour(180, 140), '008000')).toBe(true)
    expect(await p.colour(300, 50)).toBe('c800c8')
    expect(await p.colour(230, 110)).toBe('c800c8')
    expect(await p.colour(300, 140)).toBe('ffffff') // the hole
  })
  it('draws in its own measure: windows, scales, turns, and what was put aside and taken up again', async () => {
    const p = (await play(emf(NO_PEN, ...BRUSH(1, 255, 0, 0), [17, i32(8)], [33, []], [9, i32(2000, 1000)], [11, i32(200, 100)], BOX(0, 0, 500, 500), [34, i32(-1)], [35, f32(0, 1, -1, 0, 200, 0)], ...BRUSH(2, 0, 0, 255), [9, i32(1, 1)], [11, i32(1, 1)], BOX(0, 0, 40, 20))))!
    expect(await p.colour(50, 50)).toBe('ff0000')
    expect(await p.colour(110, 50)).toBe('ffffff')
    // Turned a quarter round: 40 wide and 20 tall stands 20 wide and 40 tall, against the right edge.
    expect(await p.colour(380, 60)).toBe('0000ff')
    expect(await p.colour(350, 20)).toBe('ffffff')
  })
  it('shows only what is inside the shape it is cut to', async () => {
    const p = (await play(emf(NO_PEN, ...BRUSH(1, 255, 0, 0), [33, []], [30, i32(0, 0, 50, 100)], BOX(0, 0, 200, 100), [34, i32(-1)], ...BRUSH(2, 0, 255, 0), [29, i32(100, 0, 150, 100)], BOX(60, 0, 200, 100))))!
    expect([await p.colour(50, 50), await p.colour(110, 50), await p.colour(150, 50), await p.colour(250, 50), await p.colour(350, 50)]).toEqual(['ff0000', 'ffffff', '00ff00', 'ffffff', '00ff00'])
  })
  it('makes a path of several instructions, then fills it', async () => {
    const p = (await play(emf(NO_PEN, ...BRUSH(1, 0, 128, 255), [59, []], [27, i32(20, 20)], [54, i32(100, 20)], [54, i32(100, 80)], [54, i32(20, 80)], [61, []], [60, []], [62, i32(0, 0, 0, 0)])))!
    expect(await p.colour(100, 100)).toBe('0080ff')
    expect(await p.colour(20, 100)).toBe('ffffff')
  })
  it('keeps words as words, each as wide as it was, in their colour and place', async () => {
    const font = [...i32(1, -20, 0, 0, 0, 700), 0, 0, 0, 0, 0, 0, 0, 0, ...wide('Arial'), ...Array<number>(64 - 10).fill(0)]
    const text = 'Old words'
    const words: Part = [...i32(0, 0, 0, 0, 1), ...f32(1, 1), ...i32(20, 60, text.length, 76, 0, 0, 0, 0, 0, 76 + 20), ...wide(text), 0, 0, ...i32(...[...text].map(() => 15))]
    const p = (await play(emf([82, font], [37, i32(1)], [24, i32(rgb(255, 0, 0))], [22, i32(24)], [18, i32(1)], [84, words])))!
    expect(p.text).toBe('Old words')
    const [old, w] = [p.words[0], p.words.at(-1)!]
    expect(old.x).toBeCloseTo(40, 0)
    expect(old.y).toBeCloseTo(120, 0)
    if (p.words.length > 1) expect(w.x).toBeCloseTo(40 + 4 * 30, 0)
  })
  it('puts pictures in, right way up, and see-through ones made of two', async () => {
    const { head, bits } = dib(4, 4, (_, y) => (y < 2 ? [255, 0, 0] : [0, 0, 255]))
    const put = (rop: number, x: number, pic: typeof head, dots: number[]): [number, Part] => [81, [...i32(0, 0, 0, 0, x, 10, 0, 0, 4, 4, 80, 40, 120, dots.length, 0, rop, 40, 40), ...pic, ...dots]]
    const mask = dib(4, 4, (x) => (x < 2 ? [255, 255, 255] : [0, 0, 0]))
    const ink = dib(4, 4, (x) => (x < 2 ? [0, 0, 0] : [0, 200, 0]))
    const p = (await play(emf(NO_PEN, ...BRUSH(1, 255, 255, 0), BOX(100, 0, 200, 100), put(0x00cc0020, 10, head, bits), put(0x008800c6, 120, mask.head, mask.bits), put(0x00ee0086, 120, ink.head, ink.bits))))!
    expect([await p.colour(60, 30), await p.colour(60, 80)]).toEqual(['ff0000', '0000ff'])
    expect(await p.colour(250, 60)).toBe('ffff00') // what was there shows through
    expect(near(await p.colour(300, 60), '00c800')).toBe(true)
  })
  it('is drawn packed, too', async () => {
    const p = await play(gzipSync(emf(NO_PEN, ...BRUSH(1, 255, 0, 0), BOX(0, 0, 200, 100))))
    expect(await p!.colour(50, 50)).toBe('ff0000')
  })
  it('is blank when it says nothing, and can’t be shown when it only speaks the newer way', async () => {
    expect((await play(emf()))!.words).toEqual([])
    expect(await play(emf([70, i32(8, 0x2b464d45, 0)]))).toBeNull()
  })
})

describe('WMF', () => {
  it.each([true, false])('draws the same with a header of its own (%s) as from its window', async (placed) => {
    const p = (await play(wmf(placed, [0x020b, [0, 0]], [0x020c, [100, 200]], [0x02fc, [0, 0xff, 0, 0]], [0x012d, [0]], [0x02fa, [5, 0, 0, 0, 0]], [0x012d, [1]], [0x041b, [50, 100, 10, 10]], [0x0324, [3, 120, 10, 190, 10, 190, 90]])))!
    expect(await p.colour(100, 60)).toBe('ff0000')
    expect(await p.colour(360, 60)).toBe('ff0000')
    expect(await p.colour(260, 160)).toBe('ffffff')
  })
  it('gives what is made the first free place, as Windows does', async () => {
    // Two brushes; the first is thrown away, and a third takes its place.
    const p = (await play(wmf(true, [0x02fa, [5, 0, 0, 0, 0]], [0x012d, [0]], [0x02fc, [0, 0xff, 0, 0]], [0x01f0, [1]], [0x02fc, [0, 0, 0xff, 0]], [0x012d, [1]], [0x041b, [100, 200, 0, 0]])))!
    expect(await p.colour(100, 100)).toBe('0000ff')
  })
  it('reads words in the letters their font is for, and the Symbol font’s as Greek', async () => {
    const font = (charset: number, face: string) => { const b = [...i16(-20, 0, 0, 0, 400), 0, 0, 0, charset, 0, 0, 0, 0, ...[...face.padEnd(32, '\0')].map((c) => c.charCodeAt(0))]; return Array.from({ length: b.length / 2 }, (_, i) => b[i * 2] | (b[i * 2 + 1] << 8)) } // prettier-ignore
    const say = (x: number, ...bytes: number[]): [number, number[]] => { const b = bytes.length % 2 ? [...bytes, 0] : bytes; return [0x0521, [bytes.length, ...Array.from({ length: b.length / 2 }, (_, i) => b[i * 2] | (b[i * 2 + 1] << 8)), 60, x]] } // prettier-ignore
    const p = (await play(wmf(true, [0x02fb, font(204, 'Arial')], [0x012d, [0]], say(10, 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2), [0x02fb, font(2, 'Symbol')], [0x012d, [1]], say(120, 0x61, 0x62, 0xb3))))!
    expect(p.text).toContain('Привет')
    expect(p.text.replace(/\s/g, '')).toContain('αβ≥')
  })
})

describe('pictures kept as plain dots', () => {
  const head = (w: number, h: number, depth: number, packed = 0, used = 0) => i32(40, w, h).concat(i16(1, depth), i32(packed, 0, 0, 0, used, 0))
  const read = (b: number[], ...more: [number?, boolean?, Uint8Array?]) => readDots(new Uint8Array(b), 0, b.length, ...more)
  it('reads one, four and eight bits with their colours, top or bottom row first', () => {
    const two = [...i32(rgb(0, 0, 255), rgb(0, 255, 0))] // written blue, green, red: red, then green
    expect(read([...head(2, 2, 1, 0, 2), ...two, 0b01000000, 0, 0, 0, 0b10000000, 0, 0, 0])).toMatchObject({ w: 2, h: 2, up: true, rgb: new Uint8Array([0, 255, 0, 255, 0, 0, 255, 0, 0, 0, 255, 0]) })
    expect(read([...head(2, -1, 4, 0, 2), ...two, 0x10, 0, 0, 0])).toMatchObject({ up: false, rgb: new Uint8Array([0, 255, 0, 255, 0, 0]) })
    expect(read([...head(3, 1, 8, 0, 2), ...two, 1, 0, 1, 0])).toMatchObject({ rgb: new Uint8Array([0, 255, 0, 255, 0, 0, 0, 255, 0]) })
  })
  it('reads sixteen bits by their masks, and thirty-two with how clear each dot is', () => {
    expect(read([...head(1, 1, 16), ...i16(0x7c00), 0, 0])).toMatchObject({ rgb: new Uint8Array([255, 0, 0]) })
    expect(read([...head(1, 1, 16, 3), ...i32(0xf800, 0x7e0, 0x1f), ...i16(0x07e0), 0, 0])).toMatchObject({ rgb: new Uint8Array([0, 255, 0]) })
    expect(read([...head(1, 1, 32), 0, 0, 64, 128], undefined, true)).toMatchObject({ alpha: new Uint8Array([128]), rgb: new Uint8Array([127, 0, 0]) })
  })
  it('reads runs of the same colour', () => {
    const two = [...i32(rgb(0, 0, 255), rgb(0, 255, 0))]
    expect(read([...head(4, 1, 8, 1, 2), ...two, 3, 1, 1, 0, 0, 1])).toMatchObject({ rgb: new Uint8Array([0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0]) })
  })
  it('goes by the colours in hand when it has none of its own', () => {
    expect(read([...head(2, 1, 8), 1, 0, 0, 0], undefined, false, new Uint8Array([9, 9, 9, 0, 7, 8, 9, 0]))).toMatchObject({ rgb: new Uint8Array([7, 8, 9, 9, 9, 9]) })
  })
  it('hands over a photo kept inside as it is', () => {
    expect(read([...head(1, 1, 0, 4), 0xff, 0xd8, 0xff])).toEqual(new Uint8Array([0xff, 0xd8, 0xff]))
  })
  it('reads nothing from one that claims more than it holds, or more than can be held', () => {
    expect(read([...head(1000, 1000, 24), 1, 2, 3])).toBeNull()
    expect(read([...head(2_000_000_000, 2_000_000_000, 1), 1, 2, 3])).toBeNull()
    expect(read([...head(100_000, 100_000, 8, 1), 1, 2, 3])).toBeNull()
    expect(read([...head(-5, 5, 24), 1, 2, 3])).toBeNull()
    expect(read([1, 2])).toBeNull()
  })
})

describe('drawings made to do harm', () => {
  const finishes = async (b: Uint8Array) => {
    const t = performance.now()
    await play(b).catch(() => null)
    expect(performance.now() - t).toBeLessThan(4000)
  }
  it('are done with quickly: counts, sizes and places that can’t be', async () => {
    await finishes(emf([86, i32(0, 0, 0, 0, 0x7fffffff, 1, 2)], [91, i32(0, 0, 0, 0, 0x7fffffff, 1)], [75, i32(0x7fffffff, 5, 32, 1, 0x7fffffff)], [34, i32(-2147483648)], [37, i32(-1)], [82, i32(0x7ffffff0)], [84, i32(0, 0, 0, 0, 1, 0, 0, 0, 0, 0x7fffffff, 0x7fffffff, 0, 0, 0, 0, 0, 0)]))
    await finishes(emf([17, i32(8)], [9, i32(0, 0)], [11, i32(2147483647, 2147483647)], [35, f32(NaN, Infinity, 1e38, -1e38, 0, 0)], BOX(-2147483648, -2147483648, 2147483647, 2147483647), [42, i32(0, 0, 2147483647, 1)]))
    await finishes(wmf(false, [0x020c, [0, 0]], [0x0324, [32767, 1, 2]], [0x0538, [32767, 5, 5]]))
  })
  it('a shape cut to a thousand others, thousands of times, stays bounded', async () => {
    const cuts: [number, Part][] = []
    for (let i = 0; i < 1500; i++) cuts.push([59, []], [27, i32(0, 0)], [54, i32(200, i % 100)], [54, i32(0, 100)], [60, []], [67, i32(1)], BOX(0, 0, 200, 100))
    await finishes(emf(...cuts))
  })
  it('one that lies about how large it unpacks to is refused', async () => {
    const packed = gzipSync(emf())
    new DataView(packed.buffer, packed.byteOffset).setUint32(packed.length - 4, 0xf0000000, true)
    expect(await play(packed)).toBeNull()
  })
})
