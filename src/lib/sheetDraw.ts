// Draws a document's pages several to a sheet, or as a booklet (see sheets.ts). Each page becomes a drawing placed on
// the sheet, so text stays text. What belongs to whole pages (links, bookmarks, tags, fields to fill in) can't come
// along; what is drawn for notes and form answers is kept as part of the page.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFOperator, PDFRef, rgb, type PDFPage } from '@cantoo/pdf-lib'
import { lookOf } from './annotLook'
import { dropUnreachable } from './structure'
import { seenSize, turnOf } from './stampText'
import { placeInCell, planSheets, type SheetOptions } from './sheets'

const N = PDFName.of
const op = (name: string, ...args: (number | string)[]) => PDFOperator.of(name as never, args.map((a) => (typeof a === 'number' ? PDFNumber.of(a) : N(a))) as never)

/** What each note or form field on a page looks like, and the numbers that put it in its place there. */
function looks(doc: PDFDocument, page: PDFPage) {
  const annots = page.node.lookup(N('Annots'))
  if (!(annots instanceof PDFArray)) return []
  return annots.asArray().flatMap((a) => {
    const annot = doc.context.lookup(a)
    if (!(annot instanceof PDFDict) || ['/Popup', '/Link'].includes(String(annot.get(N('Subtype'))))) return []
    return lookOf(doc, annot) ?? []
  })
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
