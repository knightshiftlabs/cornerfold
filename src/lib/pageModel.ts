// A page as paragraphs, lists, tables, columns and pictures. A PDF holds none of these, only letters at places and lines
// between them, so they are worked out here: from accessibility tags for headings where a file has them, and otherwise
// from where things stand. Used for Word, Excel and (for its tables) Markdown. Plain data in and out: no browser needed.
import type { Box, Rule, Spot } from './pageWalk'

/** A piece of text as it stands on the page: `y` is the line it is written on, from the top. All in points. */
export interface Word {
  str: string
  x: number
  y: number
  width: number
  size: number
  font?: string
  bold?: boolean
  italic?: boolean
  color?: string
  link?: string
  rtl?: boolean
  /** Raised or lowered, as in 10². */
  shift?: 'up' | 'down'
  /** A line runs under it, or through it. */
  lined?: 'under' | 'through'
  /** How wide its letters are drawn, in percent, when that isn't how the font has them. */
  stretch?: number
  /** What a tagged file says it is: 'H1', 'P', 'LI'… */
  role?: string
  /** The tag it belongs to, in a tagged file. */
  id?: string
}
export interface PageParts {
  width: number
  height: number
  words: Word[]
  rules: Rule[]
  fills: (Box & { color: string })[]
  /** Each with what stands for it in the caller's own list. */
  pictures: (Box & { key: string })[]
}
export interface Run {
  text: string
  size: number
  font?: string
  bold?: boolean
  italic?: boolean
  color?: string
  link?: string
  shift?: 'up' | 'down'
  lined?: 'under' | 'through'
  stretch?: number
}
export type Align = 'left' | 'center' | 'right' | 'both'
export interface Para extends Box {
  kind: 'para'
  runs: Run[]
  heading?: number
  align: Align
  /** From the left edge of its column to its lines, and how much further its first line starts. */
  indent: number
  first: number
  /** From one line to the next. */
  lead: number
  /** `hang` is how far the words stand from their mark. */
  list?: { ordered: boolean; n: number; level: number; close: string; hang: number }
  rtl?: boolean
  /** The lines its first and last words are written on, from the top of the page. */
  from: number
  to: number
  /** Where words after a wide gap on the same line stand, from the left of the column; or, at `right`, end. */
  tabs?: { at: number; right: boolean }[]
  /** A line drawn under it, from edge to edge. */
  under?: { color?: string; thick: number; y: number }
  /** The shaded box behind it, and where the writing in that box starts and ends. */
  shade?: Box & { color: string; from: number; to: number }
}
export interface LineLook {
  color?: string
  thick: number
}
export interface Cell {
  /** How many columns and rows it takes up. */
  span: number
  down: number
  paras: Para[]
  fill?: string
}
export interface Table extends Box {
  kind: 'table'
  cols: number[]
  /** A cell taken up by one above or before it is null. */
  rows: { h: number; cells: (Cell | null)[] }[]
  ruled: boolean
  /** Lines are drawn only between its rows. */
  lines?: 'rows'
  /** What its lines look like. */
  line?: LineLook
  /** Where only some rows have a line between them: the one above each row, and the one under the last. */
  edges?: (LineLook | null)[]
  /** How far its writing stands from the edges of its cells. */
  pad?: number
}
export interface Picture extends Box {
  kind: 'picture'
  key: string
}
export type Block = Para | Table | Picture
/** A stretch of the page in one or more columns, each with its left edge, width and what is in it. */
export interface Band {
  columns: { x: number; w: number; blocks: Block[] }[]
}
export interface PageModel {
  /** Coloured boxes and lines that stand behind everything else, in the order they are drawn. */
  backs?: (Box & { color: string })[]
  width: number
  height: number
  bands: Band[]
}

/** Round bullets and dashes, and the ones symbol fonts keep in places of their own. */
const BULLET = /^(?:([•●▪◦‣■□\uf0b7\uf0a7\uf0d8\uf0fc\uf076\uf02d])\s*(?!\s|\1)|[-*o–—·]\s+(?=[^\s]{2}))(?=\S|$)/
const NUMBER = /^(\d{1,3})([.)])\s+(?=\S)/
/** What a clause or an entry in a list is called: 1.1, 2.3.4, (a), iv), A., § 5. */
const LABEL = /^(?:\(?(?:\d{1,3}(?:\.\d{1,3})*|[a-z]{1,2}|[ivxlc]{1,6})\)|\d{1,3}(?:\.\d{1,3})+\.?|(?:[A-Z]|[a-z]|[ivxlc]{1,6}|[IVXLC]{1,6})\.|§+\s?\d+)$/
const WHITE = /^#(?:fff){1,2}$/i
const isPale = (c: string) => /^#[0-9a-f]{6}$/i.test(c) && parseInt(c.slice(1, 3), 16) * 0.3 + parseInt(c.slice(3, 5), 16) * 0.59 + parseInt(c.slice(5, 7), 16) * 0.11 > 235
const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0)

// ---- Lines -------------------------------------------------------------------------------------------------------

export interface Line {
  words: Word[]
  x: number
  right: number
  y: number
  size: number
}
/** The least gap between words, times their size, that can part two columns. Words in a line stand closer, mostly. */
const NARROW = 0.6
const newLine = (w: Word): Line => ({ words: [w], x: w.x, right: w.x + w.width, y: w.y, size: w.size })

/** Words on one line of writing, in the order they stand; a gap wider than `widest` (times the size) starts a new line
 * beside it, and so does a smaller one that lies over one of `cuts`, where columns part. */
export function linesOf(words: readonly Word[], widest = Infinity, cuts: readonly number[] = []): Line[] {
  let rows: Line[] = []
  const add = (row: Line, w: Word) => {
    if (w.size > row.size * 1.2) row.y = w.y // the bigger writing says where the line is
    row.words.push(w)
    row.x = Math.min(row.x, w.x)
    row.right = Math.max(row.right, w.x + w.width)
    row.size = Math.max(row.size, w.size)
  }
  for (const w of [...words].filter((w) => w.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x)) {
    let row: Line | undefined
    for (let i = rows.length - 1; i >= 0 && i >= rows.length - 12 && !row; i--) if (Math.abs(rows[i].y - w.y) <= Math.max(1.2, Math.min(rows[i].size, w.size) * 0.3)) row = rows[i]
    if (row) add(row, w)
    else rows.push(newLine(w))
  }
  // A small raised or lowered figure belongs to the word it touches, whose line is a little below it or above.
  const small = new Set<Line>()
  for (const [i, r] of rows.entries()) {
    const near = rows.slice(Math.max(0, i - 6), i + 7).filter((o) => o !== r && !small.has(o) && r.size < o.size * 0.87 && Math.abs(o.y - r.y) <= o.size * 0.6)
    if (!near.length) continue
    const homes = r.words.map((w) => near.find((o) => o.words.some((v) => v.size > w.size * 1.14 && w.x - (v.x + v.width) < v.size * 0.35 && v.x - (w.x + w.width) < v.size * 0.35)))
    if (homes.some((h) => !h)) continue
    r.words.forEach((w, k) => add(homes[k]!, w))
    small.add(r)
  }
  rows = rows.filter((r) => !small.has(r))
  const out: Line[] = []
  for (const row of rows) {
    row.words.sort((a, b) => a.x - b.x)
    let line: Line | null = null
    for (const w of row.words) {
      const apart: boolean = !!line && w.x - line.right > row.size * NARROW && cuts.some((c) => c >= line!.right && c <= w.x)
      if (line && !apart && w.x - line.right <= Math.max(widest * row.size, 0)) {
        line.words.push(w)
        line.right = Math.max(line.right, w.x + w.width)
        line.size = Math.max(line.size, w.size)
      } else {
        line = { ...newLine(w), y: row.y }
        out.push(line)
      }
    }
  }
  for (const l of out) {
    for (const w of l.words) if (w.size < l.size * 0.87 && Math.abs(w.y - l.y) > l.size * 0.1) w.shift = w.y < l.y ? 'up' : 'down'
    // Arabic and Hebrew are read from the right.
    if (l.words.filter((w) => w.rtl).length * 2 > l.words.length) l.words.reverse()
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x)
}
const isRtl = (l: Line) => l.words.filter((w) => w.rtl).length * 2 > l.words.length
const spaced = (a: Word, b: Word) => !/\s$/.test(a.str) && !/^\s/.test(b.str) && (a.rtl && b.rtl ? a.x - (b.x + b.width) : b.x - (a.x + a.width)) > Math.min(a.size, b.size) * 0.14
export const textOf = (l: Line) => l.words.reduce((s, w, i) => s + (i && spaced(l.words[i - 1], w) ? ' ' : '') + w.str, '').replace(/\s+/g, ' ').trim()

// ---- Tables with lines round their cells ---------------------------------------------------------------------------

/** Which of the stretches between these, from small to large, a number is in; the nearest when it is in none. */
function within(edges: readonly number[], v: number): number {
  let [lo, hi] = [0, edges.length - 2]
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (edges[mid] <= v) lo = mid
    else hi = mid - 1
  }
  return Math.max(0, lo)
}

/** Numbers that are all but the same, as one. */
function levels(values: number[], within: number): number[] {
  const out: { sum: number; n: number }[] = []
  for (const v of [...values].sort((a, b) => a - b)) {
    const last = out[out.length - 1]
    if (last && v - last.sum / last.n <= within) (last.sum += v), last.n++
    else out.push({ sum: v, n: 1 })
  }
  return out.map((l) => l.sum / l.n)
}
const TOUCH = 3

interface Grid {
  xs: number[]
  ys: number[]
  /** Whether there is a line at the right of a cell, and below it. */
  right: (row: number, col: number) => boolean
  below: (row: number, col: number) => boolean
}

/** The grids that lines make, each from lines that touch. */
export function gridsOf(rules: readonly Rule[], fills: readonly Box[]): Grid[] {
  // The edges of shaded cells that stand side by side are lines too.
  const cells = fills.filter((f) => f.w > 12 && f.h > 8 && f.h < 200)
  const edges = cells.length >= 2 ? cells.flatMap((f): Rule[] => [{ x1: f.x, x2: f.x + f.w, y1: f.y, y2: f.y }, { x1: f.x, x2: f.x + f.w, y1: f.y + f.h, y2: f.y + f.h }, { x1: f.x, x2: f.x, y1: f.y, y2: f.y + f.h }, { x1: f.x + f.w, x2: f.x + f.w, y1: f.y, y2: f.y + f.h }]) : []
  const all = [...rules, ...(edges.length < 4000 ? edges : [])].slice(0, 8000)
  // A line drawn in pieces, one for each cell, is one line.
  const whole = (pieces: Rule[], at: (r: Rule) => number, from: 'x1' | 'y1', to: 'x2' | 'y2') => {
    const out: Rule[] = []
    const open: Rule[] = []
    for (const r of [...pieces].sort((a, b) => a[from] - b[from])) {
      const i = open.findIndex((o) => Math.abs(at(o) - at(r)) < 1 && r[from] <= o[to] + 1.5)
      if (i >= 0) open[i][to] = Math.max(open[i][to], r[to])
      else open.push({ ...r }), out.push(open[open.length - 1])
      for (let k = open.length - 1; k >= 0; k--) if (open[k][to] < r[from] - 1.5) open.splice(k, 1)
    }
    return out
  }
  const flat = whole(all.filter((r) => r.y1 === r.y2), (r) => r.y1, 'x1', 'x2')
  const tall = whole(all.filter((r) => r.x1 === r.x2 && r.y1 !== r.y2), (r) => r.x1, 'y1', 'y2')
  const parent = Array.from({ length: flat.length + tall.length }, (_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const join = (a: number, b: number) => void (parent[root(a)] = root(b))
  const byY = flat.map((r, i) => ({ r, i })).sort((a, b) => a.r.y1 - b.r.y1)
  tall.forEach((v, k) => {
    for (const { r, i } of byY) {
      if (r.y1 > v.y2 + TOUCH) break
      if (r.y1 >= v.y1 - TOUCH && v.x1 >= r.x1 - TOUCH && v.x1 <= r.x2 + TOUCH) join(i, flat.length + k)
    }
  })
  const groups = new Map<number, { h: Rule[]; v: Rule[] }>()
  ;[...flat, ...tall].forEach((r, i) => {
    const g = groups.get(root(i)) ?? { h: [], v: [] }
    ;(i < flat.length ? g.h : g.v).push(r)
    groups.set(root(i), g)
  })
  const out: Grid[] = []
  for (const { h, v } of groups.values()) {
    if (h.length < 2 || v.length < 2) continue
    const ys = levels(h.map((r) => r.y1), TOUCH)
    const xs = levels(v.map((r) => r.x1), TOUCH)
    if (xs.length < 2 || ys.length < 2 || (xs.length - 1) * (ys.length - 1) < 2 || xs.length > 200 || ys.length > 2000) continue
    // Which stretch of which line is drawn, looked up by line.
    const at = (levelsOf: number[], value: number) => levelsOf.findIndex((l) => Math.abs(l - value) <= TOUCH + 0.5)
    const across = ys.map((): Rule[] => [])
    const down = xs.map((): Rule[] => [])
    for (const r of h) across[at(ys, r.y1)]?.push(r)
    for (const r of v) down[at(xs, r.x1)]?.push(r)
    out.push({
      xs,
      ys,
      right: (row, col) => {
        const mid = (ys[row] + ys[row + 1]) / 2
        return down[col + 1].some((r) => r.y1 <= mid && r.y2 >= mid)
      },
      below: (row, col) => {
        const mid = (xs[col] + xs[col + 1]) / 2
        return across[row + 1].some((r) => r.x1 <= mid && r.x2 >= mid)
      },
    })
  }
  return out.sort((a, b) => a.ys[0] - b.ys[0])
}

/**
 * Tables drawn with lines between their rows but few or none between their columns, or with every other row shaded, as web
 * pages and reports like them. The rows come from the lines, the columns from shaded cells' edges or from the gaps between
 * the words.
 */
export function rowGrids(rules: readonly Rule[], fills: readonly Box[], words: readonly Word[]): Grid[] {
  const cells = fills.filter((f) => f.w > 12 && f.h > 8 && f.h < 160)
  type Flat = { x1: number; x2: number; y: number }
  // Lines drawn cell by cell, joined up.
  const flat: Flat[] = [...rules.filter((r) => r.y1 === r.y2).map((r) => ({ x1: r.x1, x2: r.x2, y: r.y1 })), ...cells.flatMap((f) => [{ x1: f.x, x2: f.x + f.w, y: f.y }, { x1: f.x, x2: f.x + f.w, y: f.y + f.h }])]
  if (flat.length < 3 || flat.length > 12_000) return []
  const long: Flat[] = []
  for (const y of levels(flat.map((f) => f.y), 1.6)) {
    let open: Flat | null = null
    for (const f of flat.filter((f) => Math.abs(f.y - y) <= 1.7).sort((a, b) => a.x1 - b.x1)) {
      if (open && f.x1 <= open.x2 + 3) open.x2 = Math.max(open.x2, f.x2)
      else long.push((open = { ...f, y }))
    }
  }
  // Those of one width, one above another, are the rows of one table.
  const stacks: Flat[][] = []
  for (const l of long.filter((l) => l.x2 - l.x1 > 90).sort((a, b) => a.y - b.y)) {
    const s = stacks.find((s) => Math.abs(s[0].x1 - l.x1) < 5 && Math.abs(s[0].x2 - l.x2) < 5 && l.y - s[s.length - 1].y < 170)
    if (s) s.push(l)
    else stacks.push([l])
  }
  /**
   * A stack can hold more than one table, and other things of the same width: a line under the page's head, a shaded note.
   * It ends where a row holds nothing and is not as high as the others, and gives up rows at its ends that are not shaded
   * and hold writing in one place only.
   */
  const partsOf = (all: Flat[]): Flat[][] => {
    const s = all.filter((l, i) => !i || l.y - all[i - 1].y > 6)
    const heights = median(s.slice(1).map((l, i) => l.y - s[i].y))
    const inside = (i: number) => words.filter((w) => w.x > s[0].x1 - 3 && w.x + w.width < s[0].x2 + 3 && w.y > s[i].y && w.y < s[i + 1].y + 1)
    const shaded = (i: number) => cells.some((f) => f.y < s[i].y + 4 && f.y + f.h > s[i + 1].y - 4 && !WHITE.test((f as { color?: string }).color ?? ''))
    const parts: Flat[][] = [[]]
    s.forEach((l, i) => {
      parts.at(-1)!.push(l)
      const h = i + 1 < s.length ? s[i + 1].y - l.y : heights
      if (i + 1 < s.length && (h < heights * 0.7 || h > heights * 1.6) && !shaded(i) && !inside(i).length) parts.push([])
    })
    const single = (a: Flat, b: Flat) => {
      const i = s.indexOf(a)
      const rows = linesOf(inside(i), 1.2)
      return !shaded(i) && b.y - a.y > heights * 1.3 && !rows.some((l) => rows.some((o) => o !== l && Math.abs(o.y - l.y) < 2))
    }
    for (const p of parts) {
      while (p.length > 2 && single(p[0], p[1])) p.shift()
      while (p.length > 2 && single(p[p.length - 2], p[p.length - 1])) p.pop()
    }
    return parts.filter((p) => p.length > 2)
  }
  const out: Grid[] = []
  for (const s of stacks.flatMap((s) => partsOf(s))) {
    const [left, right, top, bottom] = [s[0].x1, s[0].x2, s[0].y, s[s.length - 1].y]
    const within = words.filter((w) => w.x > left - 3 && w.x + w.width < right + 3 && w.y > top && w.y < bottom)
    let ys = s.map((l) => l.y)
    if (ys.length < 3 || within.length < 4) continue
    const lines = linesOf(within, 1)
    const rows: Row[] = []
    for (const l of lines) {
      if (rows.length && Math.abs(rows[rows.length - 1].y - l.y) < 2) rows[rows.length - 1].parts.push(l)
      else rows.push({ y: l.y, size: l.size, parts: [l] })
    }
    // Columns: where shaded cells or upright lines end, and otherwise the gaps that run down between the words.
    const uprights = [...rules.filter((r) => r.x1 === r.x2 && r.y1 < bottom - 2 && r.y2 > top + 2).map((r) => r.x1), ...cells.filter((f) => f.y > top - 3 && f.y + f.h < bottom + 3).flatMap((f) => [f.x, f.x + f.w])].filter((x) => x > left + 5 && x < right - 5)
    let xs = levels(uprights, 3)
    if (!xs.length) {
      const most = Math.max(0, ...rows.map((r) => r.parts.length))
      const typical = rows.filter((r) => r.parts.length >= Math.max(2, most - 1))
      xs = typical.length > 1 ? gutters(typical, 4).map(([a, b]) => (a + b) / 2) : []
    }
    if (!xs.length) continue
    // Between two lines there can be several rows with nothing drawn between them: when each has figures of its own, or
    // when the table has three lines in all (above, under the heads, below).
    const cuts: number[] = []
    for (let k = 0; k + 1 < ys.length; k++) {
      const mine = rows.filter((r) => r.y - r.size * 0.3 > ys[k] && r.y - r.size * 0.3 < ys[k + 1])
      const several = mine.filter((r) => r.parts.length > 1)
      const figures = several.filter((r) => r.parts.some((p) => looksLikeFigure(textOf(p))))
      if (figures.length < 2 && !(ys.length === 3 && several.length > 1)) continue
      mine.slice(1).forEach((r, i) => {
        const [before, first] = [mine[i], r.parts[0]]
        // The rest of an entry that was too long for its column starts where the entry does, and would not have fitted.
        const over = before.parts.find((p) => Math.abs(p.x - first.x) < 2)
        const edge = [...xs, right].find((x) => x > first.x + 1)!
        const word = (first.right - first.x) * Math.min(1, (textOf(first).split(' ')[0].length + 1) / Math.max(1, textOf(first).length))
        if (r.parts.length === 1 && over && over.right + word > edge - 4) return
        cuts.push((before.y + r.y - r.size * 0.75) / 2 + 1)
      })
    }
    ys = [...ys, ...cuts].sort((a, b) => a - b)
    const inRow = (r: number) => lines.filter((l) => l.y - l.size * 0.3 > ys[r] && l.y - l.size * 0.3 < ys[r + 1])
    xs = [left, ...xs, right]
    const cellsIn = (r: number) => cells.filter((f) => f.y < ys[r] + 4 && f.y + f.h > ys[r + 1] - 4)
    out.push({
      xs,
      ys,
      below: () => true,
      // Two cells of a row are one where one shaded cell, or one line of words, lies across the edge between them.
      right: (r, c) => {
        const x = xs[c + 1]
        const shaded = cellsIn(r)
        if (shaded.length > 1) return !shaded.some((f) => f.x < x - 5 && f.x + f.w > x + 5)
        const row = inRow(r)
        if (row.some((l) => l.x < x - 2 && l.right > x + 2)) return false
        return true
      },
    })
  }
  return out
}

/** A piece of text that runs over the edge between two cells, cut at the space nearest to it. */
function cut(w: Word, xs: readonly number[]): Word[] {
  const edge = xs.find((x) => x > w.x + w.size * 0.5 && x < w.x + w.width - w.size * 0.5)
  if (edge === undefined || !/\S\s+\S/.test(w.str)) return [w]
  const per = w.width / w.str.length
  const want = (edge - w.x) / per
  let best = -1
  for (const m of w.str.matchAll(/\s+/g)) if (best < 0 || Math.abs(m.index - want) < Math.abs(best - want)) best = m.index
  if (best <= 0 || Math.abs(best - want) > Math.max(3, w.str.length * 0.2)) return [w]
  const [a, b] = [w.str.slice(0, best), w.str.slice(best).trimStart()]
  const from = w.str.length - b.length
  return [{ ...w, str: a, width: a.length * per }, ...cut({ ...w, str: b, x: w.x + from * per, width: b.length * per }, xs)]
}

function ruledTable(grid: Grid, words: Word[], fills: PageParts['fills'], known?: ReadonlySet<string>): { table: Table; used: Set<Word> } | null {
  const { xs, ys } = grid
  const [cols, rows] = [xs.length - 1, ys.length - 1]
  const owner: number[] = Array.from({ length: rows * cols }, (_, i) => i)
  const root = (i: number): number => (owner[i] === i ? i : (owner[i] = root(owner[i])))
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols && !grid.right(r, c)) owner[root(r * cols + c)] = root(r * cols + c + 1)
      if (r + 1 < rows && !grid.below(r, c)) owner[root(r * cols + c)] = root((r + 1) * cols + c)
    }
  // Cells with no line between them are one, if together they are a box; otherwise each stands alone.
  const areas = new Map<number, { r1: number; c1: number; r2: number; c2: number; n: number }>()
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const k = root(r * cols + c)
      const a = areas.get(k)
      if (!a) areas.set(k, { r1: r, c1: c, r2: r, c2: c, n: 1 })
      else (a.r2 = Math.max(a.r2, r)), (a.c2 = Math.max(a.c2, c)), (a.c1 = Math.min(a.c1, c)), a.n++
    }
  const cells = Array.from({ length: rows }, (): (Cell | null | undefined)[] => Array.from({ length: cols }))
  interface Place {
    box: [number, number, number, number]
    cell: Cell
    words: Word[]
  }
  const places: Place[] = []
  const placeAt = Array.from({ length: rows }, (): Place[] => [])
  const place = (r1: number, c1: number, r2: number, c2: number) => {
    const cell: Cell = { span: c2 - c1 + 1, down: r2 - r1 + 1, paras: [] }
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells[r][c] = null
    cells[r1][c1] = cell
    const here: Place = { box: [xs[c1], ys[r1], xs[c2 + 1], ys[r2 + 1]], cell, words: [] }
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) placeAt[r][c] = here
    places.push(here)
  }
  for (const a of areas.values()) if (a.n === (a.r2 - a.r1 + 1) * (a.c2 - a.c1 + 1)) place(a.r1, a.c1, a.r2, a.c2)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (cells[r][c] === undefined) place(r, c, r, c)

  const used = new Set<Word>()
  const [left, top, right, bottom] = [xs[0], ys[0], xs[cols], ys[rows]]
  for (const w of words) {
    const y = w.y - w.size * 0.3
    if (y < top || y > bottom || w.x + w.width / 2 < left || w.x + w.width / 2 > right) continue
    const row = placeAt[within(ys, y)]
    const edges = [xs[0], ...new Set(row.map((p) => p.box[2]))]
    for (const part of cut(w, edges)) {
      // The middle of the whole is in the table; a part of it can still lie outside, and goes in the cell nearest to it.
      row[within(xs, part.x + part.width / 2)].words.push(part)
    }
    used.add(w)
  }
  const filled = places.filter((p) => p.words.length)
  // Lines round next to nothing, such as the grid behind a chart, are not a table.
  if (filled.length < 2 || filled.length < places.length * 0.12) return null
  for (const p of places) {
    p.cell.paras = parasOf(linesOf(p.words), p.box[0], p.box[2], { cell: true, known })
    const [cx, cy] = [(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2]
    const fill = fills.filter((f) => f.w < (right - left) * 1.05 + 4 && cx > f.x && cx < f.x + f.w && cy > f.y && cy < f.y + f.h).at(-1)
    if (fill && !WHITE.test(fill.color)) p.cell.fill = fill.color
    else for (const x of p.cell.paras) for (const r of x.runs) if (r.color && isPale(r.color)) r.color = undefined
  }
  const table: Table = { kind: 'table', x: left, y: top, w: right - left, h: bottom - top, ruled: true, cols: xs.slice(1).map((x, i) => x - xs[i]), rows: cells.map((r, i) => ({ h: ys[i + 1] - ys[i], cells: r as (Cell | null)[] })) }
  lineUp(table.rows, cols)
  return { table, used }
}

// ---- Tables held together only by where things stand ----------------------------------------------------------------

interface Row {
  y: number
  size: number
  parts: Line[]
}
/** The stretches between left and right that no part of these rows stands in. */
function gutters(rows: readonly Row[], least: number): [number, number][] {
  const spans = rows.flatMap((r) => r.parts.map((p): [number, number] => [p.x, p.right])).sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  let end = spans[0]?.[1] ?? 0
  for (const [a, b] of spans) {
    if (a - end >= least) out.push([end, a])
    end = Math.max(end, b)
  }
  return out
}
const looksLikeFigure = (t: string) => t.length <= 40 && (/^[-+(]?\s*(?:[₹$€£¥]|Rs\.?|INR|USD|EUR)?\s*[-+(]?\d[\d,.\s]*\)?\s*(?:%|Cr|Dr|CR|DR)?$/.test(t) || /^\d{1,4}[-/.]\w{1,9}[-/.]\d{1,4}$/.test(t) || t === '-')

const edgeAt = (x: number): Line => ({ words: [], x, right: x, y: 0, size: 0 })
/** Rows of words lined up in columns with nothing drawn between them. */
function plainTables(words: readonly Word[]): { table: Table; used: Set<Word> }[] {
  const rows: Row[] = []
  for (const l of linesOf(words, 1.1)) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(last.y - l.y) < Math.max(1.2, l.size * 0.3)) last.parts.push(l), (last.size = Math.max(last.size, l.size))
    else rows.push({ y: l.y, size: l.size, parts: [l] })
  }
  const out: { table: Table; used: Set<Word> }[] = []
  for (let i = 0; i < rows.length; ) {
    if (rows[i].parts.length < 2) {
      i++
      continue
    }
    let best: { end: number; gaps: [number, number][] } | null = null
    const least = Math.max(5, rows[i].size * 0.55)
    let free = gutters([rows[i]], least)
    let step = 0
    for (let j = i; ; ) {
      if (!free.length) break
      best = { end: j, gaps: free }
      const next = rows[++j]
      if (!next) break
      const gap = next.y - rows[j - 1].y
      if (gap > Math.max(rows[i].size * 3.2, step * 1.6)) break
      // A line that runs across the columns ends the table, unless it is short and stands in one of them.
      if (next.parts.length === 1 && !free.some(([, b], k) => next.parts[0].x >= b - 2 && next.parts[0].right <= (free[k + 1]?.[1] ?? Infinity) - 4) && next.parts[0].right > free[0][1]) break
      if (next.parts.length === 1 && next.parts[0].right <= free[0][0] + 2 && gap > rows[i].size * 1.9) break
      step = Math.max(step, gap)
      // What is left of each gap between the entries of this row too.
      free = free.flatMap(([a, b]) => gutters([{ ...next, parts: [edgeAt(a), ...next.parts.filter((p) => p.right > a && p.x < b), edgeAt(b)] }], least).filter(([l, r]) => l >= a && r <= b))
    }
    const span = best && rows.slice(i, best.end + 1)
    const full = span?.filter((r) => r.parts.length > 1) ?? []
    if (!best || !span || full.length < 2 || (full.length < 3 && best.gaps.length < 2)) {
      i++
      continue
    }
    const left = Math.min(...span.flatMap((r) => r.parts.map((p) => p.x)))
    const right = Math.max(...span.flatMap((r) => r.parts.map((p) => p.right)))
    const xs = [left, ...best.gaps.map(([a, b]) => (a + b) / 2), right]
    const gaps = best.gaps
    const column = (p: Line) => xs.findIndex((_, k) => k + 1 < xs.length && (p.x + p.right) / 2 >= xs[k] && (p.x + p.right) / 2 <= xs[k + 1])
    const lengths = xs.slice(1).map((_, c) => median(full.flatMap((r) => r.parts.filter((p) => column(p) === c).map((p) => textOf(p).length))))
    const figures = full.flatMap((r) => r.parts).filter((p) => looksLikeFigure(textOf(p))).length
    // Two columns of running text line up as well. In a table, most entries are short, or are figures. And a list's
    // marks stand apart from its words without being a column.
    const marks = full.filter((r) => BULLET.test(textOf(r.parts[0])) || /^\(?\w{1,3}[.)]$/.test(textOf(r.parts[0]))).length
    const prose = lengths.filter((n) => n > 28).length >= Math.max(2, lengths.length) || (lengths.length === 2 && figures < full.length * 0.3 && lengths.every((n) => n > 22))
    if (prose || (marks > full.length * 0.6 && xs.length === 3)) {
      i++
      continue
    }
    const used = new Set<Word>()
    const table: Table = { kind: 'table', ruled: false, x: left, y: span[0].y - span[0].size, w: right - left, h: 0, cols: xs.slice(1).map((x, k) => x - xs[k]), rows: [] }
    const usual = median(full.slice(1).map((r, k) => r.y - full[k].y))
    let cells: Line[][] | null = null
    let from = table.y
    const finish = (to: number) => {
      if (cells) table.rows.push({ h: to - from, cells: cells.map((ls, c) => ({ span: 1, down: 1, paras: parasOf(joinRows(ls), xs[c], xs[c + 1], { cell: true }) })) })
      from = to
    }
    span.forEach((r, k) => {
      const mine: Line[][] = xs.slice(1).map(() => [])
      for (const p of r.parts) mine[Math.max(0, column(p))].push(p), p.words.forEach((w) => used.add(w))
      const before = k ? r.y - span[k - 1].y : Infinity
      // The rest of an entry too long for its column: close below, with nothing in the first column.
      const goesOn = cells && !mine[0].length && mine.filter((m) => m.length).length < Math.max(2, xs.length / 2) && before <= r.size * 1.45 && before <= usual * 1.02
      if (goesOn) mine.forEach((m, c) => cells![c].push(...m))
      else {
        if (k) finish((span[k - 1].y + r.y - r.size * 0.75) / 2 + r.size * 0.1)
        cells = mine
      }
    })
    finish(span[span.length - 1].y + span[span.length - 1].size * 0.35)
    table.h = from - table.y
    lineUp(table.rows, table.cols.length, true)
    // Each edge goes where neither side is cramped: next to entries lined up on their left, and past those lined up on
    // their right.
    const ways = xs.slice(1).map((_, c) => table.rows.map((r) => r.cells[c]?.paras[0]?.align).filter(Boolean).reduce((m, a) => m.set(a, (m.get(a) ?? 0) + 1), new Map<Align | undefined, number>()))
    const right2 = ways.map((m) => (m.get('right') ?? 0) > (m.get('left') ?? 0))
    const edges = [left, ...gaps.map(([a, b], c) => (right2[c] ? Math.min(b, a + 1.5) : right2[c + 1] ? (a + b) / 2 : Math.max(a, b - 1.5))), right + 1.5]
    table.cols = edges.slice(1).map((e, c) => e - edges[c])
    table.w = edges[edges.length - 1] - left
    out.push({ table, used })
    i = best.end + 1
  }
  return out
}

/** Lines up a column's short entries as most of them are: where they start, or where they end (as figures do). */
function lineUp(rows: Table['rows'], cols: number, plain = false) {
  for (let c = 0; c < cols; c++) {
    const ones = rows.flatMap((r) => (r.cells[c]?.span === 1 && r.cells[c]!.paras.length === 1 && !r.cells[c]!.paras[0].tabs ? [r.cells[c]!.paras[0]] : []))
    if (ones.length < (plain ? 1 : 3)) continue
    // The way in which most of them stand on one line. When they are of one width, so that every way looks the same, it is
    // what most were taken for by themselves.
    const ways = (['left', 'right', 'center'] as const).map((way) => {
      const v = ones.map((p) => (way === 'right' ? p.x + p.w : way === 'center' ? p.x + p.w / 2 : p.x))
      const off = v.map((x) => Math.abs(x - median(v)))
      return { way, hits: off.filter((d) => d < 1).length, off: off.reduce((n, d) => n + Math.min(12, d), 0) / v.length, taken: plain ? 0 : ones.filter((p) => p.align === way).length }
    })
    const align: Align = ways.reduce((a, b) => (b.hits > a.hits || (b.hits === a.hits && (b.taken > a.taken || (b.taken === a.taken && b.off < a.off - 0.01))) ? b : a)).way
    const at = median(ones.map((p) => (align === 'right' ? p.x + p.w : align === 'center' ? p.x + p.w / 2 : p.x)))
    for (const p of ones) {
      const here = align === 'right' ? p.x + p.w : align === 'center' ? p.x + p.w / 2 : p.x
      if (Math.abs(here - at) < 3 && !p.rtl) (p.align = align), (p.indent = 0)
    }
  }
}

// ---- Paragraphs -----------------------------------------------------------------------------------------------------

const same = (a: Run, b: Run) => a.bold === b.bold && a.italic === b.italic && a.color === b.color && a.link === b.link && a.font === b.font && a.shift === b.shift && a.lined === b.lined && Math.abs((a.stretch ?? 100) - (b.stretch ?? 100)) < 6 && Math.abs(a.size - b.size) < 0.6
/** Lines as runs of one look each. A word broken at a line's end is put together again. */
/** Every word in these, in small letters. */
export const wordsOf = (words: readonly Word[]): ReadonlySet<string> => new Set(words.flatMap((w) => w.str.toLowerCase().match(/\p{L}[\p{L}-]*\p{L}/gu) ?? []))
/**
 * Whether the hyphen at the end of a line was put there to break a word, or is the word's own ("moisture-resistant"). The
 * rest of the file says so when the word stands in it elsewhere; otherwise words are broken in text set flush on both sides.
 */
export function breaksWord(before: string, after: string, flush: boolean, known?: ReadonlySet<string>) {
  const [a, b] = [/[\p{L}-]+$/u.exec(before.slice(-80))?.[0].toLowerCase() ?? '', /^[\p{L}-]+/u.exec(after.slice(0, 80))?.[0].toLowerCase() ?? '']
  if (known?.has(a + b)) return false
  return known?.has(a.slice(0, -1) + b) || flush
}

function runsOf(lines: readonly Line[], known?: ReadonlySet<string>): Run[] {
  const flush = lines.length > 2 && ((r) => Math.max(...r) - Math.min(...r) < 2.5)(lines.slice(0, -1).map((l) => l.right))
  const out: Run[] = []
  const add = (w: Word, text: string, size: number) => {
    const run: Run = { text, size: Math.round((w.shift ? size : w.size) * 2) / 2, font: w.font, bold: w.bold || undefined, italic: w.italic || undefined, color: w.color, link: w.link, shift: w.shift, lined: w.lined, stretch: w.stretch }
    const last = out[out.length - 1]
    // A sign that the font has not got (₹, often) is drawn in another one; it goes with what stands beside it.
    if (last && /^[^\p{L}\p{N}\s]{1,2}$/u.test(last.text.trim()) && last.font !== run.font && !last.shift && Math.abs(last.size - run.size) < 0.6) (last.font = run.font), (last.bold = run.bold)
    if (last && (same(last, run) || !text.trim())) last.text += text
    else out.push(run)
  }
  lines.forEach((l) => {
    const last = out[out.length - 1]
    if (last) {
      if (/\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(l.words[0].str)) last.text = breaksWord(last.text, l.words[0].str, flush, known) ? last.text.slice(0, -1) : last.text
      else if (/\u00ad$/.test(last.text)) last.text = last.text.slice(0, -1)
      // "26-27/" and "0457": a reference broken after one of its own signs.
      else if (/\S[-/]$/.test(last.text) && /^[\p{L}\p{N}]/u.test(l.words[0].str)) return void l.words.forEach((w, k) => add(w, (k && spaced(l.words[k - 1], w) ? ' ' : '') + w.str, l.size))
      else if (!/\s$/.test(last.text) && !/[\u3000-\u9fff\uac00-\ud7af]$/.test(last.text)) last.text += ' '
    }
    l.words.forEach((w, k) => add(w, (k && spaced(l.words[k - 1], w) ? ' ' : '') + w.str, l.size))
  })
  for (const r of out) r.text = r.text.replace(/[ \u00a0]+/g, ' ').replace(/ *\t */g, '\t')
  for (const [i, r] of out.entries()) if (i && /\s$/.test(out[i - 1].text)) r.text = r.text.replace(/^ +/, '')
  if (out.length) (out[0].text = out[0].text.trimStart()), (out[out.length - 1].text = out[out.length - 1].text.trimEnd())
  return out.filter((r) => r.text)
}
const lineBold = (l: Line) => l.words.every((w) => w.bold || !w.str.trim())
const roleOf = (l: Line) => l.words.find((w) => w.role)?.role
const headingRole = (l: Line) => /^H[1-6]$/.exec(roleOf(l) ?? '')?.[0]

export interface ParaOptions {
  cell?: boolean
  /** The level of heading a size of writing stands for; 0 for none. */
  level?: (size: number) => number
  /** The words of the whole file, to tell a word broken over two lines from one with a hyphen of its own. */
  known?: ReadonlySet<string>
  /** How far to the right its lines could have gone, when that is known. */
  edge?: number
}
/** The lines of one column as paragraphs. `left` and `right` are the column's edges. */
export function parasOf(lines: readonly Line[], left: number, right: number, { cell = false, level = () => 0, known, edge }: ParaOptions = {}): Para[] {
  const out: Para[] = []
  if (!lines.length) return out
  const leads = lines.slice(1).map((l, i) => (l.y - lines[i].y) / Math.max(l.size, lines[i].size)).filter((g) => g > 0.8 && g < 2.6)
  // A few lines, all far apart, are more likely paragraphs of one line each than one that is widely set.
  const usual = !leads.length || (median(leads) > 1.7 && leads.length < 6) ? 1.2 : Math.min(median(leads), 2)
  const textLeft = Math.min(...lines.map((l) => l.x))
  const textRight = Math.max(...lines.map((l) => l.right))
  // A cell's edges are known; a column's are as far as its writing goes, or the lines under its headings.
  const far = cell ? right - Math.max(0, Math.min(8, textLeft - left)) : (edge ?? 0)
  let open: Line[] = []
  const markOf = (l: Line) => {
    const t = textOf(l)
    const n = NUMBER.exec(t)
    return n ? { ordered: true, n: Number(n[1]), close: n[2], length: n[0].length } : BULLET.test(t) ? { ordered: false, n: 0, close: '', length: BULLET.exec(t)![0].length } : null
  }
  const labelOf = (l: Line) => LABEL.test(textOf(l).split(/[\s\t]/)[0])
  // Nothing but a few short lines in a wide column, such as an address: each was meant to be one.
  const short = !cell && textRight - textLeft < (right - left) * 0.4 && lines.every((l) => textOf(l).split(' ').length < 6)
  const close = () => {
    if (!open.length) return
    out.push(paragraph(open))
    open = []
  }
  const paragraph = (ls: Line[]): Para => {
    const [x, r] = [Math.min(...ls.map((l) => l.x)), Math.max(...ls.map((l) => l.right))]
    const size = Math.max(...ls.map((l) => l.size))
    const lead = ls.length > 1 ? (ls[ls.length - 1].y - ls[0].y) / (ls.length - 1) : size * 1.2
    const role = headingRole(ls[0])
    const text = ls.map(textOf).join(' ')
    const bySize = level(size)
    const heading = cell ? undefined : role ? Number(role[1]) : bySize && text.length < 220 ? bySize : undefined
    let mark = heading ? null : markOf(ls[0])
    // "2026. It was" at the start of a line is no list; a list's number is small, and its lines hang to the right of it.
    if (mark?.ordered && ls.length > 1 && ls[1].x < ls[0].x + 2 && mark.n > 99) mark = null
    const rtl = isRtl(ls[0])
    // Where the lines stand in their column says how they are lined up.
    const slack = Math.max(2.5, (right - left) * 0.012)
    const [lefts, rights] = [ls.map((l) => l.x), ls.map((l) => l.right)]
    const level2 = (v: number[]) => Math.max(...v) - Math.min(...v) <= slack
    const middle = ls.every((l) => Math.abs((l.x + l.right) / 2 - (left + right) / 2) <= Math.max(slack, cell ? 3 : 4))
    let align: Align = 'left'
    if (ls.length > 1) {
      const body = ls.slice(0, -1)
      const flush = Math.max(...body.map((l) => l.right)) - Math.min(...body.map((l) => l.right)) <= (body.length > 2 ? slack : 1)
      if (!level2(lefts) && !level2(lefts.slice(1)) && middle) align = 'center'
      else if (!level2(lefts) && level2(rights) && !level2(lefts.slice(1))) align = 'right'
      else if (body.length > 1 && flush && !cell) align = 'both'
      else if (middle && !level2(rights) && !level2(lefts)) align = 'center'
    } else {
      const [before, after] = [x - left, right - r]
      if (middle && before > (cell ? 6 : (right - left) * 0.06)) align = 'center'
      else if (after <= Math.max(slack, cell ? 8 : 3) && before > (cell ? after + 6 : (right - left) * 0.35)) align = 'right'
    }
    if (rtl && align === 'left') align = 'right'
    if (mark) align = align === 'both' ? 'both' : 'left'
    // "1.1", "(a)" and the like, with their text set in from them: a tab stands between the two.
    const [w0, w1] = ls[0].words
    const labelled = !mark && !heading && !rtl && w1 && LABEL.test(w0.str.trim()) && w1.x - w0.x - w0.width > size * 0.35 && !w1.str.startsWith('\t') && ls.slice(1).every((l) => Math.abs(l.x - w1.x) < 3)
    if (labelled) ls[0].words[1] = { ...w1, str: `\t${w1.str.trimStart()}` }
    // A line on its own is not stretched, so a wide gap in it was left on purpose.
    if (!cell && !labelled && !rtl && ls.length === 1) ls[0].words = ls[0].words.map((w, k, all) => (k && !w.str.startsWith('\t') && w.x - all[k - 1].x - all[k - 1].width > size * 0.9 ? { ...w, str: `\t${w.str.trimStart()}` } : w))
    const hang = labelled ? w1.x : ls.length > 1 ? Math.min(...ls.slice(1).map((l) => l.x)) : x
    const para: Para = { kind: 'para', runs: runsOf(ls, known), align, x, y: ls[0].y - ls[0].size * 0.8, w: r - x, h: ls[ls.length - 1].y - ls[0].y + size * 1.05, indent: align === 'center' || align === 'right' ? 0 : Math.max(0, hang - left), first: align === 'center' || align === 'right' ? 0 : ls[0].x - hang, lead, from: ls[0].y, to: ls[ls.length - 1].y, ...(heading ? { heading } : {}), ...(rtl ? { rtl } : {}) }
    if (Math.abs(para.first) < 1.5) para.first = 0
    const tabbed = labelled ? [] : ls.flatMap((l) => l.words.filter((w) => w.str.startsWith('\t')).map((w) => ({ w, next: l.words[l.words.indexOf(w) + 1] ? l.words.slice(l.words.indexOf(w)).findIndex((v, i) => i > 0 && v.str.startsWith('\t')) : -1, l })))
    if (tabbed.length) {
      para.align = 'left'
      para.indent = Math.max(0, hang - left)
      para.first = Math.abs(ls[0].x - hang) < 1.5 ? 0 : ls[0].x - hang
      para.tabs = tabbed.map(({ w, next, l }) => {
        const group = l.words.slice(l.words.indexOf(w), next > 0 ? l.words.indexOf(w) + next : undefined)
        const end = Math.max(...group.map((v) => v.x + v.width))
        return right - end < Math.max(4, slack) ? { at: right - left, right: true } : { at: w.x - left, right: false }
      })
    }
    if (mark) {
      // The mark goes, and the list says it instead.
      let cutOff = mark.length
      for (const run of para.runs) {
        const n = Math.min(cutOff, run.text.length)
        run.text = run.text.slice(n)
        if (!(cutOff -= n)) break
      }
      while (para.runs[0] && !para.runs[0].text.trim() && para.runs.length > 1) para.runs.shift()
      if (para.runs[0]) para.runs[0].text = para.runs[0].text.trimStart()
      // The words after the mark: the next piece, or further along in the same one.
      const w0 = ls[0].words[0]
      const own = w0.str.trimEnd().length <= mark.length && ls[0].words[1]
      const start = own ? ls[0].words[1].x : w0.x + (w0.width * mark.length) / Math.max(1, w0.str.length)
      para.list = { ordered: mark.ordered, n: mark.n, level: 0, close: mark.close, hang: Math.max(6, Math.min(60, (ls.length > 1 && ls[1].x > x + 3 ? ls[1].x : start) - x)) }
      para.indent = Math.max(0, x - left)
      para.first = 0
    }
    return para
  }
  for (const l of lines) {
    const last = open[open.length - 1]
    if (last) {
      const gap = (l.y - last.y) / Math.max(l.size, last.size)
      const first = l.words[0]
      const rtl = isRtl(l)
      // The next word would have fitted on the line above, so whoever wrote it ended the paragraph there.
      const word = first.width * Math.min(1, (first.str.trim().split(/\s/)[0].length + 1) / Math.max(1, first.str.length))
      const [edge, start] = [Math.max(textRight, far), textLeft]
      const room = rtl ? last.x - start : edge - last.right
      const centered = Math.abs((l.x + l.right) / 2 - (last.x + last.right) / 2) < 3 && Math.abs(l.x - last.x) > 4
      const flushRight = !rtl && Math.abs(l.right - last.right) < 1.5 && Math.abs(l.x - last.x) > 4 && last.x - left > (right - left) * 0.2
      // Lines in the middle, or at the right, have their room on both sides of them, or before them.
      const spare = centered ? last.x - left + right - last.right : flushRight ? last.x - left : room
      const ended = spare > word + l.size * (cell ? 0.5 : 0.8) || (lineBold(l) && last.words.every((w) => !w.bold) && edge - l.right > l.size * 2) || short || (!cell && !centered && gap > 1.55 && spare > (right - left) * 0.15)
      const tab = last.words.findLast((w) => w.str.startsWith('\t'))
      const tabbed = (tab && l.x < tab.x - 3) || l.words.some((w) => w.str.startsWith('\t'))
      const kinds = headingRole(l) !== headingRole(last) || Math.abs(l.size - last.size) > Math.max(0.9, last.size * 0.12) || (lineBold(l) !== lineBold(last) && (lineBold(last) || ended) && !(roleOf(l) && !/^T[DH]$/.test(roleOf(l)!) && roleOf(l) === roleOf(last)))
      const mark = markOf(l) || (!!open.length && (markOf(open[0]) || labelOf(open[0])) && labelOf(l))
      const listed = open.length && markOf(open[0])
      const indented = !rtl && !listed && open.length > 1 && l.x - open[open.length - 1].x > l.size * 0.8 && !centered
      const back = listed && l.x < open[0].x - 2
      if (gap > Math.max(usual * 1.22, 1.05 + (cell ? 0.75 : 0.2)) || gap <= 0.2 || kinds || tabbed || mark || ended || indented || back || (listed && open.length === 1 && l.x < open[0].x + 2 && ended)) close()
    }
    open.push(l)
  }
  close()
  // How deep a list item stands, among the marks near it.
  const marks = levels(out.filter((p) => p.list).map((p) => p.x), 4)
  for (const p of out) if (p.list) p.list.level = Math.min(8, Math.max(0, marks.findIndex((m) => Math.abs(m - p.x) <= 6)))
  return out
}

// ---- Columns, and the page as a whole ---------------------------------------------------------------------------------

type Item = Box & { line?: Line; block?: Block; letters?: number }
const itemOf = (line: Line): Item => ({ x: line.x, y: line.y - line.size * 0.8, w: line.right - line.x, h: line.size * 1.05, line, letters: textOf(line).length })

/**
 * Whether what stands on both sides of a gap is running text. A table's columns part a page too, but its entries are short,
 * and each has its neighbour on the same line.
 */
function isProse(before: readonly Item[], after: readonly Item[]) {
  const long = (its: readonly Item[]) => median(its.map((i) => i.letters!))
  if (long(before) >= 20 && long(after) >= 20) return true
  const ys = [...before.map((b) => b.line!.y).sort((a, b) => a - b), Infinity]
  const mates = after.filter((a) => {
    const k = within(ys, a.line!.y)
    return Math.abs(ys[k] - a.line!.y) < 1.5 || Math.abs(ys[k + 1] - a.line!.y) < 1.5
  }).length
  return mates < Math.min(after.length, before.length) * 0.4 && Math.max(long(before), long(after)) >= 20
}

/** Where a page's text parts into columns: the middle of a gap that runs down beside at least a few lines, or null. */
function gapIn(items: readonly Item[]): number | null {
  const lines = items.filter((i) => i.line)
  if (lines.length < 6) return null
  const [l, r] = [Math.min(...lines.map((i) => i.x)), Math.max(...lines.map((i) => i.x + i.w))]
  let best: { at: number; score: number } | null = null
  const edges = levels(lines.map((i) => i.x), 3).filter((x) => x > l + (r - l) * 0.15 && x < r - (r - l) * 0.12)
  for (const x of edges) {
    const to = lines.filter((i) => i.x >= x - 3 && i.x < x + (r - l) * 0.35)
    if (to.length < 3) continue
    const [top, bottom] = [Math.min(...to.map((i) => i.y)), Math.max(...to.map((i) => i.y + i.h))]
    const beside = lines.filter((i) => i.x < x - 3 && i.y + i.h > top && i.y < bottom)
    const clear = beside.filter((i) => i.x + i.w <= x - 7)
    if (clear.length < 3) continue
    const across = beside.length - clear.length
    const score = Math.min(to.length, clear.length) - across * 1.5
    if (score >= 3 && (!best || score > best.score) && isProse(clear, to)) best = { at: (Math.max(...clear.map((i) => i.x + i.w)) + x) / 2, score }
  }
  return best && best.at
}

/** Every place where columns part, found among pieces of lines: columns can stand closer together than some words do. */
function cutsIn(pieces: readonly Item[]): number[] {
  const at = gapIn(pieces)
  if (at === null) return []
  return [at, ...cutsIn(pieces.filter((i) => i.x + i.w <= at)), ...cutsIn(pieces.filter((i) => i.x >= at))]
}

export interface ModelOptions {
  level?: (size: number) => number
  /** Look for tables with no lines round them. */
  plain?: boolean
  known?: ReadonlySet<string>
}
/** A page's parts put together. */
export function modelPage(page: PageParts, { level, plain = true, known }: ModelOptions = {}): PageModel {
  let words = page.words.filter((w) => w.str.trim())
  const blocks: Block[] = page.pictures.map((p): Picture => ({ kind: 'picture', x: p.x, y: p.y, w: p.w, h: p.h, key: p.key }))
  const drawn = gridsOf(page.rules, page.fills)
  const extent = (g: Grid): Box => ({ x: g.xs[0], y: g.ys[0], w: g.xs.at(-1)! - g.xs[0], h: g.ys.at(-1)! - g.ys[0] })
  const size = (g: Grid) => extent(g).w * extent(g).h
  const inOther = (a: Grid, b: Grid) => ((x, y) => x.x > y.x - 6 && x.y > y.y - 6 && x.x + x.w < y.x + y.w + 6 && x.y + x.h < y.y + y.h + 6)(extent(a), extent(b))
  // A table of rows takes the place of the pieces of it that its shaded rows make by themselves.
  const rowed = rowGrids(page.rules, page.fills, words).filter((g) => !drawn.some((d) => size(d) > size(g) * 0.75 && inOther(g, d)))
  for (const grid of [...rowed, ...drawn.filter((d) => !rowed.some((g) => inOther(d, g)))].sort((a, b) => a.ys[0] - b.ys[0])) {
    const found = ruledTable(grid, words, page.fills, known)
    if (!found) continue
    if (rowed.includes(grid)) (found.table.lines = 'rows'), (found.table.edges = edgesAt(page.rules, grid))
    found.table.line = lineLook(page.rules, found.table)
    found.table.pad = padOf(found.table)
    blocks.push(found.table)
    words = words.filter((w) => !found.used.has(w))
  }
  const lining = lineWords(page.rules, words)
  // Lines that belong to no table: one that runs under a paragraph is part of its look (a title's, often).
  const tables = blocks.filter((b): b is Table => b.kind === 'table')
  const loose = page.rules.filter((r) => r.y1 === r.y2 && r.x2 - r.x1 > 40 && !lining.has(r) && !tables.some((t) => r.y1 > t.y - TOUCH && r.y1 < t.y + t.h + TOUCH && r.x2 > t.x && r.x1 < t.x + t.w))
  const items: Item[] = [...linesOf(words, 1.6, cutsIn(linesOf(words, NARROW).map(itemOf))).map(itemOf), ...blocks.map((block): Item => ({ x: block.x, y: block.y, w: block.w, h: block.h, block }))].sort((a, b) => a.y - b.y || a.x - b.x)

  const under = new Set<Rule>()
  const column = (all: Item[], x: number, w: number, limit = page.width): Band['columns'][number] => {
    const out: Block[] = []
    const [from, to] = [Math.min(...all.map((i) => i.y)), Math.max(...all.map((i) => i.y + i.h))]
    const edge = Math.max(x + (w < page.width * 0.5 ? w : 0), ...loose.filter((r) => r.x1 > x - 3 && r.x1 < x + 12 && r.y1 > from && r.y1 < to).map((r) => r.x2))
    // Tables with nothing drawn are looked for within each column, or they would be read across two of them.
    let its = all
    if (plain) {
      const found = plainTables(all.flatMap((i) => i.line?.words ?? []))
      if (found.length) {
        const used = new Set(found.flatMap((f) => [...f.used]))
        its = [...all.flatMap((i): Item[] => (!i.line ? [i] : linesOf(i.line.words.filter((v) => !used.has(v)), 1.6).map(itemOf))), ...found.map(({ table }): Item => ({ x: table.x, y: table.y, w: table.w, h: table.h, block: table }))].sort((a, b) => a.y - b.y || a.x - b.x)
      }
    }
    let lines: Line[] = []
    const flush = () => {
      const paras = parasOf(joinRows(lines), x, x + w, { level, known, edge })
      paras.forEach((p, i) => {
        const next = paras[i + 1]?.y ?? Infinity
        const rule = loose.find((r) => !under.has(r) && r.y1 > p.to && r.y1 < Math.min(p.to + 16, next + 2) && r.x1 < p.x + 30 && r.x2 > p.x + p.w * 0.5 && r.x1 > x - 4 && r.x2 < limit + 4)
        if (rule) under.add(rule), p.under = { color: rule.color, thick: rule.thick ?? 0.5, y: rule.y1 }
      })
      out.push(...paras)
      lines = []
    }
    for (const i of its) {
      if (i.line) lines.push(i.line)
      else {
        flush()
        out.push(i.block!)
      }
    }
    flush()
    return { x, w, blocks: out }
  }
  // A column's edges are those of its writing; tables and pictures often stick out a little.
  const edgesOf = (its: Item[]): [number, number] => {
    const text = its.filter((i) => i.line)
    const by = text.length >= 3 && Math.max(...text.map((i) => i.w)) > page.width * 0.2 ? text : its
    return [Math.min(...by.map((i) => i.x)), Math.max(...by.map((i) => i.x + i.w))]
  }
  const bands: Band[] = []
  /** The columns that a stretch falls into: one, or those on either side of a gap, parted again. */
  const split = (its: Item[]): Item[][] => {
    const at = gapIn(its)
    if (at === null || its.some((i) => i.x < at - 2 && i.x + i.w > at + 2)) return [its]
    return [...split(its.filter((i) => i.x + i.w / 2 < at)), ...split(its.filter((i) => i.x + i.w / 2 >= at))]
  }
  const whole = items.length ? edgesOf(items) : ([0, page.width] as [number, number])
  const band = (its: Item[]) => {
    if (!its.length) return
    const parts = split(its)
    if (parts.length === 1) {
      const last = bands[bands.length - 1]
      const col = column(its, whole[0], whole[1] - whole[0])
      if (last?.columns.length === 1) last.columns[0].blocks.push(...col.blocks)
      else bands.push({ columns: [col] })
    } else bands.push({ columns: parts.map((p, k) => ((e) => column(p, e[0], e[1] - e[0], parts[k + 1] && edgesOf(parts[k + 1])[0]))(edgesOf(p))) })
  }
  // What runs across the gap between columns (a title, a wide table) parts the page into stretches.
  const at = gapIn(items)
  if (at === null) band(items)
  else {
    // A title that a line runs under from edge to edge stands over both columns, however short it is.
    const ruled = new Set(loose.filter((r) => r.x1 < at - 2 && r.x2 > at + 2).flatMap((r) => ((over) => (over.length === 1 ? over : []))(items.filter((i) => i.line && i.line.y < r.y1 && i.line.y > r.y1 - 16))))
    const chunks: { items: Item[]; single: boolean }[] = []
    const led: Item[] = []
    for (const i of items) {
      const crosses = ruled.has(i) || (i.x < at - 2 && i.x + i.w > at + 2)
      const last = chunks[chunks.length - 1]
      if (last?.single === crosses) last.items.push(i)
      else chunks.push({ items: [i], single: crosses })
    }
    // A heading that stands above both columns, or below them and over what runs across, belongs to neither.
    const heads = (i: Item) => !!i.line && textOf(i.line).length < 90 && (!!headingRole(i.line) || !!level?.(i.line.size) || lineBold(i.line))
    const alone = (i: Item, its: readonly Item[], above: boolean) => its.filter((o) => o.x + o.w / 2 < at !== i.x + i.w / 2 < at).every((o) => (above ? i.y + i.h <= o.y + 1 : i.y >= o.y + o.h - 1))
    chunks.forEach((c, k) => {
      if (c.single) return
      // With what stands before such a heading, such as the caption of a picture above it.
      let n = 0
      for (let m = 0; m < c.items.length - 1 && alone(c.items[m], c.items, true); m++) if (heads(c.items[m])) n = m + 1
      const first = c.items.splice(0, n)
      if (chunks[k - 1]) chunks[k - 1].items.push(...first)
      else led.push(...first)
      while (chunks[k + 1] && c.items.length > 1 && heads(c.items.at(-1)!) && alone(c.items.at(-1)!, c.items, false)) chunks[k + 1].items.unshift(c.items.pop()!)
    })
    band(led)
    for (const c of chunks) band(c.items)
  }
  const taken = (b: Box) => blocks.some((t) => t.kind !== 'para' && b.x + b.w / 2 > t.x - TOUCH && b.x + b.w / 2 < t.x + t.w + TOUCH && b.y + b.h / 2 > t.y - TOUCH && b.y + b.h / 2 < t.y + t.h + TOUCH && b.w * b.h < t.w * t.h * 1.2)
  const backs = shadeParas(page, bands, taken)
  // Lines with no other part in the page, such as one between two columns, stay where they are.
  for (const r of page.rules) if (r.x2 - r.x1 + r.y2 - r.y1 > 20 && !under.has(r) && !lining.has(r) && !taken({ x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 })) backs.push(r.y1 === r.y2 ? { x: r.x1, y: r.y1 - (r.thick ?? 0.5) / 2, w: r.x2 - r.x1, h: r.thick ?? 0.5, color: r.color ?? '#000000' } : { x: r.x1 - (r.thick ?? 0.5) / 2, y: r.y1, w: r.thick ?? 0.5, h: r.y2 - r.y1, color: r.color ?? '#000000' })
  return { width: page.width, height: page.height, bands, ...(backs.length && backs.length <= MOST_BACKS ? { backs } : {}) }
}
/** More than this many loose boxes and lines are a drawing of some kind, not a background. */
const MOST_BACKS = 120

/** Marks the words that a line runs under or through, no longer than they are; gives those lines back. */
function lineWords(rules: readonly Rule[], words: readonly Word[]): Set<Rule> {
  const out = new Set<Rule>()
  const flat = rules.filter((r) => r.y1 === r.y2).sort((a, b) => a.y1 - b.y1)
  if (!flat.length || flat.length > 5000) return out
  for (const l of linesOf(words, 1.6)) {
    let i = flat.findIndex((r) => r.y1 > l.y - l.size * 0.5)
    for (; i >= 0 && i < flat.length && flat[i].y1 < l.y + l.size * 0.22; i++) {
      const r = flat[i]
      if (r.x1 < l.x - 2 || r.x2 > l.right + 2 || (r.thick ?? 0.5) > l.size * 0.16) continue
      const kind = r.y1 > l.y ? 'under' : r.y1 < l.y - l.size * 0.15 ? 'through' : null
      if (!kind) continue
      out.add(r)
      for (const w of l.words) if (Math.min(r.x2, w.x + w.width) - Math.max(r.x1, w.x) > w.width * 0.7) w.lined = kind
    }
  }
  return out
}

/**
 * Gives each paragraph in a coloured box of its own that box as its shading. Any other box (a panel beside the text, the
 * colour of a whole slide) is given back, to be drawn behind the page.
 */
function shadeParas(page: PageParts, bands: readonly Band[], taken: (b: Box) => boolean): (Box & { color: string })[] {
  const fills = page.fills.filter((f) => f.w > 2 && f.h > 2 && !taken(f))
  const holds = new Map<(typeof fills)[number], { paras: Para[]; column: object; mixed: boolean }>()
  const pale: Para[] = []
  for (const band of bands)
    for (const col of band.columns)
      for (const b of col.blocks) {
        const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2]
        const under = fills.filter((f) => cx > f.x && cx < f.x + f.w && cy > f.y && cy < f.y + f.h)
        const back = under.at(-1)
        if (b.kind === 'para' && (!back || WHITE.test(back.color))) pale.push(b)
        for (const f of under) {
          const held = holds.get(f) ?? { paras: [], column: col, mixed: false }
          if (b.kind !== 'para' || f !== back || held.column !== col || b.x < f.x - 2 || b.x + b.w > f.x + f.w + 2) held.mixed = true
          else held.paras.push(b)
          holds.set(f, held)
        }
      }
  // White writing needs something dark behind it.
  for (const p of pale) for (const r of p.runs) if (r.color && isPale(r.color)) r.color = undefined
  return fills.filter((f) => {
    const held = holds.get(f)
    // White on white paper says nothing; white on a colour does.
    if (WHITE.test(f.color)) return fills.some((o) => fills.indexOf(o) < fills.indexOf(f) && !WHITE.test(o.color) && f.x < o.x + o.w && o.x < f.x + f.w && f.y < o.y + o.h && o.y < f.y + f.h)
    if (!held || held.mixed || !held.paras.length) return true
    const [from, to] = [held.paras[0].from, held.paras[held.paras.length - 1].to]
    if (from - f.y > 42 || f.y + f.h - to > 34) return true
    const shade = { ...f, from, to }
    for (const p of held.paras) p.shade = shade
    return false
  })
}

/** The line drawn at each edge between rows, if any. */
function edgesAt(rules: readonly Rule[], { xs, ys }: Grid): NonNullable<Table['edges']> {
  return ys.map((y) => {
    const here = rules.filter((r) => r.y1 === r.y2 && Math.abs(r.y1 - y) < 2 && r.x1 > xs[0] - 5 && r.x2 < xs.at(-1)! + 5)
    if (here.reduce((n, r) => n + r.x2 - r.x1, 0) < (xs.at(-1)! - xs[0]) * 0.5) return null
    const first = here.reduce((a, b) => (b.x2 - b.x1 > a.x2 - a.x1 ? b : a))
    return { color: first.color, thick: first.thick ?? 0.5 }
  })
}

/** How far a table's writing stands from the sides of its cells, where it is lined up with them. */
function padOf(t: Table): number {
  const all: number[] = []
  const xs = t.cols.reduce((a, c) => [...a, a.at(-1)! + c], [t.x])
  for (const r of t.rows)
    r.cells.forEach((c, k) => {
      for (const p of c?.paras ?? []) all.push(p.align === 'right' ? xs[k + c!.span] - p.x - p.w : p.align === 'left' ? p.x - xs[k] : Infinity)
    })
  const near = all.filter((v) => v < 14)
  return near.length ? Math.max(0, Math.min(8, Math.min(...near.map((v) => Math.max(v, 1.5))))) : 4
}

/** The colour and thickness that most of a table's lines have. */
function lineLook(rules: readonly Rule[], t: Table): Table['line'] {
  const by = new Map<string, { color?: string; thick: number; long: number }>()
  for (const r of rules) {
    if (r.x1 < t.x - TOUCH || r.x2 > t.x + t.w + TOUCH || r.y1 < t.y - TOUCH || r.y2 > t.y + t.h + TOUCH) continue
    const thick = Math.round((r.thick ?? 0.5) * 4) / 4
    const key = `${r.color}|${thick}`
    const one = by.get(key) ?? { color: r.color, thick, long: 0 }
    one.long += r.x2 - r.x1 + r.y2 - r.y1
    by.set(key, one)
  }
  const top = [...by.values()].sort((a, b) => b.long - a.long)[0]
  return top && { color: top.color, thick: top.thick }
}

/** Parts of one line that stand apart (a label, and a date at the right) are one line again when no column parts them. */
function joinRows(lines: readonly Line[]): Line[] {
  const out: Line[] = []
  for (const l of lines) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.y - l.y) < Math.max(1.2, l.size * 0.3) && l.x >= last.right) {
      last.words = [...last.words, { ...l.words[0], str: `\t${l.words[0].str}` }, ...l.words.slice(1)]
      last.right = l.right
      last.size = Math.max(last.size, l.size)
    } else out.push({ ...l })
  }
  return out
}

/** The colour, and whether it is shown, of the word that starts nearest to a place. */
export function lookAt(spots: readonly Spot[]) {
  const rows = new Map<number, Spot[]>()
  for (const s of spots) {
    const k = Math.round(s.y / 4)
    rows.set(k, [...(rows.get(k) ?? []), s])
  }
  return (x: number, y: number, width: number): Spot | undefined => {
    let best: { s: Spot; d: number } | undefined
    for (const k of [-1, 0, 1])
      for (const s of rows.get(Math.round(y / 4) + k) ?? []) {
        const d = Math.abs(s.y - y) * 3 + (s.x < x - 1 ? x - s.x : s.x > x + width ? s.x - x - width + 50 : (s.x - x) * 0.05)
        if (!best || d < best.d) best = { s, d }
      }
    return best && best.d < 40 ? best.s : undefined
  }
}
