// The standard PDF font for a look, put into a document once. Runs in the export engine.
import type { PDFDocument, PDFFont, StandardFonts } from '@cantoo/pdf-lib'
import { fontName, type TextLook } from './textLook'

const fonts = new WeakMap<PDFDocument, Map<string, Promise<PDFFont>>>()
export function fontFor(doc: PDFDocument, look: TextLook): Promise<PDFFont> {
  let mine = fonts.get(doc)
  if (!mine) fonts.set(doc, (mine = new Map()))
  const name = fontName(look)
  let font = mine.get(name)
  if (!font) mine.set(name, (font = doc.embedFont(name as StandardFonts)))
  return font
}
