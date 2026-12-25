// The outlines of shapes: Office's ready-made ones and those drawn by hand. Both are written as small sums over the shape's
// width and height, which are worked out here, and paths between the points they give.
import type { Box, Seg } from './paint'
import { SHAPES } from './shapeData'
import { kid, kids, num, type Node } from './xml'

export interface Outline {
  segs: Seg[]
  /** Undefined: the shape's own fill; or none, or that fill made lighter or darker. */
  shade?: 'none' | 'lighten' | 'lightenLess' | 'darken' | 'darkenLess'
  line: boolean
}
export interface Shape {
  paths: Outline[]
  /** Where its text goes. */
  text: Box
}

type Formula = [name: string, op: string, a: string, b: string, c: string]
interface Plan {
  handles: [string, string][]
  sums: Formula[]
  rect: string[]
  paths: { w: number; h: number; shade?: Outline['shade']; line: boolean; steps: string[] }[]
}

let ready: Map<string, string> | undefined
const plans = new Map<string, Plan>()
/** A ready-made shape's definition; a plain box for a name nobody knows. */
function known(name: string): Plan {
  let plan = plans.get(name)
  if (!plan) {
    ready ??= new Map(SHAPES.trim().split('\n').map((l) => [l.slice(0, l.indexOf('|')), l]))
    const [, handles, sums, rect, paths] = (ready.get(name) ?? ready.get('rect')!).split('|')
    plan = {
      handles: handles.split(';').filter(Boolean).map((h) => h.split(' ') as [string, string]),
      sums: sums.split(';').filter(Boolean).map((f) => f.split(' ') as Formula),
      rect: rect.split(' '),
      paths: paths.split(';').map((p) => {
        const colon = p.indexOf(':')
        const [w, h, shade, line] = p.slice(0, colon).split(',')
        return { w: Number(w), h: Number(h), shade: (shade || undefined) as Outline['shade'], line: line !== '0', steps: p.slice(colon + 1).split(' ') }
      }),
    }
    plans.set(name, plan)
  }
  return plan
}

/** A shape's outline inside `box`, from its <a:prstGeom> or <a:custGeom>. */
export function shapeOf(spPr: Node | undefined, box: Box): Shape {
  const own = kid(spPr, 'custGeom')
  const preset = kid(spPr, 'prstGeom')
  const given = new Map(kids(kid(own ?? preset, 'avLst'), 'gd').map((g) => [g.attrs.name, (g.attrs.fmla ?? '').replace(/^val\s+/, '')]))
  return draw(own ? drawn(own) : known(preset?.attrs.prst ?? 'rect'), given, box)
}
export const presetShape = (name: string, box: Box, given = new Map<string, string>()) => draw(known(name), given, box)

const LONG: Record<string, string> = { '*/': 'x', '+-': 's', '+/': 'q', '?:': 'i', val: 'v' }
const STEP: Record<string, string> = { moveTo: 'M', lnTo: 'L', cubicBezTo: 'C', quadBezTo: 'Q', close: 'Z' }
/** A shape drawn by hand, in the same terms. */
function drawn(n: Node): Plan {
  const rect = kid(n, 'rect')?.attrs
  return {
    handles: [],
    sums: kids(kid(n, 'gdLst'), 'gd').map((g) => {
      const [op, ...rest] = (g.attrs.fmla ?? '').trim().split(/\s+/)
      return [g.attrs.name, LONG[op] ?? op, rest[0] ?? '0', rest[1] ?? '0', rest[2] ?? '0']
    }),
    rect: rect ? [rect.l ?? 'l', rect.t ?? 't', rect.r ?? 'r', rect.b ?? 'b'] : ['l', 't', 'r', 'b'],
    paths: kids(kid(n, 'pathLst'), 'path').map((p) => ({
      w: num(p.attrs.w),
      h: num(p.attrs.h),
      shade: (p.attrs.fill && p.attrs.fill !== 'norm' ? p.attrs.fill : undefined) as Outline['shade'],
      line: p.attrs.stroke !== '0' && p.attrs.stroke !== 'false',
      steps: p.kids.flatMap((s) => (s.name === 'arcTo' ? ['A', s.attrs.wR, s.attrs.hR, s.attrs.stAng, s.attrs.swAng] : STEP[s.name] ? [STEP[s.name], ...kids(s, 'pt').flatMap((pt) => [pt.attrs.x, pt.attrs.y])] : [])),
    })),
  }
}

/** Whole turns are counted in 60,000ths of a degree. */
const RAD = Math.PI / 10_800_000
const EMU = 12_700

function draw(plan: Plan, given: Map<string, string>, box: Box): Shape {
  // Sums are done in the file's own units, as its constants are written for them.
  const [w, h] = [box.w * EMU, box.h * EMU]
  const [ss, ls] = [Math.min(w, h), Math.max(w, h)]
  const v: Record<string, number> = Object.assign(Object.create(null), { w, h, l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2, ss, ls, cd2: 10_800_000, cd4: 5_400_000, cd8: 2_700_000, '3cd4': 16_200_000, '3cd8': 8_100_000, '5cd8': 13_500_000, '7cd8': 18_900_000 })
  for (const n of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) (v[`wd${n}`] = w / n), (v[`hd${n}`] = h / n), (v[`ssd${n}`] = ss / n)
  const of = (s: string | undefined) => (s === undefined ? 0 : (v[s] ?? (Number(s) || 0)))
  for (const [name, value] of plan.handles) v[name] = Number(value) || 0
  for (const [name, value] of given) v[name] = of(value)
  for (const [name, op, x, y, z] of plan.sums) {
    const [a, b, c] = [of(x), of(y), of(z)]
    const n = op === 'x' ? (a * b) / c : op === 's' ? a + b - c : op === 'q' ? (a + b) / c : op === 'i' ? (a > 0 ? b : c) : op === 'v' ? a : op === 'abs' ? Math.abs(a) : op === 'sqrt' ? Math.sqrt(Math.max(0, a)) : op === 'min' ? Math.min(a, b) : op === 'max' ? Math.max(a, b)
      : op === 'pin' ? (b < a ? a : b > c ? c : b) : op === 'mod' ? Math.hypot(a, b, c) : op === 'sin' ? a * Math.sin(b * RAD) : op === 'cos' ? a * Math.cos(b * RAD) : op === 'tan' ? a * Math.tan(b * RAD) : op === 'at2' ? Math.atan2(b, a) / RAD : op === 'cat2' ? a * Math.cos(Math.atan2(c, b)) : op === 'sat2' ? a * Math.sin(Math.atan2(c, b)) : 0
    v[name] = Number.isFinite(n) ? n : 0
  }
  const paths = plan.paths.map((p): Outline => {
    // A path may be drawn on a sheet of its own size, stretched over the shape.
    const [kx, ky] = [p.w ? box.w / p.w : 1 / EMU, p.h ? box.h / p.h : 1 / EMU]
    return { shade: p.shade, line: p.line, segs: trace(p.steps, of, (x) => box.x + x * kx, (y) => box.y + y * ky) }
  })
  const [l, t, r, b] = plan.rect.map(of)
  return { paths, text: { x: box.x + l / EMU, y: box.y + t / EMU, w: Math.max(0, (r - l) / EMU), h: Math.max(0, (b - t) / EMU) } }
}

function trace(steps: string[], of: (s: string) => number, X: (x: number) => number, Y: (y: number) => number): Seg[] {
  const out: Seg[] = []
  let [x, y] = [0, 0]
  let [sx, sy] = [0, 0]
  for (let i = 0; i < steps.length; ) {
    const step = steps[i++]
    const take = (n: number) => steps.slice(i, (i += n)).map(of)
    if (step === 'M' || step === 'L') {
      ;[x, y] = take(2)
      if (step === 'M') [sx, sy] = [x, y]
      out.push([step, X(x), Y(y)])
    } else if (step === 'C') {
      const p = take(6)
      ;[x, y] = [p[4], p[5]]
      out.push(['C', X(p[0]), Y(p[1]), X(p[2]), Y(p[3]), X(x), Y(y)])
    } else if (step === 'Q') {
      const [qx, qy, ex, ey] = take(4)
      out.push(['C', X(x + (2 / 3) * (qx - x)), Y(y + (2 / 3) * (qy - y)), X(ex + (2 / 3) * (qx - ex)), Y(ey + (2 / 3) * (qy - ey)), X(ex), Y(ey)])
      ;[x, y] = [ex, ey]
    } else if (step === 'A') {
      const [rx, ry, start, sweep] = take(4)
      if (!(rx > 0 && ry > 0)) continue
      // The angles are those seen from the middle; along a flattened circle they are others.
      const bent = (a: number) => {
        const [c, s] = [Math.cos(a * RAD), Math.sin(a * RAD)]
        const t = Math.atan2(s * rx, c * ry)
        return t + 2 * Math.PI * Math.round((a * RAD - t) / (2 * Math.PI))
      }
      const [a1, a2] = [bent(start), bent(start + sweep)]
      const [cx, cy] = [x - rx * Math.cos(a1), y - ry * Math.sin(a1)]
      const parts = Math.max(1, Math.ceil(Math.abs(a2 - a1) / (Math.PI / 2) - 1e-6))
      const d = (a2 - a1) / parts
      const k = (4 / 3) * Math.tan(d / 4)
      if (!out.length) out.push(['M', X(x), Y(y)])
      for (let n = 0, a = a1; n < Math.min(parts, 16); n++, a += d) {
        const [c1, s1, c2, s2] = [Math.cos(a), Math.sin(a), Math.cos(a + d), Math.sin(a + d)]
        out.push(['C', X(cx + rx * (c1 - k * s1)), Y(cy + ry * (s1 + k * c1)), X(cx + rx * (c2 + k * s2)), Y(cy + ry * (s2 - k * c2)), X(cx + rx * c2), Y(cy + ry * s2)])
      }
      ;[x, y] = [cx + rx * Math.cos(a2), cy + ry * Math.sin(a2)]
    } else if (step === 'Z') {
      out.push(['Z'])
      ;[x, y] = [sx, sy]
    }
  }
  return out.every((s) => s.slice(1).every((n) => Number.isFinite(n))) ? out : []
}
