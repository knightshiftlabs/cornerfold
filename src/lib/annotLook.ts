// What a note or a form field looks like on its page: the drawing that goes with it, and where it stands.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib'

const N = PDFName.of
export const numbers = (doc: PDFDocument, o: PDFObject | undefined, n: number): number[] | null => {
  const a = doc.context.lookup(o)
  const out = a instanceof PDFArray ? a.asArray().map((v) => doc.context.lookup(v)).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN)) : []
  return out.length === n && out.every(Number.isFinite) ? out : null
}

/** An annotation's drawing and the numbers that put it in its place on the page; null when there is nothing to see. */
export function lookOf(doc: PDFDocument, annot: PDFDict): { ref: PDFRef; matrix: number[] } | null {
  const flags = doc.context.lookup(annot.get(N('F')))
  if (flags instanceof PDFNumber && flags.asNumber() & 0b100010) return null // hidden, or not for viewing
  const ap = doc.context.lookup(annot.get(N('AP')))
  let ref = ap instanceof PDFDict ? ap.get(N('N')) : undefined
  // A tick box has a look for each state.
  const states = doc.context.lookup(ref)
  if (states instanceof PDFDict && !(states instanceof PDFStream)) ref = states.get((doc.context.lookup(annot.get(N('AS'))) as PDFName | undefined) ?? N('Off'))
  const look = doc.context.lookup(ref)
  if (!(ref instanceof PDFRef) || !(look instanceof PDFStream || look instanceof PDFRawStream)) return null
  const rect = numbers(doc, annot.get(N('Rect')), 4)
  const box = numbers(doc, look.dict.get(N('BBox')), 4)
  if (!rect || !box) return null
  // The look is turned by its own numbers, and what comes of that is stretched onto the annotation's place.
  const m = numbers(doc, look.dict.get(N('Matrix')), 6) ?? [1, 0, 0, 1, 0, 0]
  const xs: number[] = []
  const ys: number[] = []
  for (const [x, y] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) xs.push(m[0] * x + m[2] * y + m[4]), ys.push(m[1] * x + m[3] * y + m[5])
  const [left, bottom, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
  if (!w || !h) return null
  const [rx, ry] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3])]
  const [sx, sy] = [Math.abs(rect[2] - rect[0]) / w, Math.abs(rect[3] - rect[1]) / h]
  look.dict.set(N('Type'), N('XObject'))
  look.dict.set(N('Subtype'), N('Form'))
  return { ref, matrix: [sx, 0, 0, sy, rx - left * sx, ry - bottom * sy] }
}
