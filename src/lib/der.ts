// The way certificates, keys and signatures are written down (ASN.1, in DER and BER). Reads what other programs made,
// whatever they made of the rules, and writes only the strict form. No browser needed.

export class NotDer extends Error {
  constructor() {
    super('This isn’t in the form certificates and keys are kept in.')
  }
}
export interface Der {
  tag: number
  /** What is in it, and the whole of it with its head. */
  body: Uint8Array
  whole: Uint8Array
  kids?: Der[]
}
/** Far deeper, and far more, than any certificate goes. */
const DEEPEST = 50
const MOST = 50_000

export function readDer(bytes: Uint8Array): Der {
  let made = 0
  const one = (b: Uint8Array, from: number, end: number, depth: number): [Der, number] => {
    if (depth > DEEPEST || ++made > MOST || from + 2 > end) throw new NotDer()
    let i = from
    const tag = b[i++]
    if ((tag & 31) === 31) throw new NotDer()
    let size = b[i++]
    if (size === 0x80) {
      // Of no given length: it goes on until two zeros.
      if (!(tag & 32)) throw new NotDer()
      const kids: Der[] = []
      const start = i
      while (!(b[i] === 0 && b[i + 1] === 0)) {
        const [kid, next] = one(b, i, end, depth + 1)
        kids.push(kid)
        i = next
      }
      if (i + 2 > end) throw new NotDer()
      return [{ tag, body: b.subarray(start, i), whole: b.subarray(from, i + 2), kids }, i + 2]
    }
    if (size & 0x80) {
      const n = size & 127
      if (n > 4 || i + n > end) throw new NotDer()
      size = 0
      for (let k = 0; k < n; k++) size = size * 256 + b[i++]
    }
    if (i + size > end) throw new NotDer()
    const node: Der = { tag, body: b.subarray(i, i + size), whole: b.subarray(from, i + size) }
    if (tag & 32) {
      node.kids = []
      for (let at = 0; at < size; ) {
        const [kid, next] = one(node.body, at, size, depth + 1)
        node.kids.push(kid)
        at = next
      }
    }
    return [node, i + size]
  }
  return one(bytes, 0, bytes.length, 0)[0]
}
/** A part that must be there. */
export const part = (d: Der | undefined, ...way: number[]): Der => {
  for (const n of way) d = d?.kids?.[n]
  if (!d) throw new NotDer()
  return d
}
export const joined = (list: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const b of list) out.set(b, at), (at += b.length)
  return out
}
/** Bytes, which some programs cut into pieces. */
export const octets = (d: Der): Uint8Array => (d.kids ? joined(d.kids.map(octets)) : d.body)
export const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

export function oidOf(d: Der): string {
  if (d.tag !== 6 || !d.body.length) throw new NotDer()
  const out: number[] = []
  let n = 0
  for (const b of d.body) {
    n = n * 128 + (b & 127)
    if (b & 128) continue
    if (!out.length) out.push(Math.min(2, Math.floor(n / 40)), n - 40 * Math.min(2, Math.floor(n / 40)))
    else out.push(n)
    n = 0
  }
  return out.join('.')
}
/** A small whole number; anything larger is no count of anything. */
export function countOf(d: Der): number {
  if (d.tag !== 2 || d.body.length > 6) throw new NotDer()
  return d.body.reduce((n, b) => n * 256 + b, 0)
}
const text = (d: Der): string => {
  const b = octets(d)
  if (d.tag === 30) return Array.from({ length: b.length >> 1 }, (_, i) => String.fromCharCode(b[2 * i] * 256 + b[2 * i + 1])).join('')
  if (d.tag === 12) return new TextDecoder().decode(b)
  return Array.from(b, (c) => String.fromCharCode(c)).join('')
}
export function timeOf(d: Der): Date {
  const m = /^(\d\d)?(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/.exec(d.tag === 23 ? `${Number(text(d).slice(0, 2)) < 50 ? 20 : 19}${text(d)}` : text(d))
  if (!m) throw new NotDer()
  return new Date(Date.UTC(Number(`${m[1]}${m[2]}`), Number(m[3]) - 1, Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7] ?? 0)))
}

const NAMES: Record<string, 'name' | 'org' | 'unit' | 'country' | 'email'> = { '2.5.4.3': 'name', '2.5.4.10': 'org', '2.5.4.11': 'unit', '2.5.4.6': 'country', '1.2.840.113549.1.9.1': 'email' }
/** Who a certificate is for or from. */
export type Who = { name?: string; org?: string; unit?: string; country?: string; email?: string }
export function whoOf(name: Der): Who {
  const out: Who = {}
  for (const set of name.kids ?? [])
    for (const one of set.kids ?? []) {
      const key = NAMES[oidOf(part(one, 0))]
      // Nothing that could write over the page around it, such as a letter that turns the line about.
      if (key && !out[key]) out[key] = text(part(one, 1)).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 200)
    }
  return out
}
export const calledOf = (w: Who) => w.name || w.org || w.email || w.unit || 'someone without a name'

// Writing
export function der(tag: number, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = joined(parts)
  const size: number[] = []
  if (body.length < 128) size.push(body.length)
  else {
    for (let n = body.length; n; n = Math.floor(n / 256)) size.unshift(n & 255)
    size.unshift(128 | size.length)
  }
  return joined([Uint8Array.of(tag, ...size), body])
}
export const seq = (...parts: Uint8Array[]) => der(0x30, ...parts)
/** In the strict form the parts of a set stand in the order of their bytes. */
export const setOf = (...parts: Uint8Array[]) => der(0x31, ...[...parts].sort((a, b) => a.findIndex((v, i) => v !== b[i]) < 0 ? a.length - b.length : a[a.findIndex((v, i) => v !== b[i])] - (b[a.findIndex((v, i) => v !== b[i])] ?? -1)))
export function oid(dotted: string) {
  const n = dotted.split('.').map(Number)
  const bytes = [n[0] * 40 + n[1], ...n.slice(2)].flatMap((v) => {
    const out = [v & 127]
    for (v = Math.floor(v / 128); v; v = Math.floor(v / 128)) out.unshift((v & 127) | 128)
    return out
  })
  return der(6, Uint8Array.from(bytes))
}
/** A whole number that isn't negative, from a count or from bytes. */
export function whole(n: number | Uint8Array) {
  let b = typeof n === 'number' ? Uint8Array.from(n ? [...n.toString(16).padStart(n.toString(16).length + (n.toString(16).length % 2), '0').matchAll(/../g)].map((m) => parseInt(m[0], 16)) : [0]) : n
  while (b.length > 1 && !b[0]) b = b.subarray(1)
  return der(2, b[0] & 128 ? Uint8Array.of(0) : new Uint8Array(0), b)
}
export const bytesIn = (b: Uint8Array) => der(4, b)
export const words = (s: string) => der(12, new TextEncoder().encode(s))
export const NULL = Uint8Array.of(5, 0)
export const timeIn = (t: Date) => {
  const s = t.toISOString().replace(/[-:T]|\.\d+/g, '')
  return t.getUTCFullYear() < 2050 ? der(23, new TextEncoder().encode(s.slice(2))) : der(24, new TextEncoder().encode(s))
}
