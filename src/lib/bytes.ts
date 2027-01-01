/** Byte search for an ASCII marker, without decoding the whole file as text. */
export function contains(b: Uint8Array, marker: string) {
  const needle = [...marker].map((c) => c.charCodeAt(0))
  const first = needle[0]
  outer: for (let i = 0; i <= b.length - needle.length; i++) {
    if (b[i] !== first) continue
    for (let j = 1; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}

/**
 * The same bytes, typed as sitting in an ordinary ArrayBuffer, which is what Blob, ImageData and crypto ask for.
 * Cornerfold never shares memory between threads, so this hands back the very same array; only a SharedArrayBuffer
 * (which nothing here makes) would be copied.
 */
export function plain(b: Uint8Array): Uint8Array<ArrayBuffer>
export function plain(b: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer>
export function plain(b: Uint8Array | Uint8ClampedArray) {
  if (typeof SharedArrayBuffer === 'undefined' || !(b.buffer instanceof SharedArrayBuffer)) return b
  return b instanceof Uint8ClampedArray ? new Uint8ClampedArray(b) : new Uint8Array(b)
}

/** Tells one file's bytes from another's: every byte counts. Not a secret keeper, only quick. */
export function fingerprint(b: Uint8Array): string {
  let [one, two] = [0x811c9dc5, 0x9e3779b9]
  for (let i = 0; i < b.length; i++) {
    one = Math.imul(one ^ b[i], 0x01000193)
    two = Math.imul((two << 5) ^ (two >>> 27) ^ b[i], 0x85ebca6b)
  }
  return `${b.length}:${one >>> 0}:${two >>> 0}`
}
