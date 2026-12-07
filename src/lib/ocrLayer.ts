// The invisible text a scanned page gets after text recognition: each word placed over where it appears in the
// picture, so it can be selected, searched and copied, while the page looks exactly as before. No browser APIs in
// here: the page works out where the words go, and the export engine writes them.

import {
  PDFDocument, PDFHexString, PDFString, TextRenderingMode, type PDFRef, beginText, endText, popGraphicsState, pushGraphicsState, rotateAndSkewTextRadiansAndTranslate,
  setCharacterSqueeze, setFontAndSize, setTextRenderingMode, showText, type PDFPage, type PDFName,
} from '@cantoo/pdf-lib'
import { GLYPHLESS_TTF } from './glyphlessFont'

/** A word as text recognition reports it: its box on the picture, in pixels, top-left first. */
export interface SeenWord {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

/** A word placed on the PDF page: where its line starts, which way it runs, how long and how tall it is, in points. */
export interface PlacedWord {
  text: string
  x: number
  y: number
  /** The direction the word runs, in radians from the page's x axis. */
  angle: number
  width: number
  height: number
}

/**
 * Words on the picture, placed on the PDF page. `toPdf` turns a point on the picture into one on the page, which takes
 * care of the page's own turn and where its corner is, so a word lands over its picture however the page was made.
 */
export function placeWords(words: readonly SeenWord[], toPdf: (x: number, y: number) => [number, number]): PlacedWord[] {
  const out: PlacedWord[] = []
  for (const w of words) {
    const text = w.text.trim()
    if (!text || w.x1 <= w.x0 || w.y1 <= w.y0) continue
    const [bx, by] = toPdf(w.x0, w.y1) // bottom left
    const [rx, ry] = toPdf(w.x1, w.y1) // bottom right
    const [tx, ty] = toPdf(w.x0, w.y0) // top left
    out.push({ text, x: bx, y: by, angle: Math.atan2(ry - by, rx - bx), width: Math.hypot(rx - bx, ry - by), height: Math.hypot(tx - bx, ty - by) })
  }
  return out
}

/** Every glyph of the font is half an em wide (see scripts/glyphless-font.py). */
const GLYPH_WIDTH = 0.5

/** Right-to-left letters: Hebrew, Arabic and their presentation forms. */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

/**
 * A word as the codes it is written with: one 2-byte code per character, the character's own Unicode number. Letters
 * outside the Basic Multilingual Plane (rare: some old Chinese characters, emoji) become U+FFFD, the replacement
 * mark. Right-to-left words are written in the order they are seen, right to left, which is how readers expect
 * them on a page; readers then give them back in reading order.
 */
export function codesFor(text: string): string {
  let chars = [...text.normalize('NFC')]
  const rtl = chars.filter((c) => RTL.test(c)).length > chars.length / 2
  if (rtl) chars = chars.reverse()
  return chars
    .map((c) => {
      const n = c.codePointAt(0)!
      return (n > 0xffff || (n >= 0xd800 && n <= 0xdfff) ? 0xfffd : n).toString(16).padStart(4, '0')
    })
    .join('')
}

/**
 * The font the words are written in: a Type 0 font whose codes are Unicode numbers (Identity-H), whose every
 * glyph is empty, and with a map back to Unicode, so readers can select, search and copy text in any script, the
 * way Tesseract's own searchable PDFs work. Made once per document.
 */
export function glyphlessFont(doc: PDFDocument): PDFRef {
  const ctx = doc.context
  const bin = atob(GLYPHLESS_TTF)
  const ttf = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  const file = ctx.register(ctx.flateStream(ttf, { Length1: ttf.length }))
  const descriptor = ctx.register(
    ctx.obj({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Flags: 5, FontBBox: [0, 0, 500, 1000], ItalicAngle: 0, Ascent: 1000, Descent: 0, CapHeight: 1000, StemV: 80, FontFile2: file }),
  )
  // Every code, whatever character it stands for, is drawn with glyph 1, the empty one.
  const gids = new Uint8Array(65536 * 2)
  for (let i = 1; i < gids.length; i += 2) gids[i] = 1
  const toGid = ctx.register(ctx.flateStream(gids))
  const cid = ctx.register(
    ctx.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', CIDToGIDMap: toGid, DW: GLYPH_WIDTH * 1000, FontDescriptor: descriptor,
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
    }),
  )
  // Back to Unicode: each code is its own character. A range may only change its last byte, hence one per first byte.
  const ranges: string[] = []
  for (let hi = 0; hi < 256; hi++) {
    if (hi >= 0xd8 && hi <= 0xdf) continue // surrogate halves are not characters
    const h = hi.toString(16).padStart(2, '0')
    ranges.push(`<${h}00> <${h}ff> <${h}00>`)
  }
  const cmap = [
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def', '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <ffff>', 'endcodespacerange',
    ...Array.from({ length: Math.ceil(ranges.length / 100) }, (_, i) => {
      const part = ranges.slice(i * 100, i * 100 + 100)
      return [`${part.length} beginbfrange`, ...part, 'endbfrange'].join('\n')
    }),
    'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end',
  ].join('\n')
  const toUnicode = ctx.register(ctx.flateStream(new TextEncoder().encode(cmap)))
  return ctx.register(
    ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: toUnicode }),
  )
}

/**
 * Writes `words` on `page` as invisible text: present for selecting, searching and copying, never drawn. Each word is
 * squeezed or stretched to exactly the width of its box, so a selection covers what it should.
 */
export function writeWords(page: PDFPage, font: PDFRef, words: readonly PlacedWord[]) {
  if (!words.length) return
  page.pushOperators(...wordOperators(page.node.newFontDictionary('GlyphLessFont', font), words))
}

/** The drawing operators for `words` as invisible text, in the font named `key` in the resources they're used with. */
export function wordOperators(key: PDFName, words: readonly PlacedWord[]) {
  // Saved and restored around the words, so their settings (invisible, squeezed) never reach anything after them.
  const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)]
  for (const w of words) {
    const codes = codesFor(w.text)
    const count = codes.length / 4
    if (!count) continue
    // Most letters fill about 70% of a word box's height (from the top of a capital to the bottom of a descender).
    const size = Math.max(1, w.height * 0.92)
    const natural = count * GLYPH_WIDTH * size
    // The baseline sits a little above the bottom of the box, where descenders end.
    const lift = w.height * 0.2
    const x = w.x - Math.sin(w.angle) * lift
    const y = w.y + Math.cos(w.angle) * lift
    ops.push(
      setFontAndSize(key, size),
      setCharacterSqueeze(Math.min(1000, Math.max(1, (100 * w.width) / natural))),
      rotateAndSkewTextRadiansAndTranslate(w.angle, 0, 0, x, y),
      showText(PDFHexString.of(codes)),
    )
  }
  ops.push(endText(), popGraphicsState())
  return ops
}

/** A copy of the PDF with each page's words written on it (by page index). */
export async function addTextLayer(bytes: Uint8Array, layers: readonly (readonly PlacedWord[])[], load: (b: Uint8Array) => Promise<PDFDocument> = (b) => PDFDocument.load(b)) {
  const doc = await load(bytes)
  const font = glyphlessFont(doc)
  const pages = doc.getPages()
  layers.forEach((words, i) => pages[i] && writeWords(pages[i], font, words))
  return doc.save()
}
