// Finding things on a page to cover them: words someone typed in, or personal numbers and QR codes. Kept apart from
// pdf.ts so that none of it is in the first download; it arrives with Fill and sign.
import type { PDFPageProxy } from 'pdfjs-dist'
import { cleanMaxPx, drawPage, drawPart, loadedDoc, loadPdfEngine, measureText, wordsOn } from './pdf'
import type { Page, Source } from './store'
import { own } from './fileTrouble'
import { LINE_HEIGHT, type Mark } from './marks'
import { boxFromPhoto, type Box } from './redactGeometry'
import { cutNumber, findInPieces, pickInPieces, snapToInk, type FindOptions, type Hit, type Piece, type Raster, type ToFraction } from './findText'
import { findPersonal, MASKED, type Kind, type Personal } from './personal'
import { DEFAULT_PAPER, placeImage, type Paper } from './paper'
import { findQrCodes } from './qrFind'

/** Answers in form fields and typed notes on a page: words that are seen there, but aren't in its text. */
async function wordsInBoxes(page: PDFPageProxy, vp: { width: number; height: number; convertToViewportPoint: (x: number, y: number) => number[] }, answers: Record<string, unknown>) {
  const out: { label: string; text: string; box: Box }[] = []
  for (const a of await page.getAnnotations({ intent: 'display' })) {
    if (a.hidden || !a.rect) continue
    const typed = own(answers, a.fieldName ?? '') ?? a.fieldValue
    const value = a.subtype === 'Widget' ? (a.fieldType === 'Tx' || a.fieldType === 'Ch' ? (Array.isArray(typed) ? typed.join(' ') : typed) : '') : a.subtype === 'FreeText' ? a.contentsObj?.str : ''
    if (typeof value !== 'string' || !value.trim()) continue
    const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1])
    const [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3])
    const [x, y] = [Math.min(x1, x2) / vp.width, Math.min(y1, y2) / vp.height]
    out.push({ label: String(a.alternativeText || a.fieldName || '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'), text: value, box: { x, y, w: Math.abs(x2 - x1) / vp.width, h: Math.abs(y2 - y1) / vp.height } })
  }
  return out
}

interface Finder<H extends Hit> {
  onPage: (pieces: readonly Piece[], toFraction: ToFraction) => H[]
  /** In one field's answer. Its label may say what the answer is, but is not itself searched. */
  inField: (label: string, text: string) => H[]
  /** A last look at what was found on the page, with its boxes fitted and the page's picture at hand. */
  fit?: (hits: H[], picture: Raster) => void
}
/** A field's answer as if it were a line on a page, for finders that read pieces. Where it lands doesn't matter: the whole field is covered. */
const asPiece = (str: string): Piece => ({ str, transform: [10, 0, 0, 10, 0, 0], width: 10 * str.length, height: 10 })
const anywhere: ToFraction = (x, y) => [0.5 + x / 1e6, 0.5 - y / 1e6]

/** How much of the smaller of two boxes the other covers. */
const overlap = (a: Box, b: Box) => (Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))) / Math.max(1e-9, Math.min(a.w * a.h, b.w * b.h))

const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 }

/** A page to look at: which one of its file, and what was added to it in Cornerfold. */
export type Spot = Pick<Page, 'index' | 'marks'>

/** Words typed onto the page with Fill and sign. The whole of what was typed is covered, a little over its edges. */
function inTyped<H extends Hit>(marks: readonly Mark[] | undefined, [pw, ph]: readonly [number, number], find: Finder<H>): H[] {
  return (marks ?? []).flatMap((m) => {
    if (m.kind !== 'text' || !m.text.trim()) return []
    const lines = m.text.split('\n')
    const wide = Math.max(...lines.map((l) => measureText(l, { family: 'Helvetica, Arial, sans-serif' }))) * (m.size / 100)
    const room = m.size * 0.25
    const [x, y] = [m.x - room / pw, m.y - room / ph]
    const box = { x, y, w: (wide * 1.05 + 2 * room) / pw, h: (lines.length * m.size * LINE_HEIGHT + 2 * room) / ph }
    return find.inField('', m.text).map((h) => ({ ...h, boxes: [box], upright: false }))
  })
}

/**
 * What a finder picks out of one page, as boxes ready to be redacted. `hasText` says whether the page has any words to
 * search at all: a scan or a photo has none, however many can be read on it by eye. What is typed in a form field or a
 * note is searched too, and covered whole. `look` is shown the parts of the page's picture that
 * could hold a QR code, which isn't words.
 */
async function pageFinds<H extends Hit>(source: Source, { index, marks }: Spot, find: Finder<H>, answers: Record<string, unknown>, paper: Paper, look?: (picture: Raster, part: Box) => void): Promise<{ hasText: boolean; hits: H[] }> {
  if (source.kind !== 'pdf') {
    const { page } = placeImage((source.width ?? 1) * 0.75, (source.height ?? 1) * 0.75, paper)
    if (look) await drawPage(source, index, 0, Math.min(cleanMaxPx(), Math.max(source.width ?? 1, source.height ?? 1)), 'image/jpeg', (ctx, w, h) => look(ctx.getImageData(0, 0, w, h), WHOLE))
    return { hasText: false, hits: inTyped(marks, page, find) }
  }
  const doc = await loadedDoc(source.id)
  const page = await doc.getPage(index + 1)
  try {
    const vp = page.getViewport({ scale: 1 }) // includes the page's own built-in turn, as marks do
    const { styles, drawn, said } = await wordsOn(page, source, index)
    const asPieces = (items: typeof drawn): Piece[] => items.map((i) => ({ str: i.str, transform: i.transform, width: i.width, height: i.height, hasEOL: i.hasEOL, family: styles[i.fontName]?.fontFamily }))
    const pieces = asPieces(drawn)
    const boxed = await wordsInBoxes(page, vp, answers)
    const hasText = pieces.some((p) => p.str.trim()) || boxed.length > 0
    const toFraction = (x: number, y: number): [number, number] => {
      const [vx, vy] = vp.convertToViewportPoint(x, y)
      return [vx / vp.width, vy / vp.height]
    }
    const hits = hasText ? find.onPage(pieces, toFraction) : []
    // What the file says its words are is searched as well as the shapes that are seen, never in their place: a file could
    // say something else than it shows.
    if (said) {
      const { oneBox } = await import('./said')
      const more = find.onPage(asPieces(said), toFraction).map((h) => ({ ...h, boxes: oneBox(h.boxes, vp.height / vp.width) })).filter((h) => !hits.some((o) => o.boxes.some((a) => h.boxes.some((b) => overlap(a, b) > 0.5))))
      if (more.length) hits.push(...more), hits.sort((a, b) => a.boxes[0].y - b.boxes[0].y || a.boxes[0].x - b.boxes[0].x)
    }
    if (hits.some((h) => h.upright)) {
      // Look at the page itself, so no box ends halfway through a letter.
      const raster = await drawPart(source, index, WHOLE, 2000)
      for (const h of hits) {
        if (!h.upright) continue
        const last = h.boxes.length - 1
        h.boxes = h.boxes.map((b, i) => snapToInk(b, raster, { left: i === 0 && h.startsWord ? 'word' : 'letter', right: i === last && h.endsWord ? 'word' : 'letter' }))
      }
      find.fit?.(hits, raster)
    }
    if (look) for (const part of await placesForCodes(page, pieces, vp)) look(await drawPart(source, index, part, cleanMaxPx()), part)
    for (const { label, text, box } of boxed) for (const h of find.inField(label, text)) hits.push({ ...h, boxes: [box], upright: false })
    hits.push(...inTyped(marks, [vp.width, vp.height], find))
    return { hasText, hits }
  } finally {
    page.cleanup()
  }
}

/** Where words appear on one page. */
export const pageMatches = (source: Source, spot: Spot, query: string, options: FindOptions, answers: Record<string, unknown> = {}, paper: Paper = DEFAULT_PAPER) =>
  pageFinds<Hit>(
    source,
    spot,
    {
      onPage: (pieces, toFraction) => findInPieces(pieces, query, options, measureText, toFraction),
      inField: (_, text) => findInPieces([asPiece(text)], query, options, measureText, anywhere),
    },
    answers,
    paper,
  )

export interface PersonalHit extends Hit {
  kind: Kind | 'qr'
  name: string
  sure: boolean
  /** The same find with its last four digits left showing, for the numbers that are commonly masked that way. */
  masked?: Pick<Hit, 'text' | 'after' | 'boxes'>
}

type Matrix = readonly number[]
const times = (a: Matrix, b: Matrix) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
/** Room left round a picture, so that a code's own clear edge is in view, and pictures cut into strips count as one. */
const ROOM = 0.012

/**
 * The parts of a page that could hold a QR code: where its pictures are, or all of it when it has patterns or a lot of
 * drawing, or anything whose place can't be told. Nothing on a page of plain text, as most pages of most documents are:
 * drawing them all large enough to look at takes the better part of a second each.
 */
async function placesForCodes(page: PDFPageProxy, pieces: readonly Piece[], vp: { width: number; height: number; transform: Matrix }): Promise<Box[]> {
  if (pieces.some((p) => /[\u2580-\u259f\ue000-\uf8ff]/.test(p.str))) return [WHOLE] // drawn in letters: blocks, or a font of its own
  const { OPS } = await loadPdfEngine()
  const { fnArray, argsArray } = await page.getOperatorList()
  const pictures = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject])
  const anywhere = new Set<number>([OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup, OPS.paintSolidColorImageMask, OPS.shadingFill, OPS.setFillColorN, OPS.setCharWidth, OPS.setCharWidthAndBounds])
  let at: Matrix = vp.transform
  const kept: Matrix[] = []
  let odd = 0 // inside a group or a note, whose contents are placed in ways of their own
  let drawn = 0
  const boxes: Box[] = []
  for (let i = 0; i < fnArray.length; i++) {
    const [op, args] = [fnArray[i], argsArray[i] as unknown[]]
    if (op === OPS.save) kept.push(at)
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) at = kept.pop() ?? at
    else if (op === OPS.transform) at = times(at, args as unknown as Matrix)
    else if (op === OPS.paintFormXObjectBegin) {
      kept.push(at)
      if (args[0]) at = times(at, args[0] as Matrix)
    } else if (op === OPS.beginGroup || op === OPS.beginAnnotation) odd++
    else if (op === OPS.endGroup || op === OPS.endAnnotation) odd--
    else if (anywhere.has(op)) return [WHOLE]
    else if (pictures.has(op)) {
      if (odd) return [WHOLE]
      // A picture fills the square from 0, 0 to 1, 1, put in its place by the matrix.
      const xs = [at[4], at[0] + at[4], at[2] + at[4], at[0] + at[2] + at[4]].map((x) => x / vp.width)
      const ys = [at[5], at[1] + at[5], at[3] + at[5], at[1] + at[3] + at[5]].map((y) => y / vp.height)
      const [x0, y0] = [Math.max(0, Math.min(...xs) - ROOM), Math.max(0, Math.min(...ys) - ROOM)]
      const [x1, y1] = [Math.min(1, Math.max(...xs) + ROOM), Math.min(1, Math.max(...ys) + ROOM)]
      if (!(x1 - x0 < 1.1 && y1 - y0 < 1.1)) return [WHOLE] // a number that isn't one
      if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
    } else if (op === OPS.constructPath) {
      // The smallest code has about a hundred bars and squares. Each path counts for at least one, however it is stored.
      drawn += Math.max(12, ...args.map(numbersIn))
      if (drawn > 600) return [WHOLE]
    }
  }
  // Pictures that touch are looked at together.
  const parts: Box[] = []
  for (let b of boxes) {
    for (let k = parts.length - 1; k >= 0; k--) {
      const p = parts[k]
      if (p.x > b.x + b.w || b.x > p.x + p.w || p.y > b.y + b.h || b.y > p.y + p.h) continue
      const [x, y] = [Math.min(p.x, b.x), Math.min(p.y, b.y)]
      b = { x, y, w: Math.max(p.x + p.w, b.x + b.w) - x, h: Math.max(p.y + p.h, b.y + b.h) - y }
      parts.splice(k, 1)
      k = parts.length // it has grown, so any of the others may touch it now
    }
    parts.push(b)
    if (parts.length > 40) return [WHOLE]
  }
  return parts
}
const numbersIn = (a: unknown): number => (Array.isArray(a) ? a.reduce((n: number, x) => n + numbersIn(x), 0) : ArrayBuffer.isView(a) ? (a as Float32Array).length : typeof a === 'number' ? 1 : 0)

/** Personal numbers on one page (personal.ts), and its QR codes, which often hold the same things. */
export async function personalMatches(source: Source, spot: Spot, kinds: ReadonlySet<Kind>, answers: Record<string, unknown> = {}, paper: Paper = DEFAULT_PAPER): Promise<{ hasText: boolean; hits: PersonalHit[] }> {
  let codes: Box[] = []
  type Said = PersonalHit & { at: number; part?: true }
  const wholeOf = (short: Said, all: Said[]) => all.find((o) => !o.part && o.at === short.at && o.kind === short.kind)
  const say = ({ found, ...h }: Hit & { found: Personal }): Said => ({ ...h, kind: found.kind, name: found.name, sure: found.sure, at: found.start })
  const { hasText, hits: said } = await pageFinds<Said>(
    source,
    spot,
    {
      onPage: (pieces, toFraction) => {
        const pick = (keepLast4: boolean) => pickInPieces(pieces, (letters) => findPersonal(letters, { kinds, keepLast4 }), measureText, toFraction).map(say)
        const whole = pick(false)
        // The same finds again with their last digits left out, so that choosing between the two needs no new search.
        return [...whole, ...pick(true).filter((h) => MASKED.has(h.kind)).map((h): Said => ({ ...h, part: true }))]
      },
      fit: (hits, picture) => {
        for (const short of hits) {
          const whole = short.part && short.upright && wholeOf(short, hits)
          if (!whole) continue
          const cut = cutNumber(whole.boxes, whole.wide, whole.text, whole.text.slice(short.text.length).trim().length, (t) => measureText(t, {}), picture)
          short.boxes = cut ? [cut] : whole.boxes
        }
      },
      inField: (label, text) => {
        const lead = label.trim() ? [...`${label.trim()}: `] : []
        const pick = (letters: readonly string[]) => findPersonal([...lead, ...letters], { kinds }).flatMap((p) => (p.start >= lead.length ? [{ ...p, start: p.start - lead.length, end: p.end - lead.length }] : []))
        // The answer is covered whole, whatever part of it the number is, so nothing is left showing in it.
        return pickInPieces([asPiece(text)], pick, measureText, anywhere).map(say)
      },
    },
    answers,
    paper,
    (picture, part) => codes.push(...findQrCodes(picture).map((b) => ({ x: part.x + b.x * part.w, y: part.y + b.y * part.h, w: b.w * part.w, h: b.h * part.h }))),
  )
  const hits = said.flatMap(({ at, part, ...h }): PersonalHit[] => {
    if (part) return []
    const short = said.find((o) => o.part && o.at === at && o.kind === h.kind)
    return [{ ...h, ...(short && short.text !== h.text ? { masked: { text: short.text, after: short.after, boxes: short.boxes } } : {}) }]
  })
  if (source.kind === 'image') {
    // The codes were found on the photo; boxes are placed on the page the photo sits on.
    const { page, box } = placeImage((source.width ?? 1) * 0.75, (source.height ?? 1) * 0.75, paper)
    codes = codes.map((b) => boxFromPhoto(b, page, box))
  }
  for (const box of codes) hits.push({ kind: 'qr', name: 'QR code', sure: true, text: 'QR code', before: '', after: '', boxes: [box], upright: false, startsWord: true, endsWord: true, wide: box.w })
  return { hasText, hits }
}
