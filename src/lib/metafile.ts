// Drawings made for Windows, EMF and WMF: lists of instructions ("take this pen, draw this line") that no browser shows,
// though old presentations are full of them. They are played here on to a PDF drawing of their own, lines staying lines
// and words staying words. Instructions this doesn't know are passed over; a drawing nothing comes of is said to be missing.
import { gunzipSync } from 'fflate'
import type { PDFDocument, PDFRef } from '@cantoo/pdf-lib'
import { BLACK, WHITE, type Colour } from './officeColour'
import { arc, boxPath, drawnApart, ellipsePath, type Box, type Pen, type Pictured, type Seg, type Stroke } from './paint'
import { unsymbolled } from './symbols'
import { faceOf, type Type } from './textSet'

/** More dots than any one drawing's pictures need, and more shapes to cut it to than can be followed. */
const MOST_DOTS = 60_000_000
const MOST_CLIPS = 60
const MOST_BYTES = 64 * 1024 * 1024

type Matrix = [number, number, number, number, number, number]
type Spot = [number, number]
type PenLook = Omit<Stroke, 'colour'> & { colour: Colour; hair?: boolean }
interface FontLook {
  height: number
  turned: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  charset: number
  face: string
}
type Thing = { pen: PenLook | null } | { brush: Colour | null } | { font: FontLook } | { palette: Uint8Array } | object
interface State {
  winOrg: Spot
  winExt: Spot
  viewOrg: Spot
  viewExt: Spot
  mode: number
  world: Matrix
  pen: PenLook | null
  brush: Colour | null
  font: FontLook
  ink: Colour
  paper: Colour
  opaque: boolean
  align: number
  evenOdd: boolean
  rop: number
  at: Spot
  clips: { segs: Seg[]; evenOdd: boolean; box?: Box }[]
}
interface Dots {
  w: number
  h: number
  rgb: Uint8Array
  alpha?: Uint8Array
  /** Written from the bottom row up, which is how places in it are counted too. */
  up: boolean
}

export const isMetafile = (b: Uint8Array) => (u32(b, 0) === 0x9ac6cdd7 || (u32(b, 0) === 1 && u32(b, 40) === 0x464d4520) || ((u16(b, 0) === 1 || u16(b, 0) === 2) && u16(b, 2) === 9 && (u16(b, 4) === 0x300 || u16(b, 4) === 0x100)))
const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8)
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
const multiply = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]]
const PLAIN: Matrix = [1, 0, 0, 1, 0, 0]
const colourOf = (v: number): Colour => [(v & 255) / 255, ((v >> 8) & 255) / 255, ((v >> 16) & 255) / 255, 1]
const FONT: FontLook = { height: 0, turned: 0, bold: false, italic: false, underline: false, strike: false, charset: 0, face: 'Arial' }

/** Unpacks one (.emz and .wmz are packed) and draws it; null when nothing can be made of it. */
export async function drawMetafile(bytes: Uint8Array, doc: PDFDocument, type: Type, picture: (b: Uint8Array) => Promise<Pictured | null>): Promise<Pictured | null> {
  let b = bytes
  if (b[0] === 0x1f && b[1] === 0x8b) {
    const size = u32(b, b.length - 4)
    if (size > MOST_BYTES || size > b.length * 1100) return null
    b = gunzipSync(b, { out: new Uint8Array(size) })
  }
  if (!isMetafile(b)) return null
  const emf = u32(b, 0) === 1 && u32(b, 40) === 0x464d4520
  const size = emf ? emfSize(b) : wmfSize(b)
  if (!size) return null
  return drawnApart(doc, type, size.w, size.h, async (pen) => {
    const player = new Player(pen, doc, picture, size)
    await (emf ? playEmf(b, player) : playWmf(b, player, size.start))
    player.flush()
    player.close()
    // One that says nothing is blank; one that says it only in the newer way (EMF+) can't be shown.
    return player.drew || !player.other
  })
}

interface Size {
  /** How large it is, in points. */
  w: number
  h: number
  /** From dots on the screen it was made for to points here: how much larger, and what is at the corner. */
  scale: number
  corner: Spot
  window: [Spot, Spot]
  /** Dots to a millimetre. */
  dots: Spot
  start: number
}
function fitted(w: number, h: number): [number, number, number] | undefined {
  if (!(w > 0 && h > 0) || w / h > 5000 || h / w > 5000) return undefined
  // A size nothing sensible has: as large as a page instead.
  const k = Math.max(w, h) > 5000 || Math.max(w, h) < 4 ? 500 / Math.max(w, h) : 1
  return [w * k, h * k, k]
}
function emfSize(b: Uint8Array): Size | undefined {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 88) return undefined
  const [bounds, frame] = [8, 24].map((at) => [0, 4, 8, 12].map((i) => d.getInt32(at + i, true)))
  const [dw, dh, mw, mh] = [72, 76, 80, 84].map((at) => d.getInt32(at, true))
  const dots: Spot = [dw > 0 && mw > 0 ? dw / mw : 3.78, dh > 0 && mh > 0 ? dh / mh : 3.78]
  let [x1, y1, x2, y2] = [(frame[0] * dots[0]) / 100, (frame[1] * dots[1]) / 100, (frame[2] * dots[0]) / 100, (frame[3] * dots[1]) / 100]
  if (!(x2 > x1 && y2 > y1)) [x1, y1, x2, y2] = [bounds[0], bounds[1], bounds[2] + 1, bounds[3] + 1]
  const own = 72 / 25.4 / dots[0]
  const fit = fitted((x2 - x1) * own, (y2 - y1) * own)
  return fit && { w: fit[0], h: fit[1], scale: own * fit[2], corner: [x1, y1], window: [[0, 0], [1, 1]], dots, start: 0 }
}
function wmfSize(b: Uint8Array): Size | undefined {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let start = 0
  let window: [Spot, Spot] | undefined
  let inch = 1440
  if (u32(b, 0) === 0x9ac6cdd7) {
    if (b.length < 40) return undefined
    const [l, t, r, m] = [6, 8, 10, 12].map((i) => d.getInt16(i, true))
    window = [[l, t], [r - l, m - t]]
    inch = u16(b, 14) || 1440
    start = 22
  }
  // Without a header of its own, its size is that of the window it opens.
  if (!window || !window[1][0] || !window[1][1]) {
    let org: Spot = [0, 0]
    for (const r of wmfRecords(d, start)) {
      if (r.kind === 0x020b && r.end - r.at >= 4) org = [d.getInt16(r.at + 2, true), d.getInt16(r.at, true)]
      if (r.kind === 0x020c && r.end - r.at >= 4) {
        window = [org, [d.getInt16(r.at + 2, true), d.getInt16(r.at, true)]]
        break
      }
    }
  }
  if (!window) return undefined
  const fit = fitted((Math.abs(window[1][0]) / inch) * 72, (Math.abs(window[1][1]) / inch) * 72)
  return fit && { w: fit[0], h: fit[1], scale: 1, corner: [0, 0], window, dots: [72 / 25.4, 72 / 25.4], start }
}

// ---- Playing ----

/** Keeps what is in hand (pen, brush, font, scale) and draws with it. */
class Player {
  s: State
  drew = false
  other = false
  things: (Thing | undefined)[] = []
  private saved: State[] = []
  private path: Seg[] | null = null
  private made: Seg[] = []
  /** Lines drawn one after another with the same pen, joined up when something else happens. */
  private pending: Seg[] = []
  private clipped: State['clips'] | null = null
  private dots = 0
  clockwise = false
  /** Colours in hand, for pictures that only number theirs. */
  palette: Uint8Array | undefined
  constructor(
    private pen: Pen,
    private doc: PDFDocument,
    private picture: (b: Uint8Array) => Promise<Pictured | null>,
    private size: Size,
  ) {
    const emf = size.start === 0 && size.window[1][0] === 1
    this.s = { winOrg: size.window[0], winExt: size.window[1], viewOrg: [0, 0], viewExt: emf ? [1, 1] : [size.w, size.h], mode: emf ? 1 : 8, world: PLAIN, pen: { colour: BLACK, width: 0 }, brush: WHITE, font: FONT, ink: BLACK, paper: WHITE, opaque: true, align: 0, evenOdd: true, rop: 13, at: [0, 0], clips: [] }
  }

  save() {
    if (this.saved.length < 1000) this.saved.push({ ...this.s })
  }
  restore(n: number) {
    const to = n < 0 ? this.saved.length + n : n - 1
    if (to < 0 || to >= this.saved.length) return
    this.s = this.saved[to]
    this.saved.length = to
  }

  // ---- Where things are ----

  /** From the drawing's own measure to dots. */
  private scales(): Spot {
    const { mode, winExt, viewExt } = this.s
    const mm = this.size.dots
    if (mode === 1) return [1, 1]
    const unit = [0, 0, 0.1, 0.01, 0.254, 0.0254, 25.4 / 1440][mode]
    if (unit) return [unit * mm[0], -unit * mm[1]]
    let [x, y] = [viewExt[0] / (winExt[0] || 1), viewExt[1] / (winExt[1] || 1)]
    if (mode === 7) {
      const k = Math.min(Math.abs(x), Math.abs(y))
      ;[x, y] = [Math.sign(x) * k, Math.sign(y) * k]
    }
    return [x, y]
  }
  matrix(): Matrix {
    const [x, y] = this.scales()
    const { winOrg, viewOrg, world } = this.s
    const [k, [cx, cy]] = [this.size.scale, this.size.corner]
    return multiply(world, [x * k, 0, 0, y * k, (viewOrg[0] - winOrg[0] * x - cx) * k, (viewOrg[1] - winOrg[1] * y - cy) * k])
  }
  to([x, y]: Spot): Spot {
    const m = this.matrix()
    return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]
  }
  /** How much larger things get, on the whole. */
  private grown() {
    const m = this.matrix()
    return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
  }
  corners(l: number, t: number, r: number, b: number): Seg[] {
    const p = [[l, t], [r, t], [r, b], [l, b]].map((q) => this.to(q as Spot))
    return [['M', ...p[0]], ['L', ...p[1]], ['L', ...p[2]], ['L', ...p[3]], ['Z']]
  }

  // ---- Lines and areas ----

  /** Draws with the pen, the brush, or both; or adds to the path being made. */
  shape(segs: Seg[], fill: boolean, line: boolean, evenOdd = this.s.evenOdd) {
    if (this.path) return void this.path.push(...segs)
    this.paint(segs, fill ? this.s.brush : null, line ? this.s.pen : null, evenOdd)
  }
  private paint(segs: Seg[], fill: Colour | null, line: PenLook | null, evenOdd: boolean) {
    if (this.s.rop === 11 || !segs.length || (!fill && !line)) return
    this.under(() => {
      const work = () => {
        if (fill) this.pen.fill(segs, fill, { x: 0, y: 0, w: this.size.w, h: this.size.h }, evenOdd)
        if (line) this.pen.stroke(segs, this.stroke(line))
      }
      if (this.s.rop === 9) this.pen.mix('Multiply', work)
      else if (this.s.rop === 15) this.pen.mix('Screen', work)
      else work()
    })
  }
  private stroke(p: PenLook): Stroke {
    const width = Math.max(p.hair ? this.size.scale : p.width * this.grown(), 0.3)
    return { colour: p.colour, width, round: p.round, ...(p.dash ? { dash: p.dash.map((d) => d * width) } : {}) }
  }
  lineTo(p: Spot) {
    const q = this.to(p)
    const list = this.path ?? this.pending
    if (!list.length || this.moved) list.push(['M', ...this.to(this.s.at)])
    this.moved = false
    list.push(['L', ...q])
    this.s.at = p
  }
  private moved = false
  moveTo(p: Spot) {
    this.s.at = p
    this.moved = true
  }
  flush() {
    if (!this.pending.length) return
    const segs = this.pending
    this.pending = []
    this.moved = true
    this.paint(segs, null, this.s.pen, false)
  }

  poly(points: Spot[], closed: boolean) {
    if (points.length < 2) return
    const p = points.map((q) => this.to(q))
    this.shape([['M', ...p[0]], ...p.slice(1).map((q): Seg => ['L', ...q]), ...(closed ? ([['Z']] as Seg[]) : [])], closed, true)
  }
  polys(list: Spot[][], closed: boolean) {
    const segs = list.filter((p) => p.length > 1).flatMap((points): Seg[] => [['M', ...this.to(points[0])], ...points.slice(1).map((q): Seg => ['L', ...this.to(q)]), ...(closed ? ([['Z']] as Seg[]) : [])])
    this.shape(segs, closed, true)
  }
  curve(points: Spot[], on: boolean) {
    const p = points.map((q) => this.to(q))
    const segs: Seg[] = []
    if (on && !(this.path?.length && !this.moved)) segs.push(['M', ...this.to(this.s.at)])
    else if (!on && p.length) segs.push(['M', ...p[0]])
    for (let i = on ? 0 : 1; i + 2 < p.length; i += 3) segs.push(['C', ...p[i], ...p[i + 1], ...p[i + 2]])
    this.shape(segs, false, true)
    if (on && points.length) (this.s.at = points[points.length - 1]), (this.moved = !this.path)
  }
  polyTo(points: Spot[]) {
    this.flush()
    for (const p of points) this.lineTo(p)
    if (!this.path) this.flush()
  }

  /** The box of an ellipse as it lies on the page; and one turned, as curves put through the turn. */
  round(l: number, t: number, r: number, b: number, how: 'whole' | 'arc' | 'pie' | 'chord', from?: Spot, to?: Spot, join = false) {
    const box: Box = { x: Math.min(l, r), y: Math.min(t, b), w: Math.abs(r - l), h: Math.abs(b - t) }
    if (!box.w || !box.h) return
    const [cx, cy, rx, ry] = [box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2]
    let segs: Seg[]
    if (how === 'whole' || !from || !to) segs = ellipsePath(box)
    else {
      const angle = ([x, y]: Spot) => (Math.atan2((y - cy) / ry, (x - cx) / rx) * 180) / Math.PI
      const m = this.matrix()
      // "Against the clock" is as seen, so it turns round when the drawing is mirrored.
      const forward = this.clockwise !== m[0] * m[3] - m[1] * m[2] < 0
      const [a, z] = [angle(from), angle(to)]
      let sweep = (((forward ? z - a : a - z) % 360) + 360) % 360 || 360
      if (!forward) sweep = -sweep
      segs = [...(how === 'pie' ? ([['M', cx, cy]] as Seg[]) : []), ...arc(cx, cy, rx, ry, a, sweep, how === 'pie' || join), ...(how === 'arc' ? [] : ([['Z']] as Seg[]))]
    }
    this.shape(this.through(segs), how !== 'arc', true)
  }
  roundRect(l: number, t: number, r: number, b: number, w: number) {
    this.shape(this.through(boxPath({ x: Math.min(l, r), y: Math.min(t, b), w: Math.abs(r - l), h: Math.abs(b - t) }, Math.abs(w) / 2)), true, true)
  }
  private through(segs: Seg[]): Seg[] {
    return segs.map((s) => {
      if (s[0] === 'Z') return s
      const out: number[] = []
      for (let i = 1; i < s.length; i += 2) out.push(...this.to([s[i] as number, s[i + 1] as number]))
      return [s[0], ...out] as unknown as Seg
    })
  }

  // ---- Paths and what shows ----

  begin() {
    this.path = []
    this.moved = true
  }
  end(keep = true) {
    this.made = keep ? (this.path ?? []) : []
    this.path = null
  }
  closeFigure() {
    if (this.path?.length) this.path.push(['Z'])
    this.moved = true
  }
  paintPath(fill: boolean, line: boolean) {
    this.paint(this.made, fill ? this.s.brush : null, line ? this.s.pen : null, this.s.evenOdd)
    this.made = []
  }
  clipToPath(mode: number) {
    if (this.made.length) this.cut({ segs: this.made, evenOdd: this.s.evenOdd }, mode)
    this.made = []
  }
  /** Shows only what is in `c` from now on: on its own (5), or within what already shows (1). */
  cut(c: State['clips'][number] | null, mode = 1) {
    if (!c) return void (this.s.clips = [])
    if (mode !== 1) return void (mode === 5 && (this.s.clips = [c]))
    const last = this.s.clips.at(-1)
    if (last?.box && c.box) {
      const [x, y] = [Math.max(last.box.x, c.box.x), Math.max(last.box.y, c.box.y)]
      const box = { x, y, w: Math.max(0, Math.min(last.box.x + last.box.w, c.box.x + c.box.w) - x), h: Math.max(0, Math.min(last.box.y + last.box.h, c.box.y + c.box.h) - y) }
      this.s.clips = [...this.s.clips.slice(0, -1), { segs: boxPath(box), evenOdd: false, box }]
    } else this.s.clips = [...this.s.clips.slice(-MOST_CLIPS), c]
  }
  cutRect(l: number, t: number, r: number, b: number, out: boolean) {
    const [p, q] = [this.to([l, t]), this.to([r, b])]
    const box = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) }
    const { w, h } = this.size
    this.cut(out ? { segs: [...boxPath({ x: -w, y: -h, w: 3 * w, h: 3 * h }), ...boxPath(box)], evenOdd: true } : { segs: boxPath(box), evenOdd: false, box })
  }
  /** A region: boxes, counted in dots. */
  region(boxes: [number, number, number, number][]): State['clips'][number] {
    const [k, [cx, cy]] = [this.size.scale, this.size.corner]
    const all = boxes.map(([l, t, r, b]): Box => ({ x: (l - cx) * k, y: (t - cy) * k, w: (r - l) * k, h: (b - t) * k }))
    return { segs: all.flatMap((b) => boxPath(b)), evenOdd: false, ...(all.length === 1 ? { box: all[0] } : {}) }
  }
  fillRegion(boxes: [number, number, number, number][], brush: Colour | null) {
    this.paint(this.region(boxes).segs, brush, null, false)
  }
  /** Draws within what shows now. */
  private under(work: () => void) {
    this.drew = true
    if (this.clipped !== this.s.clips) {
      this.close()
      if (this.s.clips.length) {
        this.pen.save()
        for (const c of this.s.clips) this.pen.clip(c.segs, c.evenOdd)
        this.clipped = this.s.clips
      }
    }
    work()
  }
  close() {
    if (this.clipped) this.pen.restore()
    this.clipped = null
  }

  // ---- Words ----

  async text(raw: string, x: number, y: number, steps: number[] | null, options: number, rect?: [number, number, number, number]) {
    const { font, align, ink, paper } = this.s
    if (options & 2 && rect) this.paint(this.corners(...rect), paper, null, false)
    // eslint-disable-next-line no-control-regex
    const said = unsymbolled(raw, font.face).replace(/[\u0000-\u001f]/g, ' ')
    if (!said.trim() || this.path) return
    const m = this.matrix()
    const { world } = this.s
    const [sx, sy] = [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])]
    const f = faceOf(font.face)
    const size = (font.height < 0 ? -font.height : font.height > 0 ? font.height / (f.above + f.below) : 12 / 0.75 / (sy || 1)) * sy
    if (!(size > 0.05) || size > 20_000) return
    const style = { font: font.face, size, bold: font.bold, italic: font.italic, colour: ink }
    const type = this.pen.type
    const letters = [...said]
    const whole = steps && steps.length >= letters.length && steps.some(Boolean) ? steps.slice(0, letters.length).reduce((a, b) => a + b, 0) * sx : undefined
    const stretch = sy ? sx / sy : 1
    const width = whole ?? type.width(said, style) * stretch
    if (align & 1) (x = this.s.at[0]), (y = this.s.at[1])
    const [px, py] = this.to([x, y])
    const from = (align & 6) === 6 ? -width / 2 : align & 2 ? -width : 0
    const down = (align & 24) === 24 ? 0 : align & 8 ? -f.below * size : f.above * size
    const turned = (Math.atan2(world[1], world[0]) * 180) / Math.PI - font.turned / 10
    this.under(() => {})
    await this.pen.withinAsync(async () => {
      if (options & 4 && rect) this.pen.clip(this.corners(...rect))
      this.pen.move(px, py)
      if (Math.abs(turned) > 0.01) this.pen.turn(turned, 0, 0)
      if (this.s.opaque && !(options & 2)) this.pen.rect({ x: from, y: down - f.above * size, w: width, h: (f.above + f.below) * size }, paper)
      // Word by word, each exactly as wide as it was.
      let at = from
      for (const m of said.matchAll(/\s+|[^\s]+/gu)) {
        const word = m[0]
        const [first, n] = [[...said.slice(0, m.index)].length, [...word].length]
        const own = type.width(word, style)
        const wide = whole === undefined ? own * stretch : steps!.slice(first, first + n).reduce((a, b) => a + b, 0) * sx
        if (word.trim() && own > 0 && wide > 0)
          await this.pen.withinAsync(async () => {
            // A last letter's step may be wider than the letter: words are only squeezed, or spread a little.
            this.pen.matrix(Math.min(wide / own, stretch * 1.6), 0, 0, 1, at, down)
            await this.pen.text(word, { ...style, underline: font.underline, strike: font.strike }, 0, 0)
          })
        at += wide
      }
    })
    if (align & 1) this.s.at = [x + width / (sx || 1), y]
  }

  // ---- Pictures ----

  /** Puts dots, or part of them, in a box; `rop` says how they mix with what is there. */
  async dotsIn(read: () => Dots | Uint8Array | null, rop: number, [x, y, w, h]: [number, number, number, number], part?: [number, number, number, number], alpha = 1) {
    if (rop === 0x00aa0029 || !w || !h) return
    if (rop === 0x00f00021 || rop === 0x42 || rop === 0x00ff0062) return this.paint(this.corners(x, y, x + w, y + h), rop === 0x42 ? BLACK : rop === 0x00ff0062 ? WHITE : this.s.brush, null, false)
    const got = read()
    if (!got) return
    let image: Pictured | null
    let [dw, dh, up] = [0, 0, false]
    if (got instanceof Uint8Array) {
      image = await this.picture(got)
      if (image) [dw, dh] = [image.width, image.height]
    } else {
      this.dots += got.w * got.h
      if (this.dots > MOST_DOTS) throw new Error('This drawing holds more than can be drawn.')
      if (rop === 0x00330008) for (let i = 0; i < got.rgb.length; i++) got.rgb[i] ^= 255
      // Only the part asked for is kept, so that nothing of the rest shows at its edges.
      const [px, py, pw, ph] = part ?? [0, 0, 0, 0]
      const own = part && pw > 0 && ph > 0 && px >= 0 && py >= 0 && px + pw <= got.w && py + ph <= got.h ? cutOut(got, px, got.up ? got.h - py - ph : py, pw, ph) : got
      if (own !== got) part = undefined
      ;[dw, dh, up] = [own.w, own.h, own.up]
      image = { ref: dotsImage(this.doc, own), width: dw, height: dh }
    }
    if (!image) return
    const [px, py, pw, ph] = part && part[2] > 0 && part[3] > 0 ? part : [0, 0, dw, dh]
    const top = up ? dh - py - ph : py
    const share = (v: number, of: number) => Math.min(0.999, Math.max(0, v / of))
    const crop = { l: share(px, dw), t: share(top, dh), r: share(dw - px - pw, dw), b: share(dh - top - ph, dh) }
    const [o, across, below] = [this.to([x, y]), this.to([x + w, y]), this.to([x, y + h])]
    const mode = rop === 0x008800c6 ? 'Multiply' : rop === 0x00ee0086 || rop === 0x00660046 ? 'Screen' : undefined
    this.under(() => {
      const work = () =>
        this.pen.within(() => {
          this.pen.matrix(across[0] - o[0], across[1] - o[1], below[0] - o[0], below[1] - o[1], o[0], o[1])
          this.pen.picture({ image, crop, alpha }, { x: 0, y: 0, w: 1, h: 1 })
        })
      if (mode) this.pen.mix(mode, work)
      else work()
    })
  }
  shade(box: [number, number, number, number], a: Colour, z: Colour, down: boolean) {
    const segs = this.corners(...box)
    const [p, q] = [this.to([box[0], box[1]]), this.to([box[2], box[3]])]
    this.under(() => this.pen.fill(segs, { gradient: { stops: [{ at: 0, colour: a }, { at: 1, colour: z }], angle: down ? 90 : 0 } }, { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) }))
  }

  // ---- Things in hand ----

  take(i: number) {
    let t = this.things[i]
    if (i >= 0x80000000) {
      const n = i - 0x80000000
      const grey = [1, 0.75, 0.5, 0.25, 0][n]
      t = n < 5 ? { brush: [grey, grey, grey, 1] } : n === 5 ? { brush: null } : n === 6 ? { pen: { colour: WHITE, width: 0 } } : n === 7 ? { pen: { colour: BLACK, width: 0 } } : n === 8 ? { pen: null } : n >= 10 && n <= 17 ? { font: FONT } : undefined
    }
    if (!t) return
    if ('pen' in t) this.s.pen = t.pen
    else if ('brush' in t) this.s.brush = t.brush
    else if ('font' in t) this.s.font = t.font
    else if ('palette' in t) this.palette = t.palette
  }
  keep(i: number, t: Thing) {
    if (i >= 0 && i < 65_536) this.things[i] = t
  }
}

const DASHES: (number[] | undefined)[] = [undefined, [3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1]]
function penOf(style: number, width: number, colour: number, own?: number[]): PenLook | null {
  const kind = style & 15
  if (kind === 5) return null
  const dash = kind === 7 && own?.length && own.every((v) => v > 0) ? own : DASHES[kind]
  return { colour: colourOf(colour), width: Math.abs(width), ...(dash ? { dash } : {}), hair: !(style & 0x10000) && Math.abs(width) <= 1, round: !(style & 0xf00) && (Boolean(style & 0x10000) || width > 1) }
}
/** A hatched brush, as it looks from a step away. */
const hatched = (colour: number): Colour => [0, 1, 2].map((i) => 1 - (1 - colourOf(colour)[i]) * 0.25).concat(1) as Colour
function patterned(d: Dots | Uint8Array | null): Colour | null {
  if (!d || d instanceof Uint8Array) return [0.5, 0.5, 0.5, 1]
  const sum = [0, 0, 0]
  for (let i = 0; i < d.rgb.length; i++) sum[i % 3] += d.rgb[i]
  return [...sum.map((v) => v / (d.w * d.h) / 255), 1] as unknown as Colour
}

const PAGES: Record<number, string> = { 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250' }
function bytesText(b: Uint8Array, font: FontLook) {
  if (font.charset === 2 || /^(symbol|wingdings)/i.test(font.face)) return String.fromCharCode(...b)
  return new TextDecoder(PAGES[font.charset] ?? 'windows-1252').decode(b)
}

// ---- Dots ----

function cutOut(d: Dots, x: number, y: number, w: number, h: number): Dots {
  if (w === d.w && h === d.h) return d
  const part = (from: Uint8Array, n: number) => {
    const out = new Uint8Array(w * h * n)
    for (let k = 0; k < h; k++) out.set(from.subarray(((y + k) * d.w + x) * n, ((y + k) * d.w + x + w) * n), k * w * n)
    return out
  }
  return { w, h, up: d.up, rgb: part(d.rgb, 3), ...(d.alpha ? { alpha: part(d.alpha, 1) } : {}) }
}
function dotsImage(doc: PDFDocument, d: Dots): PDFRef {
  const ctx = doc.context
  const about = { Type: 'XObject', Subtype: 'Image', Width: d.w, Height: d.h, BitsPerComponent: 8 }
  const mask = d.alpha && ctx.register(ctx.flateStream(d.alpha, { ...about, ColorSpace: 'DeviceGray' }))
  return ctx.register(ctx.flateStream(d.rgb, { ...about, ColorSpace: 'DeviceRGB', ...(mask ? { SMask: mask } : {}) }))
}

/** Reads a picture kept as plain dots (a DIB): its header at `at`, its dots at `bits`, or after its colours. */
export function readDots(b: Uint8Array, at: number, end: number, bits?: number, clear = false, palette?: Uint8Array): Dots | Uint8Array | null {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (end > b.length || at + 12 > end) return null
  const head = d.getUint32(at, true)
  const old = head === 12
  if (!old && (head < 40 || at + 40 > b.length)) return null
  const w = old ? d.getUint16(at + 4, true) : d.getInt32(at + 4, true)
  const tall = old ? d.getUint16(at + 6, true) : d.getInt32(at + 8, true)
  const h = Math.abs(tall)
  const depth = d.getUint16(at + (old ? 10 : 14), true)
  const packed = old ? 0 : d.getUint32(at + 16, true)
  if (w <= 0 || h <= 0 || w * h > MOST_DOTS || ![0, 1, 4, 8, 16, 24, 32].includes(depth)) return null
  const masks = packed === 3 ? [0, 4, 8].map((i) => d.getUint32(at + 40 + i, true)) : depth === 16 ? [0x7c00, 0x3e0, 0x1f] : [0xff0000, 0xff00, 0xff]
  const said = old ? 0 : d.getUint32(at + 32, true)
  const count = depth && depth <= 8 ? Math.min(said || 1 << depth, 256) : said <= 256 ? said : 0
  const table = at + head + (packed === 3 && head === 40 ? 12 : 0)
  const each = old ? 3 : 4
  const stride = ((w * depth + 31) >> 5) * 4
  // Too short to have colours of its own: it goes by those in hand.
  const lent = palette && !bits && !packed && depth <= 8 && table + count * each + stride * h > end ? palette : undefined
  const from = bits ?? table + (lent ? 0 : count * each)
  if (packed === 4 || packed === 5) return b.subarray(from, end)
  if (!depth || (packed && packed !== 3 && !(packed === 1 && depth === 8) && !(packed === 2 && depth === 4)) || from >= b.length || table + (depth <= 8 && !lent ? count * each : 0) > b.length) return null
  const rgb = new Uint8Array(w * h * 3)
  const row = (y: number) => (tall > 0 ? h - 1 - y : y) * w * 3
  const colour = (i: number, to: number) => {
    if (i >= count) return
    if (lent) return void ([rgb[to], rgb[to + 1], rgb[to + 2]] = [lent[i * 4], lent[i * 4 + 1], lent[i * 4 + 2]])
    const c = table + i * each
    ;[rgb[to], rgb[to + 1], rgb[to + 2]] = [b[c + 2], b[c + 1], b[c]]
  }
  if (packed === 1 || packed === 2) {
    unrun(b, from, end, depth, w, h, (x, y, i) => colour(i, row(y) + x * 3))
    return { w, h, rgb, up: tall > 0 }
  }
  if (from + stride * (h - 1) + Math.ceil((w * depth) / 8) > b.length) return null
  if (depth <= 8) {
    const mask = (1 << depth) - 1
    for (let y = 0; y < h; y++) for (let x = 0, to = row(y), line = from + y * stride; x < w; x++, to += 3) colour((b[line + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & mask, to)
    return { w, h, rgb, up: tall > 0 }
  }
  const alpha = clear && depth === 32 ? new Uint8Array(w * h) : undefined
  const parts = masks.map((m) => {
    const shift = m ? Math.clz32(m & -m) ^ 31 : 0
    return { m, shift, most: (m >>> shift) || 1 }
  })
  const plain = depth === 24 || (masks[0] === 0xff0000 && masks[1] === 0xff00 && masks[2] === 0xff)
  for (let y = 0; y < h; y++)
    for (let x = 0, to = row(y), i = from + y * stride; x < w; x++, to += 3, i += depth >> 3) {
      if (plain) [rgb[to], rgb[to + 1], rgb[to + 2]] = [b[i + 2], b[i + 1], b[i]]
      else {
        const v = depth === 16 ? u16(b, i) : u32(b, i)
        for (let k = 0; k < 3; k++) rgb[to + k] = (((v & parts[k].m) >>> parts[k].shift) * 255) / parts[k].most
      }
      if (alpha) {
        // Colours are kept already thinned by how clear they are.
        const a = (alpha[to / 3] = b[i + 3])
        if (a && a < 255) for (let k = 0; k < 3; k++) rgb[to + k] = Math.min(255, (rgb[to + k] * 255) / a)
      }
    }
  return { w, h, rgb, up: tall > 0, ...(alpha ? { alpha } : {}) }
}
/** Dots written as runs of the same colour. */
function unrun(b: Uint8Array, i: number, end: number, depth: number, w: number, h: number, put: (x: number, y: number, colour: number) => void) {
  let [x, y] = [0, 0]
  const one = (c: number) => {
    if (x < w && y < h) put(x, y, c)
    x++
  }
  while (i + 1 < end && y < h) {
    const [n, v] = [b[i], b[i + 1]]
    i += 2
    if (n) for (let k = 0; k < n; k++) one(depth === 8 ? v : k & 1 ? v & 15 : v >> 4)
    else if (v === 0) (x = 0), y++
    else if (v === 1) return
    else if (v === 2) (x += b[i] ?? 0), (y += b[i + 1] ?? 0), (i += 2)
    else {
      const size = depth === 8 ? v : (v + 1) >> 1
      for (let k = 0; k < v; k++) one(depth === 8 ? (b[i + k] ?? 0) : ((b[i + (k >> 1)] ?? 0) >> (k & 1 ? 0 : 4)) & 15)
      i += size + (size & 1)
    }
  }
}

// ---- EMF ----

async function playEmf(b: Uint8Array, p: Player) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let at = 0; at + 8 <= b.length; ) {
    const [kind, size] = [d.getUint32(at, true), d.getUint32(at + 4, true)]
    if (size < 8 || at + size > b.length || kind === 14) return
    // Each instruction only sees its own bytes; one cut short is passed over.
    const r = new DataView(b.buffer, b.byteOffset + at, size)
    if (kind !== 27 && kind !== 54) p.flush()
    try {
      await emfRecord(kind, r, b.subarray(at, at + size), p)
    } catch (e) {
      if (!(e instanceof RangeError)) throw e
    }
    at += size
  }
}
const SMALL = new Set([85, 86, 87, 88, 89, 90, 91])
async function emfRecord(kind: number, r: DataView, b: Uint8Array, p: Player) {
  const i32 = (i: number) => r.getInt32(i, true)
  const n32 = (i: number) => r.getUint32(i, true)
  const f32 = (i: number) => r.getFloat32(i, true)
  const pair = (i: number): Spot => [i32(i), i32(i + 4)]
  const rect = (i: number): [number, number, number, number] => [i32(i), i32(i + 4), i32(i + 8), i32(i + 12)]
  const matrix = (i: number): Matrix => {
    const m = [0, 4, 8, 12, 16, 20].map((k) => f32(i + k)) as Matrix
    return m.every((v) => Number.isFinite(v)) ? m : PLAIN
  }
  const s = p.s
  /** Points from `i` on, in two bytes or four. */
  const points = (i: number, n: number): Spot[] => {
    const small = SMALL.has(kind)
    if (i + n * (small ? 4 : 8) > b.length) throw new RangeError()
    return Array.from({ length: n }, (_, k): Spot => (small ? [r.getInt16(i + k * 4, true), r.getInt16(i + k * 4 + 2, true)] : pair(i + k * 8)))
  }
  let read: Dots | Uint8Array | null | undefined
  const dots = (i: number, clear = false) => () => (read === undefined ? (read = n32(i + 4) && n32(i + 12) ? readDots(b, n32(i), n32(i + 8) + n32(i + 12), n32(i + 8), clear) : null) : read)
  const boxes = (i: number, size: number): [number, number, number, number][] => {
    const n = n32(i + 8)
    if (32 + n * 16 > size || i + 32 + n * 16 > b.length) throw new RangeError()
    return Array.from({ length: n }, (_, k) => rect(i + 32 + k * 16))
  }
  switch (kind) {
    case 2: case 85: return p.curve(points(28, n32(24)), false)
    case 3: case 86: return p.poly(points(28, n32(24)), true)
    case 4: case 87: return p.poly(points(28, n32(24)), false)
    case 5: case 88: return p.curve(points(28, n32(24)), true)
    case 6: case 89: return p.polyTo(points(28, n32(24)))
    case 7: case 8: case 90: case 91: {
      const n = n32(24)
      if (32 + n * 4 > b.length) return
      let at = 32 + n * 4
      const list: Spot[][] = []
      for (let k = 0; k < n; k++) {
        const many = n32(32 + k * 4)
        list.push(points(at, many))
        at += many * (SMALL.has(kind) ? 4 : 8)
      }
      return p.polys(list, kind === 8 || kind === 91)
    }
    case 9: return void (s.winExt = pair(8))
    case 10: return void (s.winOrg = pair(8))
    case 11: return void (s.viewExt = pair(8))
    case 12: return void (s.viewOrg = pair(8))
    case 17: return void (s.mode = n32(8))
    case 18: return void (s.opaque = n32(8) === 2)
    case 19: return void (s.evenOdd = n32(8) !== 2)
    case 20: return void (s.rop = n32(8))
    case 22: return void (s.align = n32(8))
    case 24: return void (s.ink = colourOf(n32(8)))
    case 25: return void (s.paper = colourOf(n32(8)))
    case 27: return p.moveTo(pair(8))
    case 29: return p.cutRect(...rect(8), true)
    case 30: return p.cutRect(...rect(8), false)
    case 31: return void (s.viewExt = [(s.viewExt[0] * i32(8)) / (i32(12) || 1), (s.viewExt[1] * i32(16)) / (i32(20) || 1)])
    case 32: return void (s.winExt = [(s.winExt[0] * i32(8)) / (i32(12) || 1), (s.winExt[1] * i32(16)) / (i32(20) || 1)])
    case 33: return p.save()
    case 34: return p.restore(i32(8))
    case 35: return void (s.world = matrix(8))
    case 36: {
      const how = n32(32)
      return void (s.world = how === 1 ? PLAIN : how === 2 ? multiply(matrix(8), s.world) : how === 3 ? multiply(s.world, matrix(8)) : matrix(8))
    }
    case 37: return p.take(n32(8))
    case 38: return p.keep(n32(8), { pen: penOf(n32(12), i32(16), n32(24)) })
    case 39: return p.keep(n32(8), { brush: n32(12) === 1 ? null : n32(12) === 2 ? hatched(n32(16)) : colourOf(n32(16)) })
    case 40: return void (p.things[n32(8)] = undefined)
    case 41: {
      const [[x, y], q, a, sweep] = [pair(8), n32(16), f32(20), f32(24)]
      const spot = (deg: number): Spot => [x + q * Math.cos((deg * Math.PI) / 180), y - q * Math.sin((deg * Math.PI) / 180)]
      p.lineTo(spot(a))
      p.flush()
      const kept = p.clockwise
      p.clockwise = sweep < 0
      p.round(x - q, y - q, x + q, y + q, 'arc', spot(a), spot(a + sweep))
      p.clockwise = kept
      return p.moveTo(spot(a + sweep))
    }
    case 42: return p.round(...rect(8), 'whole')
    case 43: return p.shape(p.corners(...rect(8)), true, true)
    case 44: return p.roundRect(...rect(8), i32(24))
    case 45: return p.round(...rect(8), 'arc', pair(24), pair(32))
    case 46: return p.round(...rect(8), 'chord', pair(24), pair(32))
    case 47: return p.round(...rect(8), 'pie', pair(24), pair(32))
    case 54: return p.lineTo(pair(8))
    case 55: {
      p.round(...rect(8), 'arc', pair(24), pair(32))
      return p.moveTo(pair(32))
    }
    case 57: return void (p.clockwise = n32(8) === 2)
    case 59: return p.begin()
    case 60: return p.end()
    case 61: return p.closeFigure()
    case 62: return p.paintPath(true, false)
    case 63: return p.paintPath(true, true)
    case 64: return p.paintPath(false, true)
    case 67: return p.clipToPath(n32(8))
    case 68: return p.end(false)
    case 70: return void (n32(12) === 0x2b464d45 && (p.other = true))
    case 71: {
      const t = p.things[n32(28)]
      return p.fillRegion(boxes(32, n32(24)), t && 'brush' in t ? t.brush : s.brush)
    }
    case 74: return p.fillRegion(boxes(28, n32(24)), s.brush)
    case 75: return n32(8) ? p.cut(p.region(boxes(16, n32(8))), n32(12)) : p.cut(null)
    case 76: return p.dotsIn(dots(84), n32(40), [i32(24), i32(28), i32(32), i32(36)], topped(dots(84), [i32(44), i32(48), Math.abs(i32(32)), Math.abs(i32(36))]))
    case 77: return p.dotsIn(dots(84), n32(40), [i32(24), i32(28), i32(32), i32(36)], topped(dots(84), [i32(44), i32(48), i32(100), i32(104)]))
    case 78: return p.dotsIn(dots(84), 0x00cc0020, [i32(24), i32(28), i32(32), i32(36)])
    case 80: return p.dotsIn(dots(48), 0x00cc0020, [i32(24), i32(28), i32(40), i32(44)], [i32(32), i32(36), i32(40), i32(44)])
    case 81: return p.dotsIn(dots(48), n32(68), [i32(24), i32(28), i32(72), i32(76)], [i32(32), i32(36), i32(40), i32(44)])
    case 82: {
      if (b.length < 104) return
      const face = new TextDecoder('utf-16le').decode(b.subarray(40, 104)).split('\0')[0]
      return p.keep(n32(8), { font: { height: i32(12), turned: i32(20), bold: i32(28) >= 600, italic: b[32] > 0, underline: b[33] > 0, strike: b[34] > 0, charset: b[35], face: face || 'Arial' } })
    }
    case 83: case 84: {
      const [n, off, options, steps] = [n32(44), n32(48), n32(52), n32(72)]
      if (options & 0x10 || off + n * (kind - 82) > b.length) return
      const raw = kind === 84 ? new TextDecoder('utf-16le').decode(b.subarray(off, off + n * 2)) : bytesText(b.subarray(off, off + n), s.font)
      const each = options & 0x2000 ? 8 : 4
      return p.text(raw, i32(36), i32(40), steps && steps + n * each <= b.length ? Array.from({ length: n }, (_, i) => i32(steps + i * each)) : null, options, rect(56))
    }
    case 108: {
      const [n, options] = [n32(16), n32(20)]
      const at = options & 0x100 ? 36 : 52
      const wide = options & 0x200 ? 1 : 2
      if (options & 0x10 || at + n * wide > b.length) return
      return p.text(wide === 2 ? new TextDecoder('utf-16le').decode(b.subarray(at, at + n * 2)) : bytesText(b.subarray(at, at + n), s.font), i32(8), i32(12), null, options & 0x100 ? options & ~6 : options, options & 0x100 ? undefined : rect(36))
    }
    case 93: case 94: return p.keep(n32(8), { brush: patterned(dots(16)()) })
    case 95: {
      const n = Math.min(16, n32(48))
      const width = n32(32)
      return p.keep(n32(8), { pen: penOf(n32(28), width, n32(40), Array.from({ length: n }, (_, k) => n32(52 + k * 4) / (width || 1))) })
    }
    case 114: {
      const blend = n32(40)
      return p.dotsIn(dots(84, blend >>> 24 === 1), 0x00cc0020, [i32(24), i32(28), i32(32), i32(36)], topped(dots(84, blend >>> 24 === 1), [i32(44), i32(48), i32(100), i32(104)]), ((blend >> 16) & 255) / 255)
    }
    case 116: return p.dotsIn(dots(84), 0x00cc0020, [i32(24), i32(28), i32(32), i32(36)], topped(dots(84), [i32(44), i32(48), i32(100), i32(104)]))
    case 118: {
      const [n, many, how] = [n32(24), n32(28), n32(32)]
      if (how > 1 || 36 + n * 16 + many * 8 > b.length) return
      const corner = (k: number) => 36 + Math.min(k, n - 1) * 16
      const tint = (i: number): Colour => [r.getUint16(i + 8, true) / 65_280, r.getUint16(i + 10, true) / 65_280, r.getUint16(i + 12, true) / 65_280, 1].map((v) => Math.min(1, v)) as Colour
      for (let k = 0; k < many; k++) {
        const [u, v] = [corner(n32(36 + n * 16 + k * 8)), corner(n32(40 + n * 16 + k * 8))]
        p.shade([...pair(u), ...pair(v)], tint(u), tint(v), how === 1)
      }
    }
  }
}
/** The part of a picture asked for, when it is counted from the top. */
function topped(read: () => Dots | Uint8Array | null, [x, y, w, h]: [number, number, number, number]): [number, number, number, number] | undefined {
  const d = read()
  if (!d || d instanceof Uint8Array || !d.up) return [x, y, w, h]
  return [x, d.h - y - h, w, h]
}

// ---- WMF ----

function* wmfRecords(d: DataView, start: number) {
  let at = start + 18
  while (at + 6 <= d.byteLength) {
    const [size, kind] = [d.getUint32(at, true) * 2, d.getUint16(at + 4, true)]
    if (size < 6 || at + size > d.byteLength || !kind) return
    yield { kind, at: at + 6, end: at + size }
    at += size
  }
}
async function playWmf(b: Uint8Array, p: Player, start: number) {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (const { kind, at, end } of wmfRecords(d, start)) {
    if (kind !== 0x0213 && kind !== 0x0214) p.flush()
    try {
      await wmfRecord(kind, new DataView(b.buffer, b.byteOffset + at, end - at), b.subarray(at, end), p)
    } catch (e) {
      if (!(e instanceof RangeError)) throw e
    }
  }
}
async function wmfRecord(kind: number, r: DataView, b: Uint8Array, p: Player) {
  const i16 = (i: number) => r.getInt16(i * 2, true)
  const n16 = (i: number) => r.getUint16(i * 2, true)
  const n32 = (i: number) => r.getUint32(i * 2, true)
  /** Written backwards: the last of a call's numbers first. */
  const back = (i: number): Spot => [i16(i + 1), i16(i)]
  const rect = (i: number): [number, number, number, number] => [i16(i + 3), i16(i + 2), i16(i + 1), i16(i)]
  const s = p.s
  const points = (i: number, n: number): Spot[] => {
    if ((i + n * 2) * 2 > b.length) throw new RangeError()
    return Array.from({ length: n }, (_, k): Spot => [i16(i + k * 2), i16(i + k * 2 + 1)])
  }
  // What is made goes in the first free place.
  const keep = (t: Thing) => {
    const free = p.things.findIndex((x) => !x)
    p.keep(free < 0 ? p.things.length : free, t)
  }
  let read: Dots | Uint8Array | null | undefined
  const dots = (i: number) => () => (read === undefined ? (read = readDots(b, i * 2, b.length, undefined, false, p.palette)) : read)
  const bare = b.length / 2 === (kind >> 8)
  switch (kind) {
    case 0x001e: return p.save()
    case 0x0127: return p.restore(i16(0))
    case 0x0102: return void (s.opaque = n16(0) === 2)
    case 0x0104: return void (s.rop = n16(0))
    case 0x0106: return void (s.evenOdd = n16(0) !== 2)
    case 0x012c: return p.cut(null)
    case 0x012d: return p.take(n16(0))
    case 0x012e: return void (s.align = n16(0))
    case 0x01f0: return void (p.things[n16(0)] = undefined)
    case 0x0201: return void (s.paper = colourOf(n32(0)))
    case 0x0209: return void (s.ink = colourOf(n32(0)))
    case 0x020b: return void (s.winOrg = back(0))
    case 0x020c: return void (i16(0) && i16(1) && (s.winExt = back(0)))
    case 0x020f: return void (s.winOrg = [s.winOrg[0] + i16(1), s.winOrg[1] + i16(0)])
    case 0x0410: return void (s.winExt = [(s.winExt[0] * i16(3)) / (i16(2) || 1), (s.winExt[1] * i16(1)) / (i16(0) || 1)])
    case 0x0213: return p.lineTo(back(0))
    case 0x0214: return p.moveTo(back(0))
    case 0x02fa: return keep({ pen: penOf(n16(0) & 15, i16(1), n32(3)) })
    case 0x02fb: {
      const name = b.subarray(18, 50)
      const zero = name.indexOf(0)
      return keep({ font: { height: i16(0), turned: i16(2), bold: i16(4) >= 600, italic: b[10] > 0, underline: b[11] > 0, strike: b[12] > 0, charset: b[13], face: String.fromCharCode(...name.subarray(0, zero < 0 ? 32 : zero)) || 'Arial' } })
    }
    case 0x02fc: return keep({ brush: n16(0) === 1 ? null : n16(0) === 2 ? hatched(n32(1)) : colourOf(n32(1)) })
    case 0x0142: return keep({ brush: patterned(dots(2)()) })
    case 0x00f7: return keep({ palette: b.slice(4) })
    case 0x0234: return p.take(n16(0))
    case 0x01f9: case 0x06ff: return keep({})
    case 0x0324: return p.poly(points(1, n16(0)), true)
    case 0x0325: return p.poly(points(1, n16(0)), false)
    case 0x0538: {
      const n = n16(0)
      let at = 1 + n
      const list: Spot[][] = []
      for (let k = 0; k < n; at += n16(1 + k) * 2, k++) list.push(points(at, n16(1 + k)))
      return p.polys(list, true)
    }
    case 0x0415: return p.cutRect(...rect(0), true)
    case 0x0416: return p.cutRect(...rect(0), false)
    case 0x0418: return p.round(...rect(0), 'whole')
    case 0x041b: return p.shape(p.corners(...rect(0)), true, true)
    case 0x061c: return p.roundRect(...rect(2), i16(1))
    case 0x0817: return p.round(...rect(4), 'arc', back(2), back(0))
    case 0x081a: return p.round(...rect(4), 'pie', back(2), back(0))
    case 0x0830: return p.round(...rect(4), 'chord', back(2), back(0))
    case 0x0521: {
      const n = n16(0)
      const at = 1 + ((n + 1) >> 1)
      if (2 + n > b.length) return
      return p.text(bytesText(b.subarray(2, 2 + n), s.font), i16(at + 1), i16(at), null, 0)
    }
    case 0x0a32: {
      const [n, options] = [n16(2), n16(3)]
      const at = (options & 6 ? 8 : 4) * 2
      if (at + n > b.length) return
      const steps = at + n + (n & 1)
      const raw = b.subarray(at, at + n)
      const said = bytesText(raw, s.font)
      const each = steps + n * 2 <= b.length && said.length === n ? Array.from({ length: n }, (_, i) => r.getInt16(steps + i * 2, true)) : null
      return p.text(said, i16(1), i16(0), each, options, options & 6 ? [i16(4), i16(5), i16(6), i16(7)] : undefined)
    }
    case 0x061d: return p.dotsIn(() => null, n32(0), [i16(5), i16(4), i16(3), i16(2)])
    case 0x0940: return bare ? p.dotsIn(() => null, n32(0), [i16(8), i16(7), i16(6), i16(5)]) : p.dotsIn(dots(8), n32(0), [i16(7), i16(6), i16(5), i16(4)], topped(dots(8), [i16(3), i16(2), i16(5), i16(4)]))
    case 0x0b41: return bare ? p.dotsIn(() => null, n32(0), [i16(10), i16(9), i16(8), i16(7)]) : p.dotsIn(dots(10), n32(0), [i16(9), i16(8), i16(7), i16(6)], topped(dots(10), [i16(5), i16(4), i16(3), i16(2)]))
    case 0x0f43: return p.dotsIn(dots(11), n32(0), [i16(10), i16(9), i16(8), i16(7)], [i16(6), i16(5), i16(4), i16(3)])
    case 0x0d33: return p.dotsIn(dots(9), 0x00cc0020, [i16(8), i16(7), i16(6), i16(5)], [i16(4), i16(3), i16(6), i16(5)])
  }
}
