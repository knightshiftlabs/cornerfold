// Charts, drawn from the numbers Office saves with them: columns and bars, lines, areas, pies and rings, scattered points,
// bubbles and radars, alone or together, on one or two axes. Charts "in 3-D" are drawn flat, which says the same more
// clearly. What isn't one of these (surfaces, maps, waterfalls) is left out, and said to be.
import { readFill, readLine, type Scene } from './drawing'
import { BLACK, WHITE, colourIn, darker, paler, tinted, type Colour } from './officeColour'
import { arc, boxPath, ellipsePath, type Box, type Fill, type Seg, type Stroke } from './paint'
import { PLAIN_REGION, writeNumber } from './numberFormat'
import { breakLines, faceOf, type Line, type Style } from './textSet'
import { flag, kid, kids, num, type Node } from './xml'

type Point = number | null
interface Series {
  n: Node
  index: number
  name: string
  cats: string[]
  /** The categories or places across, when they are numbers. */
  xs: Point[]
  values: Point[]
  sizes: Point[]
  format: string
  fill: Fill | null
  line: Stroke | null
  points: Map<number, { fill?: Fill | null; line?: Stroke | null; pull: number }>
}
interface Group {
  kind: 'bar' | 'line' | 'area' | 'pie' | 'ring' | 'scatter' | 'bubble' | 'radar' | 'stock'
  n: Node
  series: Series[]
  stack: 'none' | 'stacked' | 'percent'
  sideways: boolean
  axes: string[]
  vary: boolean
}
/** Which of Office's ready-made looks the chart has, and how many series share its colours. */
interface Looks {
  look: number
  many: number
}
interface Axis {
  id: string
  n: Node
  value: boolean
  hidden: boolean
  /** On which side of the plot it stands. */
  side: 'l' | 'r' | 't' | 'b'
  backwards: boolean
  min: number
  max: number
  step: number
  log?: number
  format: string
  style: Style
  title?: Line[]
  /** A category axis has as many places as categories. */
  names: string[]
}

const KINDS: Record<string, Group['kind']> = { barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', ofPieChart: 'pie', doughnutChart: 'ring', scatterChart: 'scatter', bubbleChart: 'bubble', radarChart: 'radar', stockChart: 'stock' }
const val = (n: Node | undefined, name: string) => kid(n, name)?.attrs.val

export async function drawChart(s: Scene, part: string, box: Box): Promise<boolean> {
  const space = s.file.xml(part)
  const chart = kid(space, 'chart')
  const area = kid(chart, 'plotArea')
  if (space?.name !== 'chartSpace' || !area) return false
  // A chart may bring its own theme; its links are its own in any case.
  const scene: Scene & Looks = { ...s, part, look: num(val(space, 'style'), 2), many: kids(area).reduce((n, g) => n + (/Chart$/.test(g.name) ? kids(g, 'ser').length : 0), 0) }
  const own = kid(space, 'clrMapOvr')?.attrs
  if (own) scene.theme = { ...s.theme, map: { ...s.theme.map, ...own } }
  const groups: Group[] = []
  for (const n of area.kids) {
    if (!/Chart$/.test(n.name)) continue
    const kind = KINDS[n.name]
    if (!kind) return false
    groups.push(await readGroup(n, kind, scene, groups))
  }
  if (!groups.some((g) => g.series.length)) return true // nothing in it yet
  if (!groups.some((g) => g.series.some((x) => x.values.some((v) => v !== null)))) return false
  await new Chart(scene, space, chart!, area, groups, box).draw()
  return true
}

// ---- Reading ----

/** The points of a list, saved with the chart, or else read from the sheet it was made from. */
function list(n: Node | undefined, s: Scene): { texts: string[]; numbers: Point[]; format: string } {
  const cache = kid(n, 'numRef', 'numCache') ?? kid(n, 'strRef', 'strCache') ?? kid(n, 'numLit') ?? kid(n, 'strLit')
  const levels = kid(n, 'multiLvlStrRef', 'multiLvlStrCache')
  const count = Math.floor(Math.max(0, Math.min(20_000, num(val(cache ?? levels, 'ptCount')))))
  if (cache && (count || kids(cache, 'pt').length)) {
    const texts = new Array<string>(count).fill('')
    for (const p of kids(cache, 'pt')) if (/^\d{1,5}$/.test(p.attrs.idx) && num(p.attrs.idx) < 20_000) texts[num(p.attrs.idx)] = kid(p, 'v')?.text ?? ''
    for (let i = 0; i < texts.length; i++) texts[i] ??= ''
    return { texts, numbers: texts.map((t) => (t.trim() !== '' && Number.isFinite(Number(t)) ? Number(t) : null)), format: kid(cache, 'formatCode')?.text ?? 'General' }
  }
  if (levels) {
    const [first] = kids(levels, 'lvl')
    const texts = new Array<string>(count).fill('')
    for (const p of kids(first, 'pt')) if (/^\d{1,5}$/.test(p.attrs.idx) && num(p.attrs.idx) < count) texts[num(p.attrs.idx)] = kid(p, 'v')?.text ?? ''
    return { texts, numbers: texts.map(() => null), format: 'General' }
  }
  const from = (kid(n, 'numRef') ?? kid(n, 'strRef') ?? kid(n, 'multiLvlStrRef')) && kid(kid(n, 'numRef') ?? kid(n, 'strRef') ?? kid(n, 'multiLvlStrRef'), 'f')?.text
  const cells = from ? (s.cells?.(from) ?? []) : []
  return { texts: cells.map((c) => (c === null ? '' : String(c))), numbers: cells.map((c) => (typeof c === 'number' ? c : null)), format: 'General' }
}

/** The theme's six accents, then the same made darker and lighter, as Office goes on. */
function accent(i: number, s: Scene & Looks, of = s.many): Colour {
  // One of Office's ready-made looks: greys, or a single accent from dark to light.
  const [group, one] = [s.look > 0 && s.look < 49 ? Math.floor((s.look - 1) / 8) : 0, s.look > 0 && s.look < 49 ? (s.look - 1) % 8 : 1]
  if (one !== 1 && group < 6) {
    if (!one) return paler(s.theme.colours.dk1 ?? BLACK, [0.885, 0.55, 0.78, 0.925, 0.7, 0.3][i % 6])
    const c = s.theme.colours[`accent${one - 1}`] ?? BLACK
    const by = ((i + 1) / (of + 1)) * 1.4 - 0.7
    return Math.abs(by) < 0.001 ? c : by < 0 ? darker(c, 1 + by) : paler(c, 1 - by)
  }
  const c = s.theme.colours[`accent${(i % 6) + 1}`] ?? BLACK
  const round = Math.floor(i / 6) % 4
  return round ? tinted(c, [0, -0.4, 0.4, -0.2][round]) : c
}

async function readGroup(n: Node, kind: Group['kind'], s: Scene & Looks, before: Group[]): Promise<Group> {
  const vary = flag(val(n, 'varyColors'), kid(n, 'varyColors') !== undefined || kind === 'pie' || kind === 'ring')
  const already = before.reduce((a, g) => a + g.series.length, 0)
  const series: Series[] = []
  for (const [i, x] of kids(n, 'ser').slice(0, 256).entries()) {
    const index = num(val(x, 'idx'), already + i)
    const tx = kid(x, 'tx')
    const cat = list(kid(x, 'cat') ?? kid(x, 'xVal'), s)
    const values = list(kid(x, 'val') ?? kid(x, 'yVal'), s)
    const pr = kid(x, 'spPr')
    const colour = accent(index, s)
    const filled = kind !== 'line' && kind !== 'scatter' && kind !== 'stock' && !(kind === 'radar' && val(n, 'radarStyle') !== 'filled')
    const fill = await readFill(pr?.kids.find((k) => /Fill$/.test(k.name)), s)
    const line = await readLine(kid(pr, 'ln'), s, undefined, filled ? null : { colour, width: 2.25 })
    // Lines "in 3-D" are ribbons, coloured like bars.
    const ribbon = n.name === 'line3DChart' && !line && fill ? (Array.isArray(fill) ? fill : 'gradient' in fill ? fill.gradient.stops[fill.gradient.stops.length >> 1].colour : colour) : undefined
    const points: Series['points'] = new Map()
    for (const p of kids(x, 'dPt')) {
      const q = kid(p, 'spPr')
      points.set(num(val(p, 'idx')), { fill: await readFill(q?.kids.find((k) => /Fill$/.test(k.name)), s), line: await readLine(kid(q, 'ln'), s), pull: num(val(p, 'explosion'), num(val(x, 'explosion'))) })
    }
    series.push({
      n: x, index, cats: cat.texts, xs: cat.numbers, values: values.numbers, sizes: list(kid(x, 'bubbleSize'), s).numbers, format: values.format, points,
      name: kid(tx, 'v')?.text ?? list(tx, s).texts.join(' ') ?? '',
      fill: fill === undefined ? (filled ? colour : null) : filled ? fill : null,
      line: ribbon ? { colour: ribbon, width: 2.25 } : (line ?? null),
    })
    const catFormat = cat.format
    // Dates and amounts along the bottom are written in their own format.
    if (kind !== 'scatter' && kind !== 'bubble' && catFormat !== 'General') series[i].cats = cat.numbers.map((v, k) => (v === null ? cat.texts[k] : writeNumber(v, catFormat, s.region ?? PLAIN_REGION).text))
  }
  const grouping = val(n, 'grouping')
  return { kind, n, series, vary, stack: grouping === 'stacked' ? 'stacked' : grouping === 'percentStacked' ? 'percent' : 'none', sideways: val(n, 'barDir') === 'bar', axes: kids(n, 'axId').map((a) => a.attrs.val) }
}

/** Marks that fall on round numbers, about as many as there is room for. */
export function roundScale(lo: number, hi: number, room: number, fixed: { min?: number; max?: number; step?: number } = {}): { min: number; max: number; step: number } {
  let [min, max] = [fixed.min ?? lo, fixed.max ?? hi]
  if (!(max > min)) (min = fixed.min ?? Math.min(min, 0)), (max = fixed.max ?? (max > min ? max : min + (Math.abs(min) || 1)))
  // Nought is on the axis unless all values are close together, far from it.
  if (fixed.min === undefined && min > 0 && (max - min) / max > 1 / 6) min = 0
  if (fixed.max === undefined && max < 0 && (max - min) / -min > 1 / 6) max = 0
  const spare = (max - min) * 0.05
  const [low, high] = [fixed.min ?? (min < 0 || (min > 0 && fixed.max === undefined) ? min - spare : min), fixed.max ?? (max > 0 || max < 0 ? max + (max > 0 ? spare : 0) : max)]
  const wanted = Math.max(2, Math.min(10, room))
  const raw = (high - low) / wanted
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = fixed.step && fixed.step > 0 && (high - low) / fixed.step < 500 ? fixed.step : [1, 2, 5, 10].map((m) => m * power).find((m) => m >= raw * 0.999)!
  const tidy = (x: number) => Number(x.toPrecision(12))
  return { min: fixed.min ?? tidy(Math.floor(low / step + 1e-9) * step), max: fixed.max ?? tidy(Math.ceil(high / step - 1e-9) * step), step }
}

// ---- Drawing ----

class Chart {
  private base: Style
  private axes: Axis[] = []
  constructor(
    private s: Scene & Looks,
    private space: Node,
    private chart: Node,
    private area: Node,
    private groups: Group[],
    private box: Box,
  ) {
    this.base = this.styleOf(kid(space, 'txPr'), { font: s.theme.fonts.minor || 'Calibri', size: 10, colour: s.theme.colours[s.theme.map.tx1 ?? 'dk1'] ?? BLACK })
  }

  private styleOf(txPr: Node | undefined, from: Style): Style {
    const r = kid(kids(txPr, 'p')[0], 'pPr', 'defRPr')
    return r ? this.runStyle(r, from) : from
  }
  private runStyle(r: Node | undefined, from: Style): Style {
    if (!r) return from
    const face = kid(r, 'latin')?.attrs.typeface
    const { fonts } = this.s.theme
    return {
      ...from,
      size: r.attrs.sz ? num(r.attrs.sz) / 100 : from.size,
      bold: r.attrs.b === undefined ? from.bold : flag(r.attrs.b),
      italic: r.attrs.i === undefined ? from.italic : flag(r.attrs.i),
      font: face ? (face.startsWith('+mj') ? fonts.major : face.startsWith('+mn') ? fonts.minor : face) || from.font : from.font,
      colour: colourIn(kid(r, 'solidFill'), this.s.theme) ?? from.colour,
    }
  }
  /** A title's words, in lines. */
  private title(n: Node | undefined, from: Style, width: number, or = ''): Line[] | undefined {
    if (!n) return undefined
    const rich = kid(n, 'tx', 'rich')
    const paras = kids(rich, 'p')
    const base = paras.length ? this.runStyle(kid(paras[0], 'pPr', 'defRPr'), from) : this.styleOf(kid(n, 'txPr'), from)
    const spans = paras.flatMap((p, i) => [...(i ? [{ text: '\n', style: base }] : []), ...p.kids.filter((k) => k.name === 'r' || k.name === 'fld').map((r) => ({ text: kid(r, 't')?.text ?? '', style: this.runStyle(kid(r, 'rPr'), base) }))])
    const text = spans.length ? spans : [{ text: list(kid(n, 'tx'), this.s).texts.join(' ') || or, style: base }]
    return text.some((x) => x.text.trim()) ? breakLines(this.s.type, text, width) : undefined
  }
  private tall = (lines: Line[] | undefined) => lines?.reduce((a, l) => a + (l.above + l.below) * 1.05, 0) ?? 0
  private high = (st: Style) => (faceOf(st.font).above + faceOf(st.font).below) * st.size
  private wide = (t: string, st: Style) => this.s.type.width(t, st)

  private async block(lines: Line[], cx: number, y: number, align: 'center' | 'left' | 'right' = 'center') {
    for (const l of lines) {
      await this.s.pen.line(l, align === 'center' ? cx - l.width / 2 : align === 'left' ? cx : cx - l.width, y + l.above)
      y += (l.above + l.below) * 1.05
    }
  }
  private async upright(lines: Line[], cx: number, cy: number, degrees: number) {
    await this.s.pen.withinAsync(async () => {
      this.s.pen.turn(degrees, cx, cy)
      await this.block(lines, cx, cy - this.tall(lines) / 2)
    })
  }

  async draw() {
    const { s, box } = this
    const { pen } = s
    const pr = kid(this.space, 'spPr')
    const back = await readFill(pr?.kids.find((k) => /Fill$/.test(k.name)), s)
    const line = await readLine(kid(pr, 'ln'), s)
    const frame = boxPath(box, flag(val(this.space, 'roundedCorners')) ? 8 : 0)
    if (back) pen.fill(frame, back, box)
    if (line) pen.stroke(frame, line)
    let room: Box = { x: box.x + 6, y: box.y + 6, w: Math.max(1, box.w - 12), h: Math.max(1, box.h - 12) }

    const all = this.groups.flatMap((g) => g.series)
    const round = this.groups[0].kind === 'pie' || this.groups[0].kind === 'ring'
    // A chart of one series is called after it, unless its title was taken away.
    const auto = !flag(val(this.chart, 'autoTitleDeleted')) && all.length === 1 && all[0].name ? all[0].name : ''
    const title = this.title(kid(this.chart, 'title'), { ...this.base, size: this.base.size * 1.2, bold: this.base.bold ?? true }, room.w * 0.9, auto || 'Chart Title')
    if (title) {
      const at = this.manual(kid(this.chart, 'title'))
      const h = this.tall(title)
      if (at?.x !== undefined && at.y !== undefined) await this.block(title, box.x + at.x * box.w + Math.max(...title.map((l) => l.width)) / 2, box.y + at.y * box.h)
      else await this.block(title, box.x + box.w / 2, room.y)
      if (!flag(val(kid(this.chart, 'title'), 'overlay'))) room = { ...room, y: room.y + h + 6, h: room.h - h - 6 }
    }
    room = await this.legend(room, round)
    const plot = this.manual(this.area)
    const given: Box | undefined = plot && plot.w && plot.h ? { x: box.x + (plot.x ?? 0) * box.w, y: box.y + (plot.y ?? 0) * box.h, w: plot.w * box.w, h: plot.h * box.h } : undefined
    if (round) return this.pies(given ?? room)
    if (this.groups[0].kind === 'radar') return this.radar(given ?? room)
    const inner = this.readAxes(room, given, plot?.inner ?? false)
    const spPr = kid(this.area, 'spPr')
    const fill = await readFill(spPr?.kids.find((k) => /Fill$/.test(k.name)), s)
    if (fill) pen.fill(boxPath(inner), fill, inner)
    await this.grid(inner)
    const order: Group['kind'][] = ['area', 'bar', 'stock', 'line', 'scatter', 'bubble']
    for (const g of [...this.groups].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) await this.plot(g, inner)
    await this.drawAxes(inner)
    const edge = await readLine(kid(spPr, 'ln'), s)
    if (edge) pen.stroke(boxPath(inner), edge)
  }

  private manual(n: Node | undefined): { x?: number; y?: number; w?: number; h?: number; inner: boolean } | undefined {
    const m = kid(n, 'layout', 'manualLayout')
    if (!m) return undefined
    const get = (k: string) => (kid(m, k) ? num(val(m, k)) : undefined)
    if (val(m, 'xMode') !== 'edge' && n === this.area) return undefined
    return { x: val(m, 'xMode') === 'edge' ? get('x') : undefined, y: val(m, 'yMode') === 'edge' ? get('y') : undefined, w: get('w'), h: get('h'), inner: val(m, 'layoutTarget') === 'inner' }
  }

  private async legend(room: Box, round: boolean): Promise<Box> {
    const n = kid(this.chart, 'legend')
    if (!n) return room
    const style = this.styleOf(kid(n, 'txPr'), this.base)
    const gone = new Set(kids(n, 'legendEntry').filter((e) => flag(val(e, 'delete'))).map((e) => num(val(e, 'idx'))))
    const entries: { name: string; fill: Fill | null; line: Stroke | null; dot: boolean }[] = []
    if (round) {
      const g = this.groups[0]
      const x = g.series[0]
      for (const i of x?.values.keys() ?? []) if (!gone.has(i)) entries.push({ name: x.cats[i] || String(i + 1), fill: this.pointFill(g, x, i), line: null, dot: true })
    } else for (const [i, x] of this.groups.flatMap((g) => g.series).entries()) if (!gone.has(i)) entries.push({ name: x.name || `Series${x.index + 1}`, fill: x.fill, line: x.line, dot: x.fill !== null })
    if (!entries.length) return room
    const side = val(n, 'legendPos') ?? 'r'
    const lineH = this.high(style) * 1.15
    const key = style.size * 1.1
    const across = side === 't' || side === 'b'
    const most = across ? room.w * 0.9 : room.w * 0.38
    const cut = (t: string) => {
      let text = t.replace(/\s+/g, ' ')
      while (text.length > 3 && this.wide(text, style) > most - key - 6) text = `${text.slice(0, Math.max(1, Math.floor(text.length * 0.9) - 1)).trimEnd()}…`
      return text
    }
    const names = entries.map((e) => cut(e.name))
    const widths = names.map((t) => key + 4 + this.wide(t, style))
    const at = this.manual(n)
    const { pen } = this.s
    const sign = (e: (typeof entries)[number], x: number, y: number) => {
      const [cy, k] = [y + lineH / 2, style.size * 0.62]
      if (e.dot && e.fill) pen.fill(boxPath({ x: x + (key - k) / 2, y: cy - k / 2, w: k, h: k }), e.fill, { x: x + (key - k) / 2, y: cy - k / 2, w: k, h: k })
      else if (e.line) pen.stroke([['M', x, cy], ['L', x + key, cy]], e.line)
    }
    const base = (y: number) => y + lineH / 2 + (faceOf(style.font).above - faceOf(style.font).below) * style.size * 0.5
    if (across) {
      // As many to a row as fit, each row in the middle.
      const rows: number[][] = [[]]
      let w = 0
      widths.forEach((x, i) => {
        if (rows.at(-1)!.length && w + x + 12 > room.w) rows.push([]), (w = 0)
        rows.at(-1)!.push(i)
        w += x + 12
      })
      const h = Math.min(rows.length, Math.max(1, Math.floor((room.h * 0.4) / lineH))) * lineH
      let y = at?.y !== undefined ? this.box.y + at.y * this.box.h : side === 't' ? room.y : room.y + room.h - h
      for (const row of rows.slice(0, Math.round(h / lineH))) {
        let x = room.x + (room.w - row.reduce((a, i) => a + widths[i] + 12, -12)) / 2
        for (const i of row) {
          sign(entries[i], x, y)
          await pen.text(names[i], style, x + key + 4, base(y))
          x += widths[i] + 12
        }
        y += lineH
      }
      if (flag(val(n, 'overlay'))) return room
      return side === 't' ? { ...room, y: room.y + h + 5, h: room.h - h - 5 } : { ...room, h: room.h - h - 5 }
    }
    const shown = Math.min(entries.length, Math.max(1, Math.floor(room.h / lineH)))
    const w = Math.max(...widths.slice(0, shown))
    const x = at?.x !== undefined ? this.box.x + at.x * this.box.w : side === 'l' ? room.x : room.x + room.w - w
    let y = at?.y !== undefined ? this.box.y + at.y * this.box.h : side === 'tr' ? room.y : room.y + (room.h - shown * lineH) / 2
    for (let i = 0; i < shown; i++, y += lineH) {
      sign(entries[i], x, y)
      await pen.text(names[i], style, x + key + 4, base(y))
    }
    if (flag(val(n, 'overlay'))) return room
    return side === 'l' ? { ...room, x: room.x + w + 8, w: room.w - w - 8 } : { ...room, w: room.w - w - 8 }
  }

  private pointFill(g: Group, x: Series, i: number): Fill | null {
    const p = x.points.get(i)
    if (p?.fill !== undefined) return p.fill
    return g.vary && (g.kind === 'pie' || g.kind === 'ring' || (g.series.length === 1 && g.kind === 'bar' && !kid(x.n, 'spPr'))) ? accent(i, this.s, x.values.length) : x.fill
  }

  // ---- Axes ----

  /** What a group of series reaches from and to, with stacks added up. */
  private reach(g: Group): [number, number] {
    let [lo, hi] = [Infinity, -Infinity]
    const see = (v: Point) => v !== null && ((lo = Math.min(lo, v)), (hi = Math.max(hi, v)))
    if (g.stack === 'percent') {
      const under = g.series.some((x) => x.values.some((v) => v !== null && v < 0))
      return [under ? -1 : 0, 1]
    }
    if (g.stack === 'stacked') {
      const many = Math.max(0, ...g.series.map((x) => x.values.length))
      for (let i = 0; i < many; i++) {
        let [up, down] = [0, 0]
        for (const x of g.series) {
          const v = x.values[i] ?? 0
          if (g.kind !== 'bar' || v >= 0) up += v
          else down += v
          see(up)
          see(down)
        }
      }
    } else for (const x of g.series) x.values.forEach(see)
    if (g.kind === 'bar' || g.kind === 'area') see(0)
    return [lo, hi]
  }

  private readAxes(room: Box, given: Box | undefined, inner: boolean): Box {
    const count = Math.max(1, ...this.groups.flatMap((g) => g.series.map((x) => Math.max(x.values.length, x.cats.length))))
    const names = this.groups.flatMap((g) => g.series).find((x) => x.cats.some(Boolean))?.cats ?? []
    for (const n of kids(this.area)) {
      if (!/^(cat|val|date|ser)Ax$/.test(n.name) || n.name === 'serAx') continue
      const id = val(n, 'axId') ?? ''
      const users = this.groups.filter((g) => g.axes.includes(id))
      if (!users.length) continue
      const scatter = users.every((g) => g.kind === 'scatter' || g.kind === 'bubble')
      const value = n.name === 'valAx'
      const sideways = users.some((g) => g.sideways)
      const pos = (val(n, 'axPos') ?? (value ? 'l' : 'b')) as Axis['side']
      const isX = scatter && value && (pos === 'b' || pos === 't')
      const scaling = kid(n, 'scaling')
      const get = (k: string) => (kid(scaling, k) ? num(val(scaling, k)) : undefined)
      let [lo, hi] = [Infinity, -Infinity]
      for (const g of users) {
        const [a, b] = isX ? ends(g.series.flatMap((x) => (x.xs.some((v) => v !== null) ? x.xs : x.values.map((_, i) => i + 1)))) : value ? this.reach(g) : [0, count]
        ;[lo, hi] = [Math.min(lo, a), Math.max(hi, b)]
      }
      if (!Number.isFinite(lo)) [lo, hi] = [0, 1]
      const upright = value && !isX && !sideways
      const log = get('logBase')
      const style = this.styleOf(kid(n, 'txPr'), this.base)
      const length = upright ? room.h : room.w
      const percent = users.some((g) => g.stack === 'percent')
      const scale = value ? (log && log > 1 && hi > 0 ? logScale(lo, hi, log, get('min'), get('max')) : roundScale(lo, hi, length / (this.high(style) * (upright ? 2.4 : 4)), { min: get('min'), max: get('max') ?? (percent ? 1 : undefined), step: kid(n, 'majorUnit') ? num(val(n, 'majorUnit')) : undefined })) : { min: 0, max: count, step: 1 }
      const own = kid(n, 'numFmt')
      const format = own && !flag(own.attrs.sourceLinked) ? own.attrs.formatCode : percent ? '0%' : isX ? 'General' : (users[0].series[0]?.format ?? 'General')
      const title = this.title(kid(n, 'title'), { ...style, bold: true, size: this.base.size }, length * 0.9, 'Axis title')
      this.axes.push({ id, n, value, hidden: flag(val(n, 'delete')), side: sideways ? (value ? (pos === 't' ? 't' : 'b') : pos === 'r' ? 'r' : 'l') : value && !isX ? (pos === 'r' ? 'r' : 'l') : pos === 't' ? 't' : 'b', backwards: val(scaling, 'orientation') === 'maxMin', ...scale, ...(log && log > 1 && hi > 0 ? { log } : {}), format, style, title, names: Array.from({ length: value ? 0 : count }, (_, i) => names[i] ?? (names.length ? '' : String(i + 1))) })
    }
    if (given && inner) return given
    // Room for what stands outside the plot: numbers, names and titles.
    const side = { l: 0, r: 0, t: 0, b: 0 }
    for (const a of this.axes) {
      if (a.title) side[a.side] += this.tall(a.title) + 4
      if (a.hidden || val(a.n, 'tickLblPos') === 'none') continue
      if (a.side === 'l' || a.side === 'r') side[a.side] += Math.min(room.w * 0.4, Math.max(0, ...this.marks(a).map((m) => this.wide(m.text, a.style)))) + 6
      else side[a.side] += a.value ? this.high(a.style) + 4 : this.names(a, (given ?? room).w * 0.88).tall + 4
    }
    const from = given ?? room
    const top = Math.max(side.t, this.high(this.base) * 0.5)
    return { x: from.x + side.l, y: from.y + top, w: Math.max(10, from.w - side.l - Math.max(side.r, 8)), h: Math.max(10, from.h - top - side.b) }
  }

  /** The numbers along a value axis. */
  private marks(a: Axis): { v: number; text: string }[] {
    if (!a.value) return a.names.map((text, v) => ({ v: v + 0.5, text }))
    const out: { v: number; text: string }[] = []
    if (a.log) for (let v = a.min; v <= a.max * 1.0001 && out.length < 60; v *= a.log) out.push({ v, text: writeNumber(v, a.format, this.s.region ?? PLAIN_REGION).text.trim() })
    else for (let i = 0; i <= 500; i++) {
      const v = Number((a.min + i * a.step).toPrecision(12))
      if (v > a.max + a.step * 1e-6) break
      out.push({ v, text: writeNumber(v, a.format, this.s.region ?? PLAIN_REGION).text.trim() })
    }
    return out
  }
  /** How the names along the bottom are written: level, in lines, on a slant, or only some of them. */
  private names(a: Axis, width: number): { tall: number; how: 'level' | 'slant'; every: number; lines?: Line[][]; cut: number } {
    const slot = width / Math.max(1, a.names.length)
    const h = this.high(a.style)
    const widths = a.names.map((t) => this.wide(t, a.style))
    const longest = Math.max(0, ...widths)
    // A turn past the upright stands for "as it fits".
    const said = num(kid(a.n, 'txPr', 'bodyPr')?.attrs.rot) / 60_000
    const turn = Math.abs(said) > 90 ? 0 : said
    if (longest <= slot - 3 && Math.abs(turn) < 20) return { tall: h, how: 'level', every: 1, cut: 0 }
    if (Math.abs(turn) < 20 && slot > a.style.size * 3) {
      const lines = a.names.map((t) => breakLines(this.s.type, [{ text: t, style: a.style }], slot - 4))
      const whole = a.names.every((t) => t.split(/\s+/).every((w) => this.wide(w, a.style) <= slot - 4))
      const most = Math.max(...lines.map((l) => l.length))
      if (whole && most <= 3) return { tall: h * most, how: 'level', every: 1, lines, cut: 0 }
    }
    // Numbers and dates read as well with some left out; names are kept, on a slant.
    const every = Math.max(1, Math.ceil((h * 1.15) / slot))
    const plain = a.names.every((t) => /^[\d\s.,:/-]*$/.test(t))
    if (plain && Math.abs(turn) < 20) return { tall: h, how: 'level', every: Math.max(1, Math.ceil((longest + 6) / slot)), cut: 0 }
    const cut = Math.min(longest, this.box.h * 0.4)
    return { tall: cut * 0.71 + h * 0.8, how: 'slant', every, cut }
  }

  private horizontal = (a: Axis) => a.side === 't' || a.side === 'b'
  /** Where a value stands along its axis, in points on the page. */
  private spot(a: Axis, v: number, b: Box) {
    const share = a.log ? Math.log(Math.max(v, a.min / 10) / a.min) / Math.log(a.max / a.min) : (v - a.min) / (a.max - a.min || 1)
    const t = Math.min(1.02, Math.max(-0.02, a.backwards ? 1 - share : share))
    // Sideways bars are read from the bottom up, like the axis of an upright chart.
    return this.horizontal(a) ? b.x + t * b.w : b.y + b.h - t * b.h
  }

  private async grid(b: Box) {
    for (const a of this.axes) {
      const n = kid(a.n, 'majorGridlines')
      if (!n) continue
      const line = await readLine(kid(n, 'spPr', 'ln'), this.s, undefined, { colour: [0.85, 0.85, 0.85, 1], width: 0.6 })
      if (!line) continue
      const at = a.value ? this.marks(a).map((m) => m.v) : Array.from({ length: a.names.length + 1 }, (_, i) => i)
      if (at.length > 400) continue
      this.s.pen.stroke(at.flatMap((v): Seg[] => {
        const p = this.spot(a, v, b)
        return this.horizontal(a) ? [['M', p, b.y], ['L', p, b.y + b.h]] : [['M', b.x, p], ['L', b.x + b.w, p]]
      }), line)
    }
  }

  private async drawAxes(b: Box) {
    const { pen } = this.s
    const used = { l: 0, r: 0, t: 0, b: 0 }
    for (const a of this.axes) {
      const across = this.horizontal(a)
      // An axis stands where the other one is nought, its words at the edge.
      const other = this.axes.find((o) => o !== a && o.value && this.horizontal(o) !== across && !a.value)
      const edge = a.side === 'l' ? b.x : a.side === 'r' ? b.x + b.w : a.side === 't' ? b.y : b.y + b.h
      const zero = other && !other.log && other.min < 0 && other.max > 0 && val(a.n, 'crosses') !== 'max' ? this.spot(other, 0, b) : edge
      if (!a.hidden) {
        const line = await readLine(kid(a.n, 'spPr', 'ln'), this.s, undefined, { colour: [0.6, 0.6, 0.6, 1], width: 0.75 })
        if (line) pen.stroke(across ? [['M', b.x, zero], ['L', b.x + b.w, zero]] : [['M', zero, b.y], ['L', zero, b.y + b.h]], line)
        const place = val(a.n, 'tickLblPos') ?? 'nextTo'
        if (place !== 'none') {
          const from = place === 'nextTo' && other ? (Math.abs(zero - edge) > 1 && other.min < 0 ? zero : edge) : edge
          if (!across) {
            const marks = this.marks(a)
            const w = Math.min(this.box.w * 0.4, Math.max(0, ...marks.map((m) => this.wide(m.text, a.style))))
            const each = Math.max(1, Math.ceil((this.high(a.style) * marks.length) / (b.h * 1.05)))
            for (const [i, m] of marks.entries()) {
              if (i % each) continue
              const y = this.spot(a, m.v, b) + a.style.size * 0.34
              let text = m.text
              while (text.length > 3 && this.wide(text, a.style) > w + 0.5) text = `${text.slice(0, -2)}…`
              await pen.text(text, a.style, a.side === 'l' ? from - 5 - this.wide(text, a.style) : from + 5, y)
            }
            used[a.side] = w + 6
          } else if (a.value) {
            const marks = this.marks(a)
            const each = Math.max(1, Math.ceil(((Math.max(...marks.map((m) => this.wide(m.text, a.style))) + 6) * marks.length) / (b.w * 1.1)))
            for (const [i, m] of marks.entries()) if (!(i % each)) await pen.text(m.text, a.style, this.spot(a, m.v, b) - this.wide(m.text, a.style) / 2, a.side === 'b' ? b.y + b.h + 4 + faceOf(a.style.font).above * a.style.size : b.y - 5)
            used[a.side] = this.high(a.style) + 4
          } else {
            const how = this.names(a, b.w)
            const top = (a.side === 'b' ? from : from - how.tall - 4) + 4
            for (const [i, t] of a.names.entries()) {
              if (i % how.every || !t) continue
              const x = this.spot(a, i + 0.5, b)
              if (how.how === 'slant') {
                let text = t
                while (text.length > 3 && this.wide(text, a.style) > how.cut + 0.5) text = `${text.slice(0, -2)}…`
                await pen.withinAsync(async () => {
                  pen.turn(-45, x, top)
                  await pen.text(text, a.style, x - this.wide(text, a.style), top + a.style.size * 0.75)
                })
              } else await this.block(how.lines?.[i] ?? breakLines(this.s.type, [{ text: t, style: a.style }], 1e6), x, top)
            }
            used[a.side] = how.tall + 4
          }
        }
      }
      if (a.title) {
        const h = this.tall(a.title)
        if (a.side === 'l') await this.upright(a.title, b.x - used.l - h / 2 - 3, b.y + b.h / 2, -90)
        else if (a.side === 'r') await this.upright(a.title, b.x + b.w + used.r + h / 2 + 3, b.y + b.h / 2, 90)
        else await this.block(a.title, b.x + b.w / 2, a.side === 'b' ? b.y + b.h + used.b + 2 : b.y - used.t - h - 2)
      }
    }
  }

  // ---- Series ----

  private async plot(g: Group, b: Box) {
    const { pen } = this.s
    const mine = this.axes.filter((a) => g.axes.includes(a.id))
    const y = mine.find((a) => a.value && (g.sideways ? this.horizontal(a) : !this.horizontal(a))) ?? mine.find((a) => a.value)
    const x = mine.find((a) => a !== y)
    if (!y || !x) return
    const count = Math.max(1, x.names.length)
    const totals = g.stack === 'percent' ? Array.from({ length: count }, (_, i) => g.series.reduce((n, s) => n + Math.abs(s.values[i] ?? 0), 0) || 1) : []
    const value = (s: Series, i: number): Point => (s.values[i] === null || s.values[i] === undefined ? null : g.stack === 'percent' ? s.values[i]! / totals[i] : s.values[i])
    await pen.withinAsync(async () => {
      const spare = g.kind === 'bubble' ? Math.min(b.w, b.h) / 8 : 4
      pen.clip(boxPath({ x: b.x - spare, y: b.y - spare, w: b.w + 2 * spare, h: b.h + 2 * spare }))
      if (g.kind === 'bar') await this.bars(g, x, y, b, value)
      else if (g.kind === 'area') this.areas(g, x, y, b, value)
      else if (g.kind === 'stock') this.stock(g, x, y, b)
      else if (g.kind === 'bubble') this.bubbles(g, x, y, b)
      else {
        const base = new Float64Array(count)
        for (const s of g.series) {
          const points = s.values.map((_, i): [number, number] | null => {
            const v = value(s, i)
            if (v === null) return null
            if (g.kind === 'line') return [this.spot(x, i + 0.5, b), this.spot(y, g.stack === 'none' ? v : (base[i] += v), b)]
            return [this.spot(x, s.xs.some((q) => q !== null) ? (s.xs[i] ?? 0) : i + 1, b), this.spot(y, v, b)]
          })
          await this.trail(g, s, points)
        }
      }
    })
    if (g.kind !== 'stock') await this.labels(g, x, y, b, value)
  }

  /** A line through its points, broken where one is missing, and the marks on them. */
  private async trail(g: Group, s: Series, points: ([number, number] | null)[]) {
    const { pen } = this.s
    const bare = g.kind === 'scatter' && (val(g.n, 'scatterStyle') === 'marker' || kid(s.n, 'spPr', 'ln', 'noFill') !== undefined)
    if (s.line && !bare) {
      const segs: Seg[] = []
      const smooth = flag(val(s.n, 'smooth'), false)
      points.forEach((p, i) => {
        if (!p) return
        const before = points[i - 1]
        if (!before) return void segs.push(['M', ...p])
        if (!smooth) return void segs.push(['L', ...p])
        const [a, z] = [points[i - 2] ?? before, points[i + 1] ?? p]
        segs.push(['C', before[0] + (p[0] - a[0]) / 6, before[1] + (p[1] - a[1]) / 6, p[0] - (z[0] - before[0]) / 6, p[1] - (z[1] - before[1]) / 6, ...p])
      })
      pen.stroke(segs, { ...s.line, round: true })
    }
    const marker = kid(s.n, 'marker')
    const symbol = val(marker, 'symbol') ?? (g.kind === 'scatter' || flag(val(g.n, 'marker')) ? 'circle' : 'none')
    if (symbol === 'none' || points.length > 2000) return
    const size = num(val(marker, 'size'), 6) + 0.5
    const pr = kid(marker, 'spPr')
    const colour = s.line?.colour ?? accent(s.index, this.s)
    const fill = await readFill(pr?.kids.find((k) => /Fill$/.test(k.name)), this.s)
    const line = await readLine(kid(pr, 'ln'), this.s)
    points.forEach((p, i) => {
      if (!p) return
      const own = s.points.get(i)?.fill
      const box = { x: p[0] - size / 2, y: p[1] - size / 2, w: size, h: size }
      const path = sign(symbol, box)
      const f = own ?? (fill === undefined ? colour : fill)
      if (f && !/^(x|plus|star|dash)$/.test(symbol)) pen.fill(path, f, box)
      if (line || /^(x|plus|star|dash)$/.test(symbol)) pen.stroke(path, line ?? { colour, width: 1 })
    })
  }

  private widths(g: Group, b: Box, count: number) {
    const slot = (g.sideways ? b.h : b.w) / count
    const gap = Math.min(500, num(val(g.n, 'gapWidth'), 150)) / 100
    const over = g.stack === 'none' ? Math.max(-1, Math.min(1, num(val(g.n, 'overlap')) / 100)) : 1
    const many = g.stack === 'none' ? g.series.length : 1
    const each = slot / (many - (many - 1) * over + gap)
    return { slot, each, step: each * (1 - over), lead: (each * gap) / 2 }
  }
  /** Each bar's box, for drawing it and for writing its value. */
  private barBoxes(g: Group, x: Axis, y: Axis, b: Box, value: (s: Series, i: number) => Point) {
    const count = Math.max(1, x.names.length)
    const { each, step, lead } = this.widths(g, b, count)
    const [up, down] = [new Float64Array(count), new Float64Array(count)]
    const out: { s: Series; i: number; box: Box; v: number }[] = []
    g.series.forEach((s, k) => {
      for (let i = 0; i < Math.min(s.values.length, count); i++) {
        const v = value(s, i)
        if (v === null) continue
        const from = g.stack === 'none' ? (y.log ? y.min : Math.min(Math.max(0, y.min), y.max)) : v >= 0 ? up[i] : down[i]
        const to = g.stack === 'none' ? v : from + v
        if (g.stack !== 'none') (v >= 0 ? up : down)[i] = to
        const [p, q] = [this.spot(y, from, b), this.spot(y, to, b)]
        const start = this.spot(x, i, b)
        const forward = this.spot(x, i + 1, b) > start
        const off = lead + (g.stack === 'none' ? k * step : 0)
        const near = forward ? start + off : start - off - each
        out.push({ s, i, v, box: g.sideways ? { x: Math.min(p, q), y: near, w: Math.abs(q - p), h: each } : { x: near, y: Math.min(p, q), w: each, h: Math.abs(q - p) } })
      }
    })
    return out
  }
  private async bars(g: Group, x: Axis, y: Axis, b: Box, value: (s: Series, i: number) => Point) {
    for (const { s, i, box, v } of this.barBoxes(g, x, y, b, value)) {
      let fill = this.pointFill(g, s, i)
      if (v < 0 && flag(val(s.n, 'invertIfNegative')) && fill && !s.points.has(i)) fill = WHITE
      if (fill) this.s.pen.fill(boxPath(box), fill, box)
      const line = s.points.get(i)?.line ?? s.line ?? (fill === WHITE && Array.isArray(s.fill) ? { colour: s.fill, width: 0.75 } : null)
      if (line) this.s.pen.stroke(boxPath(box), line)
    }
  }
  private areas(g: Group, x: Axis, y: Axis, b: Box, value: (s: Series, i: number) => Point) {
    const count = Math.max(1, x.names.length)
    // An area runs from the middle of the first place to the middle of the last, or from edge to edge.
    const across = (i: number) => (count > 1 && val(y.n, 'crossBetween') === 'midCat' ? this.spot(x, (i * count) / (count - 1), b) : this.spot(x, i + 0.5, b))
    let under = new Float64Array(count)
    const shapes: { s: Series; segs: Seg[] }[] = []
    for (const s of g.series) {
      const over = new Float64Array(count)
      for (let i = 0; i < count; i++) over[i] = (g.stack === 'none' ? 0 : under[i]) + (value(s, i) ?? 0)
      const top = Array.from(over, (v, i): [number, number] => [across(i), this.spot(y, v, b)])
      const low = Array.from(g.stack === 'none' ? new Float64Array(count).fill(Math.min(Math.max(0, y.min), y.max)) : under, (v, i): [number, number] => [across(i), this.spot(y, v, b)]).reverse()
      shapes.push({ s, segs: [...[...top, ...low].map((p, i): Seg => [i ? 'L' : 'M', ...p]), ['Z']] })
      under = over
    }
    for (const { s, segs } of shapes) {
      if (s.fill) this.s.pen.fill(segs, s.fill, b)
      if (s.line) this.s.pen.stroke(segs, s.line)
    }
  }
  private bubbles(g: Group, x: Axis, y: Axis, b: Box) {
    const largest = Math.max(1e-9, ...g.series.flatMap((s) => s.sizes.map((v) => Math.abs(v ?? 0))))
    const most = (Math.min(b.w, b.h) / 8) * (num(val(g.n, 'bubbleScale'), 100) / 100)
    for (const s of g.series)
      s.values.forEach((v, i) => {
        if (v === null) return
        const r = Math.sqrt(Math.abs(s.sizes[i] ?? largest) / largest) * most
        const box = { x: this.spot(x, s.xs[i] ?? i + 1, b) - r, y: this.spot(y, v, b) - r, w: 2 * r, h: 2 * r }
        const f = this.pointFill(g, s, i)
        if (f) this.s.pen.fill(ellipsePath(box), Array.isArray(f) ? [f[0], f[1], f[2], f[3] * 0.8] : f, box)
        if (s.line) this.s.pen.stroke(ellipsePath(box), s.line)
      })
  }
  /** Prices: a line from the lowest to the highest of the day, with ticks where it opened and closed. */
  private stock(g: Group, x: Axis, y: Axis, b: Box) {
    const count = Math.max(1, x.names.length)
    const segs: Seg[] = []
    const tick = Math.min(5, b.w / count / 3)
    for (let i = 0; i < count; i++) {
      const day = g.series.map((s) => s.values[i]).filter((v): v is number => v !== null && v !== undefined)
      if (!day.length) continue
      const at = this.spot(x, i + 0.5, b)
      segs.push(['M', at, this.spot(y, Math.min(...day), b)], ['L', at, this.spot(y, Math.max(...day), b)])
      if (g.series.length > 3) segs.push(['M', at - tick, this.spot(y, day[0], b)], ['L', at, this.spot(y, day[0], b)])
      segs.push(['M', at, this.spot(y, day.at(-1)!, b)], ['L', at + tick, this.spot(y, day.at(-1)!, b)])
    }
    this.s.pen.stroke(segs, { colour: this.base.colour, width: 1 })
  }

  /** What the labels of a series say at a point; undefined when it has none there. */
  private labelFor(g: Group, s: Series, i: number, share?: number): { text: string; style: Style; place: string } | undefined {
    const of = kid(s.n, 'dLbls') ?? kid(g.n, 'dLbls')
    if (!of) return undefined
    const own = kids(of, 'dLbl').find((d) => num(val(d, 'idx')) === i)
    if (flag(val(own, 'delete')) || (!own && flag(val(of, 'delete')))) return undefined
    const from = own ?? of
    const on = (name: string) => flag(val(from, name) ?? val(of, name))
    const rich = kid(own, 'tx', 'rich')
    const format = kid(own, 'numFmt') ?? kid(of, 'numFmt')
    const code = format && !flag(format.attrs.sourceLinked) ? format.attrs.formatCode : undefined
    const parts = rich
      ? [kids(rich, 'p').map((p) => p.kids.filter((k) => k.name === 'r' || k.name === 'fld').map((r) => kid(r, 't')?.text ?? '').join('')).join(' ')]
      : [
          on('showSerName') ? s.name : '',
          on('showCatName') ? (s.cats[i] ?? '') : '',
          on('showVal') && s.values[i] !== null ? writeNumber(s.values[i]!, on('showPercent') ? s.format : (code ?? s.format), this.s.region ?? PLAIN_REGION).text.trim() : '',
          on('showPercent') && share !== undefined ? writeNumber(share, code && /%/.test(code) ? code : '0%').text : '',
        ].filter(Boolean)
    if (!parts.length || !parts.join('').trim()) return undefined
    return { text: parts.join(kid(from, 'separator')?.text ?? (g.kind === 'pie' ? ' ' : ', ')), style: this.styleOf(kid(own, 'txPr'), this.styleOf(kid(of, 'txPr'), this.base)), place: val(own, 'dLblPos') ?? val(of, 'dLblPos') ?? '' }
  }
  private async labels(g: Group, x: Axis, y: Axis, b: Box, value: (s: Series, i: number) => Point) {
    const { pen } = this.s
    const say = async (l: { text: string; style: Style }, cx: number, cy: number) => pen.text(l.text, l.style, cx - this.wide(l.text, l.style) / 2, cy + l.style.size * 0.35)
    if (g.kind === 'bar') {
      for (const { s, i, box, v } of this.barBoxes(g, x, y, b, value)) {
        const l = this.labelFor(g, s, i)
        if (!l) continue
        const [w, h] = [this.wide(l.text, l.style), l.style.size]
        const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2]
        const place = l.place || (g.stack === 'none' ? 'outEnd' : 'ctr')
        const far = place === 'outEnd' ? 1 : place === 'inEnd' ? -1 : 0
        const sign = v < 0 ? -1 : 1
        if (place === 'ctr' || !far) await say(l, place === 'inBase' && g.sideways ? box.x + w / 2 + 3 : cx, place === 'inBase' && !g.sideways ? box.y + box.h - h * 0.8 : cy)
        else if (g.sideways) await say(l, (sign > 0 ? box.x + box.w : box.x) + sign * far * (w / 2 + 3), cy)
        else await say(l, cx, (sign > 0 ? box.y : box.y + box.h) - sign * far * (h * 0.65 + 1.5))
      }
      return
    }
    const base = new Float64Array(Math.max(1, x.names.length))
    for (const s of g.series)
      for (const i of s.values.keys()) {
        const v = value(s, i)
        if (v === null) continue
        const up = g.stack === 'none' ? v : (base[i] = (base[i] ?? 0) + v)
        const l = this.labelFor(g, s, i)
        if (!l) continue
        const [px, py] = [this.spot(x, g.kind === 'scatter' || g.kind === 'bubble' ? (s.xs[i] ?? i + 1) : i + 0.5, b), this.spot(y, up, b)]
        const [w, h] = [this.wide(l.text, l.style), l.style.size]
        const place = l.place || (g.kind === 'line' || g.kind === 'scatter' ? 'r' : 'ctr')
        await say(l, place === 'r' ? px + w / 2 + 6 : place === 'l' ? px - w / 2 - 6 : px, place === 't' ? py - h * 0.6 - 4 : place === 'b' ? py + h * 0.6 + 4 : py)
      }
  }

  // ---- Round ones ----

  private async pies(room: Box) {
    const { pen } = this.s
    const g = this.groups[0]
    const ring = g.kind === 'ring'
    const list = ring ? g.series : g.series.slice(0, 1)
    const labelled = list.some((s) => s.values.some((_, i) => ['outEnd', 'bestFit', ''].includes(this.labelFor(g, s, i, 0.5)?.place ?? 'none')))
    const r = Math.max(2, (Math.min(room.w, room.h) / 2) * (labelled && !ring ? 0.8 : 0.94))
    const [cx, cy] = [room.x + room.w / 2, room.y + room.h / 2]
    const hole = ring ? Math.min(0.9, Math.max(0.1, num(val(g.n, 'holeSize'), 50) / 100)) * r : 0
    const wide = (r - hole) / Math.max(1, list.length)
    for (const [k, s] of list.entries()) {
      const total = s.values.reduce<number>((n, v) => n + Math.abs(v ?? 0), 0)
      if (!total) continue
      const [r1, r2] = [ring ? hole + k * wide : 0, ring ? hole + (k + 1) * wide : r]
      let a = num(val(g.n, 'firstSliceAng')) - 90
      const words: (() => Promise<unknown>)[] = []
      for (const [i, v] of s.values.entries()) {
        const share = Math.abs(v ?? 0) / total
        if (!share) continue
        const sweep = share * 360
        const mid = ((a + sweep / 2) * Math.PI) / 180
        const pull = ((s.points.get(i)?.pull ?? num(val(s.n, 'explosion'))) / 100) * r * 0.6
        const [x, y] = [cx + Math.cos(mid) * pull, cy + Math.sin(mid) * pull]
        const segs: Seg[] = share > 0.9999 ? [...arc(x, y, r2, r2, a, 360), ['Z'], ...(r1 ? [...arc(x, y, r1, r1, a, -360), ['Z'] as Seg] : [])] : r1 ? [...arc(x, y, r2, r2, a, sweep), ...arc(x, y, r1, r1, a + sweep, -sweep, true), ['Z']] : [['M', x, y], ...arc(x, y, r2, r2, a, sweep, true), ['Z']]
        const fill = this.pointFill(g, s, i)
        const box = { x: x - r2, y: y - r2, w: 2 * r2, h: 2 * r2 }
        if (fill) pen.fill(segs, fill, box)
        const line = s.points.get(i)?.line ?? s.line
        if (line) pen.stroke(segs, line)
        const l = this.labelFor(g, s, i, share)
        if (l) {
          const w = this.wide(l.text, l.style)
          const inside = l.place === 'ctr' || l.place === 'inEnd' || ring || (l.place !== 'outEnd' && share > 0.08 && w < r * 0.8)
          const at = ring ? (r1 + r2) / 2 : inside ? r * (l.place === 'ctr' ? 0.5 : 0.68) : r + 5
          const [px, py] = [x + Math.cos(mid) * at, y + Math.sin(mid) * at]
          words.push(() => pen.text(l.text, l.style, inside ? px - w / 2 : Math.cos(mid) >= 0 ? px : px - w, py + l.style.size * 0.35))
        }
        a += sweep
      }
      for (const w of words) await w()
    }
  }

  private async radar(room: Box) {
    const { pen } = this.s
    const g = this.groups[0]
    const n = Math.max(3, ...g.series.map((s) => s.values.length))
    const axis = kids(this.area, 'valAx')[0]
    const style = this.styleOf(kid(kids(this.area, 'catAx')[0], 'txPr'), this.base)
    const scaling = kid(axis, 'scaling')
    const [lo, hi] = this.reach(g)
    const scale = roundScale(lo, hi, 5, { min: kid(scaling, 'min') ? num(val(scaling, 'min')) : undefined, max: kid(scaling, 'max') ? num(val(scaling, 'max')) : undefined })
    const r = Math.max(5, Math.min(room.w * 0.36, room.h / 2 - this.high(style) - 4))
    const [cx, cy] = [room.x + room.w / 2, room.y + room.h / 2]
    const p = (i: number, v: number): [number, number] => {
      const [a, d] = [(i / n) * 2 * Math.PI - Math.PI / 2, (r * (v - scale.min)) / (scale.max - scale.min || 1)]
      return [cx + Math.cos(a) * d, cy + Math.sin(a) * d]
    }
    const loop = (v: (i: number) => number): Seg[] => [...Array.from({ length: n }, (_, i): Seg => [i ? 'L' : 'M', ...p(i, v(i))]), ['Z']]
    const thin: Stroke = { colour: [0.8, 0.8, 0.8, 1], width: 0.6 }
    for (let v = scale.min + scale.step; v <= scale.max * 1.0001; v += scale.step) pen.stroke(loop(() => v), thin)
    for (let i = 0; i < n; i++) pen.stroke([['M', cx, cy], ['L', ...p(i, scale.max)]], thin)
    for (const s of g.series) {
      const path = loop((i) => s.values[i] ?? scale.min)
      if (s.fill) pen.fill(path, Array.isArray(s.fill) ? [s.fill[0], s.fill[1], s.fill[2], 0.6] : s.fill, room)
      if (s.line) pen.stroke(path, s.line)
    }
    const names = g.series.find((s) => s.cats.some(Boolean))?.cats ?? []
    for (let i = 0; i < n; i++) {
      const [x, y] = p(i, scale.max + (scale.max - scale.min) * 0.06)
      const w = this.wide(names[i] ?? '', style)
      const c = Math.cos((i / n) * 2 * Math.PI - Math.PI / 2)
      await pen.text(names[i] ?? '', style, Math.abs(c) < 0.2 ? x - w / 2 : c > 0 ? x : x - w, y + style.size * 0.35)
    }
    for (let v = scale.min; v <= scale.max * 1.0001; v += scale.step) {
      const t = writeNumber(Number(v.toPrecision(12)), g.series[0].format, this.s.region ?? PLAIN_REGION).text.trim()
      await pen.text(t, { ...style, size: style.size * 0.85 }, cx - this.wide(t, { ...style, size: style.size * 0.85 }) - 3, p(0, v)[1] + 3)
    }
  }
}

const ends = (v: Point[]): [number, number] => {
  let [lo, hi] = [Infinity, -Infinity]
  for (const x of v) if (x !== null) (lo = Math.min(lo, x)), (hi = Math.max(hi, x))
  return [lo, hi]
}
function logScale(lo: number, hi: number, base: number, min?: number, max?: number) {
  const low = lo > 0 ? lo : hi / 1000
  const power = (x: number) => Math.log(x) / Math.log(base)
  return { min: min && min > 0 ? min : base ** Math.floor(power(low) + 1e-9), max: max && max > 0 ? max : base ** Math.ceil(power(hi) - 1e-9), step: base }
}
/** The small marks on a line's points. */
function sign(kind: string, b: Box): Seg[] {
  const [cx, cy, x2, y2] = [b.x + b.w / 2, b.y + b.h / 2, b.x + b.w, b.y + b.h]
  if (kind === 'square') return boxPath(b)
  if (kind === 'diamond') return [['M', cx, b.y], ['L', x2, cy], ['L', cx, y2], ['L', b.x, cy], ['Z']]
  if (kind === 'triangle') return [['M', cx, b.y], ['L', x2, y2], ['L', b.x, y2], ['Z']]
  if (kind === 'x' || kind === 'star') return [['M', b.x, b.y], ['L', x2, y2], ['M', x2, b.y], ['L', b.x, y2], ...(kind === 'star' ? ([['M', cx, b.y], ['L', cx, y2]] as Seg[]) : [])]
  if (kind === 'plus') return [['M', cx, b.y], ['L', cx, y2], ['M', b.x, cy], ['L', x2, cy]]
  if (kind === 'dash') return [['M', b.x, cy], ['L', x2, cy]]
  return ellipsePath(b)
}
