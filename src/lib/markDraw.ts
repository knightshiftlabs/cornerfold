// Drawing Fill and sign marks onto pages, in the export engine. Each mark is placed by where it appears on the
// page, using the same geometry as page numbers, so pages with their own built-in turn are handled too.
import { BlendMode, StandardFonts, degrees, rgb, type PDFDocument, type PDFFont, type PDFImage, type PDFPage } from '@cantoo/pdf-lib'
import { ASCENT, HIGHLIGHT, LINE_HEIGHT, PEN_RED, PEN_WIDTH, type Mark, type MarkImage } from './marks'
import { seenSize, toPageSpace, turnOf } from './stampText'
import { drawDeviceText, needsDevice } from './scriptText'

const INK = rgb(0.05, 0.1, 0.25) // a dark blue-black, like a pen

export interface MarkContext {
  doc: PDFDocument
  font: PDFFont
  image: (id: string) => Promise<PDFImage>
}

/** Fonts and pictures for one output document, each embedded once however many pages use it. */
export function markContext(doc: PDFDocument, images: Map<string, MarkImage>): MarkContext & { ready: Promise<void> } {
  let font!: PDFFont
  const embedded = new Map<string, Promise<PDFImage>>()
  return {
    doc,
    ready: doc.embedFont(StandardFonts.Helvetica).then((f) => void (font = f)),
    get font() {
      return font
    },
    image: (id) => {
      if (!embedded.has(id)) {
        const img = images.get(id)
        if (!img) throw new Error('A signature for this page is missing. Add it again.')
        embedded.set(id, doc.embedPng(img.png))
      }
      return embedded.get(id)!
    },
  }
}

/** Draws a page's marks. Call before any turn added in Cornerfold is applied to the page. */
export async function drawMarks(page: PDFPage, marks: Mark[], ctx: MarkContext) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  // From a fraction measured from the top left as seen, to the page's own coordinates.
  const at = (fx: number, fy: number) => toPageSpace(box, turn, fx * w, h - fy * h)
  for (const m of marks) {
    if (m.kind === 'field') continue // a real form field, made at the end (lib/formMake.ts)
    // Redactions are burned into the page picture before a job is sent (lib/redact.ts). One reaching this point
    // means that step was skipped, and drawing a black box over text that is still in the file would hide nothing.
    if (m.kind === 'redact') throw new Error('A redaction was not applied, so nothing was exported. Please try again.')
    if (m.kind === 'text') {
      for (const [i, line] of m.text.split('\n').entries()) {
        if (!line) continue
        const p = at(m.x, m.y + ((ASCENT + i * LINE_HEIGHT) * m.size) / h)
        // Letters the standard font lacks (Hindi, Chinese, Arabic…) are drawn with the device's own fonts.
        if (needsDevice(line, ctx.font)) await drawDeviceText(ctx.doc, page, line, { size: m.size, color: [INK.red, INK.green, INK.blue] }, { ...p, rotate: turn })
        else page.drawText(line, { x: p.x, y: p.y, size: m.size, font: ctx.font, color: INK, rotate: degrees(turn) })
      }
    } else if (m.kind === 'image') {
      const p = at(m.x, m.y + m.h) // the picture's bottom left corner, as seen
      page.drawImage(await ctx.image(m.imageId), { x: p.x, y: p.y, width: m.w * w, height: m.h * h, rotate: degrees(turn) })
    } else if (m.kind === 'highlight') {
      const p = at(m.x, m.y + m.h)
      // Multiplied into the page, like a real highlighter: the words under it stay as dark as they were.
      page.drawRectangle({ x: p.x, y: p.y, width: m.w * w, height: m.h * h, rotate: degrees(turn), color: rgb(...HIGHLIGHT), blendMode: BlendMode.Multiply })
    } else if (m.kind === 'outline') {
      const p = at(m.x, m.y + m.h)
      page.drawRectangle({ x: p.x, y: p.y, width: m.w * w, height: m.h * h, rotate: degrees(turn), borderColor: rgb(...PEN_RED), borderWidth: PEN_WIDTH })
    } else if (m.kind === 'pen') {
      const pts = m.points.map(([px, py]) => at(m.x + px * m.w, m.y + py * m.h))
      if (pts.length === 1) pts.push(pts[0]) // a dot: a line of no length with round ends
      for (let i = 0; i + 1 < pts.length; i++) page.drawLine({ start: pts[i], end: pts[i + 1], thickness: PEN_WIDTH, color: rgb(...PEN_RED), lineCap: 1 })
    } else {
      // A tick or a cross, drawn as lines, so it needs no font and looks the same everywhere.
      const s = m.size
      const pts =
        m.kind === 'tick'
          ? [[[0.1, 0.55], [0.4, 0.85], [0.92, 0.12]]]
          : [[[0.15, 0.15], [0.85, 0.85]], [[0.85, 0.15], [0.15, 0.85]]]
      for (const line of pts) {
        for (let i = 0; i + 1 < line.length; i++) {
          const a = at(m.x + (line[i][0] * s) / w, m.y + (line[i][1] * s) / h)
          const b = at(m.x + (line[i + 1][0] * s) / w, m.y + (line[i + 1][1] * s) / h)
          page.drawLine({ start: a, end: b, thickness: Math.max(1, s * 0.12), color: INK, lineCap: 1 })
        }
      }
    }
  }
}
