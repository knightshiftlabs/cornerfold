// The open fonts a document is drawn with (typeNames.ts), and the part of each that goes into its PDF: the letters it uses.
import { PDFName, PDFString, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib'
import { readFace, writeFace, type Face } from './trueType'
import { COVERS, HAS, fileOf, type Family } from './typeNames'

/** One style of a typeface in one document: the letters it has used so far, and the font that is made of them in the end. */
export class Cut {
  readonly ref: PDFRef
  private ids = new Map<number, number>()
  private used: { face: Face; shape: number; character: number }[] = []
  constructor(
    private shelf: Shelf,
    readonly family: Family,
    readonly style: number,
  ) {
    this.ref = shelf.doc.context.nextRef()
  }
  private find(c: number): { face: Face; shape: number } | undefined {
    // Marks that go over the letter before them are left to the device, which knows where.
    if (c >= 0x300 && c < 0x370) return undefined
    const ch = String.fromCodePoint(c)
    for (const script of HAS[this.family].scripts) {
      if (!COVERS[script].test(ch)) continue
      const face = this.shelf.face(fileOf(this.family, script, this.style))
      const shape = face?.shape(c)
      if (face && shape) return { face, shape }
    }
    return undefined
  }
  private known = new Map<number, { face: Face; shape: number } | undefined>()
  private look(c: number) {
    if (!this.known.has(c)) this.known.set(c, this.find(c))
    return this.known.get(c)
  }
  has = (c: number) => !!this.look(c)
  /** How wide a character is at size 1. */
  width(c: number): number {
    const g = this.look(c)
    return g ? g.face.advance(g.shape) / g.face.upem : 0
  }
  /** A character as the font will number it, in the way a PDF writes it. */
  code(c: number): string {
    let id = this.ids.get(c)
    if (id === undefined) {
      const g = this.look(c)
      if (!g) return '0000'
      this.ids.set(c, (id = this.used.length + 1))
      this.used.push({ ...g, character: c })
    }
    return id.toString(16).padStart(4, '0')
  }

  /** Puts the font in the document, with what its numbers stand for, so that text can be searched and copied. */
  finish() {
    if (!this.used.length) return
    const { doc } = this.shelf
    const ctx = doc.context
    const { face } = this.used[0]
    const k = 1000 / face.upem
    const per = (v: number) => Math.round(v * k)
    const file = writeFace([{ face, shape: 0 }, ...this.used])
    // Named after what is in it, as parts of fonts are.
    let mark = this.used.reduce((h, u) => (h * 31 + u.character) >>> 0, 7)
    const tag = Array.from({ length: 6 }, () => ((mark = Math.floor(mark / 26) + 0x3039 * (mark % 26)), String.fromCharCode(65 + (mark % 26)))).join('')
    const name = PDFName.of(`${tag}+${HAS[this.family].name}${['-Regular', '-Bold', '-Italic', '-BoldItalic'][this.style]}`)
    const bold = this.style % 2 === 1
    const descriptor = ctx.register(ctx.obj({
      Type: 'FontDescriptor', FontName: name, Flags: 4 | (this.style > 1 ? 64 : 0) | (this.family === 'mono' ? 1 : 0) | (this.family === 'serif' || this.family === 'caladea' || this.family === 'gelasio' ? 2 : 0),
      FontBBox: face.box.map(per), ItalicAngle: Math.round(face.slant), Ascent: per(face.ascent), Descent: per(face.descent), CapHeight: per(face.cap), StemV: bold ? 140 : 80,
      FontFile2: ctx.register(ctx.flateStream(file, { Length1: file.length })),
    })) // prettier-ignore
    const below = ctx.register(ctx.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont: name, CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, FontDescriptor: descriptor, CIDToGIDMap: 'Identity', DW: 500,
      W: [1, this.used.map((u) => Math.round((u.face.advance(u.shape) * 10_000) / u.face.upem) / 10)],
    })) // prettier-ignore
    const hex = (c: number) => (c > 0xffff ? [0xd800 + ((c - 0x10000) >> 10), 0xdc00 + ((c - 0x10000) & 0x3ff)] : [c]).map((u) => u.toString(16).padStart(4, '0')).join('')
    const lines = this.used.map((u, n) => `<${(n + 1).toString(16).padStart(4, '0')}> <${hex(u.character)}>`)
    const groups = Array.from({ length: Math.ceil(lines.length / 100) }, (_, n) => lines.slice(n * 100, n * 100 + 100)).map((g) => `${g.length} beginbfchar\n${g.join('\n')}\nendbfchar`)
    const letters = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def\n1 begincodespacerange <0000> <ffff> endcodespacerange\n${groups.join('\n')}\nendcmap CMapName currentdict /CMap defineresource pop end end`
    ctx.assign(this.ref, ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: name, Encoding: 'Identity-H', DescendantFonts: [below], ToUnicode: ctx.register(ctx.flateStream(letters)) }))
  }
}

/** The fonts of one document: those that are at hand, and the names of those that would have been of use. */
export class Shelf {
  /** Files that weren't there when a letter asked for them. */
  readonly wanted = new Set<string>()
  private cuts = new Map<string, Cut>()
  constructor(
    readonly doc: PDFDocument,
    private files: Readonly<Record<string, Uint8Array | null>>,
  ) {}
  face(file: string): Face | undefined {
    const bytes = this.files[file]
    if (bytes === undefined) this.wanted.add(file)
    return bytes ? faceFrom(bytes) : undefined
  }
  cut(family: Family, bold: boolean, italic: boolean): Cut {
    const key = `${family}${bold ? 'b' : ''}${italic ? 'i' : ''}`
    let c = this.cuts.get(key)
    if (!c) this.cuts.set(key, (c = new Cut(this, family, (bold ? 1 : 0) + (italic ? 2 : 0))))
    return c
  }
  finish() {
    for (const c of this.cuts.values()) c.finish()
  }
}
/** Files already taken apart: the same few serve document after document. */
const read = new WeakMap<Uint8Array, Face>()
function faceFrom(bytes: Uint8Array): Face {
  let f = read.get(bytes)
  if (!f) read.set(bytes, (f = readFace(bytes)))
  return f
}
