// What a page is made of, for turning it into a Word or Excel file: its lines and shaded boxes (which is what a table is,
// in a PDF: a PDF has no tables, only lines that happen to surround words), its pictures and where they are, and the
// colour of its words. Read from the list of drawing steps pdf.js makes. No browser needed, so it can be tested alone.
type Matrix = [number, number, number, number, number, number]
export interface Spot {
  x: number
  y: number
  color: string
  /** Written, but not shown: the words of a scan, laid over its picture. */
  hidden: boolean
}
/** A line, or a thin box used as one, running straight across or straight down. From the page's top left, in points. */
export interface Rule {
  x1: number
  y1: number
  x2: number
  y2: number
  color?: string
  thick?: number
}
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface Walked {
  spots: Spot[]
  rules: Rule[]
  fills: (Box & { color: string })[]
  /** `at` is the step that draws it. `upright` is false when it is turned or slanted. */
  /** Where something is drawn that is neither a line nor a box: curves, slanted lines, colours that run into each other. */
  shapes: Box[]
  pictures: (Box & { at: number; upright: boolean; flipX: boolean; flipY: boolean })[]
}
export interface Steps {
  fnArray: ArrayLike<number>
  argsArray: ArrayLike<unknown>
}

const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]]
const at = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
/** Thinner than this, a filled box is a line. */
const THIN = 3.2
/** A line may lean this much, in points, and still count as straight. */
const LEAN = 0.6
const MOST_RULES = 20_000

interface State {
  m: Matrix
  fill: string
  stroke: string
  mode: number
  lineWidth: number
  size: number
  hscale: number
  charSpace: number
  wordSpace: number
  leading: number
  rise: number
  fontScale: number
  /** What is drawn shows only inside this: left, top, right, bottom. */
  clip: [number, number, number, number]
  alpha: number
}

/**
 * `view` turns the PDF's own measure into points from the top left of the page as it is seen. `fontScale` gives the size
 * of a font's own unit (0.001 for nearly all).
 */
export function walkPage(steps: Steps, OPS: Record<string, number>, view: readonly number[], fontScale: (font: string) => number = () => 0.001): Walked {
  const out: Walked = { spots: [], rules: [], fills: [], shapes: [], pictures: [] }
  let s: State = { m: view.slice(0, 6) as Matrix, fill: '#000000', stroke: '#000000', mode: 0, lineWidth: 1, size: 0, hscale: 1, charSpace: 0, wordSpace: 0, leading: 0, rise: 0, fontScale: 0.001, clip: [-Infinity, -Infinity, Infinity, Infinity], alpha: 1 }
  const saved: State[] = []
  let text: Matrix = [1, 0, 0, 1, 0, 0]
  let line: Matrix = text
  const save = () => void saved.push({ ...s })
  const restore = () => void (s = saved.pop() ?? s)
  const color = (args: unknown[]) => (typeof args[0] === 'string' ? args[0] : args.length >= 3 ? `#${args.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0')).join('')}` : '#000000')
  const move = (x: number, y: number) => {
    line = times([1, 0, 0, 1, x, y], line)
    text = line
  }

  /** A colour that lets the paper through, as it looks on white paper. */
  const onPaper = (c: string) => (s.alpha > 0.98 || !/^#[0-9a-f]{6}$/i.test(c) ? c : `#${[1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * s.alpha + 255 * (1 - s.alpha)).toString(16).padStart(2, '0')).join('')}`)
  const rule = (ax: number, ay: number, bx: number, by: number, thick: number, colour: string) => {
    const [l, t, r, b] = s.clip
    if (out.rules.length >= MOST_RULES || s.alpha < 0.02 || Math.max(ax, bx) < l || Math.min(ax, bx) > r || Math.max(ay, by) < t || Math.min(ay, by) > b) return
    const [x1, y1, x2, y2] = [Math.max(l, Math.min(r, ax)), Math.max(t, Math.min(b, ay)), Math.max(l, Math.min(r, bx)), Math.max(t, Math.min(b, by))]
    const color = onPaper(colour || '#808080')
    if (Math.abs(y1 - y2) <= LEAN && Math.abs(x1 - x2) > 3) out.rules.push({ x1: Math.min(x1, x2), x2: Math.max(x1, x2), y1: (y1 + y2) / 2, y2: (y1 + y2) / 2, thick, color })
    else if (Math.abs(x1 - x2) <= LEAN && Math.abs(y1 - y2) > 3) out.rules.push({ y1: Math.min(y1, y2), y2: Math.max(y1, y2), x1: (x1 + x2) / 2, x2: (x1 + x2) / 2, thick, color })
  }
  /** A path as lists of corners, one for each piece of it. */
  const pieces = (data: ArrayLike<number>) => {
    const list: { corners: [number, number][]; closed: boolean; curved: boolean }[] = []
    for (let i = 0; i < data.length; ) {
      const op = data[i++]
      const last = list[list.length - 1]
      if (op === 0) list.push({ corners: [at(s.m, data[i++], data[i++])], closed: false, curved: false })
      else if (op === 1) last?.corners.push(at(s.m, data[i], data[i + 1])), (i += 2)
      else if (op === 2 || op === 3) {
        const n = op === 2 ? 6 : 4
        if (last) (last.curved = true), last.corners.push(at(s.m, data[i + n - 2], data[i + n - 1]))
        i += n
      }
      else if (op === 4) last && (last.closed = true)
      else return list // not a step known here: stop rather than guess
    }
    return list
  }
  let clipping = false
  const path = (args: unknown[]) => {
    const data = (args[1] as ArrayLike<number>[] | null)?.[0]
    if (data) draw(args[0] as number, data)
    if (!clipping) return
    clipping = false
    keepTo(data ? pieces(data).flatMap((p) => p.corners) : [])
  }
  /** From here on nothing shows outside these corners, nor where nothing showed before. */
  const keepTo = (corners: readonly [number, number][]) => {
    const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])]
    s.clip = corners.length ? [Math.max(s.clip[0], Math.min(...xs)), Math.max(s.clip[1], Math.min(...ys)), Math.min(s.clip[2], Math.max(...xs)), Math.min(s.clip[3], Math.max(...ys))] : [0, 0, 0, 0]
  }
  const draw = (paint: number, data: ArrayLike<number>) => {
    const fills = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint)
    const strokes = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint)
    if (!fills && !strokes) return
    for (const p of pieces(data)) {
      const [xs, ys] = [p.corners.map((c) => c[0]), p.corners.map((c) => c[1])]
      const [l, t, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      // The part of it that shows.
      const [x, y] = [Math.max(l, s.clip[0]), Math.max(t, s.clip[1])]
      const [w, h] = [Math.min(r, s.clip[2]) - x, Math.min(b, s.clip[3]) - y]
      if (w < 0 || h < 0 || s.alpha < 0.02) continue
      const shape = () => out.shapes.length < MOST_RULES && out.shapes.push({ x, y, w, h })
      if (p.curved) {
        shape()
        continue
      }
      // Four corners, each on two sides of the box around them: a box, whichever way it was drawn.
      const box = p.corners.length >= 4 && p.corners.length <= 5 && p.corners.every(([x, y]) => Math.min(x - l, r - x) < LEAN && Math.min(y - t, b - y) < LEAN)
      // One no thicker than a line is a line, whatever its ends look like: web pages cut the corners of borders at a slant.
      const line = (b - t <= THIN && r - l > 3) || (r - l <= THIN && b - t > 3)
      if (fills && (box || line)) {
        if (b - t <= THIN && r - l > 3) rule(l, (t + b) / 2, r, (t + b) / 2, b - t, s.fill)
        else if (r - l <= THIN && b - t > 3) rule((l + r) / 2, t, (l + r) / 2, b, r - l, s.fill)
        // A pattern or a run of colours is no single colour: a drawing.
        else if (!s.fill) shape()
        else if (out.fills.length < MOST_RULES) out.fills.push({ x, y, w, h, color: onPaper(s.fill) })
      }
      if (fills && !box && !line) shape()
      else if (strokes && !box && p.corners.some(([x, y], i) => i && Math.abs(x - p.corners[i - 1][0]) > LEAN && Math.abs(y - p.corners[i - 1][1]) > LEAN)) shape()
      if (strokes) {
        const c = p.closed || (box && p.corners.length === 5) ? [...p.corners, p.corners[0]] : p.corners
        for (let i = 1; i < c.length; i++) rule(c[i - 1][0], c[i - 1][1], c[i][0], c[i][1], s.lineWidth * Math.hypot(s.m[0], s.m[1]), s.stroke)
      }
    }
  }
  const picture = (i: number, m = s.m) => {
    const c = [at(m, 0, 0), at(m, 1, 0), at(m, 0, 1), at(m, 1, 1)]
    const [xs, ys] = [c.map((p) => p[0]), c.map((p) => p[1])]
    // Only the part that shows: photos are often cropped by hiding what lies outside a frame.
    const [x, y] = [Math.max(s.clip[0], Math.min(...xs)), Math.max(s.clip[1], Math.min(...ys))]
    const [w, h] = [Math.min(s.clip[2], Math.max(...xs)) - x, Math.min(s.clip[3], Math.max(...ys)) - y]
    if (w <= 0 || h <= 0 || s.alpha < 0.02) return
    // Pictures in a PDF stand on their bottom left corner, and the view turns the page's measure upside down.
    out.pictures.push({ x, y, w, h, at: i, upright: Math.abs(m[1]) < 0.01 * Math.abs(m[0]) && Math.abs(m[2]) < 0.01 * Math.abs(m[3]), flipX: m[0] < 0, flipY: m[3] > 0 })
  }
  const show = (glyphs: unknown) => {
    if (!Array.isArray(glyphs)) return
    let marked = false
    for (const g of glyphs as (number | { width?: number; isSpace?: boolean; unicode?: string })[]) {
      if (typeof g === 'number') {
        text = times([1, 0, 0, 1, (-g / 1000) * s.size * s.hscale, 0], text)
        continue
      }
      if (!g) continue
      // One mark for each word is enough to know its colour by.
      if (!marked && g.unicode?.trim()) {
        const [x, y] = at(times(text, s.m), 0, s.rise)
        out.spots.push({ x, y, color: (s.mode === 1 ? s.stroke : s.fill) || '#000000', hidden: s.mode === 3 })
        marked = true
      }
      if (g.isSpace) marked = false
      text = times([1, 0, 0, 1, ((g.width ?? 0) * s.fontScale * s.size + s.charSpace + (g.isSpace ? s.wordSpace : 0)) * s.hscale, 0], text)
    }
  }

  const { fnArray, argsArray } = steps
  for (let i = 0; i < fnArray.length; i++) {
    const args = (argsArray[i] ?? []) as unknown[]
    const n = args as number[]
    switch (fnArray[i]) {
      case OPS.save: save(); break // prettier-ignore
      case OPS.restore: restore(); break // prettier-ignore
      case OPS.transform: s.m = times(n as unknown as Matrix, s.m); break // prettier-ignore
      case OPS.setLineWidth: s.lineWidth = n[0]; break // prettier-ignore
      case OPS.setFillRGBColor: s.fill = color(args); break // prettier-ignore
      case OPS.setFillColorN:
      case OPS.setFillTransparent: s.fill = ''; break // prettier-ignore
      case OPS.setGState:
        for (const [k, v] of (args[0] as [string, unknown][] | null) ?? []) if (k === 'ca') s.alpha = Number(v)
        break
      case OPS.clip:
      case OPS.eoClip: clipping = true; break // prettier-ignore
      case OPS.setStrokeRGBColor: s.stroke = color(args); break // prettier-ignore
      case OPS.paintFormXObjectBegin: {
        save()
        const m = args[0] as ArrayLike<number> | null
        if (m) s.m = times(Array.from(m) as Matrix, s.m)
        const b = args[1] as ArrayLike<number> | null
        if (b?.length === 4) keepTo([at(s.m, b[0], b[1]), at(s.m, b[2], b[1]), at(s.m, b[0], b[3]), at(s.m, b[2], b[3])])
        break
      }
      case OPS.paintFormXObjectEnd: restore(); break // prettier-ignore
      case OPS.beginGroup: save(); break // prettier-ignore
      case OPS.endGroup: restore(); break // prettier-ignore
      case OPS.beginAnnotation: {
        save()
        for (const m of [args[2], args[3]] as (ArrayLike<number> | null)[]) if (m) s.m = times(Array.from(m) as Matrix, s.m)
        break
      }
      case OPS.endAnnotation: restore(); break // prettier-ignore
      case OPS.beginText: text = line = [1, 0, 0, 1, 0, 0]; break // prettier-ignore
      case OPS.setFont:
        s.size = Number(args[1]) || 0
        s.fontScale = fontScale(String(args[0]))
        break
      case OPS.setCharSpacing: s.charSpace = n[0]; break // prettier-ignore
      case OPS.setWordSpacing: s.wordSpace = n[0]; break // prettier-ignore
      case OPS.setHScale: s.hscale = n[0] / 100; break // prettier-ignore
      case OPS.setLeading: s.leading = -n[0]; break // prettier-ignore
      case OPS.setTextRise: s.rise = n[0]; break // prettier-ignore
      case OPS.setTextRenderingMode: s.mode = n[0] === 7 ? 0 : n[0] & 3; break // prettier-ignore
      case OPS.moveText: move(n[0], n[1]); break // prettier-ignore
      case OPS.setLeadingMoveText: s.leading = n[1]; move(n[0], n[1]); break // prettier-ignore
      case OPS.setTextMatrix: text = line = Array.from((args[0] as ArrayLike<number>)?.length === 6 ? (args[0] as ArrayLike<number>) : n) as Matrix; break // prettier-ignore
      case OPS.nextLine: move(0, s.leading); break // prettier-ignore
      case OPS.showText: show(args[0]); break // prettier-ignore
      case OPS.showSpacedText: show(args[0]); break // prettier-ignore
      case OPS.nextLineShowText: move(0, s.leading); show(args[0]); break // prettier-ignore
      case OPS.nextLineSetSpacingShowText: s.wordSpace = n[0]; s.charSpace = n[1]; move(0, s.leading); show(args[2]); break // prettier-ignore
      case OPS.constructPath: path(args); break // prettier-ignore
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject: picture(i); break // prettier-ignore
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, places] = args as [string, number, number, ArrayLike<number>]
        for (let k = 0; k + 1 < (places?.length ?? 0) && k < 400; k += 2) picture(i, times([sx, 0, 0, sy, places[k], places[k + 1]], s.m))
        break
      }
    }
  }
  return out
}
