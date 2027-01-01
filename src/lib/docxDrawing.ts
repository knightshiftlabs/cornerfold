// Pictures, shapes, charts and text boxes in a Word document, whether written the way Word has since 2010 (DrawingML) or
// the way before (VML). The old way is turned into the new one, so that both are drawn by the same hand (drawing.ts).
import { EMU, drawTree, type Scene } from './drawing'
import type { Block, Float, Look, Thing } from './flow'
import { WHITE, colourIn, hex, mixed, type Colour } from './officeColour'
import type { Box, Pen } from './paint'
import { flag, kid, kids, num, within, type Node } from './xml'

/** What this needs of the reader and the layout: what is written in a shape, and how it looks in a box. */
export interface Shapes {
  box(blocks: readonly Block[], w: number): { h: number; used: number; paint(pen: Pen, x: number, y: number): Promise<void> }
  blocks(content: Node, part: string, looks: { ground?: Colour; colour?: Colour }, room: number): Block[]
  missed(): void
}
export type Drawn = ({ thing: Thing } | { float: Float }) & { /** The number of the address it leads to. */ link?: string }

const node = (name: string, attrs: Record<string, string> = {}, ...list: (Node | undefined)[]): Node => ({ name, attrs, kids: list.filter((k): k is Node => !!k), text: '' })
const pt = (s: string | undefined) => num(s) / EMU
const emu = (v: number) => String(Math.round(v * EMU))

/** The names Word gives shapes and groups, as the names a slide has for them. */
function asOnSlide(n: Node): Node | undefined {
  if (n.name === 'wsp') return { ...n, name: kid(n, 'cNvCnPr') ? 'cxnSp' : 'sp' }
  if (n.name === 'wgp' || n.name === 'grpSp' || n.name === 'wpc') return { ...n, name: 'grpSp', kids: n.kids.flatMap((k) => (/Pr$/.test(k.name) ? [k] : (asOnSlide(k) ?? []))) }
  if (n.name === 'pic' || n.name === 'sp' || n.name === 'cxnSp') return n
  if (n.name === 'graphicFrame') return { ...n, kids: n.kids }
  return undefined
}

/** What a shape's text looks like where it says nothing: in the colour its style gives it, or seen against its fill. */
function looksIn(sp: Node, s: Omit<Scene, 'pen'>) {
  const ground = colourIn(kid(sp, 'spPr', 'solidFill'), s.theme) ?? (kid(sp, 'spPr', 'noFill') ? undefined : colourIn(kid(sp, 'style', 'fillRef'), s.theme))
  const colour = colourIn(kid(sp, 'style', 'fontRef'), s.theme)
  return { ...(ground && ground[3] > 0.5 ? { ground } : {}), ...(colour ? { colour } : {}) }
}

/** Something that draws a shape, a group, a picture or a chart as large as it is told to. */
function thingOf(n: Node, w: number, h: number, s: Omit<Scene, 'pen'>, shapes: Shapes, room: number): Thing {
  // What is written in it is read now, so that its lists count on from the text before it.
  const written = new Map<Node, Block[]>()
  const gather = (x: Node) => {
    const content = kid(x, 'txbx', 'txbxContent')
    if (content) {
      const ext = kid(x, 'spPr', 'xfrm', 'ext')
      written.set(content, shapes.blocks(content, s.part, looksIn(x, s), ext ? pt(ext.attrs.cx) : room))
    }
    x.kids.forEach((k) => k.name !== 'txbx' && gather(k))
  }
  gather(n)
  const pr = kid(n, n.name === 'grpSp' ? 'grpSpPr' : 'spPr')
  const own = n.name === 'graphicFrame' ? kid(n, 'xfrm') : kid(pr, 'xfrm')
  const [off, ext] = [kid(own, 'off'), kid(own, 'ext')]
  const said = { x: pt(off?.attrs.x), y: pt(off?.attrs.y), w: pt(ext?.attrs.cx), h: pt(ext?.attrs.cy) }
  // A picture may leave its size to what stands round it.
  const sized = node('xfrm', own?.attrs ?? {}, node('off', { x: '0', y: '0' }), node('ext', { cx: emu(w), cy: emu(h) }), kid(own, 'chOff'), kid(own, 'chExt'))
  const placed = off && ext && (said.w > 0 || said.h > 0) ? n : { ...n, kids: pr ? n.kids.map((k) => (k === pr ? { ...k, kids: [sized, ...k.kids.filter((c) => c.name !== 'xfrm')] } : k)) : [...n.kids, node('spPr', {}, sized)] }
  const from = placed === n ? said : { x: 0, y: 0, w, h }
  return {
    w,
    h,
    async draw(pen: Pen, box: Box) {
      const [kx, ky] = [from.w ? box.w / from.w : 1, from.h ? box.h / from.h : 1]
      const scene: Scene = {
        ...s,
        pen,
        into: (b) => ({ x: box.x + (b.x - from.x) * kx, y: box.y + (b.y - from.y) * ky, w: b.w * kx, h: b.h * ky }),
        write: async (sp, at) => {
          const blocks = written.get(kid(sp, 'txbx', 'txbxContent')!)
          if (blocks) await writeIn(pen, blocks, kid(sp, 'bodyPr')?.attrs ?? {}, at, shapes)
        },
      }
      await drawTree(node('tree', {}, placed), scene)
    },
  }
}

async function writeIn(pen: Pen, blocks: readonly Block[], body: Record<string, string>, box: Box, shapes: Shapes) {
  const inset = (name: string, or: number) => (body[name] === undefined ? or : pt(body[name]))
  const [l, t, r, b] = [inset('lIns', 7.2), inset('tIns', 3.6), inset('rIns', 7.2), inset('bIns', 3.6)]
  const quarter = body.vert === 'vert' || body.vert === 'eaVert' ? 90 : body.vert === 'vert270' ? 270 : 0
  const [w, h] = [Math.max(1, box.w - l - r), Math.max(1, box.h - t - b)]
  const [along, across] = quarter ? [h, w] : [w, h]
  const set = shapes.box(blocks, body.wrap === 'none' && !quarter ? Math.max(along, 1) : along)
  const spare = across - set.h
  const lead = body.anchor === 'ctr' ? spare / 2 : body.anchor === 'b' ? spare : 0
  if (!quarter) return set.paint(pen, box.x + l, box.y + t + Math.max(lead, body.anchor === 'ctr' ? -set.h : 0))
  await pen.withinAsync(async () => {
    const kept = pen.linkOffset
    pen.linkOffset = null
    if (quarter === 270) pen.matrix(0, -1, 1, 0, box.x + l + lead, box.y + t + h)
    else pen.matrix(0, 1, -1, 0, box.x + l + w - lead, box.y + t)
    await set.paint(pen, 0, 0)
    pen.linkOffset = kept
  })
}

/** Everything drawn at one place in the text. */
export function readDrawing(n: Node, s: Omit<Scene, 'pen'>, shapes: Shapes, room: number, look: Look): Drawn[] {
  if (n.name !== 'drawing') return [...oldOnes(n, s, shapes, room, look)]
  return n.kids.flatMap((d): Drawn[] => {
    if (d.name !== 'inline' && d.name !== 'anchor') return []
    const about = kid(d, 'docPr')
    if (flag(about?.attrs.hidden) || flag(d.attrs.hidden)) return []
    const size = kid(d, 'extent')?.attrs
    const [w, h] = [pt(size?.cx), pt(size?.cy)]
    const data = kid(d, 'graphic', 'graphicData')
    if (!data || w < 0 || h < 0 || w > 20_000 || h > 20_000) return []
    let thing: Thing | undefined
    const shape = data.kids.map(asOnSlide).find(Boolean)
    if (shape) thing = thingOf(shape, w, h, s, shapes, room)
    else if (data.kids.length) {
      // A chart or a diagram: in a frame, as on a slide.
      const frame = node('graphicFrame', {}, node('xfrm', {}, node('off', { x: '0', y: '0' }), node('ext', { cx: size?.cx ?? '0', cy: size?.cy ?? '0' })), node('graphic', {}, data))
      thing = thingOf(frame, w, h, s, shapes, room)
    }
    if (!thing) return []
    const link = kid(about, 'hlinkClick')?.attrs['r:id']
    const to = link ? { link } : {}
    const e = kid(d, 'effectExtent')?.attrs
    const edge = { l: pt(e?.l), t: pt(e?.t), r: pt(e?.r), b: pt(e?.b) }
    if (d.name === 'inline') {
      // Turned pictures, and shadows, reach further than the picture itself.
      const inside = thing
      if (!edge.l && !edge.t && !edge.r && !edge.b) return [{ thing, ...to }]
      return [{ thing: { w: w + edge.l + edge.r, h: h + edge.t + edge.b, draw: (pen, b) => inside.draw(pen, { x: b.x + edge.l, y: b.y + edge.t, w, h }) }, ...to }]
    }
    return [{ float: anchored(d, thing), ...to }]
  })
}

const ACROSS: Record<string, Float['x']['from']> = { page: 'page', margin: 'margin', column: 'column', character: 'column', leftMargin: 'left', insideMargin: 'left', rightMargin: 'right', outsideMargin: 'right' }
const DOWN: Record<string, Float['y']['from']> = { page: 'page', margin: 'margin', paragraph: 'para', line: 'para', topMargin: 'top', insideMargin: 'top', bottomMargin: 'bottom', outsideMargin: 'bottom' }

function anchored(d: Node, thing: Thing): Float {
  const [ph, pv] = [kid(d, 'positionH'), kid(d, 'positionV')]
  const at = (p: Node | undefined) => pt(kid(p, 'posOffset')?.text.trim())
  const [ah, av] = [kid(ph, 'align')?.text.trim(), kid(pv, 'align')?.text.trim()]
  const simple = flag(d.attrs.simplePos) ? kid(d, 'simplePos')?.attrs : undefined
  const wrap = d.kids.find((k) => /^wrap/.test(k.name))
  const side = wrap?.attrs.wrapText
  return {
    w: thing.w,
    h: thing.h,
    thing,
    x: simple ? { from: 'page', at: pt(simple.x) } : { from: ACROSS[ph?.attrs.relativeFrom ?? ''] ?? 'column', ...(ah ? { align: ah === 'center' ? 'center' : ah === 'right' || ah === 'outside' ? 'right' : 'left' } : { at: at(ph) }) },
    y: simple ? { from: 'page', at: pt(simple.y) } : { from: DOWN[pv?.attrs.relativeFrom ?? ''] ?? 'para', ...(av ? { align: av === 'center' ? 'center' : av === 'bottom' || av === 'outside' ? 'bottom' : 'top' } : { at: at(pv) }) },
    wrap: wrap?.name === 'wrapTopAndBottom' ? 'tops' : !wrap || wrap.name === 'wrapNone' ? 'none' : 'square',
    ...(side === 'left' || side === 'right' ? { side } : {}),
    room: { t: pt(d.attrs.distT), r: pt(d.attrs.distR), b: pt(d.attrs.distB), l: pt(d.attrs.distL) },
    behind: flag(d.attrs.behindDoc) && (!wrap || wrap.name === 'wrapNone'),
    order: num(d.attrs.relativeHeight),
  }
}

// ---- The old way ----

const UNITS: Record<string, number> = { pt: 1, px: 0.75, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12, '': 0.75 }
/** A length with its unit. Without one it is in dots, or, in a group, in the group's own measure. */
const long = (v: string | undefined, bare = 0.75) => {
  const m = /^\s*(-?[\d.]+(?:e-?\d+)?)\s*(pt|px|in|cm|mm|pc|%)?/i.exec(v ?? '')
  if (!m || m[2] === '%') return 0
  const n = Number(m[1]) * (m[2] ? UNITS[m[2].toLowerCase()] : bare)
  return Number.isFinite(n) && Math.abs(n) < 1e7 ? n : 0
}
const styleOf = (n: Node) => Object.fromEntries((n.attrs.style ?? '').split(';').flatMap((p) => { const i = p.indexOf(':'); return i < 0 ? [] : [[p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim()]] })) as Record<string, string> // prettier-ignore
const NAMES: Record<string, string> = { black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', gray: '808080', grey: '808080', silver: 'c0c0c0', maroon: '800000', navy: '000080', olive: '808000', purple: '800080', teal: '008080', lime: '00ff00', aqua: '00ffff', fuchsia: 'ff00ff', window: 'ffffff', windowtext: '000000', infobackground: 'ffffe1', buttonface: 'f0f0f0' }
function oldColour(s: string | undefined): string | undefined {
  const v = (s ?? '').trim().split(/\s/)[0].toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v)
  if (short) return short.slice(1).map((c) => c + c).join('')
  const m = /^#?([0-9a-f]{6})$/.exec(v)
  return m?.[1] ?? NAMES[v]
}
/** "52429f" is in 65536ths; ".5" and "50%" are what they look like. */
const share = (s: string | undefined, or = 1) => (s === undefined ? or : /f$/.test(s) ? num(s.slice(0, -1)) / 65_536 : /%$/.test(s) ? num(s.slice(0, -1)) / 100 : num(s, or))
const yes = (s: string | undefined, or: boolean) => (s === undefined ? or : /^(t|true|1|on)$/i.test(s))

/** The shapes Office numbers, by the names it gave them later. */
const PRESETS = ('1:rect 2:roundRect 3:ellipse 4:diamond 5:triangle 6:rtTriangle 7:parallelogram 8:trapezoid 9:hexagon 10:octagon 11:plus 12:star5 13:rightArrow 14:rightArrow 15:homePlate 16:cube 17:wedgeRoundRectCallout 18:star16 19:arc 20:line 21:plaque 22:can 23:donut 32:straightConnector1 33:bentConnector2 34:bentConnector3 35:bentConnector4 36:bentConnector5 37:curvedConnector2 38:curvedConnector3 39:curvedConnector4 40:curvedConnector5 41:callout1 42:callout2 43:callout3 ' +
  '53:ribbon 54:ribbon2 55:chevron 56:pentagon 57:noSmoking 58:star8 59:star16 60:star32 61:wedgeRectCallout 62:wedgeRoundRectCallout 63:wedgeEllipseCallout 64:wave 65:foldedCorner 66:leftArrow 67:downArrow 68:upArrow 69:leftRightArrow 70:upDownArrow 71:irregularSeal1 72:irregularSeal2 73:lightningBolt 74:heart 75:rect 76:quadArrow 77:leftArrowCallout 78:rightArrowCallout 79:upArrowCallout 80:downArrowCallout 81:leftRightArrowCallout 82:upDownArrowCallout 83:quadArrowCallout 84:bevel 85:leftBracket 86:rightBracket 87:leftBrace 88:rightBrace 89:leftUpArrow 90:bentUpArrow 91:bentArrow 92:star24 93:stripedRightArrow 94:notchedRightArrow 95:blockArc 96:smileyFace 97:verticalScroll 98:horizontalScroll 99:circularArrow 101:uturnArrow 102:curvedRightArrow 103:curvedLeftArrow 104:curvedUpArrow 105:curvedDownArrow 106:cloudCallout 107:ellipseRibbon 108:ellipseRibbon2 ' +
  '109:flowChartProcess 110:flowChartDecision 111:flowChartInputOutput 112:flowChartPredefinedProcess 113:flowChartInternalStorage 114:flowChartDocument 115:flowChartMultidocument 116:flowChartTerminator 117:flowChartPreparation 118:flowChartManualInput 119:flowChartManualOperation 120:flowChartConnector 121:flowChartPunchedCard 122:flowChartPunchedTape 123:flowChartSummingJunction 124:flowChartOr 125:flowChartCollate 126:flowChartSort 127:flowChartExtract 128:flowChartMerge 130:flowChartOnlineStorage 131:flowChartMagneticTape 132:flowChartMagneticDisk 133:flowChartMagneticDrum 134:flowChartDisplay 135:flowChartDelay 176:flowChartAlternateProcess 177:flowChartOffpageConnector 183:sun 184:moon 185:bracketPair 186:bracePair 187:star4 188:doubleWave 189:actionButtonBlank 202:rect')
  .split(' ').reduce((all, p) => { const [k, v] = p.split(':'); all[Number(k)] = v; return all }, {} as Record<number, string>) // prettier-ignore
export const presetNumber = (n: number): string | undefined => PRESETS[n]

/** A path of the old kind, in a measure of its own, as one of the new. */
function oldPath(path: string, size: [number, number], origin: [number, number]): Node | undefined {
  const pieces = path.match(/[a-z]{1,2}|-?\d+|,|@\d+/gi)
  // One that is worked out from numbers of its own isn't followed.
  if (!pieces || path.includes('@') || pieces.length > 60_000) return undefined
  const out: Node[] = []
  let [x, y] = [0, 0]
  const point = (px: number, py: number) => node('pt', { x: String(Math.round(px - origin[0])), y: String(Math.round(py - origin[1])) })
  let i = 0
  const numbers = () => {
    const list: number[] = []
    let gap = true
    for (; i < pieces.length && !/^[a-z]/i.test(pieces[i]); i++) {
      if (pieces[i] === ',') {
        // Two commas with nothing between them stand for a 0.
        if (gap) list.push(0)
        gap = true
      } else {
        list.push(Number(pieces[i]))
        gap = false
      }
    }
    return list
  }
  while (i < pieces.length) {
    const op = pieces[i++].toLowerCase()
    const v = numbers()
    if (op === 'm' || op === 't') {
      ;[x, y] = op === 'm' ? [v[0] ?? 0, v[1] ?? 0] : [x + (v[0] ?? 0), y + (v[1] ?? 0)]
      out.push(node('moveTo', {}, point(x, y)))
    } else if (op === 'l' || op === 'r') {
      for (let k = 0; k + 1 < v.length + (v.length % 2); k += 2) {
        ;[x, y] = op === 'l' ? [v[k], v[k + 1] ?? 0] : [x + v[k], y + (v[k + 1] ?? 0)]
        out.push(node('lnTo', {}, point(x, y)))
      }
    } else if (op === 'c' || op === 'v') {
      for (let k = 0; k + 5 < v.length; k += 6) {
        const p = op === 'c' ? v.slice(k, k + 6) : v.slice(k, k + 6).map((d, j) => d + (j % 2 ? y : x))
        out.push(node('cubicBezTo', {}, point(p[0], p[1]), point(p[2], p[3]), point(p[4], p[5])))
        ;[x, y] = [p[4], p[5]]
      }
    } else if (op === 'x') out.push(node('close'))
    else if (op === 'e' || op === 'nf' || op === 'ns') continue
    else return undefined
  }
  return out.length ? node('custGeom', {}, node('pathLst', {}, node('path', { w: String(size[0]), h: String(size[1]) }, ...out))) : undefined
}

interface Old {
  n: Node
  /** In points, from where its text or its group begins. */
  box: Box
  words?: { text: string; font: string; bold: boolean; italic: boolean; colour: Colour }
}
const numberOf = (n: Node, types: ReadonlyMap<string, Node>): { spt: number; type?: Node } => {
  const ref = (n.attrs.type ?? '').replace(/^#/, '')
  const type = types.get(ref)
  return { spt: num(n.attrs.spt ?? type?.attrs.spt ?? /_t(\d+)$/.exec(ref)?.[1]), type }
}
const pair = (s: string | undefined, or: [number, number]): [number, number] => {
  const p = (s ?? '').split(',').map((v) => num(v))
  return s ? [p[0] || 0, p[1] || 0] : or
}

/** One shape, picture or group of the old kind, as one of the new. */
function asNew(n: Node, types: ReadonlyMap<string, Node>, bare: number, room: number): Old | null {
  const style = styleOf(n)
  if (/hidden/i.test(style.visibility ?? '') || style.display === 'none') return null
  const at = (name: string) => long(style[name], bare)
  let box: Box = { x: at('left') + at('margin-left'), y: at('top') + at('margin-top'), w: at('width'), h: at('height') }
  let flip = style.flip ?? ''
  if (n.name === 'line') {
    const [a, b] = [n.attrs.from, n.attrs.to].map((s) => (s ?? '0,0').split(',').map((v) => long(v, bare)))
    box = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }
    flip = `${a[0] > b[0] ? 'x' : ''}${a[1] > b[1] ? 'y' : ''}`
  }
  if (yes(n.attrs.hr, false) && !box.w) box.w = room * (n.attrs.hrpct !== undefined && num(n.attrs.hrpct) > 0 ? Math.min(1, num(n.attrs.hrpct) / 1000) : 1)
  // Turned by degrees, or by 65536ths of one.
  const turn = /fd$/.test(style.rotation ?? '') ? num(style.rotation.slice(0, -2)) / 65_536 : num(style.rotation)
  const xfrm = (extra: Node[] = []) => node('xfrm', { ...(turn ? { rot: String(Math.round(turn * 60_000)) } : {}), ...(/x/.test(flip) ? { flipH: '1' } : {}), ...(/y/.test(flip) ? { flipV: '1' } : {}) }, node('off', { x: emu(box.x), y: emu(box.y) }), node('ext', { cx: emu(box.w), cy: emu(box.h) }), ...extra)
  if (n.name === 'group') {
    const [origin, size] = [pair(n.attrs.coordorigin, [0, 0]), pair(n.attrs.coordsize, [1000, 1000])]
    const inside = n.kids.flatMap((k) => (SHAPES.test(k.name) ? (asNew(k, types, 1, room)?.n ?? []) : []))
    return { box, n: node('grpSp', {}, node('grpSpPr', {}, xfrm([node('chOff', { x: emu(origin[0]), y: emu(origin[1]) }), node('chExt', { cx: emu(size[0]), cy: emu(size[1]) })])), ...inside) }
  }
  const { spt, type } = numberOf(n, types)
  const say = (name: string) => n.attrs[name] ?? type?.attrs[name]
  const part = (name: string) => kid(n, name) ?? kid(type, name)
  const image = kid(n, 'imagedata')
  const fill = part('fill')
  const line = part('stroke')
  const solid = oldColour(kid(n, 'fill')?.attrs.color ?? say('fillcolor')) ?? 'ffffff'
  const alpha = share(fill?.attrs.opacity ?? say('opacity'))
  const clear = (c: string) => node('srgbClr', { val: c }, alpha < 1 ? node('alpha', { val: String(Math.round(alpha * 100_000)) }) : undefined)
  const filled = yes(fill?.attrs.on ?? say('filled'), spt !== 75 && n.name !== 'line' && n.name !== 'polyline' && !image)
  const second = oldColour(fill?.attrs.color2)
  const inside = !filled ? node('noFill') : /^gradient/.test(fill?.attrs.type ?? '') && second ? node('gradFill', {}, node('gsLst', {}, node('gs', { pos: '0' }, clear(solid)), node('gs', { pos: '100000' }, clear(second))), node('lin', { ang: String(Math.round(((90 - num(fill?.attrs.angle)) % 360) * 60_000)) })) : node('solidFill', {}, clear(solid))
  const stroked = yes(line?.attrs.on ?? say('stroked'), spt !== 75 && !image)
  const dash = line?.attrs.dashstyle
  const tip = (v: string | undefined) => (v && v !== 'none' ? ({ block: 'triangle', classic: 'stealth', open: 'arrow', oval: 'oval', diamond: 'diamond' } as Record<string, string>)[v] : undefined)
  const [head, tail] = [tip(line?.attrs.startarrow), tip(line?.attrs.endarrow)]
  const ln = stroked ? node('ln', { w: emu(say('strokeweight') !== undefined ? long(say('strokeweight'), 0.75) : line?.attrs.weight ? long(line.attrs.weight) : 0.75) }, node('solidFill', {}, node('srgbClr', { val: oldColour(line?.attrs.color ?? say('strokecolor')) ?? '000000' })), dash && dash !== 'solid' ? node('prstDash', { val: /^longdashdotdot/i.test(dash) ? 'lgDashDotDot' : /^longdashdot/i.test(dash) ? 'lgDashDot' : /^longdash/i.test(dash) ? 'lgDash' : /dashdot/i.test(dash) ? 'dashDot' : /dot/i.test(dash) ? 'sysDot' : 'dash' }) : undefined, head ? node('headEnd', { type: head }) : undefined, tail ? node('tailEnd', { type: tail }) : undefined) : node('ln', {}, node('noFill'))
  const path = say('path')
  const known = n.name === 'rect' ? 'rect' : n.name === 'roundrect' ? 'roundRect' : n.name === 'oval' ? 'ellipse' : n.name === 'line' ? 'line' : PRESETS[spt]
  const drawn = !known && path ? oldPath(path, pair(say('coordsize'), [1000, 1000]), pair(say('coordorigin'), [0, 0])) : undefined
  // How round its corners are: a share of its shorter side.
  const round = n.name === 'roundrect' ? node('avLst', {}, node('gd', { name: 'adj', fmla: `val ${Math.round(Math.min(0.5, share(n.attrs.arcsize, 0.2)) * 100_000)}` })) : undefined
  const geometry = drawn ?? node('prstGeom', { prst: known ?? 'rect' }, round)
  const words = kid(n, 'textpath')
  const textpath = words?.attrs.string
  const spPr = node('spPr', {}, xfrm(), geometry, textpath ? node('noFill') : inside, textpath ? node('ln', {}, node('noFill')) : ln)
  if (image && (image.attrs['r:id'] ?? image.attrs.relid)) {
    const crop = Object.fromEntries((['l', 't', 'r', 'b'] as const).flatMap((s, i) => { const v = share(image.attrs[['cropleft', 'croptop', 'cropright', 'cropbottom'][i]], 0); return v ? [[s, String(Math.round(v * 100_000))]] : [] })) // prettier-ignore
    const faint = num(image.attrs.blacklevel?.replace(/f$/, '')) > 0 ? node('lum', { bright: '40000', contrast: '-40000' }) : undefined
    return { box, n: node('pic', {}, node('blipFill', {}, node('blip', { 'r:embed': image.attrs['r:id'] ?? image.attrs.relid }, faint), Object.keys(crop).length ? node('srcRect', crop) : undefined), spPr) }
  }
  const box2 = kid(n, 'textbox')
  const content = [...within(box2, 'txbxContent')][0]
  const insets = (box2?.attrs.inset ?? '').split(',')
  const inset = (i: number, or: number) => emu(insets[i]?.trim() ? long(insets[i], 1) : or)
  const anchor = { middle: 'ctr', bottom: 'b', 'middle-center': 'ctr', 'bottom-center': 'b' }[style['v-text-anchor'] ?? '']
  const flow = styleOf(box2 ?? node(''))
  const vert = /vertical/.test(flow['layout-flow'] ?? '') ? (/bottom-to-top/.test(flow['mso-layout-flow-alt'] ?? '') ? 'vert270' : 'vert') : undefined
  const sp = node('sp', {}, spPr, content ? node('txbx', {}, content) : undefined, node('bodyPr', { lIns: inset(0, 7.2), tIns: inset(1, 3.6), rIns: inset(2, 7.2), bIns: inset(3, 3.6), ...(anchor ? { anchor } : {}), ...(vert ? { vert } : {}) }))
  const face = styleOf(words ?? node(''))
  return { box, n: sp, ...(textpath ? { words: { text: textpath, font: (face['font-family'] ?? 'Arial').replace(/["']|&quot;/g, ''), bold: /bold/i.test(face['font-weight'] ?? ''), italic: /italic/i.test(face['font-style'] ?? ''), colour: [...mixed(hex(solid) ?? WHITE, hex(second ?? solid) ?? WHITE, 0.5).slice(0, 3), alpha] as Colour } } : {}) }
}
const SHAPES = /^(shape|rect|roundrect|oval|line|group|polyline|image|arc|curve)$/

const SIDES: Record<string, Float['x']['from']> = { page: 'page', margin: 'margin', text: 'column', char: 'column', 'left-margin-area': 'left', 'right-margin-area': 'right', 'inner-margin-area': 'left', 'outer-margin-area': 'right' }
const ENDS: Record<string, Float['y']['from']> = { page: 'page', margin: 'margin', text: 'para', line: 'para', 'top-margin-area': 'top', 'bottom-margin-area': 'bottom' }

function* oldOnes(n: Node, s: Omit<Scene, 'pen'>, shapes: Shapes, room: number, look: Look): Generator<Drawn> {
  const types = new Map(kids(n, 'shapetype').map((t) => [t.attrs.id ?? '', t]))
  for (const v of n.kids) {
    if (!SHAPES.test(v.name)) continue
    const made = asNew(v, types, 0.75, room)
    if (!made) continue
    const { box, words } = made
    if (!box.w && !box.h) continue
    const style = styleOf(v)
    let thing: Thing
    if (words) {
      const turn = num(style.rotation?.replace(/fd$/, '')) / (/fd$/.test(style.rotation ?? '') ? 65_536 : 1)
      thing = { w: box.w, h: box.h, draw: (pen, b) => stretched(pen, b, turn, words, s, look) }
    } else thing = thingOf({ ...made.n }, box.w, box.h, s, shapes, room)
    const link = v.attrs['r:href'] ?? undefined
    const to = link ? { link } : {}
    if (!/absolute/i.test(style.position ?? '')) {
      yield { thing, ...to }
      continue
    }
    const wrap = kid(v, 'wrap')?.attrs
    const align = { left: 'left', inside: 'left', center: 'center', right: 'right', outside: 'right' } as const
    const stand = { top: 'top', inside: 'top', center: 'center', bottom: 'bottom', outside: 'bottom' } as const
    const [ah, av] = [align[style['mso-position-horizontal'] as 'left'], stand[style['mso-position-vertical'] as 'top']]
    const order = num(style['z-index'])
    const float: Float = {
      w: box.w,
      h: box.h,
      thing,
      x: { from: SIDES[style['mso-position-horizontal-relative'] ?? wrap?.anchorx ?? 'text'] ?? 'column', ...(ah ? { align: ah } : { at: box.x }) },
      y: { from: ENDS[style['mso-position-vertical-relative'] ?? wrap?.anchory ?? 'text'] ?? 'para', ...(av ? { align: av } : { at: box.y }) },
      wrap: wrap?.type === 'topAndBottom' ? 'tops' : wrap?.type && wrap.type !== 'none' ? 'square' : 'none',
      ...(wrap?.side === 'left' || wrap?.side === 'right' ? { side: wrap.side } : {}),
      room: { l: long(style['mso-wrap-distance-left'] ?? '9pt'), r: long(style['mso-wrap-distance-right'] ?? '9pt'), t: long(style['mso-wrap-distance-top'] ?? '0'), b: long(style['mso-wrap-distance-bottom'] ?? '0') },
      behind: order < 0,
      order,
    }
    yield { float, ...to }
  }
}

/** Words stretched over a box: "DRAFT" across a page. */
async function stretched(pen: Pen, b: Box, turn: number, w: NonNullable<Old['words']>, s: Omit<Scene, 'pen'>, look: Look) {
  const size = b.h * 0.92
  const plain: Look = { font: w.font, size, bold: w.bold, italic: w.italic, colour: w.colour }
  const own = s.type.width(w.text, plain)
  if (!(own > 0) || !(size > 0)) return
  void look
  await pen.withinAsync(async () => {
    const kept = pen.linkOffset
    pen.linkOffset = null
    if (turn) pen.turn(turn, b.x + b.w / 2, b.y + b.h / 2)
    await pen.text(w.text, { ...plain, stretch: b.w / own }, b.x, b.y + b.h * 0.8)
    pen.linkOffset = kept
  })
}
