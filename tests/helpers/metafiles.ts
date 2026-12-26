// EMF and WMF drawings written one instruction at a time.
export type Part = number[] | Uint8Array
export const i32 = (...v: number[]) => v.flatMap((x) => [x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >>> 24) & 255])
export const i16 = (...v: number[]) => v.flatMap((x) => [x & 255, (x >> 8) & 255])
export const f32 = (...v: number[]) => [...new Uint8Array(new Float32Array(v).buffer)]
export const rgb = (r: number, g: number, b: number) => r | (g << 8) | (b << 16)
export const wide = (s: string) => [...s].flatMap((c) => i16(c.charCodeAt(0)))

/** An EMF of 200 by 100 dots, on a screen of one dot to 0.254 millimetres (100 to the inch). */
export function emf(...records: [number, Part][]): Uint8Array {
  const body = records.map(([kind, data]) => { const pad = (4 - (data.length % 4)) % 4; return [...i32(kind, 8 + data.length + pad), ...data, ...Array<number>(pad).fill(0)] }) // prettier-ignore
  const eof = i32(14, 20, 0, 16, 20)
  const size = 108 + body.reduce((n, r) => n + r.length, 0) + eof.length
  const head = [...i32(1, 108), ...i32(0, 0, 199, 99), ...i32(0, 0, 5080, 2540), ...i32(0x464d4520, 0x10000, size, records.length + 2), ...i16(9, 0), ...i32(0, 0, 0), ...i32(1000, 1000), ...i32(254, 254), ...i32(0, 0, 0, 0, 0)]
  return new Uint8Array([...head, ...body.flat(), ...eof])
}
/** A WMF whose window is 200 by 100, with a header saying so. */
export function wmf(placed: boolean, ...records: [number, number[]][]): Uint8Array {
  const body = records.flatMap(([kind, words]) => [...i32(3 + words.length), ...i16(kind), ...i16(...words)])
  const head = i16(1, 9, 0x300, 0, 0, 5, 0, 0, 0)
  const place = placed ? [...i32(0x9ac6cdd7), ...i16(0, 0, 0, 200, 100, 100), ...i32(0), ...i16(0)] : []
  return new Uint8Array([...place, ...head, ...body, ...i32(3), ...i16(0)])
}
/** A picture kept as plain dots, 24 bits each, bottom row first. */
export const dib = (w: number, h: number, at: (x: number, y: number) => [number, number, number]) => {
  const stride = ((w * 24 + 31) >> 5) * 4
  const bits = new Array<number>(stride * h).fill(0)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = at(x, y); bits.splice((h - 1 - y) * stride + x * 3, 3, b, g, r) } // prettier-ignore
  return { head: [...i32(40, w, h), ...i16(1, 24), ...i32(0, 0, 0, 0, 0, 0)], bits }
}
export const BRUSH = (n: number, r: number, g: number, b: number): [number, Part][] => [[39, i32(n, 0, rgb(r, g, b), 0)], [37, i32(n)]]
export const NO_PEN: [number, Part] = [37, i32(0x80000008 | 0)]
export const BOX = (l: number, t: number, r: number, b: number): [number, Part] => [43, i32(l, t, r, b)]

/** One of each with a little of everything in it. */
export const sampleDrawings = () => {
  const { head, bits } = dib(4, 4, (x, y) => [x * 60, y * 60, 90])
  const font = [...i32(3, -14, 0, 300, 0, 700), 1, 1, 0, 0, 0, 0, 0, 0, ...wide('Arial'), ...Array<number>(54).fill(0)]
  return {
    emf: emf(
      [17, i32(8)], [9, i32(400, 200)], [10, i32(0, 0)], [11, i32(200, 100)], [12, i32(0, 0)], [33, []], [35, f32(1, 0.1, -0.1, 1, 5, 5)], [36, [...f32(1, 0, 0, 1, 3, 3), ...i32(2)]],
      ...BRUSH(1, 200, 30, 30), [95, [...i32(2, 0, 0, 0, 0, 0x10002, 4, 0, rgb(0, 0, 200), 0, 0)]], [37, i32(2)], BOX(10, 10, 90, 60), [42, i32(100, 10, 180, 60)], [44, i32(10, 70, 90, 120, 12, 12)], [45, i32(100, 70, 180, 120, 180, 95, 140, 70)], [47, i32(200, 70, 280, 120, 280, 95, 240, 70)],
      [30, i32(0, 0, 380, 190)], [59, []], [27, i32(200, 10)], [54, i32(300, 10)], [88, [...i32(0, 0, 0, 0, 3), ...i16(320, 30, 320, 50, 300, 60)]], [61, []], [60, []], [63, i32(0, 0, 0, 0)], [67, i32(1)],
      [82, font], [37, i32(3)], [22, i32(24)], [24, i32(rgb(0, 100, 0))], [84, [...i32(0, 0, 0, 0, 1), ...f32(1, 1), ...i32(20, 150, 4, 76, 0, 0, 0, 0, 0, 84), ...wide('Text'), ...i32(10, 10, 5, 8)]], [34, i32(-1)],
      [81, [...i32(0, 0, 0, 0, 300, 100, 0, 0, 4, 4, 80, 40, 120, bits.length, 0, 0x00cc0020, 40, 40), ...head, ...bits]], [75, i32(48, 5, 32, 1, 1, 16, 0, 0, 100, 50, 0, 0, 100, 50)], [90, [...i32(0, 0, 0, 0, 2, 5, 2, 3), ...i16(0, 0, 9, 9, 5, 5, 60, 5, 60, 60)]],
    ),
    wmf: wmf(
      true, [0x020b, [0, 0]], [0x020c, [100, 200]], [0x0102, [1]], [0x02fc, [0, 0xff, 0, 0]], [0x012d, [0]], [0x02fa, [1, 2, 0, 0, 0x40]], [0x012d, [1]], [0x001e, []], [0x0416, [90, 190, 5, 5]],
      [0x041b, [50, 100, 10, 10]], [0x0418, [90, 100, 55, 10]], [0x061c, [8, 8, 50, 190, 10, 110]], [0x0324, [3, 120, 60, 190, 60, 190, 90]], [0x0538, [2, 3, 3, 1, 1, 9, 1, 9, 9, 20, 1, 29, 1, 29, 9]], [0x0817, [90, 150, 60, 110, 95, 180, 55, 110]], [0x0214, [5, 5]], [0x0213, [95, 195]],
      [0x02fb, [-12, 0, 450, 0, 700, 0, 0, 0, 0, 0x7241, 0x6169, 0x006c, ...Array<number>(13).fill(0)]], [0x012d, [2]], [0x0a32, [30, 20, 4, 0, 0x6554, 0x7478, 7, 7, 6, 5]], [0x0521, [2, 0x6968, 70, 20]], [0x0127, [-1]], [0x01f0, [2]],
    ),
  }
}
