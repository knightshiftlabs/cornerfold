// From a photo of a sheet to a page: pulled flat, turned, and given its look. Plain arithmetic on pixels, run in
// scan.worker.ts so that the camera's picture never stops moving, and tested on its own.
import { findCorners, flatSize, guessCorners, onPhoto, pullFlat, trueShape, WHOLE, type Corners, type PaperSize, type Point } from './flattenPhoto'
import { cleanPixels, type Pixels } from './scanClean'

export type ScanPaper = 'auto' | PaperSize | 'card'
/** `photo` is the picture as taken; the others whiten the paper, and `mono` also makes the writing solid. */
export type ScanLook = 'colour' | 'grey' | 'mono' | 'photo'

export interface PageJob {
  /** Where the sheet is, or null to use the whole picture. */
  corners: Corners | null
  paper: ScanPaper
  look: ScanLook
  /** How much darker (up to 2) or lighter (down to -2) the writing is made. */
  ink: number
  /** Quarter turns, clockwise. */
  turns: number
  /** The longest side the page may have, in dots. */
  longest: number
}
export interface MadePage extends Pixels {
  data: Uint8ClampedArray<ArrayBuffer>
  /** The page's size in points. */
  points: [number, number]
  /** What is on it (`printOf`), before it was turned, to notice a page that was scanned twice. */
  print: Float32Array
}

/** An identity or bank card (ID-1: 85.6 by 54 mm), in points. */
export const CARD: [number, number] = [242.65, 153.07]

function cardSize(c: Corners, width: number, height: number, longest: number) {
  const side = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * width, (a[1] - b[1]) * height)
  const across = Math.max(side(c[0], c[1]), side(c[3], c[2]))
  const down = Math.max(side(c[0], c[3]), side(c[1], c[2]))
  // Lying or standing, by its true shape, since a card seen at a slant can look square.
  const lying = trueShape(c, width, height) < 1
  const long = Math.min(longest, Math.max(across, down))
  const [l, s] = [Math.max(1, Math.round(long)), Math.max(1, Math.round((long * CARD[1]) / CARD[0]))]
  return lying ? { width: l, height: s, points: CARD } : { width: s, height: l, points: [CARD[1], CARD[0]] as [number, number] }
}

/** Black writing on white, for the smallest files and the clearest print: greys are pushed one way or the other. */
function harden({ data }: Pixels) {
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = (data[i] - 105) * 2.6
}

/** Writing made darker or lighter, with white left white. */
function inked({ data }: Pixels, ink: number) {
  if (!ink) return
  const curve = Uint8ClampedArray.from({ length: 256 }, (_, v) => 255 * (v / 255) ** (ink > 0 ? 1 + ink * 0.6 : 1 / (1 - ink * 0.4)))
  for (let i = 0; i < data.length; i += 4) (data[i] = curve[data[i]]), (data[i + 1] = curve[data[i + 1]]), (data[i + 2] = curve[data[i + 2]])
}

function turned(p: MadePage, turns: number): MadePage {
  const t = ((turns % 4) + 4) % 4
  if (!t) return p
  const [w, h] = [p.width, p.height]
  const from = new Uint32Array(p.data.buffer, p.data.byteOffset, w * h)
  const to = new Uint32Array(w * h)
  const W = t === 2 ? w : h
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) to[t === 1 ? x * W + (h - 1 - y) : t === 2 ? (h - 1 - y) * W + (w - 1 - x) : (w - 1 - x) * W + y] = from[i]
  return { ...p, data: new Uint8ClampedArray(to.buffer), width: W, height: t === 2 ? h : w, points: t === 2 ? p.points : [p.points[1], p.points[0]] }
}

/**
 * The corners moved in by a hair (about a millimetre on A4): paper is never quite flat or its edges quite straight, and
 * without this a thread of the table is left along the side of the page.
 */
const HAIR = 0.005
const within = (c: Corners) =>
  c.map(([x, y], i): Point => {
    const [a, b] = [c[(i + 1) % 4], c[(i + 3) % 4]]
    return [x + HAIR * (a[0] + b[0] - 2 * x), y + HAIR * (a[1] + b[1] - 2 * y)]
  }) as Corners

export function makePage(photo: Pixels, job: PageJob): MadePage {
  const c = job.corners ? within(job.corners) : WHOLE
  const size = job.paper === 'card' ? cardSize(c, photo.width, photo.height, job.longest) : flatSize(c, photo.width, photo.height, job.longest, job.paper)
  const out: MadePage = { data: new Uint8ClampedArray(size.width * size.height * 4), width: size.width, height: size.height, points: size.points, print: new Float32Array() }
  pullFlat(photo, c, out)
  if (job.look !== 'photo') {
    const paper = cleanPixels(out, { straighten: false, whiten: true, edges: job.paper !== 'card', look: job.look === 'colour' ? 'colour' : 'grey' })
    inked(out, job.ink)
    // Something that isn't paper (a photo print, a dark cover) keeps its tones, but not its colours when none were wanted.
    if (paper && job.look === 'mono') harden(out)
    else if (!paper && job.look !== 'colour')
      for (let i = 0; i < out.data.length; i += 4) out.data[i] = out.data[i + 1] = out.data[i + 2] = out.data[i] * 0.299 + out.data[i + 1] * 0.587 + out.data[i + 2] * 0.114
  } else inked(out, job.ink)
  out.print = printOf(out, WHOLE)
  return turned(out, job.turns)
}

const ACROSS = 24
const DOWN = 32
/**
 * What is on a sheet, as a tiny picture evened out for light and contrast, so that the same page seen a little
 * differently gives nearly the same one, and another page doesn't.
 */
export function printOf(p: Pixels, c: Corners): Float32Array {
  const flat = { data: new Uint8ClampedArray(ACROSS * DOWN * 16 * 4), width: ACROSS * 4, height: DOWN * 4 }
  pullFlat(p, c, flat)
  const cells = new Float32Array(ACROSS * DOWN)
  for (let y = 0, i = 0; y < flat.height; y++) for (let x = 0; x < flat.width; x++, i += 4) cells[(y >> 2) * ACROSS + (x >> 2)] += flat.data[i] + flat.data[i + 1] + flat.data[i + 2]
  // Lamplight falls off smoothly across a page; writing doesn't. Each cell is judged against the ones around it.
  const own = new Float32Array(cells.length)
  for (let y = 0; y < DOWN; y++)
    for (let x = 0; x < ACROSS; x++) {
      let [sum, n] = [0, 0]
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          if (y + dy >= 0 && y + dy < DOWN && x + dx >= 0 && x + dx < ACROSS) (sum += cells[(y + dy) * ACROSS + x + dx]), n++
      own[y * ACROSS + x] = cells[y * ACROSS + x] - sum / n
    }
  const size = Math.hypot(...own) || 1
  return own.map((v) => v / size)
}

export interface Look {
  corners: Corners | null
  /** Where the paper may be, when it can't be told for certain. */
  guess: Corners | null
  print: Float32Array | null
  /** An open book's two pages, left and right. */
  halves: [Corners, Corners] | null
}
/** The sheet in a picture, and what is on it. An open book is looked for as a whole, and then parted at its fold. */
export function lookAt(p: Pixels, book = false, guessing = false): Look {
  let corners = findCorners(p, book ? 0.02 : 0)
  // Upright, it is one page of a book, not two.
  if (book && corners && trueShape(corners, p.width, p.height) > 1) corners = null
  return { corners, guess: !corners && guessing && !book ? guessCorners(p) : null, print: corners && printOf(p, corners), halves: book && corners ? parted(p, corners) : null }
}

/** An open book's two pages: parted where the shadow of the fold is, or in the middle where there is none to see. */
export function parted(p: Pixels, c: Corners): [Corners, Corners] {
  const [w, h] = [240, 160]
  const flat = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
  pullFlat(p, c, flat)
  // How bright the bare paper is down each column near the middle: writing doesn't count, and the fold's shadow does.
  const from = Math.round(w * 0.38)
  const paper = Array.from({ length: Math.round(w * 0.24) }, (_, k) => {
    const column = Array.from({ length: h }, (_, y) => flat.data[(y * w + from + k) * 4 + 1]).sort((a, b) => a - b)
    return column[Math.floor(h * 0.75)]
  })
  const even = paper.map((_, k) => (paper[Math.max(0, k - 1)] + paper[k] + paper[Math.min(paper.length - 1, k + 1)]) / 3)
  const dark = Math.min(...even)
  const usual = [...even].sort((a, b) => a - b)[Math.floor(even.length * 0.6)]
  const low = even.flatMap((v, k) => (v <= dark + 1 ? [k] : []))
  const mid = low[low.length >> 1]
  if (dark >= usual * 0.94) return halvesAt(c, 0.5, 0.5)
  // Each page ends where the shadow does, so that no dark strip is left along it (but never far from the fold).
  const [most, clear] = [Math.round(w * 0.025), usual * 0.93]
  let [a, b] = [mid, mid]
  while (a > 0 && mid - a < most && even[a] < clear) a--
  while (b < even.length - 1 && b - mid < most && even[b] < clear) b++
  return halvesAt(c, (from + a + 0.5) / w, (from + b + 0.5) / w)
}
/** The left page up to one line down the spread, and the right page from another. */
const halvesAt = (c: Corners, left: number, right: number): [Corners, Corners] => [
  [c[0], onPhoto(c, [left, 0]), onPhoto(c, [left, 1]), c[3]],
  [onPhoto(c, [right, 0]), c[1], c[2], onPhoto(c, [right, 1])],
]
