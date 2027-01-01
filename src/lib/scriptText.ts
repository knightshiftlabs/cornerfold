// Text in any script, drawn into a PDF by the export engine. The standard PDF fonts cover Latin letters only, and
// embedding a font for every script would mean shipping (and shaping) dozens of them. Instead, text the standard
// font can't write is drawn by the device itself, with its own fonts, which already shape Hindi, Arabic, Chinese,
// Thai and the rest correctly, as a sharp picture; the same words are written over it as invisible text in a font
// with no visible letters (as text recognition does, see ocrLayer.ts), so they can still be selected and searched.

import type { PDFDocument, PDFFont, PDFPage, PDFRef } from '@cantoo/pdf-lib'
import { PDFHexString, PDFImage, PngEmbedder, degrees } from '@cantoo/pdf-lib'
import { glyphlessFont, writeWords } from './ocrLayer'
import { rgbOf, type TextLook } from './textLook'

/** Pixels drawn per point: sharp when printed (288 dots to the inch). */
const SCALE = 4
/** Fewer for text so large that its picture would be more than a phone can hold, which is sharp enough all the same. */
const LONGEST = 8000
const MOST = 12_000_000
const scaleFor = (width: number, height: number) => Math.min(SCALE, LONGEST / width, LONGEST / height, Math.sqrt(MOST / (width * height)))

/** Whether `text` has characters `font` can't write. */
export function needsDevice(text: string, font: PDFFont) {
  const set = charSets.get(font) ?? new Set(font.getCharacterSet())
  charSets.set(font, set)
  for (const ch of text) if (ch !== '\n' && !set.has(ch.codePointAt(0)!)) return true
  return false
}
const charSets = new WeakMap<PDFFont, Set<number>>()

export interface Look {
  /** In points. */
  size: number
  /** 0 to 1 each. */
  color?: [number, number, number]
  bold?: boolean
  italic?: boolean
  serif?: boolean
  mono?: boolean
}

const cssFont = (l: Look, px: number) => `${l.italic ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${px}px ${l.mono ? 'monospace' : l.serif ? 'serif' : 'sans-serif'}`
/** A look as it is chosen on the page, for the device's fonts. */
export const deviceLook = (l: TextLook, size: number): Look => ({ size, color: rgbOf(l.color), bold: l.bold, italic: l.italic, serif: l.family === 'serif', mono: l.family === 'mono' })

let measurer: OffscreenCanvasRenderingContext2D | null = null
/** How wide `text` is, in points, set in the device's own font. */
export function measure(text: string, look: Look) {
  measurer ??= new OffscreenCanvas(8, 8).getContext('2d') as OffscreenCanvasRenderingContext2D
  measurer.font = cssFont(look, 100)
  return (measurer.measureText(text).width / 100) * look.size
}

interface Picture {
  /** How solid each point is, row by row: the letters are one colour, so that is all there is to a picture of them. */
  solid: Uint8Array
  pixels: [number, number]
  /** In points. */
  width: number
  ascent: number
  descent: number
}

function picture(text: string, look: Look): Picture {
  const scale = scaleFor(Math.max(1, measure(text, look)), Math.max(1, look.size * 1.5))
  const px = look.size * scale
  const probe = new OffscreenCanvas(8, 8).getContext('2d') as OffscreenCanvasRenderingContext2D
  probe.font = cssFont(look, px)
  const m = probe.measureText(text)
  // Room above and below the line from the font's own measures, with a little more for accents and descenders.
  const ascent = Math.ceil(Math.max(m.fontBoundingBoxAscent ?? 0, m.actualBoundingBoxAscent ?? 0, px * 0.9)) + 2
  const descent = Math.ceil(Math.max(m.fontBoundingBoxDescent ?? 0, m.actualBoundingBoxDescent ?? 0, px * 0.25)) + 2
  const width = Math.min(2 * LONGEST, Math.max(1, Math.ceil(m.width) + 2))
  const canvas = new OffscreenCanvas(width, ascent + descent)
  try {
    const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D
    ctx.font = cssFont(look, px)
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(text, 1, ascent)
    const { data } = ctx.getImageData(0, 0, width, ascent + descent)
    const solid = new Uint8Array(data.length / 4)
    for (let i = 0; i < solid.length; i++) solid[i] = data[i * 4 + 3]
    return { solid, pixels: [width, ascent + descent], width: width / scale, ascent: ascent / scale, descent: descent / scale }
  } finally {
    canvas.width = canvas.height = 0
  }
}

const fonts = new WeakMap<PDFDocument, PDFRef>()
/** The font with no visible letters that searchable words are written in, added to `doc` once. */
export function searchFont(doc: PDFDocument) {
  let font = fonts.get(doc)
  if (!font) fonts.set(doc, (font = glyphlessFont(doc)))
  return font
}
type Embedded = { image: PDFImage; p: Omit<Picture, 'solid'> }
const pictures = new WeakMap<PDFDocument, Map<string, Embedded>>()

/** The picture in `doc`: one colour all over, and how solid it is at each point. Made straight from the canvas, with no PNG in between. */
function embed(doc: PDFDocument, { solid, pixels: [width, height], ...p }: Picture, color: Look['color'] = [0, 0, 0]): Embedded {
  const ctx = doc.context
  const same = { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: 8 }
  const mask = ctx.register(ctx.flateStream(solid, { ...same, ColorSpace: 'DeviceGray' }))
  // One number for each point, all nought: the first and only colour of a list of one.
  const ink = color.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
  const ref = ctx.register(ctx.flateStream(new Uint8Array(width * height), { ...same, ColorSpace: ['Indexed', 'DeviceRGB', 0, PDFHexString.of(ink)], SMask: mask }))
  return { image: PDFImage.of(ref, doc, Object.assign(Object.create(PngEmbedder.prototype) as PngEmbedder, { width, height })), p: { ...p, pixels: [width, height] } }
}

/** `text` drawn with the device's fonts, embedded in `doc` (once for the same text and look). */
export function devicePicture(doc: PDFDocument, text: string, look: Look) {
  let cache = pictures.get(doc)
  if (!cache) pictures.set(doc, (cache = new Map()))
  const key = JSON.stringify([text, look])
  let made = cache.get(key)
  if (!made) cache.set(key, (made = embed(doc, picture(text, look), look.color)))
  return made
}

export interface Placement {
  /** Where the text's baseline starts, in the page's own coordinates. */
  x: number
  y: number
  /** Degrees, counter-clockwise. */
  rotate?: number
  opacity?: number
  /** Leave out the invisible text (when the same words are already searchable some other way). */
  noText?: boolean
}

/**
 * Draws `text` on `page` with the device's fonts, as a picture, with the same words over it as invisible text.
 * The same text with the same look is stored once per document, however many pages show it.
 */
export async function drawDeviceText(doc: PDFDocument, page: PDFPage, text: string, look: Look, at: Placement) {
  const { image, p } = devicePicture(doc, text, look)
  const theta = ((at.rotate ?? 0) * Math.PI) / 180
  // The picture's corner sits below the baseline by its descent, turned with the text.
  const x = at.x + Math.sin(theta) * p.descent
  const y = at.y - Math.cos(theta) * p.descent
  page.drawImage(image, { x, y, width: p.width, height: p.ascent + p.descent, rotate: degrees(at.rotate ?? 0), opacity: at.opacity })
  if (!at.noText) writeUnseen(doc, page, text, look, at)
}

/** The words of a picture of words, as invisible text over it, so that they can be searched for and copied. */
export function writeUnseen(doc: PDFDocument, page: PDFPage, text: string, look: Look, at: Placement) {
  if (!text.trim()) return
  const theta = ((at.rotate ?? 0) * Math.PI) / 180
  const font = searchFont(doc)
  // Each word over its place in the picture, as text recognition writes the words it reads.
  const lift = look.size * 0.2
  writeWords(
    page,
    font,
    wordSpots(text, look).map((w) => ({
      text: w.text,
      x: at.x + Math.cos(theta) * w.offset + Math.sin(theta) * lift,
      y: at.y + Math.sin(theta) * w.offset - Math.cos(theta) * lift,
      angle: theta,
      width: w.width,
      height: look.size,
    })),
  )
}

/** Whether a line reads right to left: its first letter is Arabic, Hebrew, Syriac, Thaana or N'Ko. */
export const RTL = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u

/**
 * Each word of a line with how far along it starts, in points, as drawn: in a line read right to left the first
 * word is at the right.
 */
export function wordSpots(text: string, look: Look) {
  const parts = text.split(/(\s+)/)
  const widths = parts.map((p) => measure(p, look))
  const total = widths.reduce((a, b) => a + b, 0)
  const rtl = RTL.test(text)
  const spots: { text: string; offset: number; width: number }[] = []
  let along = 0
  parts.forEach((p, i) => {
    if (p.trim()) spots.push({ text: p, offset: rtl ? total - along - widths[i] : along, width: Math.max(widths[i], 0.5) })
    along += widths[i]
  })
  return spots
}
