// Triple DES and RC2, which nothing should be locked with any more, and which the browser rightly doesn't offer. Key files
// (.p12, .pfx) are still locked with them by Windows and by the offices that hand certificates out, so they are needed to
// open one. Only for opening: nothing is ever locked with these.

const bits = (s: string) => Uint8Array.from(s.trim().split(/\s+/), Number)
const IP = bits('58 50 42 34 26 18 10 2 60 52 44 36 28 20 12 4 62 54 46 38 30 22 14 6 64 56 48 40 32 24 16 8 57 49 41 33 25 17 9 1 59 51 43 35 27 19 11 3 61 53 45 37 29 21 13 5 63 55 47 39 31 23 15 7')
const FP = bits('40 8 48 16 56 24 64 32 39 7 47 15 55 23 63 31 38 6 46 14 54 22 62 30 37 5 45 13 53 21 61 29 36 4 44 12 52 20 60 28 35 3 43 11 51 19 59 27 34 2 42 10 50 18 58 26 33 1 41 9 49 17 57 25')
const E = bits('32 1 2 3 4 5 4 5 6 7 8 9 8 9 10 11 12 13 12 13 14 15 16 17 16 17 18 19 20 21 20 21 22 23 24 25 24 25 26 27 28 29 28 29 30 31 32 1')
const P = bits('16 7 20 21 29 12 28 17 1 15 23 26 5 18 31 10 2 8 24 14 32 27 3 9 19 13 30 6 22 11 4 25')
const PC1 = bits('57 49 41 33 25 17 9 1 58 50 42 34 26 18 10 2 59 51 43 35 27 19 11 3 60 52 44 36 63 55 47 39 31 23 15 7 62 54 46 38 30 22 14 6 61 53 45 37 29 21 13 5 28 20 12 4')
const PC2 = bits('14 17 11 24 1 5 3 28 15 6 21 10 23 19 12 4 26 8 16 7 27 20 13 2 41 52 31 37 47 55 30 40 51 45 33 48 44 49 39 56 34 53 46 42 50 36 29 32')
const S = [
  'e4d12fb83a6c5907 0f74e2d1a6cb9538 41e8d62bfc973a50 fc8249175b3ea06d',
  'f18e6b34972dc05a 3d47f28ec01a69b5 0e7ba4d158c6932f d8a13f42b67c05e9',
  'a09e63f51dc7b428 d709346a285ecbf1 d6498f30b12c5ae7 1ad069874fe3b52c',
  '7de3069a1285bc4f d8b56f03472c1ae9 a690cb7df13e5284 3f06a1d8945bc72e',
  '2c417ab6853fd0e9 eb2c47d150fa3986 421bad78f9c5630e b8c71e2d6f09a453',
  'c1af92680d34e75b af427c9561de0b38 9ef528c3704a1db6 432c95fabe17608d',
  '4b2ef08d3c975a61 d0b7491ae35c2f86 14bdc37eaf680592 6bd814a7950fe23c',
  'd2846fb1a93e50c7 1fd8a374c56b0e92 7b419ce206adf358 21e74a8dfc90356b',
].map((s) => s.split(' ').map((r) => Uint8Array.from(r, (c) => parseInt(c, 16))))

const spread = (b: Uint8Array) => Uint8Array.from({ length: b.length * 8 }, (_, i) => (b[i >> 3] >> (7 - (i & 7))) & 1)
const picked = (b: Uint8Array, order: Uint8Array) => order.map((n) => b[n - 1])

function desKeys(key: Uint8Array): Uint8Array[] {
  let cd = picked(spread(key), PC1)
  return [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1].map((by) => {
    const turned = (h: Uint8Array) => Uint8Array.from([...h.subarray(by), ...h.subarray(0, by)])
    cd = Uint8Array.from([...turned(cd.subarray(0, 28)), ...turned(cd.subarray(28))])
    return picked(cd, PC2)
  })
}
/** One block, as bits, through the sixteen rounds with these keys. */
function desBlock(block: Uint8Array, keys: readonly Uint8Array[]): Uint8Array {
  const b = picked(block, IP)
  let [l, r] = [b.slice(0, 32), b.slice(32)]
  const out = new Uint8Array(32)
  for (const k of keys) {
    for (let i = 0; i < 8; i++) {
      let six = 0
      for (let j = 0; j < 6; j++) six = six * 2 + (r[E[i * 6 + j] - 1] ^ k[i * 6 + j])
      const v = S[i][((six >> 4) & 2) | (six & 1)][(six >> 1) & 15]
      for (let j = 0; j < 4; j++) out[i * 4 + j] = (v >> (3 - j)) & 1
    }
    const f = picked(out, P)
    for (let j = 0; j < 32; j++) f[j] ^= l[j]
    l = r
    r = f
  }
  return picked(Uint8Array.from([...r, ...l]), FP)
}

/** Undoes chaining and padding around a cipher that opens one block of eight bytes. Null when the key can't be right. */
function chained(data: Uint8Array, iv: Uint8Array, open: (block: Uint8Array) => Uint8Array): Uint8Array | null {
  if (!data.length || data.length % 8) return null
  const out = new Uint8Array(data.length)
  let before = iv
  for (let i = 0; i < data.length; i += 8) {
    const block = data.subarray(i, i + 8)
    const plain = open(block)
    for (let j = 0; j < 8; j++) out[i + j] = plain[j] ^ before[j]
    before = block
  }
  const pad = out[out.length - 1]
  return pad >= 1 && pad <= 8 && out.subarray(-pad).every((v) => v === pad) ? out.subarray(0, -pad) : null
}

/** `key` is 24 bytes, or 16 when the third key is the first again. */
export function openTripleDes(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array | null {
  const [a, b, c] = [key.subarray(0, 8), key.subarray(8, 16), key.length > 16 ? key.subarray(16, 24) : key.subarray(0, 8)].map(desKeys)
  const back = (k: Uint8Array[]) => [...k].reverse()
  const [ra, rc] = [back(a), back(c)]
  return chained(data, iv, (block) => {
    const open = desBlock(desBlock(desBlock(spread(block), rc), b), ra)
    return Uint8Array.from({ length: 8 }, (_, i) => open.subarray(i * 8, i * 8 + 8).reduce((n, v) => n * 2 + v, 0))
  })
}

const PI = Uint8Array.from(
  `d978f9c419ddb5ed28e9fd794aa0d89d c67e37832b76538e624c6488448bfba2
   179a59f587b34f1361456d8d09817d32 bd8f40eb86b77b0bf09521225c6b4e82
   54d66593ce60b21c7356c014a78cf1dc 1275ca1f3bbee4d1423dd430a33cb626
   6fbf0eda4669075727f21d9bbc944303 f811c7f690ef3ee706c3d52fc8661ed7
   08e8eade8052eef784aa72ac354d6a2a 961ad2715a1549744b9fd05e0418a4ec
   c2e0416e0f51cbcc2491af50a1f47039 997c3a8523b8b47afc02365b25559731
   2d5dfa98e38a92ae05df2910676cbac9 d300e6cfe19ea82c6316013f58e289a9
   0d38341bab33ffb0bb480c5fb9b1cd2e c5f3db47e5a59c770aa62068fe7fc1ad`.replace(/\s/g, '').match(/../g)!,
  (h) => parseInt(h, 16),
)
/** RC2 with a key of `strength` bits (RFC 2268). */
export function openRc2(data: Uint8Array, key: Uint8Array, strength: number, iv: Uint8Array): Uint8Array | null {
  const l = new Uint8Array(128)
  l.set(key)
  const t = key.length
  const t8 = Math.ceil(strength / 8)
  const tm = 255 >> (8 * t8 - strength)
  for (let i = t; i < 128; i++) l[i] = PI[(l[i - 1] + l[i - t]) & 255]
  l[128 - t8] = PI[l[128 - t8] & tm]
  for (let i = 127 - t8; i >= 0; i--) l[i] = PI[l[i + 1] ^ l[i + t8]]
  const k = Array.from({ length: 64 }, (_, i) => l[2 * i] + 256 * l[2 * i + 1])
  const turns = [1, 2, 3, 5]
  return chained(data, iv, (block) => {
    const r = Array.from({ length: 4 }, (_, i) => block[2 * i] + 256 * block[2 * i + 1])
    let j = 63
    const mix = (n: number) => {
      for (let round = 0; round < n; round++)
        for (let i = 3; i >= 0; i--) {
          const v = ((r[i] >> turns[i]) | (r[i] << (16 - turns[i]))) & 0xffff
          r[i] = (v - k[j--] - (r[(i + 3) & 3] & r[(i + 2) & 3]) - (~r[(i + 3) & 3] & r[(i + 1) & 3] & 0xffff)) & 0xffff
        }
    }
    const mash = () => {
      for (let i = 3; i >= 0; i--) r[i] = (r[i] - k[r[(i + 3) & 3] & 63]) & 0xffff
    }
    mix(5)
    mash()
    mix(6)
    mash()
    mix(5)
    return Uint8Array.from(r.flatMap((v) => [v & 255, v >> 8]))
  })
}
