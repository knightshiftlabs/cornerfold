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
/** The most content read to place what one page draws, in letters. Past it, a page is taken to hide what it holds. */
const MOST_TEXT = 20_000_000
/** Drawings within drawings are followed this deep. */
const DEEPEST = 16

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

/** What a page shows of one thing: where it lies, and the part in view, both in the thing's own measure. No `view`: it can't be told. */
interface Shown {
  of: Area
  view: Area | null
}

/**
 * What a page shows of each thing it draws, by the thing's number in the file: pictures and drawings, those within other
 * drawings too, as far as the page's edges and any clipping let them be seen. The page's own content counts as one, by
 * each of its parts. A clipping shape counts as the box around it, which for nearly all of them is what it is.
 */
function shown(doc: PDFDocument, page: PDFPage): Map<string, Shown[]> {
  const out = new Map<string, Shown[]>()
  const add = (ref: PDFRef, what: Shown) => {
    const key = ref.toString()
    const list = out.get(key)
    if (list) list.push(what)
    else out.set(key, [what])
  }
  const [media, crop] = [page.getMediaBox(), page.getCropBox()]
  const whole = (b: { x: number; y: number; width: number; height: number }): Area => [b.x, b.y, b.x + b.width, b.y + b.height]
  const seen = overlap(whole(media), whole(crop))
  const contents = page.node.get(N('Contents'))
  const list = doc.context.lookup(contents)
  for (const ref of list instanceof PDFArray ? list.asArray() : [contents]) if (ref instanceof PDFRef) add(ref, { of: seen, view: seen })

  const drawingsIn = (resources: PDFObject | undefined) => {
    const r = doc.context.lookup(resources)
    const d = r instanceof PDFDict ? doc.context.lookup(r.get(N('XObject'))) : undefined
    return d instanceof PDFDict ? d : undefined
  }
  /** Everything a list of drawings leads to, when what is drawn of it can't be followed. */
  const met = new Set<PDFObject>()
  const giveUp = (resources: PDFObject | undefined) => {
    const stack = [resources]
    while (stack.length) {
      for (const ref of drawingsIn(stack.pop())?.values() ?? []) {
        const thing = doc.context.lookup(ref)
        if (!(ref instanceof PDFRef) || !(thing instanceof PDFStream) || met.has(thing)) continue
        met.add(thing)
        add(ref, { of: [0, 0, 1, 1], view: null })
        stack.push(thing.dict.get(N('Resources')))
      }
    }
  }

  let left = MOST_TEXT
  const texts = new Map<PDFObject | undefined, string | null>()
  const follow = (stream: PDFObject | undefined, resources: PDFObject | undefined, start: Matrix, edge: Area, depth: number) => {
    const drawings = drawingsIn(resources)
    if (!drawings) return
    if (!texts.has(stream)) texts.set(stream, contentText(doc, stream, MOST_TEXT))
    const text = texts.get(stream)!
    if (text === null || depth > DEEPEST || (left -= text.length + 100) < 0) return giveUp(resources)
    let [m, clip] = [start, edge]
    const saved: [Matrix, Area][] = []
    let args: string[] = []
    /** The shape being drawn, as the box around it, and whether it is to clip what follows. */
    let shape: Area | null = null
    let clips = false
    const last = (n: number) => {
      const v = args.slice(-n).map(Number)
      return v.length === n && v.every(Number.isFinite) ? v : null
    }
    const reach = (a: Area) => (shape = shape ? [Math.min(shape[0], a[0]), Math.min(shape[1], a[1]), Math.max(shape[2], a[2]), Math.max(shape[3], a[3])] : a)
    const words = /\((?:\\[^]|[^\\()])*\)|\/[^\s()<>[\]{}/%]*|[-+.\d]+|[A-Za-z'"*]+/g
    for (let t; (t = words.exec(text)); ) {
      const token = t[0]
      if (/^[-+.\d(/]/.test(token)) {
        args.push(token)
        continue
      }
      switch (token) {
        case 'q':
          saved.push([m, clip])
          break
        case 'Q':
          ;[m, clip] = saved.pop() ?? [m, clip]
          break
        case 'cm': {
          const n = last(6)
          if (n) m = times(n as Matrix, m)
          break
        }
        case 're': {
          const n = last(4)
          if (n) reach(areaOf([n[0], n[1], n[0] + n[2], n[1] + n[3]], m))
          break
        }
        case 'm':
        case 'l':
        case 'c':
        case 'v':
        case 'y': {
          const n = last(token === 'c' ? 6 : token === 'v' || token === 'y' ? 4 : 2)
          for (let i = 0; n && i < n.length; i += 2) reach(areaOf([n[i], n[i + 1], n[i], n[i + 1]], m))
          break
        }
        case 'W':
        case 'W*':
          clips = true
          break
        case 'n': case 'f': case 'F': case 'f*': case 'S': case 's': case 'B': case 'B*': case 'b': case 'b*': // prettier-ignore
          if (clips) clip = shape ? overlap(clip, shape) : [0, 0, 0, 0]
          shape = null
          clips = false
          break
        case 'ID': {
          // A small picture written into the content itself: its data isn't words.
          const end = /\sEI(?=\s)/g
          end.lastIndex = words.lastIndex
          words.lastIndex = end.exec(text) ? end.lastIndex : text.length
          break
        }
        case 'Do': {
          const ref = drawings.get(N((args.at(-1) ?? '').slice(1)))
          const thing = doc.context.lookup(ref)
          if (!(ref instanceof PDFRef) || !(thing instanceof PDFStream)) break
          const image = thing.dict.get(N('Subtype')) === N('Image')
          const box = image ? [0, 0, 1, 1] : numbers(doc, thing.dict.get(N('BBox')), 4)
          const own = image ? null : numbers(doc, thing.dict.get(N('Matrix')), 6)
          const placed = own ? times(own as Matrix, m) : m
          const back = inverse(placed)
          if (!box) break
          const of: Area = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])]
          const nothing: Area = [of[0], of[1], of[0], of[1]]
          add(ref, { of, view: back && !isEmpty(clip) ? overlap(of, areaOf(clip, back)) : nothing })
          if (!image) follow(ref, thing.dict.get(N('Resources')) ?? resources, placed, overlap(clip, areaOf(of, placed)), depth + 1)
          break
        }
      }
      args = []
    }
  }
  follow(contents, page.node.Resources(), [1, 0, 0, 1, 0, 0], seen, 0)
  return out
}
const isEmpty = (a: Area) => a[0] >= a[2] || a[1] >= a[3]

/** Whether one part of a thing takes in another, or near enough. */
const takesIn = ({ of, view }: Shown, v: Area) => {
  const [w, h] = [(of[2] - of[0]) * SLACK, (of[3] - of[1]) * SLACK]
  return !!view && view[0] <= v[0] + w && view[1] <= v[1] + h && view[2] >= v[2] - w && view[3] >= v[3] - h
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
        if (!mine) return false
        // What the redacted page shows none of can't have been covered there. When it can't be told, it may show it all.
        return views.some(({ of, view }) => !(view && isEmpty(view)) && !mine.some((m) => takesIn(m, view ?? of) && (view || m.of[2] - m.of[0] > 0)))
      }),
    )
  })
}
