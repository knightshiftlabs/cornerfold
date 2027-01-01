// Drawing what was put on pages (marks.ts) in the export engine. Each mark is placed by where it appears on the
// page, using the same geometry as page numbers, so pages with their own built-in turn are handled too.
import { BlendMode, PDFHexString, degrees, lineTo, moveTo, popGraphicsState, pushGraphicsState, rgb, setGraphicsState, setLineCap, setLineJoin, setLineWidth, setStrokingRgbColor, stroke, type PDFDocument, type PDFImage, type PDFPage } from '@cantoo/pdf-lib'
import { fontFor } from './lookFont'
import { ASCENT, HIGHLIGHT_COLOR, LINE_HEIGHT, NOTE_SIZE, PEN_COLOR, PEN_LOOK, PEN_WIDTH, arrowHead, type Mark, type MarkImage } from './marks'
import { deviceLook, drawDeviceText, measure, needsDevice } from './scriptText'
import { seenSize, toPageSpace, turnOf } from './stampText'
import type { MadeField } from './tags'
import { rgbOf } from './textLook'

export interface MarkContext {
  doc: PDFDocument
  image: (id: string) => Promise<PDFImage>
}
type Point = { x: number; y: number }

/** Pictures for one output document, each embedded once however many pages use it. */
export function markContext(doc: PDFDocument, images: Map<string, MarkImage>): MarkContext {
  const embedded = new Map<string, Promise<PDFImage>>()
  return {
    doc,
    image: (id) => {
      if (!embedded.has(id)) {
        const img = images.get(id)
        if (!img) throw new Error('A picture or signature for this page is missing. Add it again.')
        embedded.set(id, img.mime === 'image/jpeg' ? doc.embedJpg(img.bytes) : doc.embedPng(img.bytes))
      }
      return embedded.get(id)!
    },
  }
}

/** One line through these points, drawn in one go, so that a see-through one is as strong where its parts meet. */
function line(page: PDFPage, paths: readonly (readonly Point[])[], color: string, thick: number, opacity = 1) {
  const see = opacity < 1 ? page.node.newExtGState('See', page.doc.context.register(page.doc.context.obj({ Type: 'ExtGState', CA: opacity, ca: opacity }))) : null
  page.pushOperators(
    pushGraphicsState(),
    ...(see ? [setGraphicsState(see)] : []),
    setStrokingRgbColor(...rgbOf(color)),
    setLineWidth(thick),
    setLineCap(1),
    setLineJoin(1),
    ...paths.flatMap((p) => p.map((q, i) => (i ? lineTo(q.x, q.y) : moveTo(q.x, q.y)))),
    stroke(),
    popGraphicsState(),
  )
}

/** Draws a page's marks. Call before any turn added in Cornerfold is applied to the page. */
export async function drawMarks(page: PDFPage, marks: readonly Mark[], ctx: MarkContext) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  // From a fraction measured from the top left as seen, to the page's own coordinates.
  const at = (fx: number, fy: number) => toPageSpace(box, turn, fx * w, h - fy * h)
  for (const m of marks) {
    if (m.kind === 'field') continue // a real form field, made at the end (lib/formMake.ts)
    if (m.kind === 'note') continue // a real comment (addNotes)
    // Redactions are burned into the page picture before a job is sent (lib/redact.ts). One reaching this point
    // means that step was skipped, and drawing a black box over text that is still in the file would hide nothing.
    if (m.kind === 'redact') throw new Error('A redaction was not applied, so nothing was exported. Please try again.')
    if (m.kind === 'text') {
      const look = m.look ?? PEN_LOOK
      const font = await fontFor(ctx.doc, look)
      const color = rgb(...rgbOf(look.color))
      // Letters the standard font lacks (Hindi, Chinese, Arabic…) are drawn with the device's own fonts.
      const lines = m.text.split('\n').map((text) => {
        const device = needsDevice(text, font)
        return { text, device, width: !text ? 0 : device ? measure(text, deviceLook(look, m.size)) : font.widthOfTextAtSize(text, m.size) }
      })
      const wide = Math.max(...lines.map((l) => l.width))
      if (m.fill) {
        const pad = m.size * 0.2
        const p = at(m.x - pad / w, m.y + (lines.length * LINE_HEIGHT * m.size) / h)
        page.drawRectangle({ x: p.x, y: p.y, width: wide + 2 * pad, height: lines.length * LINE_HEIGHT * m.size, rotate: degrees(turn), color: rgb(...rgbOf(m.fill)), opacity: m.opacity })
      }
      for (const [i, { text, device, width }] of lines.entries()) {
        if (!text) continue
        const left = m.x + (m.align === 'right' ? wide - width : m.align === 'center' ? (wide - width) / 2 : 0) / w
        const down = m.y + ((ASCENT + i * LINE_HEIGHT) * m.size) / h
        const p = at(left, down)
        if (device) await drawDeviceText(ctx.doc, page, text, deviceLook(look, m.size), { ...p, rotate: turn, opacity: m.opacity })
        else page.drawText(text, { x: p.x, y: p.y, size: m.size, font, color, rotate: degrees(turn), opacity: m.opacity })
        if (m.underline) line(page, [[at(left, down + (m.size * 0.13) / h), at(left + width / w, down + (m.size * 0.13) / h)]], look.color, Math.max(0.5, m.size / 16), m.opacity)
      }
    } else if (m.kind === 'image') {
      const p = at(m.x, m.y + m.h) // the picture's bottom left corner, as seen
      page.drawImage(await ctx.image(m.imageId), { x: p.x, y: p.y, width: m.w * w, height: m.h * h, rotate: degrees(turn), opacity: m.opacity })
    } else if (m.kind === 'highlight') {
      const p = at(m.x, m.y + m.h)
      // Multiplied into the page, like a real highlighter: the words under it stay as dark as they were.
      page.drawRectangle({ x: p.x, y: p.y, width: m.w * w, height: m.h * h, rotate: degrees(turn), color: rgb(...rgbOf(m.color ?? HIGHLIGHT_COLOR)), blendMode: BlendMode.Multiply })
    } else if (m.kind === 'outline') {
      const thick = m.thick ?? PEN_WIDTH
      const how = { rotate: degrees(turn), ...(thick ? { borderColor: rgb(...rgbOf(m.color ?? PEN_COLOR)), borderWidth: thick } : {}), ...(m.fill ? { color: rgb(...rgbOf(m.fill)) } : {}), opacity: m.fill ? (m.opacity ?? 1) : undefined, borderOpacity: m.opacity }
      if (!thick && !m.fill) continue
      if (m.round) {
        const p = at(m.x + m.w / 2, m.y + m.h / 2)
        page.drawEllipse({ x: p.x, y: p.y, xScale: (m.w * w) / 2, yScale: (m.h * h) / 2, ...how })
      } else {
        const p = at(m.x, m.y + m.h)
        page.drawRectangle({ x: p.x, y: p.y, width: m.w * w, height: m.h * h, ...how })
      }
    } else if (m.kind === 'pen') {
      const pts = m.points.map(([px, py]) => at(m.x + px * m.w, m.y + py * m.h))
      if (pts.length === 1) pts.push(pts[0]) // a dot: a line of no length with round ends
      const thick = m.thick ?? PEN_WIDTH
      const [from, to] = pts.slice(-2)
      const sides = m.arrow ? arrowHead([from.x, from.y], [to.x, to.y], thick).map(([x, y]) => ({ x, y })) : []
      line(page, sides.length ? [pts, [sides[0], to, sides[1]]] : [pts], m.color ?? PEN_COLOR, thick, m.opacity)
    } else {
      // A tick or a cross, drawn as lines, so it needs no font and looks the same everywhere.
      const s = m.size
      const paths = m.kind === 'tick' ? [[[0.1, 0.55], [0.4, 0.85], [0.92, 0.12]]] : [[[0.15, 0.15], [0.85, 0.85]], [[0.85, 0.15], [0.15, 0.85]]] // prettier-ignore
      line(page, paths.map((p) => p.map(([x, y]) => at(m.x + (x * s) / w, m.y + (y * s) / h))), m.color ?? PEN_LOOK.color, Math.max(1, s * 0.12))
    }
  }
}

/** A speech bubble with lines of writing in it, for readers that don't draw a sign of their own. */
const BUBBLE = `q 0.97 0.8 0.25 rg 0.35 0.28 0.05 RG 1 w 1 j 3 18.5 m 17 18.5 l 18 18.5 18.5 18 18.5 17 c 18.5 8 l 18.5 7 18 6.5 17 6.5 c 9 6.5 l 5 2 l 5 6.5 l 3 6.5 l 2 6.5 1.5 7 1.5 8 c 1.5 17 l 1.5 18 2 18.5 3 18.5 c b 5 14.7 m 15 14.7 l 5 11.7 m 15 11.7 l 5 8.9 m 11 8.9 l S Q`
/** Adds a page's notes as comments, and gives what each says, so that they can be tagged for screen readers. */
export function addNotes(page: PDFPage, marks: readonly Mark[]): MadeField[] {
  const { context } = page.doc
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  return marks.flatMap((m) => {
    if (m.kind !== 'note' || !m.text.trim()) return []
    const { x, y } = toPageSpace(box, turn, m.x * w, h - m.y * h)
    const sign = context.register(context.flateStream(BUBBLE, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, NOTE_SIZE, NOTE_SIZE], Resources: {} }))
    // Printed with the page, upright and always the same size (28: print, no zoom, no turning). No name and no date: nobody was asked for them.
    const widget = context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [x, y - NOTE_SIZE, x + NOTE_SIZE, y], Contents: PDFHexString.fromText(m.text.trim()), Name: 'Comment', C: rgbOf(HIGHLIGHT_COLOR), F: 28, AP: { N: sign }, P: page.ref }))
    page.node.addAnnot(widget)
    return [{ page, widget, label: m.text.trim(), note: true }]
  })
}
