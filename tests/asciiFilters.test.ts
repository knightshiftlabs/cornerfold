// The text-safe wrappers some PDF makers put around pictures come off exactly, so the picture underneath can be
// compressed; and a wrapped photo is compressed like a plain one.
import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib'
import { decodeAscii85, decodeAsciiHex } from '../src/lib/asciiFilters'
import { Compressor, PRESETS } from '../src/lib/compress'
import { nodeCodec } from './helpers/canvas'
import { createCanvas } from '@napi-rs/canvas'

const enc = (s: string) => new TextEncoder().encode(s)

/** ASCII85 the way PDF writers make it, to check decoding against. */
function ascii85(bytes: Uint8Array) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 4) {
    const chunk = [...bytes.slice(i, i + 4)]
    const n = chunk.length
    while (chunk.length < 4) chunk.push(0)
    let v = ((chunk[0] << 24) | (chunk[1] << 16) | (chunk[2] << 8) | chunk[3]) >>> 0
    if (v === 0 && n === 4) {
      out += 'z'
      continue
    }
    const digits = []
    for (let k = 0; k < 5; k++) {
      digits.unshift(String.fromCharCode((v % 85) + 33))
      v = Math.floor(v / 85)
    }
    out += digits.slice(0, n + 1).join('')
  }
  return out + '~>'
}

describe('text-safe wrappers', () => {
  it('takes ASCII85 off exactly, with zero groups, short last groups, spaces and the <~ ~> marks', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 9, 1000]) {
      const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + (i % 7 === 0 ? 0 : 11)) & 255)
      if (len > 8) bytes.fill(0, 4, 8) // a z group
      const text = ascii85(bytes)
      expect(decodeAscii85(enc(text))).toEqual(bytes)
      expect(decodeAscii85(enc('<~' + text.replace(/(.{10})/g, '$1\n ')))).toEqual(bytes)
    }
    expect(decodeAscii85(enc('87cURD]j7BEbo7~>'))).toEqual(enc('Hello world')) // as Python's base64.a85encode writes it
  })

  it('refuses text that is not ASCII85, rather than guessing', () => {
    expect(() => decodeAscii85(enc('abc{}~>'))).toThrow()
    expect(() => decodeAscii85(enc('a~>'))).toThrow() // one digit can't make a byte
  })

  it('takes hex off, ignoring spaces, with an odd last digit as followed by 0', () => {
    expect(decodeAsciiHex(enc('48 65 6c6C 6f>'))).toEqual(enc('Hello'))
    expect(decodeAsciiHex(enc('414>'))).toEqual(Uint8Array.of(0x41, 0x40))
    expect(() => decodeAsciiHex(enc('4G>'))).toThrow()
  })
})

describe('compressing wrapped pictures', () => {
  it('shrinks a photo stored as ASCII85-wrapped JPEG, as it shrinks a plain one', async () => {
    const c = createCanvas(2400, 1800)
    const x = c.getContext('2d')
    for (let y = 0; y < 1800; y += 6) {
      x.fillStyle = `rgb(${(y * 7) % 255},${(y * 3) % 255},${(y * 11) % 255})`
      x.fillRect(0, y, 2400, 6)
    }
    for (let i = 0; i < 300; i++) {
      x.fillStyle = `rgb(${(i * 53) % 255},${(i * 97) % 255},${(i * 31) % 255})`
      x.beginPath()
      x.arc((i * 211) % 2400, (i * 137) % 1800, 30, 0, 7)
      x.fill()
    }
    const jpeg = new Uint8Array(await c.encode('jpeg', 95))
    const doc = await PDFDocument.create()
    const page = doc.addPage([595, 842])
    const img = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: 2400, Height: 1800, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: [PDFName.of('ASCII85Decode'), PDFName.of('DCTDecode')] }),
        enc(ascii85(jpeg)),
      ),
    )
    page.node.setXObject(PDFName.of('Im0'), img)
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('q 515 0 0 386 40 300 cm /Im0 Do Q')))
    const source = await doc.save()
    const comp = new Compressor(source, nodeCodec)
    await comp.init()
    expect(comp.imageCount).toBe(1)
    const out = await comp.run(PRESETS.balanced)
    expect(out.length).toBeLessThan(source.length * 0.5)
    const back = await PDFDocument.load(out)
    const stream = back.context.lookup(back.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict)!.get(PDFName.of('Im0'))) as PDFRawStream
    expect(stream.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode') // the wrapper is gone, not doubled
    expect(stream.dict.get(PDFName.of('Filter'))).not.toBeInstanceOf(PDFArray)
    comp.dispose()
  })
})
