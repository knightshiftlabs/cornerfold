// Cleaning up a scan: finding how far it is tilted, evening out grey paper and shadows, and clearing the dark strips a
// scanner leaves at the edges. Plain arithmetic on pixels, with no page or PDF in it, so it can be tested on its own.
// lib/scanCleanRun.ts draws the pages and puts the results back.
//
// Everything here would rather do nothing than damage a page. A picture that doesn't look like paper is left alone, a
// tilt is only corrected when the lines of text clearly agree on it, and solid areas of colour are not "paper".

export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}
export interface CleanOptions {
  straighten: boolean
  whiten: boolean
  edges: boolean
  look: 'colour' | 'grey'
}
export interface CleanPlan {
  /** Degrees to turn the page to make it straight: positive is clockwise. 0 when it is straight, or can't be told. */
  angle: number
  /** How much to shrink the turned page so nothing on it is pushed off the paper. */
  scale: number
}

const light = (d: ArrayLike<number>, i: number) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114

/** Paper colour, cell by cell across the page. */
interface Paper {
  cols: number
  rows: number
  cell: number
  /** Red, green and blue for each cell. */
  rgb: Float32Array
  /** The brightness of the page's plain paper. */
  level: number
}

const CELLS = 48
/** Dark areas up to about this many cells across each way are content (a heading band, a picture), not shadow. */
const REACH = 3

/** The paper's own colour everywhere on the page, or null when the picture is not a page of paper. */
export function findPaper(p: Pixels): Paper | null {
  const { data, width, height } = p
  const cell = Math.max(4, Math.ceil(Math.max(width, height) / CELLS))
  const cols = Math.ceil(width / cell)
  const rows = Math.ceil(height / cell)
  const rgb = new Float32Array(cols * rows * 3)
  const level = new Float32Array(cols * rows)
  let flat = 0
  const step = Math.max(1, Math.floor(cell / 16))
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const seen: [number, number][] = []
      for (let y = r * cell; y < Math.min(height, (r + 1) * cell); y += step)
        for (let x = c * cell; x < Math.min(width, (c + 1) * cell); x += step) {
          const i = (y * width + x) * 4
          seen.push([light(data, i), i])
        }
      seen.sort((a, b) => a[0] - b[0])
      // The bright part of the cell is its paper; the very brightest is left out, as noise.
      const from = Math.floor(seen.length * 0.7)
      const to = Math.max(from + 1, Math.floor(seen.length * 0.95))
      const k = r * cols + c
      for (let n = from; n < to; n++) for (let ch = 0; ch < 3; ch++) rgb[k * 3 + ch] += data[seen[n][1] + ch] / (to - from)
      level[k] = light(rgb, k * 3)
      // On paper, most of a cell is paper: its middle brightness is close to its bright end.
      if (seen[Math.floor(seen.length / 2)][0] > level[k] * 0.88) flat++
    }
  const sorted = [...level].sort((a, b) => a - b)
  const paper = sorted[Math.floor(sorted.length * 0.85)]
  const lit = level.reduce((n, l) => n + (l > paper * 0.55 ? 1 : 0), 0)
  // A page is bright, mostly plain, and has no more than a little strong colour. A photo of anything else is not.
  let plain = 0
  for (let k = 0; k < level.length; k++) {
    const hi = Math.max(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2])
    const lo = Math.min(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2])
    if (hi - lo < hi * 0.3) plain++
  }
  if (paper < 90 || flat < level.length * 0.6 || lit < level.length * 0.6 || plain < level.length * 0.6) return null

  // A dark patch smaller than the reach takes the brightness around it (so a dark heading stays dark on the page), while
  // a shadow that falls off slowly over the page is kept as it is, and so evened out.
  for (let ch = 0; ch < 3; ch++) {
    let plane: Float32Array = Float32Array.from({ length: cols * rows }, (_, k) => rgb[k * 3 + ch])
    for (const pick of [Math.max, Math.min]) plane = spread(spread(plane, cols, rows, 1, pick), cols, rows, cols, pick)
    plane = blur(blur(plane, cols, rows, 1), cols, rows, cols)
    for (let k = 0; k < plane.length; k++) rgb[k * 3 + ch] = Math.max(plane[k], paper * 0.35)
  }
  return { cols, rows, cell, rgb, level: paper }
}

function spread(plane: Float32Array, cols: number, rows: number, stride: number, pick: (...n: number[]) => number) {
  const out = new Float32Array(plane.length)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [at, max] = stride === 1 ? [c, cols] : [r, rows]
      let v = plane[r * cols + c]
      for (let d = -REACH; d <= REACH; d++) if (at + d >= 0 && at + d < max) v = pick(v, plane[r * cols + c + d * stride])
      out[r * cols + c] = v
    }
  return out
}
function blur(plane: Float32Array, cols: number, rows: number, stride: number) {
  const out = new Float32Array(plane.length)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [at, max] = stride === 1 ? [c, cols] : [r, rows]
      let sum = 0
      let n = 0
      for (let d = -1; d <= 1; d++) if (at + d >= 0 && at + d < max) (sum += plane[r * cols + c + d * stride]), n++
      out[r * cols + c] = sum / n
    }
  return out
}

/** The paper's colour at every pixel along one row, blended between cells so no cell edge ever shows. */
function paperRow(paper: Paper, y: number, width: number, out: Float32Array) {
  const { cols, rows, cell, rgb } = paper
  const fy = Math.min(rows - 1, Math.max(0, y / cell - 0.5))
  const r0 = Math.floor(fy)
  const r1 = Math.min(rows - 1, r0 + 1)
  const ty = fy - r0
  for (let x = 0; x < width; x++) {
    const fx = Math.min(cols - 1, Math.max(0, x / cell - 0.5))
    const c0 = Math.floor(fx)
    const c1 = Math.min(cols - 1, c0 + 1)
    const tx = fx - c0
    for (let ch = 0; ch < 3; ch++) {
      const top = rgb[(r0 * cols + c0) * 3 + ch] * (1 - tx) + rgb[(r0 * cols + c1) * 3 + ch] * tx
      const low = rgb[(r1 * cols + c0) * 3 + ch] * (1 - tx) + rgb[(r1 * cols + c1) * 3 + ch] * tx
      out[x * 3 + ch] = top * (1 - ty) + low * ty
    }
  }
}

/** A small map of the page: how dark each spot is against its own paper, 0 (black) to 1 (paper). */
function shrink(p: Pixels, paper: Paper, longest: number) {
  const f = Math.max(1, Math.max(p.width, p.height) / longest)
  const w = Math.max(1, Math.floor(p.width / f))
  const h = Math.max(1, Math.floor(p.height / f))
  const ink = new Float32Array(w * h)
  const raw = new Float32Array(w * h)
  const row = new Float32Array(p.width * 3)
  const reach = Math.max(1, Math.floor(f))
  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y * f)
    paperRow(paper, sy, p.width, row)
    for (let x = 0; x < w; x++) {
      const sx = Math.floor(x * f)
      let sum = 0
      let n = 0
      for (let dy = 0; dy < reach && sy + dy < p.height; dy++) for (let dx = 0; dx < reach && sx + dx < p.width; dx++) (sum += light(p.data, ((sy + dy) * p.width + sx + dx) * 4)), n++
      raw[y * w + x] = sum / n / paper.level
      ink[y * w + x] = Math.min(1, sum / n / Math.max(1, light(row, sx * 3)))
    }
  }
  return { w, h, f, ink, raw }
}

/** How much neighbouring spots of plain paper differ from each other, 0 to 255: next to nothing on a good scan. */
export function speckle(p: Pixels): number {
  const { data, width, height } = p
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 60_000)))
  const seen: number[] = []
  for (let y = 1; y < height - 1; y += step)
    for (let x = 1; x < width - 1; x += step) {
      const i = (y * width + x) * 4
      seen.push(Math.abs(light(data, i) - (light(data, i - 4) + light(data, i + 4) + light(data, i - width * 4) + light(data, i + width * 4)) / 4))
    }
  // Most of a page is paper, so the middle value is the paper's, whatever is written on it.
  return seen.length ? seen.sort((a, b) => a - b)[Math.floor(seen.length / 2)] : 0
}

/** Averages each spot with its neighbours, in place, the nearer ones counting more: speckle evens out, strokes stay. */
export function soften(p: Pixels) {
  const { data, width, height } = p
  if (width < 3 || height < 3) return
  let above = new Uint8ClampedArray(width * 4)
  let here = data.slice(0, width * 4)
  above.set(here)
  for (let y = 0; y < height; y++) {
    const below = y + 1 < height ? data.slice((y + 1) * width * 4, (y + 2) * width * 4) : here
    for (let x = 0; x < width; x++) {
      const l = Math.max(0, x - 1) * 4
      const c = x * 4
      const r = Math.min(width - 1, x + 1) * 4
      for (let ch = 0; ch < 3; ch++)
        data[y * width * 4 + c + ch] =
          (above[l + ch] + above[r + ch] + below[l + ch] + below[r + ch] + 2 * (above[c + ch] + below[c + ch] + here[l + ch] + here[r + ch]) + 4 * here[c + ch]) / 16
    }
    above = here
    here = below
  }
}

/** Speckle above this is plain to see, and spoils reading the text; softening a page with less would only blur it. */
const SPECKLED = 9

/** The deepest strip that counts as a scanner's dark edge, as a share of the page. Deeper is part of the page's design. */
const EDGE = 0.06

/** Marks the dark strips along the page's edges: 1 where a spot of the small map belongs to one. */
export function findEdges(raw: Float32Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h)
  const dark = (x: number, y: number) => raw[y * w + x] < 0.5
  const sides: { along: number; deep: number; at: (i: number, d: number) => [number, number] }[] = [
    { along: w, deep: h, at: (i, d) => [i, d] },
    { along: w, deep: h, at: (i, d) => [i, h - 1 - d] },
    { along: h, deep: w, at: (i, d) => [d, i] },
    { along: h, deep: w, at: (i, d) => [w - 1 - d, i] },
  ]
  for (const s of sides) {
    const most = Math.ceil(s.deep * EDGE)
    // Each unbroken run of darkness along the edge is judged on its own.
    for (let i = 0; i < s.along; i++) {
      if (!dark(...s.at(i, 0))) continue
      let end = i
      while (end < s.along && dark(...s.at(end, 0))) end++
      const depths: number[] = []
      let broken = 0
      for (let k = i; k < end; k++) {
        let d = 0
        while (d <= most * 2 && d < s.deep && dark(...s.at(k, d))) d++
        depths.push(d)
        // Dark again just past a light gap: light lettering on a dark band, which is content.
        let gap = d
        while (gap < d + most && gap < s.deep && !dark(...s.at(k, gap))) gap++
        if (gap > d && gap < Math.min(s.deep, most) && gap - d < most / 2) broken++
      }
      const run = end - i
      const mean = depths.reduce((a, b) => a + b, 0) / run
      // Long enough to be a scanner's edge and not a letter or line that touches it, thin, and with nothing written in it.
      if (run >= s.along * 0.08 && mean <= most && broken < run * 0.03) for (let k = i; k < end; k++) for (let d = 0; d < Math.min(depths[k - i], most * 2); d++) {
        const [x, y] = s.at(k, d)
        out[y * w + x] = 1
      }
      i = end
    }
  }
  return out
}

const MAX_TILT = 8
/** Looked at further than that, so a page tilted beyond it is recognised as such, and not mistaken for a lesser tilt. */
const LOOK = 20

/** The tilt that makes the lines of writing line up best, and how much to shrink so turning cuts nothing off. */
export function findTilt(ink: Float32Array, skip: Uint8Array, w: number, h: number): CleanPlan {
  const none = { angle: 0, scale: 1 }
  const xs: number[] = []
  const ys: number[] = []
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (ink[y * w + x] < 0.6 && !skip[y * w + x]) {
        xs.push(x - w / 2)
        ys.push(y - h / 2)
      }
  // Too little to judge by, or so much that it is a picture and not writing.
  if (xs.length < 300 || xs.length > w * h * 0.35) return none
  const thin = Math.max(1, Math.floor(xs.length / 40_000))
  const reach = Math.ceil(Math.hypot(w, h) / 2) + 2
  const bins = new Float32Array(reach * 2)
  /** How sharply rows of ink and gaps between them stand out when the page is turned by this much. */
  const score = (deg: number, sideways: boolean) => {
    bins.fill(0)
    const [s, c] = [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)]
    for (let i = 0; i < xs.length; i += thin) {
      const at = (sideways ? xs[i] * c - ys[i] * s : xs[i] * s + ys[i] * c) + reach
      const k = Math.floor(at)
      bins[k] += 1 - (at - k)
      bins[k + 1] += at - k
    }
    let sum = 0
    for (let i = 1; i < bins.length; i++) sum += (bins[i] - bins[i - 1]) ** 2
    return sum
  }
  /** The best tilt for lines running across, or up and down (a page scanned on its side). */
  const search = (sideways: boolean) => {
    const coarse: [number, number][] = []
    for (let a = -LOOK; a <= LOOK; a += 0.25) coarse.push([a, score(a, sideways)])
    const [angle, best] = coarse.reduce((x, y) => (y[1] > x[1] ? y : x))
    return { sideways, angle, best, usual: coarse.map((c) => c[1]).sort((a, b) => a - b)[Math.floor(coarse.length / 2)] }
  }
  const [across, up] = [search(false), search(true)]
  const { sideways, usual, ...found } = up.best / up.usual > across.best / across.usual ? up : across
  let { angle, best } = found
  for (let a = angle - 0.25; a <= angle + 0.25; a += 0.05) {
    const s = score(a, sideways)
    if (s > best) [angle, best] = [a, s]
  }
  // The lines must clearly agree, and on a tilt small enough to put right without shrinking the page much.
  if (best < usual * 1.6 || Math.abs(angle) < 0.15 || Math.abs(angle) > MAX_TILT || best < score(0, sideways) * 1.03) return none
  const [s, c] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)]
  let scale = 1
  for (let i = 0; i < xs.length; i++) {
    const x = Math.abs(xs[i] * c - ys[i] * s)
    const y = Math.abs(xs[i] * s + ys[i] * c)
    scale = Math.min(scale, (w / 2 - 1) / Math.max(1, x), (h / 2 - 1) / Math.max(1, y))
  }
  return { angle: Math.round(angle * 100) / 100, scale: Math.max(0.85, scale) }
}

/**
 * Evens the paper and clears the edges, in place, and says how to turn the page. Null when the picture doesn't look
 * like a page of paper, in which case it has not been touched.
 */
export function cleanPixels(p: Pixels, o: CleanOptions): CleanPlan | null {
  let paper = findPaper(p)
  if (!paper) return null
  if (o.whiten && speckle(p) > SPECKLED) {
    for (let i = 0; i < 3 && speckle(p) > SPECKLED; i++) soften(p)
    paper = findPaper(p) ?? paper
  }
  const { w, h, f, ink, raw } = shrink(p, paper, 900)
  const edges = findEdges(raw, w, h)
  const plan = o.straighten ? findTilt(ink, edges, w, h) : { angle: 0, scale: 1 }

  const { data, width, height } = p
  const row = new Float32Array(width * 3)
  for (let y = 0; y < height; y++) {
    paperRow(paper, y, width, row)
    const sy = Math.min(h - 1, Math.floor(y / f))
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (o.edges) {
        // The strip and the soft fringe one spot around it.
        const sx = Math.min(w - 1, Math.floor(x / f))
        const k = sy * w + sx
        if (edges[k] || (sx > 0 && edges[k - 1]) || (sx < w - 1 && edges[k + 1]) || (sy > 0 && edges[k - w]) || (sy < h - 1 && edges[k + w])) {
          for (let ch = 0; ch < 3; ch++) data[i + ch] = o.whiten ? 255 : row[x * 3 + ch]
          continue
        }
      }
      if (o.whiten)
        // Against its own paper, with the last few percent of grain and stain counted as white.
        for (let ch = 0; ch < 3; ch++) data[i + ch] = ((data[i + ch] / row[x * 3 + ch] - 0.06) / 0.85) * 255
      if (o.look === 'grey') data[i] = data[i + 1] = data[i + 2] = ((light(data, i) / 255 - 0.08) / 0.86) * 255
    }
  }
  return plan
}
