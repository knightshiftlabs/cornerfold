// Two pages can be two views of one thing: a scanned spread split into a left and a right page is often one picture,
// or one drawing, that both pages hold whole and each shows half of. Redacting the left page would then leave its words
// in the right one, off the edge, where they can't be seen but can be found. This finds such pages, so that they can be
// turned into pictures of what they show, as redacted pages are (redact.ts).
//
// A logo or a background that both pages show the same part of is not such a case, and is left alone.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import { contentText } from './leftOut'

const N = PDFName.of
type Matrix = [number, number, number, number, number, number]
/** Left, bottom, right, top. */
type Area = [number, number, number, number]
/** How much of a thing, as a share of its size, may be out of view on one page and not on the other. */
const SLACK = 0.03
/** Placing what a page draws needs its content read step by step; content longer than this is a drawing, not a scan. */
const MOST_TEXT = 2_000_000

const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]]
function inverse([a, b, c, d, e, f]: Matrix): Matrix | null {
  const k = a * d - b * c
  return Math.abs(k) < 1e-9 ? null : [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]
}
const areaOf = ([l, b, r, t]: Area, m: Matrix): Area => {
  const at = ([x, y]: number[]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  const points = [[l, b], [r, b], [l, t], [r, t]].map(at)
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
const overlap = (a: Area, b: Area): Area => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
const numbers = (doc: PDFDocument, o: PDFObject | undefined, n: number) => {
  const a = doc.context.lookup(o)
  const out = a instanceof PDFArray ? a.asArray().map((v) => doc.context.lookup(v)).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN)) : []
  return out.length === n && out.every(Number.isFinite) ? out : null
}

/** What a page shows of each thing it draws, by the thing's number in the file. The page's own content counts as one, by each of its parts. */
function shown(doc: PDFDocument, page: PDFPage): Map<string, { of: Area; view: Area }[]> {
  const out = new Map<string, { of: Area; view: Area }[]>()
  const add = (ref: PDFRef, of: Area, view: Area) => {
    const key = ref.toString()
    out.set(key, [...(out.get(key) ?? []), { of, view }])
  }
  const [media, crop] = [page.getMediaBox(), page.getCropBox()]
  const whole = (b: { x: number; y: number; width: number; height: number }): Area => [b.x, b.y, b.x + b.width, b.y + b.height]
  const seen = overlap(whole(media), whole(crop))
  const contents = page.node.get(N('Contents'))
  const list = doc.context.lookup(contents)
  for (const ref of list instanceof PDFArray ? list.asArray() : [contents]) if (ref instanceof PDFRef) add(ref, seen, seen)

  const resources = page.node.Resources()
  const drawings = doc.context.lookup(resources?.get(N('XObject')))
  if (!(drawings instanceof PDFDict)) return out
  const text = contentText(doc, contents, MOST_TEXT)
  if (text === null) return out
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  const saved: Matrix[] = []
  let args: string[] = []
  for (const [token] of text.matchAll(/\((?:\\[^]|[^\\()])*\)|\/[^\s()<>[\]{}/%]*|[-+.\d]+|[A-Za-z'"*]+/g)) {
    if (/^[-+.\d]/.test(token) || token[0] === '/' || token[0] === '(') {
      args.push(token)
      continue
    }
    if (token === 'q') saved.push(m)
    else if (token === 'Q') m = saved.pop() ?? m
    else if (token === 'cm') {
      const n = args.slice(-6).map(Number)
      if (n.length === 6 && n.every(Number.isFinite)) m = times(n as Matrix, m)
    } else if (token === 'Do') {
      const ref = drawings.get(N((args.at(-1) ?? '').slice(1)))
      const thing = doc.context.lookup(ref)
      if (ref instanceof PDFRef && thing instanceof PDFStream) {
        const image = thing.dict.get(N('Subtype')) === N('Image')
        const box = image ? [0, 0, 1, 1] : numbers(doc, thing.dict.get(N('BBox')), 4)
        const own = image ? null : numbers(doc, thing.dict.get(N('Matrix')), 6)
        const back = inverse(own ? times(own as Matrix, m) : m)
        if (box && back) {
          const of: Area = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])]
          add(ref, of, overlap(of, areaOf(seen, back)))
        }
      }
    }
    args = []
  }
  return out
}

/** Which of the pages `kept` hold something that a page in `hidden` shows more of, or another part of. */
export function otherViews(doc: PDFDocument, hidden: readonly number[], kept: readonly number[]): number[] {
  const covered = hidden.map((i) => shown(doc, doc.getPage(i)))
  return [...new Set(kept)].filter((i) => {
    if (hidden.includes(i)) return false
    const here = shown(doc, doc.getPage(i))
    return covered.some((there) =>
      [...there].some(([key, views]) => {
        const mine = here.get(key)
        return !!mine && views.some(({ view: v }) => {
          if (v[0] >= v[2] || v[1] >= v[3]) return false // the redacted page doesn't show it at all
          return !mine.some(({ of, view }) => {
            const [w, h] = [(of[2] - of[0]) * SLACK, (of[3] - of[1]) * SLACK]
            return view[0] <= v[0] + w && view[1] <= v[1] + h && view[2] >= v[2] - w && view[3] >= v[3] - h
          })
        })
      }),
    )
  })
}
