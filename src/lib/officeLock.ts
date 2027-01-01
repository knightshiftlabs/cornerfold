// Opens a Word, Excel or PowerPoint file (.docx, .xlsx, .pptx) locked with a password, given the password. Such a file
// is an old-style container (a small file system) holding the real file, encrypted as Microsoft publishes it in MS-OFFCRYPTO:
// "agile" since Office 2010, "standard" in Office 2007. The browser's own cryptography does the AES; the hashing, a
// hundred thousand rounds of it, is done here, because asking the browser for each round takes far longer.
// Runs in the export engine. The password is used and forgotten.
import { parseXml, within } from './xml'

export type OfficeUnlock = { status: 'ok'; bytes: Uint8Array } | { status: 'wrong-password' } | { status: 'unsupported' }

/** A container that contradicts itself. */
class Broken extends Error {}
/** Rounds of hashing a file may ask for. Office asks for 100,000; far more would only be a way to keep the engine busy. */
const MOST_ROUNDS = 2_000_000

/* ---- The container (MS-CFB) ---- */

function readContainer(b: Uint8Array): (name: string) => Uint8Array | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 512) throw new Broken()
  const shift = v.getUint16(30, true)
  if (shift !== 9 && shift !== 12) throw new Broken()
  const size = 1 << shift
  const sector = (n: number) => {
    const from = (n + 1) * size
    if (n >= 0xfffffffa || from + 1 > b.length) throw new Broken()
    return from
  }
  const most = Math.ceil(b.length / size) + 1
  // Which sectors say what follows what: the first 109 are listed at the start, more in a chain of their own. They need
  // a number for each sector of the file, and a file that lists more of them than that is only trying to fill the memory.
  const need = Math.ceil(most / (size / 4))
  const lists: number[] = []
  for (let i = 0; i < 109; i++) lists.push(v.getUint32(76 + i * 4, true))
  let next = v.getUint32(68, true)
  while (next < 0xfffffffa && lists.length < need) {
    const from = sector(next)
    if (from + size > b.length) throw new Broken()
    for (let i = 0; i < size / 4 - 1; i++) lists.push(v.getUint32(from + i * 4, true))
    next = v.getUint32(from + size - 4, true)
  }
  const used = lists.filter((n) => n < 0xfffffffa).slice(0, need)
  const fat = new Uint32Array(used.length * (size / 4)).fill(0xffffffff)
  for (const [k, n] of used.entries()) {
    const from = sector(n)
    for (let i = 0; i < size / 4 && from + i * 4 + 4 <= b.length; i++) fat[k * (size / 4) + i] = v.getUint32(from + i * 4, true)
  }
  /** What a chain of sectors holds, up to `length` bytes. */
  const chain = (first: number, length: number, table: Uint32Array, unit: number, place: (n: number) => Uint8Array) => {
    const out = new Uint8Array(length)
    let put = 0
    for (let n = first; put < length; n = table[n] ?? 0xffffffff) {
      if (n >= 0xfffffffa) throw new Broken()
      const part = place(n)
      if (!part.length) throw new Broken()
      out.set(part.subarray(0, Math.min(unit, length - put)), put)
      put += unit
    }
    return out
  }
  const big = (n: number) => b.subarray(sector(n), sector(n) + size)
  const count = (first: number, table: Uint32Array) => {
    let c = 0
    for (let n = first; n < 0xfffffffa; n = table[n] ?? 0xffffffff) if (++c > most) throw new Broken()
    return c
  }
  const start = v.getUint32(48, true)
  const directory = chain(start, count(start, fat) * size, fat, size, big)
  const d = new DataView(directory.buffer)
  const entries = Array.from({ length: directory.length / 128 }, (_, i) => {
    const from = i * 128
    const letters = Math.min(32, Math.max(0, d.getUint16(from + 64, true) / 2 - 1))
    return { name: String.fromCharCode(...Array.from({ length: letters }, (_, k) => d.getUint16(from + k * 2, true))), kind: directory[from + 66], first: d.getUint32(from + 116, true), length: d.getUint32(from + 120, true) }
  })
  const root = entries.find((e) => e.kind === 5)
  const small = v.getUint32(56, true)
  return (name) => {
    const e = entries.find((x) => x.kind === 2 && x.name === name)
    if (!e) return null
    if (e.length > b.length) throw new Broken()
    if (e.length >= small || !root) return chain(e.first, e.length, fat, size, big)
    // Short ones share sectors, in a stream of their own.
    const first = v.getUint32(60, true)
    const bytes = chain(first, count(first, fat) * size, fat, size, big)
    const table = new Uint32Array(bytes.buffer, 0, bytes.length >> 2)
    const shared = chain(root.first, Math.min(root.length, b.length), fat, size, big)
    return chain(e.first, e.length, table, 64, (n) => shared.subarray(n * 64, n * 64 + 64))
  }
}

/* ---- Hashing ---- */

type Hash = { name: string; size: number; block: number; run: (b: Uint8Array) => Uint8Array }

/** The first digits of the roots of the first primes, which is where these functions take their numbers from (FIPS 180-4). */
const K512 = (() => {
  const primes: bigint[] = []
  for (let n = 2n; primes.length < 80; n++) if (primes.every((p) => n % p)) primes.push(n)
  /** The first 64 digits after the point of a root. */
  const root = (n: bigint, power: bigint) => {
    const target = n << (64n * power)
    let [low, high] = [0n, 1n << 70n]
    while (high - low > 1n) {
      const mid = (low + high) >> 1n
      if (mid ** power <= target) low = mid
      else high = mid
    }
    return low & 0xffffffffffffffffn
  }
  const halves = (list: bigint[]) => new Int32Array(list.flatMap((x) => [Number(x >> 32n) | 0, Number(x & 0xffffffffn) | 0]))
  return { k: halves(primes.map((p) => root(p, 3n))), h512: halves(primes.slice(0, 8).map((p) => root(p, 2n))), h384: halves(primes.slice(8, 16).map((p) => root(p, 2n))) }
})

let k512: ReturnType<typeof K512> | undefined
const w64 = new Int32Array(160)
/** Room for one block, used over and over. */
const small64 = new DataView(new ArrayBuffer(128))
const add = (h: Int32Array, i: number, high: number, low: number) => {
  const sum = (h[i + 1] >>> 0) + (low >>> 0)
  h[i + 1] = sum
  h[i] = h[i] + high + (sum > 0xffffffff ? 1 : 0)
}
/** SHA-512 and SHA-384, on halves of 32 bits. */
function sha512(b: Uint8Array, short = false): Uint8Array {
  const { k, h512, h384 } = (k512 ??= K512())
  const h = new Int32Array(short ? h384 : h512)
  const blocks = (b.length + 17 + 127) >> 7
  const v = blocks === 1 ? small64 : new DataView(new ArrayBuffer(blocks << 7))
  const padded = new Uint8Array(v.buffer)
  if (blocks === 1) padded.fill(0)
  padded.set(b)
  padded[b.length] = 0x80
  v.setUint32(padded.length - 8, Math.floor(b.length / 0x20000000))
  v.setUint32(padded.length - 4, b.length << 3)
  const w = w64
  for (let p = 0; p < padded.length; p += 128) {
    for (let i = 0; i < 32; i++) w[i] = v.getInt32(p + i * 4)
    for (let i = 32; i < 160; i += 2) {
      const xh = w[i - 30], xl = w[i - 29], yh = w[i - 4], yl = w[i - 3] // prettier-ignore
      const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7)
      const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25))
      const s1h = ((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6)
      const s1l = ((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26))
      const low = (w[i - 31] >>> 0) + (s0l >>> 0) + (w[i - 13] >>> 0) + (s1l >>> 0)
      w[i + 1] = low
      w[i] = w[i - 32] + s0h + w[i - 14] + s1h + ((low / 0x100000000) | 0)
    }
    // Written out one by one: this runs a hundred thousand times for each password.
    let ah = h[0], al = h[1], bh = h[2], bl = h[3], ch = h[4], cl = h[5], dh = h[6], dl = h[7], eh = h[8], el = h[9], fh = h[10], fl = h[11], gh = h[12], gl = h[13], hh = h[14], hl = h[15] // prettier-ignore
    for (let i = 0; i < 160; i += 2) {
      const e1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23))
      const e1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23))
      const t1 = (hl >>> 0) + (e1l >>> 0) + (((el & fl) ^ (~el & gl)) >>> 0) + (k[i + 1] >>> 0) + (w[i + 1] >>> 0)
      const t1h = (hh + e1h + ((eh & fh) ^ (~eh & gh)) + k[i] + w[i] + ((t1 / 0x100000000) | 0)) | 0
      const a0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25))
      const a0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25))
      const t2 = (a0l >>> 0) + (((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0)
      const t2h = (a0h + ((ah & bh) ^ (ah & ch) ^ (bh & ch)) + ((t2 / 0x100000000) | 0)) | 0
      hh = gh; hl = gl; gh = fh; gl = fl; fh = eh; fl = el // prettier-ignore
      const e = (dl >>> 0) + (t1 >>> 0)
      el = e | 0
      eh = (dh + t1h + ((e / 0x100000000) | 0)) | 0
      dh = ch; dl = cl; ch = bh; cl = bl; bh = ah; bl = al // prettier-ignore
      const a = (t1 >>> 0) + (t2 >>> 0)
      al = a | 0
      ah = (t1h + t2h + ((a / 0x100000000) | 0)) | 0
    }
    add(h, 0, ah, al); add(h, 2, bh, bl); add(h, 4, ch, cl); add(h, 6, dh, dl); add(h, 8, eh, el); add(h, 10, fh, fl); add(h, 12, gh, gl); add(h, 14, hh, hl) // prettier-ignore
  }
  return words(h, short ? 48 : 64)
}
const words = (h: Int32Array, length: number) => {
  const out = new DataView(new ArrayBuffer(h.length * 4))
  for (let i = 0; i < h.length; i++) out.setInt32(i * 4, h[i])
  return new Uint8Array(out.buffer, 0, length)
}
/** The bytes made up to whole blocks of 64, their length at the end. */
function blocksOf(b: Uint8Array) {
  const padded = new Uint8Array(((b.length + 9 + 63) >> 6) << 6)
  padded.set(b)
  padded[b.length] = 0x80
  const v = new DataView(padded.buffer)
  v.setUint32(padded.length - 8, Math.floor(b.length / 0x20000000))
  v.setUint32(padded.length - 4, b.length << 3)
  return v
}
const w32 = new Int32Array(80)
function sha1(b: Uint8Array): Uint8Array {
  const v = blocksOf(b)
  const h = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0)
  const w = w32
  for (let p = 0; p < v.byteLength; p += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(p + i * 4)
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = (x << 1) | (x >>> 31)
    }
    let [a, b1, c, d, e] = h
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? ((b1 & c) | (~b1 & d)) + 0x5a827999 : i < 40 ? (b1 ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b1 & c) | (b1 & d) | (c & d)) + 0x8f1bbcdc : (b1 ^ c ^ d) + 0xca62c1d6
      const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0
      e = d; d = c; c = (b1 << 30) | (b1 >>> 2); b1 = a; a = t // prettier-ignore
    }
    h[0] += a; h[1] += b1; h[2] += c; h[3] += d; h[4] += e // prettier-ignore
  }
  return words(h, 20)
}
function sha256(b: Uint8Array): Uint8Array {
  const { k, h512 } = (k512 ??= K512())
  const v = blocksOf(b)
  // The same numbers as the longer one's, to half the length.
  const h = Int32Array.from({ length: 8 }, (_, i) => h512[i * 2])
  const w = w32
  for (let p = 0; p < v.byteLength; p += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(p + i * 4)
    for (let i = 16; i < 64; i++) {
      const [x, y] = [w[i - 15], w[i - 2]]
      w[i] = w[i - 16] + w[i - 7] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))
    }
    let [a, b1, c, d, e, f, g, z] = h
    for (let i = 0; i < 64; i++) {
      const t1 = (z + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + k[i * 2] + w[i]) | 0
      const t2 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b1) ^ (a & c) ^ (b1 & c))
      z = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b1; b1 = a; a = (t1 + t2) | 0 // prettier-ignore
    }
    h[0] += a; h[1] += b1; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += z // prettier-ignore
  }
  return words(h, 32)
}
export const HASHES: Record<string, Hash> = {
  SHA1: { name: 'SHA-1', size: 20, block: 64, run: sha1 },
  SHA256: { name: 'SHA-256', size: 32, block: 64, run: sha256 },
  SHA384: { name: 'SHA-384', size: 48, block: 128, run: (b) => sha512(b, true) },
  SHA512: { name: 'SHA-512', size: 64, block: 128, run: sha512 },
}
const hashNamed = (name: string | undefined): Hash | undefined => {
  const key = (name ?? '').toUpperCase().replace('-', '')
  return Object.prototype.hasOwnProperty.call(HASHES, key) ? HASHES[key] : undefined
}

/* ---- Unlocking ---- */

const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) out.set(p, at), (at += p.length)
  return out
}
const le32 = (n: number) => Uint8Array.of(n, n >>> 8, n >>> 16, n >>> 24)
const fit = (b: Uint8Array, size: number) => (b.length >= size ? b.slice(0, size) : join(b, new Uint8Array(size - b.length).fill(0x36)))
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
/** The password hashed over and over, which is what makes guessing slow. */
function spun(h: Hash, salt: Uint8Array, password: string, rounds: number) {
  const letters = new Uint8Array(password.length * 2)
  for (let i = 0; i < password.length; i++) letters.set([password.charCodeAt(i) & 255, password.charCodeAt(i) >> 8], i * 2)
  let now = h.run(join(salt, letters))
  const next = new Uint8Array(4 + h.size)
  for (let i = 0; i < rounds; i++) {
    next[0] = i; next[1] = i >> 8; next[2] = i >> 16; next[3] = i >> 24 // prettier-ignore
    next.set(now, 4)
    now = h.run(next)
  }
  return now
}

/** AES in a chain (CBC), without the padding browsers insist on: a block that unpacks to nothing but padding is put behind it. */
async function decrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (!data.length || data.length % 16 || iv.length !== 16) throw new Broken()
  const k = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt', 'decrypt'])
  const end = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: data.slice(-16) }, k, new Uint8Array(0)))
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, join(data, end)))
}
/** The same with each block on its own (ECB), which browsers don't offer: a chain, with the links taken out again. */
async function decryptBlocks(key: Uint8Array, data: Uint8Array) {
  const out = await decrypt(key, new Uint8Array(16), data)
  for (let i = 16; i < out.length; i++) out[i] ^= data[i - 16]
  return out
}
/** The file itself: its length comes first, in eight bytes. */
const lengthOf = (p: Uint8Array) => {
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength)
  if (p.length < 24 || v.getUint32(4, true) || v.getUint32(0, true) > p.length - 8) throw new Broken()
  return v.getUint32(0, true)
}

async function openStandard(info: Uint8Array, box: Uint8Array, password: string): Promise<OfficeUnlock> {
  const v = new DataView(info.buffer, info.byteOffset, info.byteLength)
  const header = 12
  const [cipher, bits] = [v.getUint32(header + 8, true), v.getUint32(header + 16, true)]
  if (![0x660e, 0x660f, 0x6610].includes(cipher) || ![128, 192, 256].includes(bits)) return { status: 'unsupported' }
  const at = header + v.getUint32(8, true)
  const salt = info.slice(at + 4, at + 20)
  const h = HASHES.SHA1
  const last = h.run(join(spun(h, salt, password, 50_000), le32(0)))
  const half = (x: number) => h.run(new Uint8Array(64).fill(x).map((b, i) => (i < 20 ? b ^ last[i] : b)))
  const key = join(half(0x36), half(0x5c)).slice(0, bits / 8)
  const check = await decryptBlocks(key, info.slice(at + 20, at + 36))
  const hash = await decryptBlocks(key, info.slice(at + 40, at + 72))
  if (!same(h.run(check), hash.slice(0, 20))) return { status: 'wrong-password' }
  const length = lengthOf(box)
  const data = box.subarray(8, 8 + ((box.length - 8) & ~15))
  return { status: 'ok', bytes: (await decryptBlocks(key, data)).slice(0, length) }
}

const base64 = (s: string | undefined) => Uint8Array.from(atob((s ?? '').replace(/\s+/g, '')), (c) => c.charCodeAt(0))

async function openAgile(info: Uint8Array, box: Uint8Array, password: string): Promise<OfficeUnlock> {
  const xml = parseXml(new TextDecoder().decode(info.subarray(8)))
  const [data, lock] = ['keyData', 'encryptedKey'].map((name) => within(xml, name).next().value?.attrs as Record<string, string> | undefined)
  const [dataHash, keyHash] = [hashNamed(data?.hashAlgorithm), hashNamed(lock?.hashAlgorithm)]
  if (!data || !lock?.encryptedVerifierHashInput || !dataHash || !keyHash) return { status: 'unsupported' }
  for (const a of [data, lock]) if (a.cipherAlgorithm !== 'AES' || a.cipherChaining !== 'ChainingModeCBC' || a.blockSize !== '16' || !['128', '192', '256'].includes(a.keyBits)) return { status: 'unsupported' }
  const rounds = Number(lock.spinCount)
  if (!(rounds >= 0 && rounds <= MOST_ROUNDS)) return { status: 'unsupported' }
  const salt = base64(lock.saltValue)
  const size = Number(lock.keyBits) / 8
  const base = spun(keyHash, salt, password, rounds)
  const part = (purpose: number[], value: string | undefined) => decrypt(fit(keyHash.run(join(base, Uint8Array.from(purpose))), size), fit(salt, 16), base64(value))
  const check = (await part([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79], lock.encryptedVerifierHashInput)).slice(0, salt.length)
  const hash = (await part([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e], lock.encryptedVerifierHashValue)).slice(0, keyHash.size)
  if (!same(keyHash.run(check), hash)) return { status: 'wrong-password' }
  const key = (await part([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6], lock.encryptedKeyValue)).slice(0, Number(data.keyBits) / 8)
  const length = lengthOf(box)
  const body = box.subarray(8, 8 + ((box.length - 8) & ~15))
  const seed = base64(data.saltValue)
  // It is a chain that starts afresh every 4096 bytes. Undone as one chain, only the first block of each piece is off.
  const out = await decrypt(key, new Uint8Array(16), body)
  for (let at = 0, n = 0; at < out.length; at += 4096, n++) {
    const iv = fit(dataHash.run(join(seed, le32(n))), 16)
    for (let i = 0; i < 16; i++) out[at + i] ^= iv[i] ^ (at ? body[at - 16 + i] : 0)
  }
  return { status: 'ok', bytes: out.slice(0, length) }
}

export async function unlockOffice(bytes: Uint8Array, password: string): Promise<OfficeUnlock> {
  try {
    const part = readContainer(bytes)
    const [info, box] = [part('EncryptionInfo'), part('EncryptedPackage')]
    if (!info || !box || info.length < 16) return { status: 'unsupported' }
    const [major, minor] = [info[0] | (info[1] << 8), info[2] | (info[3] << 8)]
    if (major === 4 && minor === 4) return await openAgile(info, box, password)
    if (minor === 2 && major >= 2 && major <= 4) return await openStandard(info, box, password)
  } catch {
    // A container or a lock that doesn't hold together.
  }
  return { status: 'unsupported' }
}
