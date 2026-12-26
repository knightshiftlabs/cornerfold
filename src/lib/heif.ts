// What a HEIC photo's own boxes say about it, read without decoding anything: whether it is one at all, and which
// colours its numbers stand for. iPhones save photos in Display P3, a wider set of colours than the web's sRGB; taken for
// sRGB as they are, every photo would come out a little grey. The decoder leaves that to whoever uses it, so it is here.

/** The set of colours a picture's numbers are in: how bright each of the 256 steps is, and what its red, green and blue are in sRGB's. */
export interface Colours {
  light: Float64Array
  /** Row by row: how much of the picture's red, green and blue goes into sRGB's red, then its green, then its blue. */
  mix: number[]
}

interface Box {
  type: string
  start: number
  end: number
}
const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))

/** The boxes between `start` and `end`, one after the other. A box that doesn't fit ends the list. */
function* boxes(b: Uint8Array, start: number, end: number): Generator<Box> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let at = start, n = 0; at + 8 <= end && n < 10_000; n++) {
    let size = v.getUint32(at)
    let head = 8
    if (size === 1) {
      if (at + 16 > end) return
      size = v.getUint32(at + 8) * 2 ** 32 + v.getUint32(at + 12)
      head = 16
    } else if (size === 0) size = end - at
    if (size < head || at + size > end) return
    yield { type: text(b, at + 4, 4), start: at + head, end: at + size }
    at += size
  }
}
const inside = (b: Uint8Array, box: Pick<Box, 'start' | 'end'> | undefined, type: string, skip = 0) => {
  if (box) for (const x of boxes(b, box.start + skip, box.end)) if (x.type === type) return x
}

/** Whether these bytes are a picture in Apple's and MPEG's container (HEIC), whatever the file is called. */
export function isHeif(b: Uint8Array): boolean {
  if (b.length < 16 || text(b, 4, 4) !== 'ftyp') return false
  const end = Math.min(b.length, new DataView(b.buffer, b.byteOffset).getUint32(0), 256)
  for (let at = 8; at + 4 <= end; at += 4) if (at !== 12 && /^(hei[cxms]|hev[cxms]|mif[12]|msf1)$/.test(text(b, at, 4))) return true
  return false
}

/** The colours the main picture is in, or null when they are sRGB's (or it doesn't say). */
export function heifColours(b: Uint8Array): Colours | null {
  try {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const meta = inside(b, { start: 0, end: b.length }, 'meta')
    const pitm = inside(b, meta, 'pitm', 4)
    const iprp = inside(b, meta, 'iprp', 4)
    const ipco = inside(b, iprp, 'ipco')
    const ipma = inside(b, iprp, 'ipma')
    if (!pitm || !ipco || !ipma) return null
    const main = b[pitm.start] ? v.getUint32(pitm.start + 4) : v.getUint16(pitm.start + 4)
    const all = [...boxes(b, ipco.start, ipco.end)]
    // Which of them belong to the main picture.
    const [version, wide] = [b[ipma.start], b[ipma.start + 3] & 1]
    let at = ipma.start + 8
    for (let n = v.getUint32(ipma.start + 4); n > 0 && at < ipma.end; n--) {
      const item = version ? v.getUint32(at) : v.getUint16(at)
      at += version ? 4 : 2
      const count = b[at++]
      const mine: Box[] = []
      for (let i = 0; i < count; i++, at += wide ? 2 : 1) {
        const box = all[(wide ? v.getUint16(at) & 0x7fff : b[at] & 0x7f) - 1]
        if (box?.type === 'colr') mine.push(box)
      }
      if (item !== main) continue
      // A full profile says more than the short note does, and a picture may carry both.
      const profile = mine.find((c) => /^(prof|rICC)$/.test(text(b, c.start, 4)))
      if (profile) return iccColours(b.subarray(profile.start + 4, profile.end))
      const note = mine.find((c) => text(b, c.start, 4) === 'nclx')
      return note && v.getUint16(note.start + 4) === 12 ? { light: SRGB_LIGHT, mix: P3 } : null
    }
  } catch {
    /* cut short, or not laid out as it should be: taken as sRGB */
  }
  return null
}

/** How bright each step of sRGB is, from 0 to 1. Display P3 uses the same steps. */
const SRGB_LIGHT = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
/** Display P3's red, green and blue in sRGB's. */
const P3 = [1.2249401762805598, -0.22494017628055996, 0, -0.04205695470968816, 1.0420569547096881, 0, -0.019637554590334432, -0.07863604555063188, 1.0982736001409663]
/** From the light profiles are written for (D50) to sRGB's own red, green and blue. */
const FROM_D50 = [3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914, 1.4052427]

/** What a colour profile of the simple kind (three colours and a curve) says; null for sRGB's own, and for any other kind. */
export function iccColours(p: Uint8Array): Colours | null {
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength)
  if (p.length < 132 || text(p, 16, 4) !== 'RGB ' || text(p, 20, 4) !== 'XYZ ') return null
  const tags = new Map<string, number>()
  for (let i = 0, n = Math.min(v.getUint32(128), 100); i < n; i++) tags.set(text(p, 132 + i * 12, 4), v.getUint32(136 + i * 12))
  const fixed = (at: number) => v.getInt32(at) / 65536
  const [r, g, b] = ['rXYZ', 'gXYZ', 'bXYZ'].map((t) => {
    const at = tags.get(t)!
    return [fixed(at + 8), fixed(at + 12), fixed(at + 16)] // throws when it isn't there, or points outside
  })
  const curve = tags.get('rTRC')!
  let bright = (x: number) => x
  if (text(p, curve, 4) === 'para') {
    const kind = v.getUint16(curve + 8)
    const [G, a = 1, B = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: [1, 3, 4, 5, 7][kind] }, (_, i) => fixed(curve + 12 + i * 4))
    bright = kind === 0 ? (x) => x ** G : kind < 3 ? (x) => (x >= -B / a ? (a * x + B) ** G + c : c) : (x) => (x >= d ? (a * x + B) ** G + e : c * x + f)
  } else {
    const n = v.getUint32(curve + 8)
    if (n === 1) bright = (x) => x ** (v.getUint16(curve + 12) / 256)
    else if (n > 1) bright = (x) => {
      const [at, last] = [x * (n - 1), n - 1]
      const [lo, hi] = [Math.floor(at), Math.min(last, Math.ceil(at))].map((i) => v.getUint16(curve + 12 + i * 2) / 65535)
      return lo + (hi - lo) * (at % 1)
    }
  }
  const mix = [0, 1, 2].flatMap((row) => [r, g, b].map((c) => FROM_D50[row * 3] * c[0] + FROM_D50[row * 3 + 1] * c[1] + FROM_D50[row * 3 + 2] * c[2]))
  const light = Float64Array.from({ length: 256 }, (_, i) => bright(i / 255))
  const same = mix.every((m, i) => Math.abs(m - (i % 4 ? 0 : 1)) < 0.01) && light.every((l, i) => Math.abs(l - SRGB_LIGHT[i]) < 0.01)
  return same || ![...mix, ...light].every(Number.isFinite) ? null : { light, mix }
}

/** How fine the steps of brightness are looked up in when colours are turned back into numbers. */
const FINE = 8192
let back: Uint8ClampedArray | undefined

/** Turns a picture's numbers into sRGB's, in place. Colours sRGB doesn't have become the nearest it does. */
export function toSrgb(rgba: Uint8ClampedArray, { light, mix: [rr, rg, rb, gr, gg, gb, br, bg, bb] }: Colours) {
  back ??= Uint8ClampedArray.from({ length: FINE + 1 }, (_, i) => 255 * (i / FINE <= 0.0031308 ? (12.92 * i) / FINE : 1.055 * (i / FINE) ** (1 / 2.4) - 0.055))
  const step = (x: number) => back![x <= 0 ? 0 : x >= 1 ? FINE : (x * FINE + 0.5) | 0]
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b] = [light[rgba[i]], light[rgba[i + 1]], light[rgba[i + 2]]]
    rgba[i] = step(rr * r + rg * g + rb * b)
    rgba[i + 1] = step(gr * r + gg * g + gb * b)
    rgba[i + 2] = step(br * r + bg * g + bb * b)
  }
}
