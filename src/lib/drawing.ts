// Shapes, pictures, groups, tables and the text in them, as PowerPoint and Excel describe what is drawn (DrawingML). What
// a shape doesn't say itself, it takes from its style, its placeholder on the slide's layout, and the file's theme.
import { shapeOf, type Outline } from './geometry'
import { BLACK, WHITE, colourIn, mixed, paler, readColour, type Colour, type Theme } from './officeColour'
import type { Region } from './numberFormat'
import type { Link, Package } from './package'
import { unsymbolled } from './symbols'
import { oldPictures } from './vml'
import { boxPath, type Box, type Changes, type Fill, type Gradient, type Pen, type Pictures, type Seg, type Stroke } from './paint'
import { breakLines, type Line, type Span, type Style, type Type } from './textSet'
import { flag, kid, kids, num, within, type Node } from './xml'

/** English Metric Units in a point. */
export const EMU = 12_700
const pt = (s: string | undefined, or = 0) => (s === undefined ? or : num(s) / EMU)
const pct = (s: string | undefined, or = 0) => (s === undefined ? or : s.endsWith('%') ? num(s.slice(0, -1)) / 100 : num(s) / 100_000)

/** Where a shape stands in the lists text takes its looks from: its own, its layout's, its master's, the file's. */
export type Levels = (Node | undefined)[]

export interface Scene {
  file: Package
  /** The part being drawn, for the links in it. */
  part: string
  theme: Theme
  pen: Pen
  type: Type
  pictures: Pictures
  /** What text looks like where nothing says; the last word for every shape. */
  text: Levels
  /** The table styles the file brings. */
  tables?: Node
  /** What "slide number" and the like say here. */
  field(type: string, said: string): string
  chart(scene: Scene, part: string, box: Box): Promise<boolean>
  /** What cells hold, for a chart saved without its numbers: "Sheet1!$B$2:$B$9". */
  cells?(ref: string): (string | number | null)[]
  region?: Region
  /** Inside a group: where its shapes, which are placed in the group's own measure, stand on the page. */
  into?: (b: Box) => Box
  /** Something couldn't be drawn. */
  missed(): void
  /** Writes what a Word shape holds, which flows like a document of its own, into this box. */
  write?(sp: Node, box: Box): Promise<void>
}

interface Frame {
  box: Box
  turn: number
  flipH: boolean
  flipV: boolean
}
function frameOf(xfrm: Node | undefined, s: Pick<Scene, 'into'>): Frame | undefined {
  const [off, ext] = [kid(xfrm, 'off'), kid(xfrm, 'ext')]
  if (!off || !ext) return undefined
  const turn = num(xfrm!.attrs.rot) / 60_000
  const own = { x: pt(off.attrs.x), y: pt(off.attrs.y), w: pt(ext.attrs.cx), h: pt(ext.attrs.cy) }
  let box = s.into?.(own) ?? own
  // One lying on its side is made wider where the group is made taller.
  if (s.into && Math.abs((((turn % 180) + 180) % 180) - 90) < 45) {
    const [cx, cy] = [own.x + own.w / 2, own.y + own.h / 2]
    const side = s.into({ x: cx - own.h / 2, y: cy - own.w / 2, w: own.h, h: own.w })
    box = { x: side.x + (side.w - side.h) / 2, y: side.y + (side.h - side.w) / 2, w: side.h, h: side.w }
  }
  if (![box.x, box.y, box.w, box.h].every((v) => Math.abs(v) < 1e5)) return undefined
  return { box: { ...box, w: Math.max(0, box.w), h: Math.max(0, box.h) }, turn, flipH: flag(xfrm!.attrs.flipH), flipV: flag(xfrm!.attrs.flipV) }
}

const FILLS = /^(noFill|solidFill|gradFill|blipFill|pattFill|grpFill)$/
const fillNode = (n: Node | undefined) => n?.kids.find((k) => FILLS.test(k.name))

/** Turns a fill as written into one that can be drawn. Null: no fill; undefined: it isn't said. */
export async function readFill(n: Node | undefined, s: Scene, own?: Colour, group?: Fill | null): Promise<Fill | null | undefined> {
  if (!n) return undefined
  if (n.name === 'noFill') return null
  if (n.name === 'grpFill') return group
  if (n.name === 'solidFill') return colourIn(n, s.theme, own) ?? null
  if (n.name === 'pattFill') {
    const [front, back] = [colourIn(kid(n, 'fgClr'), s.theme, own) ?? BLACK, colourIn(kid(n, 'bgClr'), s.theme, own) ?? WHITE]
    const share = /^pct(\d+)$/.exec(n.attrs.prst ?? '')?.[1]
    return mixed(back, front, share ? Number(share) / 100 : /^(lt|dot|dash|sm)/.test(n.attrs.prst ?? '') ? 0.25 : /^(dk|wd|lg|solid)/.test(n.attrs.prst ?? '') ? 0.6 : 0.4)
  }
  if (n.name === 'gradFill') {
    const stops = kids(kid(n, 'gsLst'), 'gs').flatMap((g): Gradient['stops'] => {
      const colour = colourIn(g, s.theme, own)
      return colour ? [{ at: Math.min(1, Math.max(0, pct(g.attrs.pos))), colour }] : []
    })
    if (stops.length < 2) return stops[0]?.colour // none at all: it goes by the shape's style
    const path = kid(n, 'path')
    if (path) {
      const r = kid(path, 'fillToRect')?.attrs ?? {}
      return { gradient: { stops, from: [(pct(r.l) + 1 - pct(r.r)) / 2, (pct(r.t) + 1 - pct(r.b)) / 2] } }
    }
    return { gradient: { stops, angle: num(kid(n, 'lin')?.attrs.ang) / 60_000 } }
  }
  if (n.name === 'blipFill') {
    const picture = await readPicture(n, s, own)
    if (!picture) return null
    const tile = kid(n, 'tile')
    if (tile) {
      const [w, h] = [picture.image.width * 0.75 * pct(tile.attrs.sx, 1), picture.image.height * 0.75 * pct(tile.attrs.sy, 1)]
      if (w > 0 && h > 0) return { picture: { ...picture, tile: { w, h } } }
    }
    return { picture }
  }
  return undefined
}
async function readPicture(blipFill: Node | undefined, s: Scene, own?: Colour) {
  const blip = kid(blipFill, 'blip')
  const at = s.file.linked(s.part, blip?.attrs['r:embed'])
  if (!at) {
    // A picture kept elsewhere: only its address is in the file, and nothing is ever fetched.
    if (blip) s.missed()
    return null
  }
  const image = await s.pictures.get(at, s.file.bytes(at), changesOf(blip!, s, own))
  if (!image) return null
  const c = kid(blipFill, 'srcRect')?.attrs
  const solid = kid(blip, 'alphaModFix')
  // Room left round a picture ("fillRect") is written as a crop the other way.
  const crop = c && { l: pct(c.l), t: pct(c.t), r: pct(c.r), b: pct(c.b) }
  return { image, ...(crop ? { crop } : {}), ...(solid ? { alpha: pct(solid.attrs.amt, 1) } : {}) }
}

/** What is done to a picture's colours: two in place of all, grey, lighter, starker, or one made clear. */
function changesOf(blip: Node, s: Scene, own?: Colour): Changes | undefined {
  const c: Changes = {}
  const two = kid(blip, 'duotone')
  if (two) {
    const [a, b] = two.kids.map((k) => readColour(k, s.theme, own))
    if (a && b) c.two = [a, b]
  }
  if (kid(blip, 'grayscl')) c.grey = true
  const level = kid(blip, 'biLevel')
  if (level) c.level = pct(level.attrs.thresh, 0.5)
  const lum = kid(blip, 'lum')?.attrs
  if (lum && (num(lum.bright) || num(lum.contrast))) c.light = [pct(lum.bright), pct(lum.contrast)]
  const clear = kid(blip, 'clrChange')
  const [from, to] = [colourIn(kid(clear, 'clrFrom'), s.theme), colourIn(kid(clear, 'clrTo'), s.theme)]
  if (from && to) c.swap = [from, to]
  return Object.keys(c).length ? c : undefined
}

const DASHES: Record<string, number[]> = { dot: [1, 3], sysDot: [1, 1], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3] }
interface Drawn extends Stroke {
  head?: Tip
  tail?: Tip
}
interface Tip {
  kind: string
  wide: number
  long: number
}
/** A line as written: on the shape, or under it in its style. */
export async function readLine(n: Node | undefined, s: Scene, own?: Colour, under?: Drawn | null): Promise<Drawn | null | undefined> {
  if (!n) return under
  const fill = await readFill(fillNode(n), s, own)
  if (fill === null) return null
  const colour = Array.isArray(fill) ? fill : fill && 'gradient' in fill ? fill.gradient.stops[0].colour : under?.colour
  if (!colour) return undefined
  const width = n.attrs.w === undefined ? (under?.width ?? 0.75) : Math.max(0.25, pt(n.attrs.w))
  const kind = kid(n, 'prstDash')?.attrs.val
  const custom = kids(kid(n, 'custDash'), 'ds').flatMap((d) => [pct(d.attrs.d), pct(d.attrs.sp)])
  const dash = kind === 'solid' ? undefined : (DASHES[kind ?? ''] ?? (custom.length ? custom : undefined))?.map((d) => d * width) ?? under?.dash
  const size = (v: string | undefined) => (v === 'sm' ? 2 : v === 'lg' ? 5 : 3)
  const tip = (t: Node | undefined): Tip | undefined => (t?.attrs.type && t.attrs.type !== 'none' ? { kind: t.attrs.type, wide: size(t.attrs.w), long: size(t.attrs.len) } : undefined)
  return { colour, width, dash, round: n.attrs.cap === 'rnd' || kid(n, 'round') !== undefined, head: tip(kid(n, 'headEnd')) ?? under?.head, tail: tip(kid(n, 'tailEnd')) ?? under?.tail }
}

/** A theme's own pictures belong to the theme, whose links aren't the slide's. */
export const ofTheme = (s: Scene): Scene => (s.theme.part ? { ...s, part: s.theme.part } : s)

/** A shape's looks from its style: numbers into the theme's lists, and a colour for each. */
async function styleOf(style: Node | undefined, s: Scene) {
  const pick = (ref: string, list: Node[]) => {
    const n = kid(style, ref)
    const i = num(n?.attrs.idx)
    return { node: i > 0 && i < 1000 ? list[Math.min(i, list.length) - 1] : undefined, own: colourIn(n, s.theme), none: !n || i === 0 }
  }
  const [f, l] = [pick('fillRef', s.theme.styles.fills), pick('lnRef', s.theme.styles.lines)]
  return {
    fill: f.none ? undefined : ((await readFill(f.node, ofTheme(s), f.own)) ?? f.own),
    line: l.none ? undefined : ((await readLine(l.node, ofTheme(s), l.own)) ?? (l.own ? { colour: l.own, width: 0.75 } : undefined)),
    text: colourIn(kid(style, 'fontRef'), s.theme),
    font: kid(style, 'fontRef')?.attrs.idx,
  }
}

const shaded = (f: Fill, how: Outline['shade']): Fill => {
  if (!how || how === 'none' || !Array.isArray(f)) return f
  return how === 'lighten' ? mixed(f, WHITE, 0.4) : how === 'lightenLess' ? mixed(f, WHITE, 0.2) : how === 'darken' ? mixed(f, BLACK, 0.4) : mixed(f, BLACK, 0.2)
}

/** Draws every shape in a tree, the first at the back. `inherit` finds what a placeholder takes from the layout. */
export async function drawTree(tree: Node | undefined, s: Scene, inherit?: (sp: Node) => { boxes: (Node | undefined)[]; text: Levels; body: (Node | undefined)[] } | null, group?: Fill | null, depth = 0): Promise<void> {
  for (const n of kids(tree)) {
    if (flag(kid(n.kids.find((k) => /^nv\w+Pr$/.test(k.name)), 'cNvPr')?.attrs.hidden)) continue
    if (n.name === 'sp' || n.name === 'cxnSp') await drawShape(n, s, inherit, group)
    else if (n.name === 'pic') await drawPicture(n, s, inherit)
    else if (n.name === 'graphicFrame') await drawFrame(n, s, inherit)
    else if (n.name === 'grpSp' && depth < 30) {
      const pr = kid(n, 'grpSpPr')
      const x = kid(pr, 'xfrm')
      const f = frameOf(x, s)
      const own = await readFill(fillNode(pr), s, undefined, group)
      const inner = (scene: Scene) => drawTree(n, scene, inherit, own === undefined ? group : own, depth + 1)
      if (!f) {
        await inner(s)
        continue
      }
      const [from, size] = [kid(x, 'chOff')?.attrs, kid(x, 'chExt')?.attrs]
      const [kx, ky] = [pt(size?.cx) ? f.box.w / pt(size?.cx) : 1, pt(size?.cy) ? f.box.h / pt(size?.cy) : 1]
      // Only places and sizes follow the group: its lines stay as thick, and its letters as large, as they are.
      const into = (b: Box): Box => ({ x: f.box.x + (b.x - pt(from?.x)) * kx, y: f.box.y + (b.y - pt(from?.y)) * ky, w: b.w * kx, h: b.h * ky })
      await turned(s.pen, f, () => inner({ ...s, into }))
    }
  }
}

async function turned(pen: Pen, f: Frame, work: () => Promise<void>) {
  await pen.withinAsync(async () => {
    const kept = pen.linkOffset
    if (f.turn || f.flipH || f.flipV) {
      pen.turn(f.turn, f.box.x + f.box.w / 2, f.box.y + f.box.h / 2, f.flipH, f.flipV)
      pen.linkOffset = null
    }
    await work()
    pen.linkOffset = kept
  })
}

async function drawShape(n: Node, s: Scene, inherit?: Parameters<typeof drawTree>[2], group?: Fill | null) {
  const from = inherit?.(n)
  if (from === null) return
  const own = kid(n, 'spPr')
  // Each thing is taken from the first that says it: the shape, its layout's, its master's.
  const line = [own, ...(from?.boxes ?? [])]
  const f = line.map((p) => frameOf(kid(p, 'xfrm'), s)).find(Boolean)
  if (!f) return
  const style = await styleOf(kid(n, 'style'), s)
  const geometry = line.find((p) => kid(p, 'prstGeom') ?? kid(p, 'custGeom'))
  // Its own style comes before what the layout says.
  let fill = await readFill(fillNode(own), s, undefined, group)
  if (fill === undefined) fill = style.fill
  for (const p of line.slice(1)) if (fill === undefined) fill = await readFill(fillNode(p), s, undefined, group)
  let stroke = await readLine(kid(own, 'ln'), s, undefined, style.line ?? (await readLine(kid(line.slice(1).find((p) => kid(p, 'ln')), 'ln'), s)))
  const shape = shapeOf(geometry, f.box)
  const isLine = n.name === 'cxnSp' || (f.box.w === 0 || f.box.h === 0)
  if (n.name === 'cxnSp' && stroke === undefined) stroke = { colour: BLACK, width: 0.75 }
  await turned(s.pen, f, async () => {
    for (const p of shape.paths) if (fill && p.shade !== 'none' && !isLine && p.segs.length) s.pen.fill(p.segs, shaded(fill, p.shade), f.box, shape.paths.length === 1 && p.segs.filter((x) => x[0] === 'M').length > 1)
    if (stroke) for (const p of shape.paths) if (p.line && p.segs.length) strokeWithTips(s.pen, p.segs, stroke)
  })
  const body = kid(n, 'txBody') ?? kid(n, 'txbx')
  if (!body) return
  // Text turns with its shape but is never mirrored; upside down counts as half a turn.
  await turned(s.pen, { ...f, flipH: false, flipV: false, turn: f.turn + (f.flipV ? 180 : 0) }, async () => {
    const mirrored = (b: Box): Box => ({ ...b, x: f.flipH ? 2 * f.box.x + f.box.w - b.x - b.w : b.x, y: f.flipV ? 2 * f.box.y + f.box.h - b.y - b.h : b.y })
    if (s.write && body.name === 'txbx') return s.write(n, mirrored(shape.text))
    await drawText(body, mirrored(shape.text), s, { levels: from?.text ?? [], bodies: from?.body ?? [], colour: style.text, major: style.font === 'major' })
  })
}

/** A line with its arrow heads; the line itself stops short, so it doesn't show past their points. */
function strokeWithTips(pen: Pen, segs: Seg[], l: Drawn) {
  const path = segs.map((x) => [...x] as Seg)
  const tips: { at: [number, number]; angle: number; tip: Tip }[] = []
  const w = Math.max(l.width, 1.5)
  const ends = (x: Seg) => (x[0] === 'Z' ? null : ([x[x.length - 2], x[x.length - 1]] as [number, number]))
  const pull = (at: [number, number], towards: [number, number], by: number): [number, number] => {
    const d = Math.hypot(towards[0] - at[0], towards[1] - at[1]) || 1
    return [at[0] + ((towards[0] - at[0]) * Math.min(by, d * 0.8)) / d, at[1] + ((towards[1] - at[1]) * Math.min(by, d * 0.8)) / d]
  }
  const short = (t: Tip) => (t.kind === 'triangle' || t.kind === 'stealth' ? t.long * w * 0.7 : 0)
  if (path.length > 1 && path.every((x) => x[0] !== 'Z')) {
    const [first, second, before, last] = [path[0], path[1], path[path.length - 2], path[path.length - 1]]
    if (l.head) {
      const at = ends(first)!
      const next: [number, number] = second[0] === 'C' ? [second[1], second[2]] : ends(second)!
      const near = Math.hypot(next[0] - at[0], next[1] - at[1]) < 0.01 ? ends(second)! : next
      tips.push({ at, angle: Math.atan2(at[1] - near[1], at[0] - near[0]), tip: l.head })
      ;[first[1], first[2]] = pull(at, near, short(l.head)) as [number & 'M', number]
    }
    if (l.tail) {
      const at = ends(last)!
      const prior: [number, number] = last[0] === 'C' ? [last[3], last[4]] : ends(before)!
      const near = Math.hypot(prior[0] - at[0], prior[1] - at[1]) < 0.01 ? ends(before)! : prior
      tips.push({ at, angle: Math.atan2(at[1] - near[1], at[0] - near[0]), tip: l.tail })
      const p = pull(at, near, short(l.tail))
      ;(last as number[])[last.length - 2] = p[0]
      ;(last as number[])[last.length - 1] = p[1]
    }
  }
  pen.stroke(path, l)
  for (const { at, angle, tip } of tips) {
    const [long, half] = [tip.long * w, (tip.wide * w) / 2]
    const [c, sn] = [Math.cos(angle), Math.sin(angle)]
    const p = (x: number, y: number): [number, number] => [at[0] + x * c - y * sn, at[1] + x * sn + y * c]
    const shape = (...points: [number, number][]): Seg[] => [...points.map(([x, y], i): Seg => [i ? 'L' : 'M', ...p(x, y)]), ['Z']]
    const box = { x: at[0] - long, y: at[1] - long, w: 2 * long, h: 2 * long }
    if (tip.kind === 'arrow') pen.stroke(shape([-long, -half], [0, 0], [-long, half]).slice(0, 3), { colour: l.colour, width: l.width, round: true })
    else pen.fill(tip.kind === 'stealth' ? shape([0, 0], [-long, -half], [-long * 0.65, 0], [-long, half]) : tip.kind === 'diamond' ? shape([long / 2, 0], [0, -half], [-long / 2, 0], [0, half]) : tip.kind === 'oval' ? shape(...Array.from({ length: 20 }, (_, i): [number, number] => [(Math.cos((i * Math.PI) / 10) * long) / 2, Math.sin((i * Math.PI) / 10) * half])) : shape([0, 0], [-long, -half], [-long, half]), l.colour, box)
  }
}

async function drawPicture(n: Node, s: Scene, inherit?: Parameters<typeof drawTree>[2]) {
  const from = inherit?.(n)
  if (from === null) return
  const pr = kid(n, 'spPr')
  const f = [pr, ...(from?.boxes ?? [])].map((p) => frameOf(kid(p, 'xfrm'), s)).find(Boolean)
  if (!f) return
  const picture = await readPicture(kid(n, 'blipFill'), s)
  const style = await styleOf(kid(n, 'style'), s)
  const [back, stroke] = [await readFill(fillNode(pr), s), await readLine(kid(pr, 'ln'), s, undefined, style.line)]
  await turned(s.pen, f, async () => {
    const shape = shapeOf(pr, f.box)
    const plain = shape.paths.length === 1 && (kid(pr, 'prstGeom')?.attrs.prst ?? 'rect') === 'rect' && !kid(pr, 'custGeom')
    for (const p of shape.paths) {
      if (back && p.segs.length) s.pen.fill(p.segs, back, f.box)
      if (picture && plain) s.pen.picture(picture, f.box)
      else if (picture && p.shade !== 'none' && p.segs.length) s.pen.fill(p.segs, { picture }, f.box)
      if (stroke && p.line) s.pen.stroke(p.segs, stroke)
    }
  })
}

async function drawFrame(n: Node, s: Scene, inherit?: Parameters<typeof drawTree>[2]) {
  const from = inherit?.(n)
  if (from === null) return
  const f = frameOf(kid(n, 'xfrm'), s) ?? from?.boxes.map((p) => frameOf(kid(p, 'xfrm'), s)).find(Boolean)
  const data = kid(n, 'graphic', 'graphicData')
  if (!f || !data) return
  const table = kid(data, 'tbl')
  if (table) return drawTable(table, f.box, s)
  const chart = kid(data, 'chart')
  if (chart) {
    const part = s.file.linked(s.part, chart.attrs['r:id'])
    if (!part || chart.attrs['r:id'] === undefined || !(await s.chart(s, part, f.box))) s.missed()
    return
  }
  // A diagram ("SmartArt") is kept a second time as the plain shapes it comes to.
  const diagram = kid(data, 'relIds')
  if (diagram) {
    const part = diagramShapes(s, diagram)
    if (!part) return s.missed()
    const tree = kid(s.file.xml(part), 'spTree')
    await s.pen.withinAsync(async () => {
      s.pen.move(f.box.x, f.box.y)
      const o = s.pen.linkOffset
      s.pen.linkOffset = o && [o[0] + f.box.x * o[2], o[1] + f.box.y * o[2], o[2]]
      // Its shapes are placed in its own measure: as large as it is itself, whatever a group round it makes of it.
      const own = frameOf(kid(n, 'xfrm'), {})?.box ?? f.box
      const [kx, ky] = [own.w ? f.box.w / own.w : 1, own.h ? f.box.h / own.h : 1]
      await drawTree(tree, { ...s, part, into: s.into && ((b) => ({ x: b.x * kx, y: b.y * ky, w: b.w * kx, h: b.h * ky })) })
      s.pen.linkOffset = o
    })
    return
  }
  // Something from another program: the picture of it that is kept with it.
  const pic = [...within(data, 'pic')][0]
  if (pic) return drawPicture(pic, s)
  // Older files keep that picture in a drawing of the old kind.
  const old = kid(data, 'oleObj')?.attrs.spid
  const vml = old && s.file.first(s.part, 'vmlDrawing')
  const at = vml && oldPictures(s.file, vml).find((p) => p.ids.includes(old))?.part
  if (!at) return s.missed()
  const image = await s.pictures.get(at, s.file.bytes(at))
  if (image) await turned(s.pen, f, async () => s.pen.picture({ image }, f.box))
}
/** Players, buttons and the like, whose last look is kept in a drawing of the old kind. */
export async function drawControls(controls: Node | undefined, s: Scene) {
  for (const c of kids(controls, 'control')) {
    const pic = kid(c, 'pic')
    if (pic) {
      await drawPicture(pic, s)
      continue
    }
    const vml = s.file.first(s.part, 'vmlDrawing')
    const old = vml && c.attrs.spid ? oldPictures(s.file, vml).find((p) => p.ids.some((id) => id === c.attrs.spid || id === `_x0000_s${c.attrs.spid}`)) : undefined
    const image = old && (await s.pictures.get(old.part, s.file.bytes(old.part)))
    if (!old || !old.width || !old.height) s.missed()
    else if (image) s.pen.picture({ image }, { x: old.left, y: old.top, w: old.width, h: old.height })
  }
}
function diagramShapes(s: Scene, ids: Node): string | undefined {
  const parts = [...s.file.rels(s.part).values()].filter((l: Link) => l.type === 'diagramDrawing' && s.file.bytes(l.target))
  if (parts.length <= 1) return parts[0]?.target
  const data = s.file.linked(s.part, ids.attrs['r:dm'])
  const says = [...within(s.file.xml(data), 'dataModelExt')][0]?.attrs.relId
  return s.file.linked(s.part, says) ?? parts[0].target
}

// ---- Text ----

interface TextFrom {
  levels: Levels
  bodies: (Node | undefined)[]
  colour?: Colour
  bold?: boolean
  major?: boolean
}
interface Para {
  spans: Span[]
  align: string
  left: number
  indent: number
  before: number
  after: number
  /** Lines this many times their natural height, or so many points. */
  lines: { times?: number; points?: number }
  bullet?: { text: string; style: Style }
  rtl: boolean
  size: number
}
const ALGN: Record<string, string> = { l: 'left', r: 'right', ctr: 'center', just: 'justify', dist: 'justify', justLow: 'justify', thaiDist: 'justify' }

/** Everything about one paragraph, with what it takes from the lists above it. */
function readPara(p: Node, s: Scene, from: TextFrom, own: Node | undefined, shrink: number, counters: number[]): Para {
  const pPr = kid(p, 'pPr')
  const level = Math.max(0, Math.min(8, Math.floor(num(pPr?.attrs.lvl))))
  const chain = [pPr, ...[own, ...from.levels, ...s.text].map((l) => kid(l, `lvl${level + 1}pPr`) ?? undefined), ...[own, ...from.levels, ...s.text].map((l) => kid(l, 'defPPr'))].filter((x): x is Node => !!x)
  const attr = (name: string) => chain.find((c) => c.attrs[name] !== undefined)?.attrs[name]
  const part = (name: string) => chain.map((c) => kid(c, name)).find(Boolean)
  const marks = chain.map((c) => c.kids.find((k) => /^bu(None|Char|AutoNum|Blip)$/.test(k.name))).find(Boolean)
  const runLooks = chain.map((c) => kid(c, 'defRPr'))
  const styleFor = (r: Node | undefined): Style => {
    const looks = [r, ...runLooks].filter((x): x is Node => !!x)
    const say = (name: string) => looks.find((l) => l.attrs[name] !== undefined)?.attrs[name]
    const linked = kid(r, 'hlinkClick') && s.theme.colours.hlink
    let colour: Colour | undefined
    for (const [i, l] of looks.entries()) {
      // The shape's style colours its text unless the text itself says otherwise.
      if (from.colour && l !== r && i >= 0) break
      const f = l.kids.find((k) => /^(solidFill|gradFill|pattFill|noFill)$/.test(k.name))
      if (!f) continue
      const inside = f.name === 'gradFill' ? kid(f, 'gsLst', 'gs') : f.name === 'pattFill' ? kid(f, 'fgClr') : f
      // Hollow letters show by their outline alone; they are set in its colour.
      colour = f.name === 'noFill' ? (colourIn(kid(looks.find((x) => kid(x, 'ln')), 'ln', 'solidFill'), s.theme) ?? [0, 0, 0, 0]) : colourIn(inside, s.theme)
      break
    }
    if (linked && !(r && kid(r, 'solidFill') && kid(r, 'hlinkClick')?.kids.length)) colour = linked
    const face = looks.map((l) => kid(l, 'latin')?.attrs.typeface).find(Boolean) ?? (from.major ? '+mj-lt' : '+mn-lt')
    const font = face.startsWith('+mj') ? s.theme.fonts.major : face.startsWith('+mn') ? s.theme.fonts.minor : face
    const raised = pct(say('baseline'))
    return {
      font: font || 'Calibri',
      size: Math.max(1, (num(say('sz'), 1800) / 100) * shrink),
      bold: flag(say('b'), from.bold ?? false),
      italic: flag(say('i')),
      underline: (say('u') ?? 'none') !== 'none' || !!linked,
      strike: !/^(noStrike)?$/.test(say('strike') ?? ''),
      colour: colour ?? from.colour ?? s.theme.colours[s.theme.map.tx1 ?? 'dk1'] ?? BLACK,
      ...(raised > 0 ? { shift: 'up' as const } : raised < 0 ? { shift: 'down' as const } : {}),
      ...(say('spc') ? { spacing: num(say('spc')) / 100 } : {}),
    }
  }
  const spans: Span[] = []
  for (const r of p.kids) {
    if (r.name !== 'r' && r.name !== 'br' && r.name !== 'fld') continue
    const rPr = kid(r, 'rPr')
    const style = styleFor(rPr)
    let text = r.name === 'br' ? '\n' : (kid(r, 't')?.text ?? '')
    if (r.name === 'fld') text = s.field(r.attrs.type ?? '', text)
    // A tab goes to the next stop; without the stops' places, a gap.
    text = text.replace(/\t/g, '    ').replace(/\u000b|_x000B_/g, '\n')
    const caps = [rPr, ...runLooks].map((l) => l?.attrs.cap).find(Boolean)
    if (caps === 'all') text = text.toUpperCase()
    const link = s.file.rels(s.part).get(kid(rPr, 'hlinkClick')?.attrs['r:id'] ?? '')
    const add = (t: string, st: Style) => t && spans.push({ text: t, style: st, ...(link?.outside ? { link: link.target } : {}) })
    if (caps === 'small') for (const bit of text.match(/\p{Ll}+|[^\p{Ll}]+/gu) ?? []) add(bit.toUpperCase(), /\p{Ll}/u.test(bit) ? { ...style, size: style.size * 0.8 } : style)
    else add(text, style)
  }
  const last = styleFor(kid(p, 'endParaRPr') ?? kid(p.kids.findLast((k) => k.name === 'r'), 'rPr'))
  const size = Math.max(...spans.filter((x) => x.text.trim()).map((x) => x.style.size), spans.length ? 0 : last.size) || last.size
  const empty = !spans.some((x) => x.text.trim())
  if (!spans.length) spans.push({ text: '', style: last })
  let bullet: Para['bullet']
  if (marks && marks.name !== 'buNone' && !empty) {
    const face = part('buFont')?.attrs.typeface
    const first = spans.find((x) => x.text.trim())!.style
    const big = part('buSzPct') ? pct(part('buSzPct')!.attrs.val, 1) : part('buSzPts') ? (num(part('buSzPts')!.attrs.val) / 100) * shrink / first.size : 1
    const style: Style = { ...first, underline: false, strike: false, shift: undefined, spacing: undefined, size: first.size * big, colour: colourIn(part('buClr'), s.theme) ?? first.colour }
    counters.length = Math.min(counters.length, level + 1)
    if (marks.name === 'buAutoNum') {
      counters[level] = counters[level] === undefined || counters[level] === 0 ? num(marks.attrs.startAt, 1) : counters[level] + 1
      bullet = { text: numbered(marks.attrs.type ?? 'arabicPeriod', counters[level]), style }
    } else {
      counters[level] = 0
      bullet = { text: marks.name === 'buBlip' ? '•' : unsymbolled(marks.attrs.char ?? '•', face), style: { ...style, bold: false, italic: false } }
    }
  } else if (!empty) counters.length = Math.min(counters.length, level)
  const space = (n: Node | undefined, or: number) => (n ? (kid(n, 'spcPts') ? (num(kid(n, 'spcPts')!.attrs.val) / 100) * shrink : pct(kid(n, 'spcPct')?.attrs.val) * size * 1.2) : or)
  const ln = part('lnSpc')
  return {
    spans,
    align: ALGN[attr('algn') ?? (flag(attr('rtl')) ? 'r' : 'l')] ?? 'left',
    left: pt(attr('marL')),
    indent: pt(attr('indent')),
    before: space(part('spcBef'), 0),
    after: space(part('spcAft'), 0),
    lines: kid(ln, 'spcPts') ? { points: num(kid(ln, 'spcPts')!.attrs.val) / 100 } : { times: pct(kid(ln, 'spcPct')?.attrs.val, 1) },
    bullet,
    rtl: flag(attr('rtl')),
    size,
  }
}

function numbered(kind: string, n: number) {
  const letters = (k: number): string => (k > 0 ? letters(Math.floor((k - 1) / 26)) + String.fromCharCode(97 + ((k - 1) % 26)) : '')
  const roman = (k: number) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((out, [v, r]) => { while (k >= (v as number)) (out += r), (k -= v as number); return out }, '') // prettier-ignore
  n = Math.min(Math.max(1, n), 9999)
  const text = /^alphaLc/.test(kind) ? letters(n) : /^alphaUc/.test(kind) ? letters(n).toUpperCase() : /^romanLc/.test(kind) ? roman(n) : /^romanUc/.test(kind) ? roman(n).toUpperCase() : String(n)
  return /ParenBoth$/.test(kind) ? `(${text})` : /ParenR$/.test(kind) ? `${text})` : /Period$/.test(kind) ? `${text}.` : text
}

interface SetPara {
  para: Para
  lines: Line[]
  heights: number[]
}
function setText(body: Node, width: number, s: Scene, from: TextFrom, wrap: boolean, shrink: number, tighten: number) {
  const counters: number[] = []
  const own = kid(body, 'lstStyle')
  const paras: SetPara[] = kids(body, 'p').slice(0, 5000).map((p) => {
    const para = readPara(p, s, from, own, shrink, counters)
    const long = para.bullet ? s.type.width(`${para.bullet.text} `, para.bullet.style) : 0
    // A bullet wider than its room pushes the first line along.
    const push = para.bullet ? Math.max(0, long + para.indent) : 0
    const lines = breakLines(s.type, para.spans, (i) => Math.max(1, width - para.left - (i ? 0 : para.bullet ? push : para.indent)), wrap)
    const heights = lines.map((l) => (para.lines.points !== undefined ? para.lines.points : (l.above + l.below) * Math.max(0.1, (para.lines.times ?? 1) - tighten)))
    return { para, lines, heights }
  })
  let [tall, needed] = [0, 0]
  paras.forEach((p, i) => {
    tall += (i ? p.para.before : 0) + p.heights.reduce((a, h) => a + h, 0)
    if (p.para.spans.some((x) => x.text.trim())) needed = tall
    if (i < paras.length - 1) tall += p.para.after
  })
  return { paras, tall, needed }
}

export async function drawText(body: Node, box: Box, s: Scene, from: TextFrom): Promise<void> {
  if (!kids(body, 'p').some((p) => p.kids.some((k) => k.name === 'r' || k.name === 'fld'))) return
  const props = [kid(body, 'bodyPr'), ...from.bodies.map((b) => kid(b, 'bodyPr') ?? b)].filter((x): x is Node => !!x)
  const say = (name: string) => props.find((p) => p.attrs[name] !== undefined)?.attrs[name]
  const [l, t, r, b] = [pt(say('lIns'), 7.2), pt(say('tIns'), 3.6), pt(say('rIns'), 7.2), pt(say('bIns'), 3.6)]
  const vert = say('vert') ?? 'horz'
  const quarter = vert === 'vert' || vert === 'eaVert' || vert === 'mongolianVert' ? 90 : vert === 'vert270' ? 270 : 0
  let inner: Box = { x: box.x + l, y: box.y + t, w: Math.max(0, box.w - l - r), h: Math.max(0, box.h - t - b) }
  if (quarter) {
    // The same place with its sides changed over, turned about its middle.
    const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2]
    const [w, h] = quarter === 90 ? [box.h - t - b, box.w - l - r] : [box.h - t - b, box.w - l - r]
    inner = { x: cx - w / 2, y: cy - h / 2, w: Math.max(0, w), h: Math.max(0, h) }
  }
  const wrap = say('wrap') !== 'none'
  const fit = props.map((p) => p.kids.find((k) => /^(normAutofit|spAutoFit|noAutofit)$/.test(k.name))).find(Boolean)
  let shrink = fit?.name === 'normAutofit' ? pct(fit.attrs.fontScale, 1) : 1
  const tighten = fit?.name === 'normAutofit' ? pct(fit.attrs.lnSpcReduction) : 0
  const cols = Math.min(16, Math.max(1, num(say('numCol'), 1)))
  const gap = pt(say('spcCol'))
  const width = cols > 1 ? (inner.w - gap * (cols - 1)) / cols : inner.w
  let set = setText(body, width, s, from, wrap, shrink, tighten)
  // PowerPoint shrinks text to its box and writes down by how much; files other programs make leave that to it.
  // As there, empty lines after the last words don't count.
  if (fit?.name === 'normAutofit' && fit.attrs.fontScale === undefined && fit.attrs.lnSpcReduction === undefined)
    for (let i = 0; i < 20 && set.needed > inner.h * cols * 1.03 && shrink > 0.3; i++) set = setText(body, width, s, from, wrap, (shrink *= 0.96), tighten)
  const anchor = say('anchor') ?? 't'
  const top = cols > 1 || anchor === 't' ? 0 : anchor === 'ctr' ? (inner.h - set.tall) / 2 : anchor === 'b' ? inner.h - set.tall : 0
  // Centred as a block, too, when the frame asks for it.
  const widest = Math.max(...set.paras.map((p) => p.para.left + Math.max(...p.lines.map((x) => x.width))))
  const shift = flag(say('anchorCtr')) ? Math.max(0, (width - widest) / 2) : 0
  const paint = async () => {
    let [col, y] = [0, inner.y + top]
    for (const [i, { para, lines, heights }] of set.paras.entries()) {
      if (i) y += para.before
      for (const [k, line] of lines.entries()) {
        if (cols > 1 && col < cols - 1 && y + heights[k] > inner.y + inner.h + 0.5) (col++, (y = inner.y))
        const x0 = inner.x + shift + col * (width + gap)
        const natural = line.above + line.below
        const base = y + (para.lines.points !== undefined ? heights[k] - line.below - Math.max(0, heights[k] - natural) * 0.2 : heights[k] - line.below)
        // Written from right to left: set as if from the left, and then each piece put where a mirror would show it.
        const put = (x: number, w: number) => (para.rtl ? 2 * x0 + width - x - w : x)
        const align = para.rtl && para.align === 'right' ? 'left' : para.rtl && para.align === 'left' ? 'right' : para.align
        let x = x0 + para.left
        let room = width - para.left
        if (k === 0) {
          if (para.bullet) {
            const at = x0 + para.left + para.indent
            const long = s.type.width(para.bullet.text, para.bullet.style)
            const push = Math.max(0, s.type.width(`${para.bullet.text} `, para.bullet.style) + para.indent)
            x += push
            room -= push
            const lead = align === 'center' ? (room - line.width) / 2 : align === 'right' ? room - line.width : 0
            await s.pen.text(para.bullet.text, para.bullet.style, put(at + lead, long), base)
          } else (x += para.indent), (room -= para.indent)
        }
        const spread = align === 'justify' && k < lines.length - 1
        const gaps = spread ? line.spans.reduce((n, q) => n + (q.text.match(/ /g)?.length ?? 0), 0) : 0
        await s.pen.line(line, put(align === 'center' ? x + (room - line.width) / 2 : align === 'right' ? x + room - line.width : x, spread ? room : line.width), base, gaps ? Math.max(0, (room - line.width) / gaps) : 0)
        y += heights[k]
      }
      y += para.after
    }
  }
  const spin = quarter + num(say('rot')) / 60_000
  if (!spin) return paint()
  await s.pen.withinAsync(async () => {
    const kept = s.pen.linkOffset
    s.pen.linkOffset = null
    s.pen.turn(spin, box.x + box.w / 2, box.y + box.h / 2)
    await paint()
    s.pen.linkOffset = kept
  })
}

// ---- Tables ----

interface CellLook {
  fill?: Fill | null
  colour?: Colour
  bold?: boolean
  lines: Partial<Record<'L' | 'R' | 'T' | 'B', Stroke | null>>
}
/** PowerPoint's ready-made style for tables, "Medium Style 2", in the accent its number stands for. */
const MEDIUM_2: Record<string, string> = { '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}': 'accent1', '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}': 'accent2', '{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}': 'accent3', '{00A15C55-8517-42AA-B614-E9B94910E393}': 'accent4', '{7DF18680-E054-41AD-8BC1-D1AEF772440D}': 'accent5', '{93296810-A885-4BE3-A3E7-6D5BEEA58F35}': 'accent6', '{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}': 'dk1' }

async function tableLook(tblPr: Node | undefined, s: Scene, rows: number, cols: number): Promise<(r: number, c: number) => Promise<CellLook>> {
  const on = (name: string) => flag(tblPr?.attrs[name])
  const id = (kid(tblPr, 'tableStyleId')?.text ?? '').trim()
  const style = kids(s.tables, 'tblStyle').find((t) => t.attrs.styleId?.toUpperCase() === id.toUpperCase())
  const accent = s.theme.colours[MEDIUM_2[id.toUpperCase()] ?? '']
  const partsFor = (r: number, c: number) => {
    const [head, foot] = [on('firstRow') && r === 0, on('lastRow') && r === rows - 1]
    const out = ['wholeTbl']
    const [ry, cx] = [r - (on('firstRow') ? 1 : 0), c - (on('firstCol') ? 1 : 0)]
    if (on('bandCol') && !head && !foot) out.push(cx % 2 ? 'band2V' : 'band1V')
    if (on('bandRow') && !head && !foot) out.push(ry % 2 ? 'band2H' : 'band1H')
    if (on('lastCol') && c === cols - 1) out.push('lastCol')
    if (on('firstCol') && c === 0) out.push('firstCol')
    if (foot) out.push('lastRow')
    if (head) out.push('firstRow')
    return out
  }
  return async (r, c) => {
    const parts = partsFor(r, c)
    const look: CellLook = { lines: {} }
    if (style) {
      for (const name of parts) {
        const p = kid(style, name)
        const [tc, tx] = [kid(p, 'tcStyle'), kid(p, 'tcTxStyle')]
        const ref = kid(tc, 'fillRef')
        const fill = await readFill(fillNode(kid(tc, 'fill')), s)
        if (fill !== undefined) look.fill = fill
        else if (ref) look.fill = (await readFill(s.theme.styles.fills[num(ref.attrs.idx) - 1], s, colourIn(ref, s.theme))) ?? look.fill
        const colour = colourIn(tx, s.theme) ?? colourIn(kid(tx, 'fontRef'), s.theme)
        if (tx?.kids.some((k) => /Clr$/.test(k.name)) && colour) look.colour = colour
        if (tx?.attrs.b !== undefined) look.bold = flag(tx.attrs.b)
        const edges = kid(tc, 'tcBdr')
        const edge = async (side: keyof CellLook['lines'], ...names: string[]) => {
          for (const e of names) {
            const at = kid(edges, e)
            const ln = kid(at, 'ln')
            const lr = kid(at, 'lnRef')
            const stroke = ln ? await readLine(ln, s) : lr && num(lr.attrs.idx) ? await readLine(s.theme.styles.lines[num(lr.attrs.idx) - 1], s, colourIn(lr, s.theme)) : undefined
            if (stroke !== undefined) return void (look.lines[side] = stroke)
          }
        }
        const single = name === 'firstRow' || name === 'lastRow' || name.endsWith('H')
        const upright = name === 'firstCol' || name === 'lastCol' || name.endsWith('V')
        await edge('T', r === 0 || single ? 'top' : 'insideH')
        await edge('B', r === rows - 1 || single ? 'bottom' : 'insideH')
        await edge('L', c === 0 || upright ? 'left' : 'insideV')
        await edge('R', c === cols - 1 || upright ? 'right' : 'insideV')
      }
    } else if (accent) {
      const head = parts.some((p) => /^(first|last)(Row|Col)$/.test(p))
      const line: Stroke = { colour: WHITE, width: 1 }
      look.fill = head ? accent : paler(accent, parts.some((p) => p.startsWith('band1')) ? 0.4 : 0.2)
      look.colour = head ? WHITE : BLACK
      look.bold = head
      look.lines = { L: line, R: line, T: line, B: parts.includes('firstRow') ? { colour: WHITE, width: 3 } : line }
    }
    return look
  }
}

async function drawTable(tbl: Node, box: Box, s: Scene) {
  const widths = kids(kid(tbl, 'tblGrid'), 'gridCol').slice(0, 500).map((g) => pt(g.attrs.w))
  const rows = kids(tbl, 'tr').slice(0, 2000)
  if (!widths.length || !rows.length) return
  const lookAt = await tableLook(kid(tbl, 'tblPr'), s, rows.length, widths.length)
  interface One {
    n: Node
    r: number
    c: number
    across: number
    down: number
    look: CellLook
  }
  const cells: One[] = []
  for (const [r, tr] of rows.entries())
    for (const [c, tc] of kids(tr, 'tc').slice(0, widths.length).entries()) {
      if (flag(tc.attrs.hMerge) || flag(tc.attrs.vMerge)) continue
      cells.push({ n: tc, r, c, across: Math.min(widths.length - c, Math.max(1, num(tc.attrs.gridSpan, 1))), down: Math.min(rows.length - r, Math.max(1, num(tc.attrs.rowSpan, 1))), look: await lookAt(r, c) })
    }
  const from = (o: One): TextFrom => ({ levels: [], bodies: [], colour: o.look.colour, bold: o.look.bold })
  const insets = (o: One) => {
    const a = kid(o.n, 'tcPr')?.attrs ?? {}
    return { l: pt(a.marL, 7.2), r: pt(a.marR, 7.2), t: pt(a.marT, 3.6), b: pt(a.marB, 3.6) }
  }
  const x = [box.x]
  for (const w of widths) x.push(x.at(-1)! + w)
  // A row is as tall as it says, or as its text needs.
  const heights = rows.map((tr) => pt(tr.attrs.h))
  for (const o of cells) {
    const body = kid(o.n, 'txBody')
    if (!body || o.down > 1 || /vert/.test(kid(o.n, 'tcPr')?.attrs.vert ?? '')) continue
    const i = insets(o)
    const { tall } = setText(body, Math.max(1, x[o.c + o.across] - x[o.c] - i.l - i.r), s, from(o), true, 1, 0)
    heights[o.r] = Math.max(heights[o.r], tall + i.t + i.b)
  }
  const y = [box.y]
  for (const h of heights) y.push(y.at(-1)! + h)
  const place = (o: One): Box => ({ x: x[o.c], y: y[o.r], w: x[o.c + o.across] - x[o.c], h: y[o.r + o.down] - y[o.r] })
  for (const o of cells) {
    const own = await readFill(fillNode(kid(o.n, 'tcPr')), s)
    const fill = own === undefined ? o.look.fill : own
    if (fill) s.pen.fill(boxPath(place(o)), fill, place(o))
  }
  for (const o of cells) {
    const b = place(o)
    const pr = kid(o.n, 'tcPr')
    const edge = async (name: 'L' | 'R' | 'T' | 'B', a: [number, number], z: [number, number]) => {
      const ln = kid(pr, `ln${name}`)
      const stroke = ln ? await readLine(ln, s, undefined, o.look.lines[name] ?? undefined) : o.look.lines[name]
      if (stroke) s.pen.stroke([['M', ...a], ['L', ...z]], stroke)
    }
    await edge('L', [b.x, b.y], [b.x, b.y + b.h])
    await edge('R', [b.x + b.w, b.y], [b.x + b.w, b.y + b.h])
    await edge('T', [b.x, b.y], [b.x + b.w, b.y])
    await edge('B', [b.x, b.y + b.h], [b.x + b.w, b.y + b.h])
  }
  for (const o of cells) {
    const body = kid(o.n, 'txBody')
    if (!body) continue
    const [a, i] = [kid(o.n, 'tcPr')?.attrs ?? {}, insets(o)]
    const e = (v: number) => String(Math.round(v * EMU))
    const bodyPr: Node = { name: 'bodyPr', attrs: { lIns: e(i.l), rIns: e(i.r), tIns: e(i.t), bIns: e(i.b), anchor: a.anchor ?? 't', ...(a.vert ? { vert: a.vert } : {}) }, kids: [], text: '' }
    await drawText({ ...body, kids: [bodyPr, ...body.kids.filter((k) => k.name !== 'bodyPr')] }, place(o), s, from(o))
  }
}
