// Finds the blanks on an ordinary form, one made to be printed: lines to write on, empty boxes, squares to tick. Each
// becomes a place to fill in, named after the words beside it. It works from the page's own lines and words, so a scan,
// which is one picture, has nothing to find. What it finds is a proposal: the person sees every one before it is used.
import type { FieldType } from './marks'
import type { PageParts } from './pageModel'
import type { Box, Rule } from './pageWalk'

export interface Blank extends Box {
  type: FieldType
  name: string
  /** The page already shows a line or a box there. */
  bare: boolean
  /** Printed as this many squares, one for each letter. */
  comb?: number
}
/** A stretch of words on one line. `y` is the line they stand on. */
interface Piece {
  str: string
  x: number
  y: number
  width: number
  size: number
}

/** Two edges this close, in points, are the same line. */
const SNAP = 2
const MOST_CELLS = 60_000
const MOST_BLANKS = 400
/** More boxes or lines than a form has: a drawing, a map, a sheet of squared paper. */
const MOST_BOXES = 5_000
const MOST_LINES = 2_000
const SIGN = /\b(sign(ed|ature)?s?|initials?)\b|हस्ताक्षर/i
const LONG = /\b(address|comments?|notes?|remarks|description|details|reason|explain|other information)\b|पता/i
const TICK_SIGNS = /[\u2610\u25a1\u25a2\u274f\u2751\u2752\u25fb\u2b1c]/
const ROUND_SIGNS = /[\u25cb\u25ef\u274d\u2b58]/

const over = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const boxOf = (p: Piece): Box => ({ x: p.x, y: p.y - p.size * 0.8, w: p.width, h: p.size })
/** The words of a label, without the colon, dots or underscores that lead to the blank. */
const tidy = (s: string) =>
  s
    .slice(0, 2000)
    .replace(/[_\u2610\u25a1\u25a2\u274f\u2751\u2752\u25fb\u2b1c\u25cb\u25ef\u274d\u2b58]+/g, ' ')
    .replace(/\.{3,}|…+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,\-–—*•]+|[\s:;,\-–—*•]+$/g, '')
    .slice(0, 80)
    .trim()

/** Closed boxes made by the page's lines, table cells among them: areas that no line crosses and lines close in. */
export function boxesOf(rules: readonly Rule[], width: number, height: number): Box[] {
  const flat = rules.filter((r) => Math.abs(r.y1 - r.y2) < 1 && Math.abs(r.x2 - r.x1) > 4)
  const up = rules.filter((r) => Math.abs(r.x1 - r.x2) < 1 && Math.abs(r.y2 - r.y1) > 4)
  const steps = (all: number[], end: number) => {
    const out = [-1]
    for (const v of all.sort((a, b) => a - b)) if (v - out[out.length - 1] > SNAP) out.push(v)
    out.push(Math.max(end, out[out.length - 1]) + 1)
    return out
  }
  const xs = steps(up.map((r) => r.x1), width)
  const ys = steps(flat.map((r) => r.y1), height)
  const [nx, ny] = [xs.length - 1, ys.length - 1]
  if (nx * ny > MOST_CELLS || nx < 3 || ny < 3) return []
  const near = (list: number[], v: number) => {
    let [lo, hi] = [0, list.length - 1]
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (list[mid] <= v + 0.01) lo = mid
      else hi = mid
    }
    return Math.abs(list[hi] - v) < Math.abs(v - list[lo]) ? hi : lo
  }
  // Which sides of the small cells a line runs along.
  const top = new Uint8Array(nx * (ny + 1))
  const left = new Uint8Array((nx + 1) * ny)
  for (const r of flat) {
    const row = near(ys, r.y1)
    const [a, b] = [Math.min(r.x1, r.x2) - SNAP, Math.max(r.x1, r.x2) + SNAP]
    for (let i = 0; i < nx; i++) if (xs[i] >= a && xs[i + 1] <= b) top[row * nx + i] = 1
  }
  for (const r of up) {
    const col = near(xs, r.x1)
    const [a, b] = [Math.min(r.y1, r.y2) - SNAP, Math.max(r.y1, r.y2) + SNAP]
    for (let j = 0; j < ny; j++) if (ys[j] >= a && ys[j + 1] <= b) left[j * (nx + 1) + col] = 1
  }
  // Cells with no line between them are one area.
  const seen = new Uint8Array(nx * ny)
  const out: Box[] = []
  for (let start = 0; start < nx * ny; start++) {
    if (seen[start]) continue
    seen[start] = 1
    const todo = [start]
    let [x0, y0, x1, y1, count] = [nx, ny, 0, 0, 0]
    while (todo.length) {
      const c = todo.pop()!
      const i = c % nx
      const j = (c - i) / nx
      count++
      x0 = Math.min(x0, i)
      x1 = Math.max(x1, i)
      y0 = Math.min(y0, j)
      y1 = Math.max(y1, j)
      const go = (n: number, open: boolean) => {
        if (open && !seen[n]) (seen[n] = 1), todo.push(n)
      }
      if (i > 0) go(c - 1, !left[j * (nx + 1) + i])
      if (i < nx - 1) go(c + 1, !left[j * (nx + 1) + i + 1])
      if (j > 0) go(c - nx, !top[j * nx + i])
      if (j < ny - 1) go(c + nx, !top[(j + 1) * nx + i])
    }
    // A plain box: it fills the rectangle around it, and doesn't reach the edge of the paper.
    if (count === (x1 - x0 + 1) * (y1 - y0 + 1) && x0 > 0 && y0 > 0 && x1 < nx - 1 && y1 < ny - 1) out.push({ x: xs[x0], y: ys[y0], w: xs[x1 + 1] - xs[x0], h: ys[y1 + 1] - ys[y0] })
  }
  return out.length > MOST_BOXES ? [] : out
}

/** Words that stand on the same line with only a space between them, joined. */
function linesOf(page: PageParts): Piece[] {
  const words = page.words.filter((w) => w.str.trim()).map((w) => ({ str: w.str, x: w.x, y: w.y, width: w.width, size: w.size }))
  words.sort((a, b) => a.y - b.y || a.x - b.x)
  const out: Piece[] = []
  for (const w of words) {
    const last = out.slice(-39).findLast((p) => Math.abs(p.y - w.y) < 1.5 && w.x >= p.x + p.width - 2 && w.x - (p.x + p.width) < w.size * 0.6)
    if (last) {
      last.str += (w.x - (last.x + last.width) > w.size * 0.12 ? ' ' : '') + w.str
      last.width = w.x + w.width - last.x
    } else out.push({ ...w })
  }
  return out
}

/** The words a place is for: those just left of it on its line (right, for a box to tick), else just under it, else just above. */
function labelOf(pieces: readonly Piece[], boxes: readonly Box[], b: Box, how: 'left' | 'right' | 'line'): string {
  const level = pieces.filter((p) => p.y > b.y && p.y - p.size * 0.5 < b.y + b.h + 2 && tidy(p.str))
  if (how === 'right') {
    const right = level.filter((p) => p.x >= b.x + b.w - 1 && p.x - (b.x + b.w) < 24).sort((a, c) => a.x - c.x)[0]
    if (right) return tidy(right.str)
  }
  const left = level.filter((p) => p.x + p.width <= b.x + 3 && b.x - (p.x + p.width) < 60 && !boxes.some((c) => c.x > p.x + p.width - 2 && c.x + c.w < b.x + 2)).sort((a, c) => c.x - a.x)[0]
  if (left) return tidy(left.str)
  // In a table, the heading at the top of its column.
  let cell = how === 'left' ? boxes.find((c) => Math.abs(c.x - b.x) < SNAP + 1 && Math.abs(c.y - b.y) < SNAP + 1) : undefined
  let head = ''
  for (let up = cell; up; cell = up) {
    // Always further up: a box as thin as a double line would otherwise be its own neighbour.
    up = boxes.find((c) => c.y < cell!.y && Math.abs(c.x - cell!.x) < SNAP + 1 && Math.abs(c.w - cell!.w) < SNAP + 2 && Math.abs(c.y + c.h - cell!.y) < SNAP + 1)
    if (up) head = tidy(pieces.filter((p) => over(boxOf(p), up!) > p.width * p.size * 0.5).map((p) => p.str).join(' ')) || head
  }
  if (head) return head
  const across = pieces.filter((p) => tidy(p.str) && Math.min(p.x + p.width, b.x + b.w) - Math.max(p.x, b.x) > Math.min(p.width, b.w) * 0.4)
  const under = how === 'line' ? across.filter((p) => p.y - p.size * 0.8 >= b.y + b.h - 1 && p.y - p.size * 0.8 - (b.y + b.h) < 9).sort((a, c) => a.y - c.y)[0] : undefined
  if (under) return tidy(under.str)
  const above = across.filter((p) => p.y <= b.y + 3 && b.y - p.y < (how === 'line' ? 26 : 400)).sort((a, c) => c.y - a.y)[0]
  return above ? tidy(above.str) : ''
}

/** What the words around a place put there by hand say it is for, or nothing. */
export const nameFor = (page: PageParts, b: Box, type: FieldType) => labelOf(linesOf(page), boxesOf(page.rules, page.width, page.height), b, type === 'check' || type === 'radio' ? 'right' : 'line')

/** `measure` gives the width of some words at a size of 1, near enough: it only shares out a line's known width. */
export function findBlanks(page: PageParts, taken: readonly Box[] = [], measure: (s: string) => number = (s) => s.length): Blank[] {
  const pieces = linesOf(page)
  const boxes = boxesOf(page.rules, page.width, page.height)
  const found: Blank[] = []
  const labelFor = (b: Box, how: 'left' | 'right' | 'line') => labelOf(pieces, boxes, b, how)
  const inside = (b: Box) => pieces.filter((p) => over(boxOf(p), b) > p.width * p.size * 0.5)
  const pictured = (b: Box) => page.pictures.some((p) => over(p, b) > b.w * b.h * 0.3)
  const full = () => found.length >= MOST_BLANKS
  /** What it is for is only worked out for the ones that are added. */
  const add = (b: Box, as: FieldType | ((name: string) => FieldType), nameOf: () => string) => {
    if (full() || b.w < 5 || b.h < 5) return
    const hits = (t: Box) => over(t, b) > Math.min(t.w * t.h, b.w * b.h) * 0.3
    if (taken.some(hits) || found.some(hits)) return
    const name = nameOf()
    const type = typeof as === 'function' ? as(name) : as
    found.push({ ...b, type: type === 'text' && SIGN.test(name) ? 'sign' : type === 'text' && b.h > 34 && LONG.test(name) ? 'lines' : type, name, bare: true })
  }

  // Squares to tick, written as a sign: ☐ Yes.
  for (const p of pieces) {
    const all = measure(p.str) || 1
    for (let i = 0; i < p.str.length && !full(); i++) {
      const round = ROUND_SIGNS.test(p.str[i])
      if (!round && !TICK_SIGNS.test(p.str[i])) continue
      const x = p.x + (measure(p.str.slice(0, i)) / all) * p.width
      const side = p.size * 0.95
      add({ x, y: p.y - side * 0.85, w: side, h: side }, 'check', () => tidy(p.str.slice(i + 1).split(new RegExp(`${TICK_SIGNS.source}|${ROUND_SIGNS.source}`), 1)[0]) || labelFor({ x, y: p.y - side, w: side, h: side }, 'right'))
    }
  }
  // Blanks written with underscores or dots: Name: ________
  for (const p of pieces) {
    const all = measure(p.str) || 1
    for (const m of p.str.matchAll(/(?:_ ?){4,}|\.{12,}|(?:\. ){10,}|…{4,}/g)) {
      if (full()) break
      const after = p.str.slice(m.index + m[0].length)
      // Dots that lead to a page number are a contents list, not a form.
      if (!m[0].startsWith('_') && (/^\s*\d+\s*$/.test(after) || pieces.some((q) => q !== p && Math.abs(q.y - p.y) < 2 && q.x > p.x && /^\s*[\divxlc]+\s*$/i.test(q.str)))) continue
      const x = p.x + (measure(p.str.slice(0, m.index)) / all) * p.width
      const w = (measure(m[0]) / all) * p.width
      if (w < 18) continue
      const h = Math.max(14, p.size * 1.35)
      const before = p.str.slice(0, m.index).split(/_{4,}|\.{12,}/).pop()!
      const b = { x, y: p.y + p.size * 0.18 - h, w, h }
      add(b, 'text', () => tidy(before) || labelFor(b, 'line'))
    }
  }
  // Boxes: small square ones to tick, others to write in.
  const cells = boxes.filter((b) => b.h <= 320 && !pictured(b))
  for (const b of cells) {
    if (full()) break
    const words = inside(b)
    if (b.w >= 6 && b.w <= 22 && b.h >= 6 && b.h <= 22 && Math.abs(b.w - b.h) < Math.max(3, b.w * 0.3)) {
      // One letter to a square (a PAN or a date) is a row of squares: joined below.
      if (!words.length) add(b, 'check', () => labelFor(b, 'right'))
      continue
    }
    if (b.w < 24 || b.h < 11) continue
    if (!words.length) {
      add({ x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 }, (name) => (b.h > 45 && !SIGN.test(name) ? 'lines' : 'text'), () => labelFor(b, 'left'))
      continue
    }
    // A label inside its own box, with the room beside or under it left blank.
    const last = words.reduce((a, p) => (p.x + p.width > a.x + a.width ? p : a))
    const low = Math.max(...words.map((p) => p.y + p.size * 0.3))
    const label = tidy(words.map((p) => p.str).join(' '))
    const end = last.x + last.width
    if (words.length === 1 && /:\s*$/.test(last.str) && b.x + b.w - end > 40 && low > b.y + b.h * 0.45) add({ x: end + 4, y: b.y + 1, w: b.x + b.w - end - 5, h: b.h - 2 }, 'text', () => label)
    else if (words.length <= 2 && b.y + b.h - low >= 13 && low < b.y + b.h * 0.55 && words.every((p) => p.size <= 10) && words[0].x - b.x < 12 && b.w > 50) add({ x: b.x + 1, y: low + 1, w: b.w - 2, h: b.y + b.h - low - 2 }, 'text', () => label)
  }
  // Lines to write on: with words beside or under them, and nothing standing on them.
  const level = page.rules.filter((r) => Math.abs(r.y1 - r.y2) < 1 && Math.abs(r.x2 - r.x1) >= 36)
  const lines = (level.length > MOST_LINES ? [] : level)
    .map((r) => ({ x: Math.min(r.x1, r.x2), y: r.y1, w: Math.abs(r.x2 - r.x1) }))
    .filter((r) => !boxes.some((b) => (Math.abs(b.y - r.y) < SNAP + 1 || Math.abs(b.y + b.h - r.y) < SNAP + 1) && r.x < b.x + b.w - 2 && r.x + r.w > b.x + 2))
    .sort((a, b) => a.y - b.y || a.x - b.x)
  const alone = lines.filter((r, i) => !lines.some((q, k) => k !== i && Math.abs(q.y - r.y) < 5 && q.y !== r.y && q.x < r.x + r.w && q.x + q.w > r.x))
  const stacked = (r: { x: number; y: number; w: number }) => alone.filter((q) => q !== r && Math.abs(q.x - r.x) < 3 && Math.abs(q.w - r.w) < 3 && Math.abs(q.y - r.y) > 11 && Math.abs(q.y - r.y) < 42)
  for (const r of alone) {
    if (full()) break
    const above = pieces.filter((p) => p.y <= r.y + 1 && p.x < r.x + r.w - 2 && p.x + p.width > r.x + 2)
    const roof = Math.max(0, ...above.map((p) => p.y + p.size * 0.25), ...alone.filter((q) => q.y < r.y - 1 && q.x < r.x + r.w && q.x + q.w > r.x).map((q) => q.y))
    const h = Math.min(18, r.y - roof)
    if (h < 10.5) continue // words stand on it: it is an underline
    const b = { x: r.x, y: r.y - h, w: r.w, h }
    const beside = pieces.some((p) => Math.abs(p.y - r.y) < 7 && p.x + p.width <= r.x + 3 && r.x - (p.x + p.width) < 40 && tidy(p.str))
    const caption = pieces.some((p) => p.y - p.size * 0.8 >= r.y - 1 && p.y - p.size * 0.8 - r.y < 9 && p.size <= 11 && p.width <= r.w * 1.15 && p.x >= r.x - 6 && p.x + p.width <= r.x + r.w + 12 && tidy(p.str))
    // A line right across the page with nothing to say what it is for only divides it, unless it is one of several to write on.
    if (!beside && !(caption && r.w < page.width * 0.6) && !stacked(r).length) continue
    const name = labelFor(b, 'line')
    const room = Math.min(34, r.y - roof) // a signature needs more height than a word
    add(SIGN.test(name) ? { ...b, y: r.y - room, h: room } : b, 'text', () => name)
  }
  return combs(found).map((b) => ({ ...b, name: b.name || (b.type === 'check' ? 'Tick box' : b.type === 'sign' ? 'Signature' : 'Text') }))
}

/** Squares touching in a row, one for each letter, are one place to write in and not many to tick. */
function combs(all: Blank[]): Blank[] {
  const squares = all.filter((b) => b.type === 'check').sort((a, b) => a.y - b.y || a.x - b.x)
  const gone = new Set<Blank>()
  const rows: Blank[] = []
  for (const s of squares) {
    if (gone.has(s)) continue
    const row = [s]
    for (let next: Blank | undefined = s; next; ) {
      const [end, y]: [number, number] = [next.x + next.w, next.y]
      next = squares.find((q) => !gone.has(q) && !row.includes(q) && Math.abs(q.y - y) < 2 && q.x - end > -2 && q.x - end < 2.5)
      if (next) row.push(next)
    }
    if (row.length < 3) continue
    row.forEach((q) => gone.add(q))
    const last = row[row.length - 1]
    rows.push({ ...s, type: 'text', w: last.x + last.w - s.x, h: s.h, comb: row.length })
  }
  return [...all.filter((b) => !gone.has(b)), ...rows]
}
