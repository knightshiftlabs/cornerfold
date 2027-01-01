// Page numbers, headers and watermarks, drawn onto pages as they are seen: on a turned page, "bottom centre" is the
// bottom of the page on screen, and the text reads upright.
import { asArtifact } from './tags'
import { PDFArray, PDFOperator, PDFName, concatTransformationMatrix, degrees, drawObject, popGraphicsState, pushGraphicsState, rgb, type PDFDocument, type PDFPage, type PDFRef } from '@cantoo/pdf-lib'
import { SLOTS, bandText, bandsEmpty, edgeOf, labelsFor, seenSize, toPageSpace, turnOf, watermarkPlaces, type BandOptions, type NumberOptions, type Stamps, type WatermarkOptions } from './stampText'
import { fitToPaper, trimLeavesEnough, trimmedBox, type Layout } from './layout'
import { fontFor } from './lookFont'
import { deviceLook, devicePicture, drawDeviceText, measure, needsDevice, writeUnseen } from './scriptText'
import { PLAIN_LOOK, rgbOf, type TextLook } from './textLook'

export type { Stamps } from './stampText'

const N = PDFName.of

/**
 * The standard font where it can write the text, and otherwise the device's own fonts (Hindi, Chinese, Arabic and
 * the rest), drawn as a picture with the words over it as invisible, searchable text.
 */
async function writer(doc: PDFDocument, look: TextLook, text: string) {
  const font = await fontFor(doc, look)
  const device = needsDevice(text, font)
  return {
    width: (size: number) => (device ? measure(text, deviceLook(look, size)) : font.widthOfTextAtSize(text, size)),
    draw: async (page: PDFPage, at: { x: number; y: number }, size: number, rotate: number) => {
      if (!device) return page.drawText(text, { x: at.x, y: at.y, size, font, color: rgb(...rgbOf(look.color)), rotate: degrees(rotate) })
      await drawDeviceText(doc, page, text, deviceLook(look, size), { ...at, rotate })
    },
  }
}

async function drawNumber(doc: PDFDocument, page: PDFPage, label: string, o: NumberOptions, index: number) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const text = await writer(doc, o.look ?? PLAIN_LOOK, label)
  const width = text.width(o.size)
  const margin = edgeOf(w, h, o.edge)
  // In a book the second, fourth and sixth pages are on the left, so what was at the right edge goes to the left.
  const [down, across] = o.position.split('-')
  const side = o.facing && index % 2 ? { left: 'right', right: 'left', center: 'center' }[across] : across
  const sx = side === 'left' ? margin : side === 'right' ? w - margin - width : (w - width) / 2
  const sy = down === 'bottom' ? margin : h - margin - o.size * 0.72
  await text.draw(page, toPageSpace(box, turn, sx, sy), o.size, turn)
}

/** The header and footer: each place's text, made smaller when it would run into its neighbour or off the page. */
async function drawBands(doc: PDFDocument, page: PDFPage, o: BandOptions, n: number, total: number) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const margin = edgeOf(w, h)
  for (const where of ['header', 'footer'] as const) {
    const used = SLOTS.filter((s) => o[where][s].trim())
    const room = used.length > 1 ? (w - 2 * margin) / 3 - 6 : w - 2 * margin
    for (const slot of used) {
      const text = await writer(doc, o.look ?? PLAIN_LOOK, bandText(o[where][slot].trim(), n, total))
      const size = Math.min(o.size, (o.size * room) / Math.max(1, text.width(o.size)))
      const width = text.width(size)
      const sx = slot === 'left' ? margin : slot === 'right' ? w - margin - width : (w - width) / 2
      const sy = where === 'footer' ? margin : h - margin - size * 0.72
      await text.draw(page, toPageSpace(box, turn, sx, sy), size, turn)
    }
  }
}

interface Mark {
  /** Drawn once in the file, around its own middle, and shown from there on every page. */
  ref: PDFRef
  /** In points, at its own size. */
  width: number
  height: number
  /** For words drawn by the device: writes them, unseen, where the mark is. */
  unseen?: (page: PDFPage, middle: { x: number; y: number }, scale: number, angle: number) => void
}
/** Letters are drawn at this size and shown larger or smaller. */
const LETTERS = 100
const num = (n: number) => (+n.toFixed(4)).toString()
async function watermarkOf(doc: PDFDocument, o: WatermarkOptions): Promise<Mark> {
  const { context } = doc
  const see = context.obj({ Type: 'ExtGState', ca: o.opacity, CA: o.opacity })
  const form = (content: string, width: number, height: number, uses: Record<string, unknown>) =>
    context.register(context.flateStream(`/See gs ${content}`, { Type: 'XObject', Subtype: 'Form', BBox: [-width / 2 - LETTERS, -height / 2 - LETTERS, width / 2 + LETTERS, height / 2 + LETTERS], Group: { S: 'Transparency' }, Resources: { ExtGState: { See: see }, ...uses } } as never))
  if (o.picture) {
    const image = o.picture.mime === 'image/png' ? await doc.embedPng(o.picture.bytes) : await doc.embedJpg(o.picture.bytes)
    const [width, height] = [(LETTERS * image.width) / image.height, LETTERS]
    return { ref: form(`${num(width)} 0 0 ${height} ${num(-width / 2)} ${-height / 2} cm /Picture Do`, width, height, { XObject: { Picture: image.ref } }), width, height }
  }
  const font = await fontFor(doc, o.look)
  const cap = LETTERS * 0.72
  if (!needsDevice(o.text, font)) {
    const width = font.widthOfTextAtSize(o.text, LETTERS)
    return { ref: form(`BT ${rgbOf(o.look.color).map(num).join(' ')} rg /Letters ${LETTERS} Tf ${num(-width / 2)} ${num(-cap / 2)} Td ${font.encodeText(o.text)} Tj ET`, width, cap, { Font: { Letters: font.ref } }), width, height: cap }
  }
  const look = deviceLook(o.look, LETTERS)
  const { image, p } = devicePicture(doc, o.text, look)
  const ref = form(`${num(p.width)} 0 0 ${num(p.ascent + p.descent)} ${num(-p.width / 2)} ${num(-cap / 2 - p.descent)} cm /Picture Do`, p.width, cap, { XObject: { Picture: image.ref } })
  const unseen: Mark['unseen'] = (page, { x, y }, scale, angle) => {
    const turn = (angle * Math.PI) / 180
    const [back, down] = [(p.width / 2) * scale, (cap / 2) * scale]
    writeUnseen(doc, page, o.text, { ...look, size: LETTERS * scale }, { x: x - Math.cos(turn) * back + Math.sin(turn) * down, y: y - Math.sin(turn) * back - Math.cos(turn) * down, rotate: angle })
  }
  return { ref, width: p.width, height: cap, unseen }
}

async function drawWatermark(page: PDFPage, mark: Mark, o: WatermarkOptions) {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const { scale, at } = watermarkPlaces(w, h, mark, o)
  const angle = turn + o.angle
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180) * scale, Math.sin((angle * Math.PI) / 180) * scale]
  const name = page.node.newXObject('Watermark', mark.ref)
  const steps = at.flatMap(([sx, sy]) => {
    const { x, y } = toPageSpace(box, turn, sx, sy)
    return [pushGraphicsState(), concatTransformationMatrix(cos, sin, -sin, cos, x, y), drawObject(name), popGraphicsState()]
  })
  if (o.under) {
    // A page's steps are drawn in the order they come, so the first are at the back.
    const { context } = page.doc
    const first = context.register(context.contentStream([PDFOperator.of('BMC' as never, [N('Artifact')] as never), ...steps, PDFOperator.of('EMC' as never)]))
    const { Contents } = page.node.normalizedEntries()
    if (Contents instanceof PDFArray) Contents.insert(0, first)
    else page.node.addContentStream(first)
  } else await asArtifact(page, () => page.pushOperators(...steps))
  if (mark.unseen) await asArtifact(page, () => mark.unseen!(page, toPageSpace(box, turn, ...at[0]), scale, angle))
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
  const { numbers, watermark } = stamps
  const mark = watermark && (watermark.picture || watermark.text.trim()) ? await watermarkOf(doc, watermark) : null
  const marked = watermark?.only && new Set(watermark.only)
  const labels = numbers ? labelsFor(pages.length, numbers) : []
  for (const [i, page] of pages.entries()) {
    if (mark && (!marked || marked.has(i))) await drawWatermark(page, mark, watermark!)
    // Marked as decoration, so a screen reader doesn't read the page number into every page's text.
    if (bands && !(bands.skipFirst && i === 0)) await asArtifact(page, () => drawBands(doc, page, bands, i + 1, pages.length))
    if (labels[i]) await asArtifact(page, () => drawNumber(doc, page, labels[i]!, numbers!, i))
  }
}
