// A photo of a page, taken at an angle, made flat: finding the paper's four corners, and pulling them square. Plain
// arithmetic on pixels, tested on its own; lib/scanCleanRun.ts draws the photos and puts the results in place.
import type { Pixels } from './scanClean'

export type Point = [x: number, y: number]
/** Top left, top right, bottom right, bottom left, as fractions of the photo. */
export type Corners = [Point, Point, Point, Point]

export const WHOLE: Corners = [[0, 0], [1, 0], [1, 1], [0, 1]]

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
const area = (p: readonly Point[]) => Math.abs(p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0)) / 2

/** The outline of a set of points, as a rubber band round them would lie. */
function hull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: Point[]) => {
    const out: Point[] = []
    for (const q of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop()
      out.push(q)
    }
    return out.slice(0, -1)
  }
  return [...half(p), ...half(p.reverse())]
}

/** Whether four corners make a shape a sheet of paper could: no side folded over another, and none too short. */
export function isSheet(c: Corners): boolean {
  const turns = c.map((_, i) => cross(c[i], c[(i + 1) % 4], c[(i + 2) % 4]))
  return turns.every((t) => t > 0.002) && area(c) > 0.02
}

/**
 * Where the paper is: a large area brighter than what it lies on, with four straight sides. Null when nothing in the
 * photo is clearly that (white paper on a white table, a photo of something else), so that a person can point instead.
 * `bridge` closes dark lines up to about twice that share of the photo wide, as the fold of an open book makes.
 */
export function findCorners(p: Pixels, bridge = 0): Corners | null {
  // A small, slightly blurred copy: writing and grain disappear, and the paper stays.
  const f = Math.max(1, Math.max(p.width, p.height) / 320)
  const w = Math.floor(p.width / f)
  const h = Math.floor(p.height / f)
  if (w < 20 || h < 20) return null
  let tone = new Uint8Array(w * h)
  const n = Math.max(1, Math.floor(f))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [sx, sy] = [Math.floor(x * f), Math.floor(y * f)]
      let sum = 0
      for (let dy = 0; dy < n; dy++)
        for (let dx = 0; dx < n; dx++) {
          const i = (Math.min(p.height - 1, sy + dy) * p.width + Math.min(p.width - 1, sx + dx)) * 4
          // Strong colour counts against: paper is close to grey, a wooden table or a cloth is not.
          const hi = Math.max(p.data[i], p.data[i + 1], p.data[i + 2])
          const lo = Math.min(p.data[i], p.data[i + 1], p.data[i + 2])
          sum += Math.max(0, hi - (hi - lo) * 0.8)
        }
      tone[y * w + x] = sum / (n * n)
    }
  if (bridge) tone = bridged(tone, w, h, Math.round(bridge * Math.max(w, h)))
  const counts = new Uint32Array(256)
  for (const t of tone) counts[t]++

  // The level that best parts the photo in two (Otsu), and a few either side: the one giving the cleanest sheet wins.
  let [all, below, sumBelow] = [0, 0, 0]
  for (let i = 0; i < 256; i++) all += i * counts[i]
  let [level, best] = [128, -1]
  for (let i = 0; i < 255; i++) {
    below += counts[i]
    sumBelow += i * counts[i]
    const above = tone.length - below
    if (!below || !above) continue
    const gap = sumBelow / below - (all - sumBelow) / above
    if (below * above * gap * gap > best) [best, level] = [below * above * gap * gap, i]
  }
  let found: { corners: Corners; score: number } | null = null
  for (const off of [0, -25, 25, 45]) {
    const c = sheetAt(tone, w, h, level + off)
    if (c && crisp(tone, w, h, c.corners) && (!found || c.score > found.score + 0.01)) found = c
  }
  // The whole photo is no sheet lying on anything: there is nothing to pull flat, or the paper can't be told apart.
  return found && found.score > 0.9 && area(found.corners) < 0.97 ? found.corners : null
}

/** Dark lines narrower than twice `r` filled with the light on either side of them; everything wider stays as it was. */
function bridged(tone: Uint8Array<ArrayBuffer>, w: number, h: number, r: number) {
  let out: Uint8Array<ArrayBuffer> = tone
  for (const [dx, dy] of [[1, 0], [0, 1]] as const)
    for (const pick of [Math.max, Math.min]) {
      const from = out
      out = new Uint8Array(from.length)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let v = from[y * w + x]
          for (let k = -r; k <= r; k++) {
            const [a, b] = [x + k * dx, y + k * dy]
            if (a >= 0 && b >= 0 && a < w && b < h) v = pick(v, from[b * w + a])
          }
          out[y * w + x] = v
        }
    }
  return out
}

/**
 * White paper on a white table: no clear step from light to dark, only the thin line its edge makes. Four long straight
 * lines round most of the photo's middle are taken as a guess at the paper, for a person to check, never as a certainty.
 */
export function guessCorners(p: Pixels): Corners | null {
  const f = Math.max(1, Math.max(p.width, p.height) / 320)
  const [w, h] = [Math.floor(p.width / f), Math.floor(p.height / f)]
  if (w < 60 || h < 60) return null
  const n = Math.max(1, Math.floor(f))
  const tone = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sum = 0
      for (let dy = 0; dy < n; dy++)
        for (let dx = 0; dx < n; dx++) {
          const i = (Math.min(p.height - 1, Math.floor(y * f) + dy) * p.width + Math.min(p.width - 1, Math.floor(x * f) + dx)) * 4
          sum += p.data[i] + p.data[i + 1] + p.data[i + 2]
        }
      tone[y * w + x] = sum / (3 * n * n)
    }
  // A grainy photo is full of small steps, so an edge has to stand out from what is usual in it.
  const steps: number[] = []
  for (let k = 1; k < tone.length - 1; k += 7) steps.push(Math.abs(tone[k + 1] - tone[k - 1]))
  const least = Math.max(3.5, steps.sort((a, b) => a - b)[steps.length >> 1] * 3)
  /** The line that the most edge lies along, among those near one side: x (or y) at the photo's one end and its other. */
  const line = (upright: boolean, from: number, to: number, outward: number) => {
    const [across, along] = upright ? [w, h] : [h, w]
    const at = (a: number, l: number) => (upright ? tone[l * w + a] : tone[a * w + l])
    const [lo, hi] = [Math.max(3, Math.round(from * across)), Math.min(across - 4, Math.round(to * across))]
    // An edge is a step in tone, or a thin dark line, that is steeper than the light falling off round it.
    const edge = new Uint8Array(across * along)
    for (let l = 0; l < along; l++)
      for (let a = lo; a <= hi; a++) {
        const step = Math.abs(at(a + 1, l) - at(a - 1, l))
        const thin = (at(a - 3, l) + at(a + 3, l)) / 2 - at(a, l)
        const round = Math.abs(at(a + 3, l) - at(a - 3, l))
        if ((step > least && step > round * 0.7) || thin > least) edge[l * across + a] = 1
      }
    const [l1, l2] = [Math.round(along * 0.2), Math.round(along * 0.8)]
    let best = { hits: 0, a: 0, b: 0 }
    // Outermost first, so that of two lines as good as each other the paper's edge wins over a ruled frame on it.
    const order = Array.from({ length: hi - lo + 1 }, (_, i) => (outward < 0 ? lo + i : hi - i))
    for (const a of order)
      for (let b = Math.max(lo, a - Math.round(across * 0.25)); b <= Math.min(hi, a + Math.round(across * 0.25)); b++) {
        let hits = 0
        for (let l = l1; l <= l2; l++) {
          const x = Math.round(a + ((b - a) * (l - l1)) / (l2 - l1))
          if (edge[l * across + x] || edge[l * across + x - 1] || edge[l * across + x + 1]) hits++
        }
        if (hits > best.hits * 1.06) best = { hits, a, b }
      }
    if (best.hits < (l2 - l1) * 0.72) return null
    const slope = (best.b - best.a) / (l2 - l1)
    return { at: (l: number) => best.a + slope * (l - l1), slope, zero: best.a - slope * l1 }
  }
  const sides = [line(true, 0, 0.42, -1), line(true, 0.58, 1, 1), line(false, 0, 0.42, -1), line(false, 0.58, 1, 1)]
  if (sides.some((s) => !s)) return null
  const [left, right, top, bottom] = sides as NonNullable<(typeof sides)[0]>[]
  /** x = zero + slope * y meets y = zero + slope * x. */
  const meet = (u: typeof left, v: typeof top): Point => {
    const x = (u.zero + u.slope * v.zero) / (1 - u.slope * v.slope)
    return [Math.min(1, Math.max(0, (x + 0.5) / w)), Math.min(1, Math.max(0, (v.zero + v.slope * x + 0.5) / h))]
  }
  const c: Corners = [meet(left, top), meet(right, top), meet(right, bottom), meet(left, bottom)]
  return isSheet(c) && area(c) > 0.2 && area(c) < 0.97 ? c : null
}

/**
 * Whether the paper really ends where its sides are: a clear step from light to dark within a few spots, along most of
 * each side. Lamplight fading over a table has an outline at any level, but no edge. A side along the photo's own edge
 * has nothing beyond it to compare, so at least two others must be sure.
 */
function crisp(tone: Uint8Array, w: number, h: number, c: Corners) {
  const mid: Point = [c.reduce((s, q) => s + q[0], 0) / 4, c.reduce((s, q) => s + q[1], 0) / 4]
  let sure = 0
  for (let i = 0; i < 4; i++) {
    const [a, b] = [c[i], c[(i + 1) % 4]]
    const along = Math.hypot((b[0] - a[0]) * w, (b[1] - a[1]) * h)
    // Straight out from the side, away from the middle.
    let [nx, ny] = [((b[1] - a[1]) * h) / along, (-(b[0] - a[0]) * w) / along]
    if (nx * ((a[0] + b[0]) / 2 - mid[0]) * w + ny * ((a[1] + b[1]) / 2 - mid[1]) * h < 0) [nx, ny] = [-nx, -ny]
    let [seen, steps] = [0, 0]
    for (let k = 1; k < 20; k++) {
      const [x, y] = [(a[0] + ((b[0] - a[0]) * k) / 20) * w, (a[1] + ((b[1] - a[1]) * k) / 20) * h]
      const [ox, oy] = [Math.round(x + nx * 4), Math.round(y + ny * 4)]
      const [ix, iy] = [Math.round(x - nx * 4), Math.round(y - ny * 4)]
      if (ox < 0 || oy < 0 || ox >= w || oy >= h || ix < 0 || iy < 0 || ix >= w || iy >= h) continue
      seen++
      if (tone[iy * w + ix] - tone[oy * w + ox] > 22) steps++
    }
    if (seen < 7) continue
    if (steps < seen * 0.7) return false
    sure++
  }
  return sure >= 2
}

/** The largest bright area at one level, as four corners, and how well four straight sides fit it (1 is perfectly). */
function sheetAt(tone: Uint8Array, w: number, h: number, level: number) {
  const seen = new Uint8Array(w * h)
  let largest: number[] = []
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || tone[s] <= level) continue
    const patch = [s]
    seen[s] = 1
    for (let k = 0; k < patch.length; k++) {
      const at = patch[k]
      const x = at % w
      for (const q of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w])
        if (q >= 0 && q < seen.length && !seen[q] && tone[q] > level) {
          seen[q] = 1
          patch.push(q)
        }
    }
    if (patch.length > largest.length) largest = patch
  }
  if (largest.length < w * h * 0.12) return null
  // Only the ends of each row can be on the outline.
  const rows = new Map<number, [number, number]>()
  for (const at of largest) {
    const [x, y] = [at % w, Math.floor(at / w)]
    const r = rows.get(y)
    if (!r) rows.set(y, [x, x])
    else if (x < r[0]) r[0] = x
    else if (x > r[1]) r[1] = x
  }
  let outline = hull([...rows].flatMap(([y, [a, b]]): Point[] => [[a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]]))
  const outside = area(outline)
  // Points that hardly change the outline go first, until few enough are left to try every four.
  while (outline.length > 28) {
    let [least, at] = [Infinity, 0]
    outline.forEach((q, i) => {
      const t = Math.abs(cross(outline[(i + outline.length - 1) % outline.length], q, outline[(i + 1) % outline.length]))
      if (t < least) [least, at] = [t, i]
    })
    outline = outline.filter((_, i) => i !== at)
  }
  const m = outline.length
  if (m < 4) return null
  let [most, pick] = [0, [0, 0, 0, 0]]
  for (let a = 0; a < m; a++)
    for (let b = a + 1; b < m; b++)
      for (let c = b + 1; c < m; c++)
        for (let d = c + 1; d < m; d++) {
          const s = area([outline[a], outline[b], outline[c], outline[d]])
          if (s > most) [most, pick] = [s, [a, b, c, d]]
        }
  const four = pick.map((i): Point => [outline[i][0] / w, outline[i][1] / h])
  const corners = inOrder(four)
  if (!isSheet(corners)) return null
  // The sides must follow the outline, and the inside must be paper, not a ring of light round something else.
  return { corners, score: Math.min(most / outside, 0.6 + (0.5 * largest.length) / most) }
}

/** Clockwise from the corner nearest the photo's top left. */
export function inOrder(four: Point[]): Corners {
  const mid: Point = [four.reduce((s, q) => s + q[0], 0) / 4, four.reduce((s, q) => s + q[1], 0) / 4]
  const round = [...four].sort((a, b) => Math.atan2(a[1] - mid[1], a[0] - mid[0]) - Math.atan2(b[1] - mid[1], b[0] - mid[0]))
  let start = 0
  round.forEach((q, i) => {
    if (q[0] + q[1] < round[start][0] + round[start][1]) start = i
  })
  return [0, 1, 2, 3].map((i) => round[(start + i) % 4]) as Corners
}

/** Shapes of paper that come up, longer side over shorter. */
const SHAPES: [ratio: number, points: [number, number]][] = [
  [Math.SQRT2, [595.28, 841.89]], // A4
  [11 / 8.5, [612, 792]], // Letter
  [14 / 8.5, [612, 1008]], // Legal
]
/** Sizes that can be asked for. A5 has the shape of A4, so it is never guessed. */
export type PaperSize = 'a4' | 'a5' | 'letter' | 'legal'
const ASKED: Record<PaperSize, (typeof SHAPES)[number]> = { a4: SHAPES[0], a5: [Math.SQRT2, [419.53, 595.28]], letter: SHAPES[1], legal: SHAPES[2] }

/**
 * The paper's true height over its width. Seen at an angle, a page looks shorter or narrower than it is; how much
 * depends on the camera. Phones' main cameras see about the same width (a 24 to 28 mm lens, in the old measure), so
 * that is assumed (Zhang and He's whiteboard method, with the lens given rather than worked out, which goes wrong when
 * two sides look parallel).
 */
export function trueShape(c: Corners, width: number, height: number): number {
  const lens = 0.61 * Math.hypot(width, height)
  const [m1, m2, m4, m3] = c.map(([x, y]) => [x * width - width / 2, y * height - height / 2, 1])
  const x3 = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const k2 = dot(x3(m1, m4), m3) / dot(x3(m2, m4), m3)
  const k3 = dot(x3(m1, m4), m2) / dot(x3(m3, m4), m2)
  const long = (k: number, m: number[]) => Math.hypot((k * m[0] - m1[0]) / lens, (k * m[1] - m1[1]) / lens, k - 1)
  const shape = long(k3, m3) / long(k2, m2)
  return Number.isFinite(shape) && shape > 0.05 && shape < 20 ? shape : 1
}

/** The flat page's size in pixels, and in points for the page it becomes. */
export function flatSize(c: Corners, width: number, height: number, longest: number, paper: 'auto' | PaperSize = 'auto') {
  const side = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * width, (a[1] - b[1]) * height)
  let w = Math.max(side(c[0], c[1]), side(c[3], c[2]))
  let h = Math.max(side(c[0], c[3]), side(c[1], c[2]))
  // The side that shows the most detail keeps its length; the other follows from the paper's true shape.
  const shape = trueShape(c, width, height)
  if (h / w < shape) h = w * shape
  else w = h / shape
  const ratio = Math.max(w, h) / Math.min(w, h)
  // The shape is only as good as the corners and the lens, so one close to a known paper is taken to be that paper.
  const known = paper === 'auto' ? SHAPES : [ASKED[paper]]
  const near = known.map(([r, points]) => ({ r, points, off: Math.abs(ratio / r - 1) })).reduce((a, b) => (b.off < a.off ? b : a))
  let points: [number, number]
  if (near.off < 0.09 || paper !== 'auto') {
    points = near.points
    if (h >= w) h = w * near.r
    else w = h * near.r
    if (w > h) points = [points[1], points[0]]
  } else points = [(w / Math.max(w, h)) * 841.89, (h / Math.max(w, h)) * 841.89]
  const k = Math.min(1, longest / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)), points }
}

/** Where a point of the flat sheet (as fractions across and down it) is in the photo. */
export function onPhoto(c: Corners, [u, v]: Point): Point {
  const [a, b, x0, d, e, y0, g, k] = perspective(c, 1, 1, 1, 1)
  const s = g * u + k * v + 1
  return [(a * u + b * v + x0) / s, (d * u + e * v + y0) / s]
}

/** The eight numbers that carry the flat page's corners onto the photo's. */
function perspective(c: Corners, sw: number, sh: number, w: number, h: number) {
  const from: Point[] = [[0, 0], [w, 0], [w, h], [0, h]]
  const m: number[][] = []
  from.forEach(([x, y], i) => {
    const [u, v] = [c[i][0] * sw, c[i][1] * sh]
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v])
  })
  for (let i = 0; i < 8; i++) {
    let top = i
    for (let r = i + 1; r < 8; r++) if (Math.abs(m[r][i]) > Math.abs(m[top][i])) top = r
    ;[m[i], m[top]] = [m[top], m[i]]
    for (let r = 0; r < 8; r++) {
      if (r === i) continue
      const k = m[r][i] / m[i][i]
      for (let q = i; q < 9; q++) m[r][q] -= k * m[i][q]
    }
  }
  return m.map((r, i) => r[8] / r[i])
}

/** Fills `out` with the paper between the four corners, pulled square. */
export function pullFlat(photo: Pixels, c: Corners, out: Pixels) {
  const { data, width: sw, height: sh } = photo
  const [a, b, x0, d, e, y0, g, k] = perspective(c, sw, sh, out.width, out.height)
  for (let y = 0, o = 0; y < out.height; y++)
    for (let x = 0; x < out.width; x++, o += 4) {
      const [px, py] = [x + 0.5, y + 0.5]
      const s = g * px + k * py + 1
      const u = Math.min(sw - 1.001, Math.max(0, (a * px + b * py + x0) / s - 0.5))
      const v = Math.min(sh - 1.001, Math.max(0, (d * px + e * py + y0) / s - 0.5))
      const [ix, iy] = [u | 0, v | 0]
      const [fx, fy] = [u - ix, v - iy]
      const i = (iy * sw + ix) * 4
      const right = ix + 1 < sw ? 4 : 0
      const down = iy + 1 < sh ? sw * 4 : 0
      for (let ch = 0; ch < 3; ch++)
        out.data[o + ch] = (data[i + ch] * (1 - fx) + data[i + right + ch] * fx) * (1 - fy) + (data[i + down + ch] * (1 - fx) + data[i + down + right + ch] * fx) * fy
      out.data[o + 3] = 255
    }
}
