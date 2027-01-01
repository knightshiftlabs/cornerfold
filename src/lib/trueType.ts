// TrueType fonts: read from a file as it is or as it is packed for the web (WOFF), and written again with only the
// letters a document uses, which is what goes into a PDF.
import { unzlibSync } from 'fflate'

export interface Face {
  /** How many of its own units make up the size of a letter. */
  upem: number
  /** The number of a character's shape; 0 when it has none. */
  shape(character: number): number
  /** How far a shape takes the next one along, in the font's units. */
  advance(shape: number): number
  outline(shape: number): Uint8Array
  head: Uint8Array
  /** The most points, contours and the like any of its shapes has, which a font says of itself. */
  most: Uint8Array
  ascent: number
  descent: number
  cap: number
  slant: number
  box: [number, number, number, number]
}

const at = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const WOFF = 0x774f4646

/** The tables of a font, by name. */
function tables(bytes: Uint8Array): Map<string, Uint8Array> {
  const v = at(bytes)
  const packed = v.getUint32(0) === WOFF
  const out = new Map<string, Uint8Array>()
  const count = v.getUint16(packed ? 12 : 4)
  for (let i = 0; i < count; i++) {
    const p = packed ? 44 + i * 20 : 12 + i * 16
    const name = String.fromCharCode(...bytes.subarray(p, p + 4))
    const [from, size] = packed ? [v.getUint32(p + 4), v.getUint32(p + 8)] : [v.getUint32(p + 8), v.getUint32(p + 12)]
    const part = bytes.subarray(from, from + size)
    out.set(name, packed && size < v.getUint32(p + 12) ? unzlibSync(part, { out: new Uint8Array(v.getUint32(p + 12)) }) : part)
  }
  return out
}

/** Which shape each character has. */
function shapes(cmap: Uint8Array): Map<number, number> {
  const v = at(cmap)
  const out = new Map<number, number>()
  const found = Array.from({ length: v.getUint16(2) }, (_, i) => ({ kind: v.getUint16(4 + i * 8) * 100 + v.getUint16(6 + i * 8), from: v.getUint32(8 + i * 8) }))
  // The fullest table for Unicode it has.
  const table = [310, 4, 301, 3].map((k) => found.find((f) => f.kind === k)).find(Boolean)
  if (!table) return out
  const p = table.from
  const format = v.getUint16(p)
  if (format === 12) {
    for (let i = 0, n = v.getUint32(p + 12); i < n; i++) {
      const [a, b, first] = [0, 4, 8].map((o) => v.getUint32(p + 16 + i * 12 + o))
      for (let c = a; c <= b; c++) out.set(c, first + c - a)
    }
  } else if (format === 4) {
    const n = v.getUint16(p + 6) / 2
    const [ends, starts, deltas, offsets] = [p + 14, p + 16 + n * 2, p + 16 + n * 4, p + 16 + n * 6]
    for (let i = 0; i < n; i++) {
      const [end, start, delta, offset] = [ends, starts, deltas, offsets].map((o) => v.getUint16(o + i * 2))
      for (let c = start; c <= end && c !== 0xffff; c++) {
        const g = offset ? v.getUint16(offsets + i * 2 + offset + (c - start) * 2) : c
        if (g) out.set(c, offset ? (g + delta) & 0xffff : (c + delta) & 0xffff)
      }
    }
  }
  return out
}

export function readFace(bytes: Uint8Array): Face {
  const t = tables(bytes)
  const need = (name: string) => {
    const b = t.get(name)
    if (!b) throw new Error(`The font has no ${name}`)
    return b
  }
  const [head, hhea, hmtx, loca, glyf, maxp] = ['head', 'hhea', 'hmtx', 'loca', 'glyf', 'maxp'].map(need)
  const [h, e, m, l] = [at(head), at(hhea), at(hmtx), at(loca)]
  const long = h.getInt16(50) === 1
  const measured = e.getUint16(34)
  const count = at(maxp).getUint16(4)
  const place = (g: number) => (long ? l.getUint32(g * 4) : l.getUint16(g * 2) * 2)
  const map = shapes(need('cmap'))
  const os2 = t.get('OS/2')
  const upem = h.getUint16(18)
  return {
    upem,
    shape: (c) => map.get(c) ?? 0,
    advance: (g) => m.getUint16(Math.min(g, measured - 1) * 4),
    outline: (g) => (g < count ? glyf.subarray(place(g), place(g + 1)) : new Uint8Array()),
    head,
    most: maxp,
    ascent: e.getInt16(4),
    descent: e.getInt16(6),
    cap: os2 && os2.length > 90 ? at(os2).getInt16(88) : Math.round(upem * 0.7),
    slant: t.has('post') ? at(t.get('post')!).getInt32(4) / 65_536 : 0,
    box: [h.getInt16(36), h.getInt16(38), h.getInt16(40), h.getInt16(42)],
  }
}

/** The parts a shape is put together from, and where each is named. */
function partsOf(outline: Uint8Array): { at: number; shape: number }[] {
  const out: { at: number; shape: number }[] = []
  if (outline.length < 10 || at(outline).getInt16(0) >= 0) return out
  const v = at(outline)
  for (let p = 10, flags = 0x20; flags & 0x20; ) {
    flags = v.getUint16(p)
    out.push({ at: p + 2, shape: v.getUint16(p + 2) })
    p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0)
  }
  return out
}
/** A shape without its instructions for small screens, which are written for the whole font and would take its place up. */
function plain(outline: Uint8Array): Uint8Array {
  if (outline.length < 12) return outline
  const v = at(outline)
  const contours = v.getInt16(0)
  if (contours >= 0) {
    const p = 10 + contours * 2
    const size = v.getUint16(p)
    if (!size) return outline
    const out = new Uint8Array(outline.length - size)
    out.set(outline.subarray(0, p))
    out.set(outline.subarray(p + 2 + size), p + 2)
    return out
  }
  const parts = partsOf(outline)
  const last = parts.at(-1)!.at
  const flags = v.getUint16(last - 2)
  const end = last + 2 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0)
  const out = outline.slice(0, end)
  for (const p of parts) at(out).setUint16(p.at - 2, v.getUint16(p.at - 2) & ~0x100)
  return out
}

/** A font of these shapes, in this order, which may come from several files of one typeface. The first is number 0. */
export function writeFace(from: readonly { face: Face; shape: number }[]): Uint8Array {
  const list = [...from]
  const ids = new Map<Face, Map<number, number>>()
  list.forEach(({ face, shape }, i) => {
    if (!ids.has(face)) ids.set(face, new Map())
    if (!ids.get(face)!.has(shape)) ids.get(face)!.set(shape, i)
  })
  const outlines: Uint8Array[] = []
  // A letter with an accent is put together from two others, which have to come along.
  for (let i = 0; i < list.length; i++) {
    const { face, shape } = list[i]
    const out = plain(face.outline(shape)).slice()
    for (const p of partsOf(out)) {
      const mine = ids.get(face)!
      let id = mine.get(p.shape)
      if (id === undefined) {
        mine.set(p.shape, (id = list.length))
        list.push({ face, shape: p.shape })
      }
      at(out).setUint16(p.at, id)
    }
    outlines.push(out)
  }
  const first = list[0].face
  const head = first.head.slice()
  at(head).setUint32(8, 0)
  at(head).setInt16(50, 1)
  const loca = new Uint8Array((list.length + 1) * 4)
  let size = 0
  outlines.forEach((o, i) => {
    at(loca).setUint32(i * 4, size)
    size += (o.length + 3) & ~3
  })
  at(loca).setUint32(list.length * 4, size)
  const glyf = new Uint8Array(size)
  outlines.forEach((o, i) => glyf.set(o, at(loca).getUint32(i * 4)))
  const hmtx = new Uint8Array(list.length * 4)
  let widest = 0
  list.forEach(({ face, shape }, i) => {
    const w = face.advance(shape)
    widest = Math.max(widest, w)
    at(hmtx).setUint16(i * 4, w)
    at(hmtx).setInt16(i * 4 + 2, outlines[i].length > 10 ? at(outlines[i]).getInt16(2) : 0)
  })
  const hhea = new Uint8Array(36)
  const e = at(hhea)
  e.setUint32(0, 0x10000)
  e.setInt16(4, first.ascent)
  e.setInt16(6, first.descent)
  e.setUint16(10, widest)
  e.setInt16(18, 1)
  e.setUint16(34, list.length)
  const maxp = new Uint8Array(32)
  for (const { face } of list) for (let i = 6; i < 32; i += 2) at(maxp).setUint16(i, Math.max(at(maxp).getUint16(i), face.most.length >= 32 ? at(face.most).getUint16(i) : 0))
  at(maxp).setUint32(0, 0x10000)
  at(maxp).setUint16(4, list.length)
  // No instructions are left, so nothing they would need.
  for (const i of [18, 20, 22, 24, 26]) at(maxp).setUint16(i, 0)
  return bound([['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', loca], ['maxp', maxp]])
}

const sum = (b: Uint8Array) => {
  let s = 0
  for (let i = 0; i < b.length; i += 4) s = (s + (((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0)) >>> 0
  return s
}
/** Tables into one file, with the sums every font carries. */
function bound(parts: [string, Uint8Array][]): Uint8Array {
  const n = parts.length
  const start = 12 + n * 16
  const out = new Uint8Array(start + parts.reduce((t, [, b]) => t + ((b.length + 3) & ~3), 0))
  const v = at(out)
  const power = Math.floor(Math.log2(n))
  v.setUint32(0, 0x10000)
  v.setUint16(4, n)
  v.setUint16(6, 2 ** power * 16)
  v.setUint16(8, power)
  v.setUint16(10, n * 16 - 2 ** power * 16)
  let p = start
  let head = 0
  parts.forEach(([name, b], i) => {
    const row = 12 + i * 16
    for (let k = 0; k < 4; k++) out[row + k] = name.charCodeAt(k)
    v.setUint32(row + 4, sum(b))
    v.setUint32(row + 8, p)
    v.setUint32(row + 12, b.length)
    out.set(b, p)
    if (name === 'head') head = p
    p += (b.length + 3) & ~3
  })
  v.setUint32(head + 8, (0xb1b0afba - sum(out)) >>> 0)
  return out
}
