// The invisible text a scanned page gets after text recognition: each word placed over where it appears in the
// picture, so it can be selected, searched and copied, while the page looks exactly as before. No browser APIs in
// here: the page works out where the words go, and the export engine writes them.

import {
  PDFDocument, StandardFonts, TextRenderingMode, beginText, endText, popGraphicsState, pushGraphicsState, rotateAndSkewTextRadiansAndTranslate,
  setCharacterSqueeze, setFontAndSize, setTextRenderingMode, showText, type PDFFont, type PDFPage,
} from '@cantoo/pdf-lib'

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

/** Text the standard font can write: anything else becomes "?" so a word keeps its length. */
function writable(text: string, font: PDFFont) {
  const ok = new Set(font.getCharacterSet())
  return [...text].map((c) => (ok.has(c.codePointAt(0)!) ? c : '?')).join('')
}

/**
 * Writes `words` on `page` as invisible text: present for selecting, searching and copying, never drawn. Each word is
 * squeezed or stretched to exactly the width of its box, so a selection covers what it should.
 */
export function writeWords(page: PDFPage, font: PDFFont, words: readonly PlacedWord[]) {
  if (!words.length) return
  const key = page.node.newFontDictionary(font.name, font.ref)
  // Saved and restored around the words, so their settings (invisible, squeezed) never reach anything after them.
  const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)]
  for (const w of words) {
    const text = writable(w.text, font)
    // Most letters fill about 70% of a word box's height (from the top of a capital to the bottom of a descender).
    const size = Math.max(1, w.height * 0.92)
    const natural = font.widthOfTextAtSize(text, size)
    if (natural <= 0) continue
    // The baseline sits a little above the bottom of the box, where descenders end.
    const lift = w.height * 0.2
    const x = w.x - Math.sin(w.angle) * lift
    const y = w.y + Math.cos(w.angle) * lift
    ops.push(
      setFontAndSize(key, size),
      setCharacterSqueeze(Math.min(1000, Math.max(1, (100 * w.width) / natural))),
      rotateAndSkewTextRadiansAndTranslate(w.angle, 0, 0, x, y),
      showText(font.encodeText(text)),
    )
  }
  ops.push(endText(), popGraphicsState())
  page.pushOperators(...ops)
}

/** A copy of the PDF with each page's words written on it (by page index). */
export async function addTextLayer(bytes: Uint8Array, layers: readonly (readonly PlacedWord[])[], load: (b: Uint8Array) => Promise<PDFDocument> = (b) => PDFDocument.load(b)) {
  const doc = await load(bytes)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = doc.getPages()
  layers.forEach((words, i) => pages[i] && writeWords(pages[i], font, words))
  return doc.save()
}
