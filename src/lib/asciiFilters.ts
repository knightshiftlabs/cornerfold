// The two text-safe encodings some PDF makers wrap around a picture (ReportLab, older PostScript-based tools):
// ASCII85 and ASCII hex. They carry the same JPEG or zip-compressed bytes underneath, so once they are taken off,
// the picture can be compressed like any other. Both stop at their end marker and ignore spaces, as PDF says.

/** Bytes from ASCII85 text (`<~` optional, `~>` ends it). Throws on anything that isn't ASCII85. */
export function decodeAscii85(input: Uint8Array): Uint8Array {
  const out: number[] = []
  let group = 0
  let count = 0
  let i = 0
  if (input[0] === 0x3c && input[1] === 0x7e) i = 2 // <~
  for (; i < input.length; i++) {
    const c = input[i]
    if (c === 0x7e) break // ~> ends it
    if (c <= 0x20) continue // spaces and line breaks
    if (c === 0x7a && count === 0) {
      out.push(0, 0, 0, 0) // z: four zero bytes
      continue
    }
    if (c < 0x21 || c > 0x75) throw new Error('Not ASCII85')
    group = group * 85 + (c - 0x21)
    if (++count === 5) {
      if (group > 0xffffffff) throw new Error('Not ASCII85')
      out.push((group >>> 24) & 255, (group >>> 16) & 255, (group >>> 8) & 255, group & 255)
      group = 0
      count = 0
    }
  }
  if (count === 1) throw new Error('Not ASCII85')
  if (count > 1) {
    // A short last group is padded with the highest digit, then only its real bytes kept.
    for (let k = count; k < 5; k++) group = group * 85 + 84
    const bytes = [(group >>> 24) & 255, (group >>> 16) & 255, (group >>> 8) & 255, group & 255]
    out.push(...bytes.slice(0, count - 1))
  }
  return Uint8Array.from(out)
}

/** Bytes from hex text (`>` ends it; an odd last digit counts as followed by 0). Throws on anything else. */
export function decodeAsciiHex(input: Uint8Array): Uint8Array {
  const out: number[] = []
  let high = -1
  for (const c of input) {
    if (c === 0x3e) break // >
    if (c <= 0x20) continue
    const v = c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 0x37 : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1
    if (v < 0) throw new Error('Not hex')
    if (high < 0) high = v
    else {
      out.push(high * 16 + v)
      high = -1
    }
  }
  if (high >= 0) out.push(high * 16)
  return Uint8Array.from(out)
}

/** The text-safe filters this file can take off, by their PDF names. */
export const TEXT_FILTERS: Record<string, (b: Uint8Array) => Uint8Array> = {
  '/ASCII85Decode': decodeAscii85,
  '/A85': decodeAscii85,
  '/ASCIIHexDecode': decodeAsciiHex,
  '/AHx': decodeAsciiHex,
}
