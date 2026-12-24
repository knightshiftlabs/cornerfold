// From a photo of a sheet to a page: pulled flat, turned, and given its look. Plain arithmetic on pixels, run in
// scan.worker.ts so that the camera's picture never stops moving, and tested on its own.
import { findCorners, flatSize, pullFlat, trueShape, type Corners, type Point } from './flattenPhoto'
import { cleanPixels, type Pixels } from './scanClean'

export type ScanPaper = 'auto' | 'a4' | 'letter' | 'card'
/** `photo` is the picture as taken; the others whiten the paper, and `mono` also makes the writing solid. */
export type ScanLook = 'colour' | 'grey' | 'mono' | 'photo'

export interface PageJob {
  /** Where the sheet is, or null to use the whole picture. */
  corners: Corners | null
  paper: ScanPaper
  look: ScanLook
  /** Quarter turns, clockwise. */
  turns: number
  /** The longest side the page may have, in dots. */
  longest: number
}
export interface MadePage extends Pixels {
  data: Uint8ClampedArray<ArrayBuffer>
  /** The page's size in points. */
  points: [number, number]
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

function turned(p: MadePage, turns: number): MadePage {
  const t = ((turns % 4) + 4) % 4
  if (!t) return p
  const [w, h] = [p.width, p.height]
  const from = new Uint32Array(p.data.buffer, p.data.byteOffset, w * h)
  const to = new Uint32Array(w * h)
  const W = t === 2 ? w : h
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) to[t === 1 ? x * W + (h - 1 - y) : t === 2 ? (h - 1 - y) * W + (w - 1 - x) : (w - 1 - x) * W + y] = from[i]
  return { data: new Uint8ClampedArray(to.buffer), width: W, height: t === 2 ? h : w, points: t === 2 ? p.points : [p.points[1], p.points[0]] }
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
  const c: Corners = job.corners ? within(job.corners) : [[0, 0], [1, 0], [1, 1], [0, 1]]
  const size = job.paper === 'card' ? cardSize(c, photo.width, photo.height, job.longest) : flatSize(c, photo.width, photo.height, job.longest, job.paper)
  const out: MadePage = { data: new Uint8ClampedArray(size.width * size.height * 4), width: size.width, height: size.height, points: size.points }
  pullFlat(photo, c, out)
  if (job.look !== 'photo') {
    const paper = cleanPixels(out, { straighten: false, whiten: true, edges: job.paper !== 'card', look: job.look === 'colour' ? 'colour' : 'grey' })
    // Something that isn't paper (a photo print, a dark cover) keeps its tones, but not its colours when none were wanted.
    if (paper && job.look === 'mono') harden(out)
    else if (!paper && job.look !== 'colour')
      for (let i = 0; i < out.data.length; i += 4) out.data[i] = out.data[i + 1] = out.data[i + 2] = out.data[i] * 0.299 + out.data[i + 1] * 0.587 + out.data[i + 2] * 0.114
  }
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

/** The sheet in a picture, and what is on it. */
export function lookAt(p: Pixels): { corners: Corners | null; print: Float32Array | null } {
  const corners = findCorners(p)
  return { corners, print: corners && printOf(p, corners) }
}
