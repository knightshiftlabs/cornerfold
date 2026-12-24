// Draws a document's pages several to a sheet, or as a booklet (see sheets.ts). Each page becomes a drawing placed on
// the sheet, so text stays text. What belongs to whole pages (links, bookmarks, tags, fields to fill in) can't come
// along; what is drawn for notes and form answers is kept as part of the page.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFOperator, PDFRawStream, PDFRef, PDFStream, rgb, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import { dropUnreachable } from './structure'
import { seenSize, turnOf } from './stampText'
import { placeInCell, planSheets, type SheetOptions } from './sheets'

const N = PDFName.of
const op = (name: string, ...args: (number | string)[]) => PDFOperator.of(name as never, args.map((a) => (typeof a === 'number' ? PDFNumber.of(a) : N(a))) as never)
const numbers = (doc: PDFDocument, o: PDFObject | undefined, n: number): number[] | null => {
  const a = doc.context.lookup(o)
  const out = a instanceof PDFArray ? a.asArray().map((v) => doc.context.lookup(v)).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN)) : []
  return out.length === n && out.every(Number.isFinite) ? out : null
}

/** What each note or form field on a page looks like, and the numbers that put it in its place there. */
function looks(doc: PDFDocument, page: PDFPage) {
  const out: { ref: PDFRef; matrix: number[] }[] = []
  const annots = page.node.lookup(N('Annots'))
  if (!(annots instanceof PDFArray)) return out
  for (const a of annots.asArray()) {
    const annot = doc.context.lookup(a)
    if (!(annot instanceof PDFDict) || ['/Popup', '/Link'].includes(String(annot.get(N('Subtype'))))) continue
    const flags = doc.context.lookup(annot.get(N('F')))
    if (flags instanceof PDFNumber && flags.asNumber() & 0b100010) continue // hidden, or not for viewing
    const ap = doc.context.lookup(annot.get(N('AP')))
    let ref = ap instanceof PDFDict ? ap.get(N('N')) : undefined
    // A tick box has a look for each state.
    const states = doc.context.lookup(ref)
    if (states instanceof PDFDict && !(states instanceof PDFStream)) ref = states.get((doc.context.lookup(annot.get(N('AS'))) as PDFName | undefined) ?? N('Off'))
    const look = doc.context.lookup(ref)
    if (!(ref instanceof PDFRef) || !(look instanceof PDFStream || look instanceof PDFRawStream)) continue
    const rect = numbers(doc, annot.get(N('Rect')), 4)
    const box = numbers(doc, look.dict.get(N('BBox')), 4)
    if (!rect || !box) continue
    // The look is turned by its own numbers, and what comes of that is stretched onto the annotation's place.
    const m = numbers(doc, look.dict.get(N('Matrix')), 6) ?? [1, 0, 0, 1, 0, 0]
    const xs: number[] = []
    const ys: number[] = []
    for (const [x, y] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) xs.push(m[0] * x + m[2] * y + m[4]), ys.push(m[1] * x + m[3] * y + m[5])
    const [left, bottom, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
    if (!w || !h) continue
    const [rx, ry] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3])]
    const [sx, sy] = [Math.abs(rect[2] - rect[0]) / w, Math.abs(rect[3] - rect[1]) / h]
    look.dict.set(N('Type'), N('XObject'))
    look.dict.set(N('Subtype'), N('Form'))
    out.push({ ref, matrix: [sx, 0, 0, sy, rx - left * sx, ry - bottom * sy] })
  }
  return out
}

/** Replaces the document's pages with sheets holding them. */
export async function drawSheets(doc: PDFDocument, o: SheetOptions) {
  const pages = doc.getPages()
  const seen = pages.map((p) => seenSize(p.getCropBox(), turnOf(p.getRotation().angle)))
  // The shape most pages have decides how they are arranged.
  const shapes = new Map<string, { size: [number, number]; n: number }>()
  for (const size of seen) {
    const key = size.map(Math.round).join()
    shapes.set(key, { size: size as [number, number], n: (shapes.get(key)?.n ?? 0) + 1 })
  }
  const plan = planSheets(pages.length, [...shapes.values()].reduce((a, b) => (b.n > a.n ? b : a)).size, o)
  const drawings = new Map<number, PDFRef>()
  for (const [i, page] of pages.entries()) {
    const contents = page.node.normalizedEntries().Contents
    if (!contents?.size()) continue
    const b = page.getCropBox()
    // The page's own space is kept, so its drawing and its annotations are placed by the same numbers.
    const drawing = await doc.embedPage(page, { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height }, [1, 0, 0, 1, 0, 0])
    await drawing.embed()
    drawings.set(i, drawing.ref)
  }
  for (const side of plan.sides) {
    const sheet = doc.addPage(plan.size)
    side.forEach((i, k) => {
      if (i === null) return
      const page = pages[i]
      const b = page.getCropBox()
      const { matrix, seen: at } = placeInCell(b, turnOf(page.getRotation().angle) as 0 | 90 | 180 | 270, plan.cells[k])
      const draw = (ref: PDFRef) => op('Do', sheet.node.newXObject('Page', ref).decodeText())
      sheet.pushOperators(op('q'), op('cm', ...matrix), op('re', b.x, b.y, b.width, b.height), op('W'), op('n'))
      if (drawings.has(i)) sheet.pushOperators(op('q'), draw(drawings.get(i)!), op('Q'))
      for (const look of looks(doc, page)) sheet.pushOperators(op('q'), op('cm', ...look.matrix), draw(look.ref), op('Q'))
      sheet.pushOperators(op('Q'))
      if (o.frame) sheet.drawRectangle({ ...at, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.5 })
    })
  }
  for (let i = pages.length - 1; i >= 0; i--) doc.removePage(i)
  // These all speak of the pages that are gone.
  for (const key of ['Outlines', 'PageLabels', 'AcroForm', 'StructTreeRoot', 'MarkInfo']) doc.catalog.delete(N(key))
  dropUnreachable(doc)
}
