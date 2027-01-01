// The wording and geometry of page numbers and watermarks. No PDF library here, so the tool panels can use
// it without downloading one: the drawing itself happens in the export engine (stamp.ts).
import type { TextLook } from './textLook'

export type NumberPosition = 'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left'
export type NumberFormat = 'n' | 'page-n' | 'page-n-of-total' | 'n-of-total' | 'roman' | 'words' | 'bates'
export interface NumberOptions {
  position: NumberPosition
  format: NumberFormat
  /** The number on the first numbered page. */
  start: number
  /** In points. */
  size: number
  /** Leave the first page, such as a cover, without a number. */
  skipFirst: boolean
  /** Which pages get one, counted from 0; all when left out. */
  only?: readonly number[]
  /** Bates numbers only: text before the number, such as a case reference. */
  prefix?: string
  /** Bates numbers only: the number is padded with zeros to this many digits. */
  digits?: number
  /** Own words only: what to write, with {page}, {pages} and {roman} filled in. */
  words?: string
  look?: TextLook
  /** How far from the edge. */
  edge?: Edge
  /** On the outer edge of a book: left and right change places on every other page. */
  facing?: boolean
}
export type Edge = 'near' | 'usual' | 'far'
/** How far from the edge of a page of this size, in points. */
export const edgeOf = (w: number, h: number, edge: Edge = 'usual') => Math.max(18, Math.min(w, h) * 0.045) * (edge === 'near' ? 0.55 : edge === 'far' ? 1.9 : 1)

/** The longest prefix a Bates number can have, so the label still fits on a page. */
export const MAX_PREFIX = 24
/** The digit counts offered for Bates numbers. */
export const BATES_DIGITS = [4, 6, 8] as const
export type Spot = `${'top' | 'middle' | 'bottom'}-${'left' | 'center' | 'right'}`
export interface WatermarkOptions {
  text: string
  look: TextLook
  /** A picture, such as a logo, instead of the words. */
  picture?: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg'; width: number; height: number }
  /** Degrees, counter-clockwise as seen. */
  angle: number
  opacity: number
  /** One place on the page, or repeated all over it. */
  spot: Spot | 'all-over'
  /** How large, from 0 to 1: as a share of the largest that fits on the page. */
  size: number
  /** Behind what is on the page already. */
  under?: boolean
  /** Which pages get it, counted from 0; all when left out. */
  only?: readonly number[]
}
/** More than these on a page would be a pattern, not a mark. */
const MOST_MARKS = 300
/**
 * Where a watermark goes on a page of `w` by `h` as seen: the middle of each, from the bottom left, and how many times
 * its own size (`shape`) it is drawn.
 */
export function watermarkPlaces(w: number, h: number, shape: { width: number; height: number }, o: Pick<WatermarkOptions, 'angle' | 'spot' | 'size'>): { scale: number; at: [x: number, y: number][] } {
  const turn = (o.angle * Math.PI) / 180
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))]
  // The room it takes up once turned.
  const [wide, tall] = [Math.max(1e-6, shape.width * cos + shape.height * sin), Math.max(1e-6, shape.width * sin + shape.height * cos)]
  const edge = edgeOf(w, h)
  const fits = Math.min((w - 2 * edge) / wide, (h - 2 * edge) / tall)
  if (o.spot !== 'all-over') {
    const scale = Math.max(fits * o.size, 1e-3)
    const [down, across] = o.spot.split('-')
    const [left, low] = [edge + (wide * scale) / 2, edge + (tall * scale) / 2]
    return { scale, at: [[across === 'left' ? left : across === 'right' ? w - left : w / 2, down === 'bottom' ? low : down === 'top' ? h - low : h / 2]] }
  }
  // Rows of them, every other row moved along by half, over the edges so that none is left bare.
  let scale = Math.max(fits * o.size * 0.4, 1e-3)
  const rowsOf = () => {
    const [stepX, stepY] = [wide * scale * 1.3 + 12, tall * scale * 1.3 + 12]
    const [nx, ny] = [Math.ceil(w / 2 / stepX) + 1, Math.ceil(h / 2 / stepY)]
    return { stepX, stepY, nx, ny, count: (2 * nx + 1) * (2 * ny + 1) }
  }
  while (rowsOf().count > MOST_MARKS) scale *= 1.25
  const { stepX, stepY, nx, ny } = rowsOf()
  const at: [number, number][] = []
  for (let j = -ny; j <= ny; j++)
    for (let i = -nx; i <= nx; i++) {
      const [x, y] = [w / 2 + (i + (j % 2 ? 0.5 : 0)) * stepX, h / 2 + j * stepY]
      if (x > -(wide * scale) / 2 && x < w + (wide * scale) / 2 && y > -(tall * scale) / 2 && y < h + (tall * scale) / 2) at.push([x, y])
    }
  // The one in the middle first: it is the one whose words can be searched for.
  return { scale, at: at.sort((a, b) => Math.hypot(a[0] - w / 2, a[1] - h / 2) - Math.hypot(b[0] - w / 2, b[1] - h / 2)) }
}

/** Text along the top and bottom of every page. {page} and {pages} are filled in on each page as it is drawn. */
export interface BandOptions {
  header: Band
  footer: Band
  size: number
  /** Leave the first page, such as a cover, without them. */
  skipFirst: boolean
  look?: TextLook
}
export type Slot = 'left' | 'center' | 'right'
export type Band = Record<Slot, string>
export const SLOTS: Slot[] = ['left', 'center', 'right']
/** The longest text one place can hold. Longer text than fits is made smaller, and this keeps it readable. */
export const MAX_BAND = 100

/** What the panel can fill in before the export, the same on every page: today's date and the file's name. */
export const fillBand = (band: Band, known: { date: string; file: string }): Band =>
  Object.fromEntries(SLOTS.map((s) => [s, band[s].trim().replace(/\{(date|file)\}/gi, (_, k: string) => known[k.toLowerCase() as 'date' | 'file'])])) as Band
/** And what only the page knows. */
export const bandText = (text: string, page: number, pages: number) => text.replace(/\{(pages?|roman)\}/gi, (_, k: string) => (/^r/i.test(k) ? roman(page) : String(k.toLowerCase() === 'page' ? page : pages)))
/** A number in small roman letters, as on the pages before a book's first chapter. */
export function roman(n: number): string {
  if (!(n >= 1 && n < 4000)) return String(n)
  let out = ''
  for (const [v, s] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const) while (n >= v) (out += s), (n -= v) // prettier-ignore
  return out
}
export const bandsEmpty = (o: Pick<BandOptions, 'header' | 'footer'>) => ![o.header, o.footer].some((b) => SLOTS.some((s) => b[s].trim()))

export interface Stamps {
  bands?: BandOptions
  numbers?: NumberOptions
  watermark?: WatermarkOptions
  /** Trim margins, or fit each page to a paper size (see layout.ts). Done before anything is drawn. */
  layout?: import('./layout').Layout
  /** Several pages on each sheet, or a booklet (see sheets.ts). Done after everything is drawn. */
  sheets?: import('./sheets').SheetOptions
}

export function numberLabel(format: NumberFormat, n: number, total: number, more: { prefix?: string; digits?: number; words?: string } = {}) {
  // Bates numbering, as used for legal and evidence files: a prefix and a zero-padded number, such as ACME000042.
  if (format === 'bates') return `${more.prefix ?? ''}${String(n).padStart(more.digits ?? 6, '0')}`
  if (format === 'words') return bandText(more.words ?? '', n, total)
  if (format === 'roman') return roman(n)
  if (format === 'page-n') return `Page ${n}`
  if (format === 'page-n-of-total') return `Page ${n} of ${total}`
  if (format === 'n-of-total') return `${n} / ${total}`
  return `${n}`
}

/** The label for each of `count` pages, or null for a page left unnumbered. */
export function labelsFor(count: number, o: NumberOptions): (string | null)[] {
  const only = o.only && new Set(o.only)
  let numbered = 0
  const turn = Array.from({ length: count }, (_, i) => ((o.skipFirst && i === 0) || (only && !only.has(i)) ? null : numbered++))
  const last = o.start + numbered - 1
  return turn.map((n) => (n === null ? null : numberLabel(o.format, o.start + n, last, o)))
}

// The characters the PDF's built-in Helvetica can show (Windows code page 1252).
const EXTRAS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'
const showable = (c: string) => {
  const code = c.codePointAt(0)!
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || EXTRAS.includes(c)
}

/** Characters the built-in font can't show, such as Hindi, Chinese or emoji, each listed once. */
export const unsupportedCharacters = (text: string) => [...new Set([...text].filter((c) => !showable(c)))]

export interface Box {
  x: number
  y: number
  width: number
  height: number
}
export const turnOf = (rotation: number) => ((Math.round(rotation / 90) * 90) % 360 + 360) % 360

/** Width and height as seen. */
export const seenSize = (box: Box, rotation: number): [number, number] => (turnOf(rotation) % 180 ? [box.height, box.width] : [box.width, box.height])

/**
 * Turns a point on the page as seen (origin at its bottom left) into the page's own coordinates. A page
 * with /Rotate 90 is shown turned a quarter clockwise, so what is seen at the bottom left is the page's
 * own top left, and so on.
 */
export function toPageSpace(box: Box, rotation: number, sx: number, sy: number) {
  const { x, y, width: w, height: h } = box
  const turn = turnOf(rotation)
  if (turn === 90) return { x: x + w - sy, y: y + sx }
  if (turn === 180) return { x: x + w - sx, y: y + h - sy }
  if (turn === 270) return { x: x + sy, y: y + h - sx }
  return { x: x + sx, y: y + sy }
}
