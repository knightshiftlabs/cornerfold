// Page numbers and watermarks, drawn onto pages as they are seen: on a turned page, "bottom centre" is the
// bottom of the page on screen, and the text reads upright.
import { asArtifact } from './tags'
import { StandardFonts, degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from '@cantoo/pdf-lib'
import { SLOTS, bandText, bandsEmpty, labelsFor, seenSize, toPageSpace, turnOf, type BandOptions, type NumberOptions, type Stamps, type WatermarkOptions } from './stampText'
import { fitToPaper, trimLeavesEnough, trimmedBox, type Layout } from './layout'
import { drawDeviceText, measure, needsDevice } from './scriptText'

export type { Stamps } from './stampText'

const INK = rgb(0.2, 0.22, 0.26)
const GREY = rgb(0.45, 0.47, 0.5)

/**
 * The standard font where it can write the text, and otherwise the device's own fonts (Hindi, Chinese, Arabic and
 * the rest), drawn as a picture with the words over it as invisible, searchable text.
 */
function writer(doc: PDFDocument, font: PDFFont, text: string) {
  const device = needsDevice(text, font)
  return {
    width: (size: number) => (device ? measure(text, { size }) : font.widthOfTextAtSize(text, size)),
    draw: async (page: PDFPage, at: { x: number; y: number }, size: number, color: ReturnType<typeof rgb>, rotate: number, opacity?: number) => {
      if (!device) return page.drawText(text, { x: at.x, y: at.y, size, font, color, opacity, rotate: degrees(rotate) })
      await drawDeviceText(doc, page, text, { size, color: [color.red, color.green, color.blue] }, { ...at, rotate, opacity })
    },
  }
}

async function drawNumber(doc: PDFDocument, page: PDFPage, font: PDFFont, label: string, o: NumberOptions) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const text = writer(doc, font, label)
  const width = text.width(o.size)
  const margin = Math.max(18, Math.min(w, h) * 0.045)
  const sx = o.position.endsWith('left') ? margin : o.position.endsWith('right') ? w - margin - width : (w - width) / 2
  const sy = o.position.startsWith('bottom') ? margin : h - margin - o.size * 0.72
  const at = toPageSpace(box, turn, sx, sy)
  await text.draw(page, at, o.size, INK, turn)
}

/** The header and footer: each place's text, made smaller when it would run into its neighbour or off the page. */
async function drawBands(doc: PDFDocument, page: PDFPage, font: PDFFont, o: BandOptions, n: number, total: number) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const margin = Math.max(18, Math.min(w, h) * 0.045)
  for (const where of ['header', 'footer'] as const) {
    const used = SLOTS.filter((s) => o[where][s].trim())
    const room = used.length > 1 ? (w - 2 * margin) / 3 - 6 : w - 2 * margin
    for (const slot of used) {
      const text = writer(doc, font, bandText(o[where][slot].trim(), n, total))
      const size = Math.min(o.size, (o.size * room) / Math.max(1, text.width(o.size)))
      const width = text.width(size)
      const sx = slot === 'left' ? margin : slot === 'right' ? w - margin - width : (w - width) / 2
      const sy = where === 'footer' ? margin : h - margin - size * 0.72
      await text.draw(page, toPageSpace(box, turn, sx, sy), size, INK, turn)
    }
  }
}

async function drawWatermark(doc: PDFDocument, page: PDFPage, font: PDFFont, o: WatermarkOptions) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const theta = (o.angle * Math.PI) / 180
  const room = o.angle ? Math.hypot(w, h) * 0.7 : w * 0.8 // across the diagonal, or across the page
  const text = writer(doc, font, o.text)
  const size = Math.max(8, Math.min(room / text.width(1), h * 0.25))
  const width = text.width(size)
  const cap = size * 0.72
  // Where the text starts, so that its middle is the middle of the page as seen.
  const sx = w / 2 - (Math.cos(theta) * width) / 2 + (Math.sin(theta) * cap) / 2
  const sy = h / 2 - (Math.sin(theta) * width) / 2 - (Math.cos(theta) * cap) / 2
  const at = toPageSpace(box, turn, sx, sy)
  await text.draw(page, at, size, GREY, turn + o.angle, o.opacity)
}

/**
 * Trims a page (only what is shown changes: the cut-off parts stay in the file, hidden) or fits it to a paper size
 * (the content and any form fields are scaled, and the page boxes replaced).
 */
function applyLayout(page: PDFPage, layout: Layout, n: number) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  if (layout.kind === 'trim') {
    const [w, h] = seenSize(box, turn)
    if (!trimLeavesEnough(w, h, layout.margins)) throw new Error(`The margins would leave almost nothing of page ${n}. Make them smaller.`)
    const b = trimmedBox(box, turn, layout.margins)
    page.setCropBox(b.x, b.y, b.width, b.height)
    return
  }
  const { scale, box: b } = fitToPaper(box, turn, layout.paper)
  page.scaleContent(scale, scale)
  page.scaleAnnotations(scale, scale)
  page.setMediaBox(b.x, b.y, b.width, b.height)
  page.setCropBox(b.x, b.y, b.width, b.height)
  // Boxes for printers, if any, would otherwise still describe the old page.
  page.setBleedBox(b.x, b.y, b.width, b.height)
  page.setTrimBox(b.x, b.y, b.width, b.height)
  page.setArtBox(b.x, b.y, b.width, b.height)
}

export async function applyStamps(doc: PDFDocument, stamps: Stamps) {
  const pages = doc.getPages()
  if (stamps.layout) pages.forEach((page, i) => applyLayout(page, stamps.layout!, i + 1))
  const bands = stamps.bands && !bandsEmpty(stamps.bands) ? stamps.bands : null
  if (!stamps.numbers && !stamps.watermark?.text.trim() && !bands) return
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const labels = stamps.numbers ? labelsFor(pages.length, stamps.numbers) : []
  for (const [i, page] of pages.entries()) {
    // Marked as decoration, so a screen reader doesn't read the watermark and the page number into every page's text.
    await asArtifact(page, async () => {
      if (stamps.watermark?.text.trim()) await drawWatermark(doc, page, font, stamps.watermark)
      if (bands && !(bands.skipFirst && i === 0)) await drawBands(doc, page, font, bands, i + 1, pages.length)
      if (stamps.numbers && labels[i]) await drawNumber(doc, page, font, labels[i]!, stamps.numbers)
    })
  }
}
