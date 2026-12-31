// Which parts of a page go into a Word file as pictures: its photos, and drawings such as charts and logos, which are
// hundreds of small strokes and curves that Word has no use for one by one. Plain data in and out.
import type { ReadPage } from './pageParts'
import { linesOf, textOf, type Word } from './pageModel'
import type { Box } from './pageWalk'

export interface Region extends Box {
  /** A drawing takes the words in it along; words over a photo stay words. */
  drawing: boolean
  /** The steps that draw its photos, to know how fine they are. */
  at: number[]
}

const near = (a: Box, b: Box, gap: number) => a.x - gap < b.x + b.w && b.x - gap < a.x + a.w && a.y - gap < b.y + b.h && b.y - gap < a.y + a.h
const both = (a: Box, b: Box): Box => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}
/** Boxes within `gap` of each other, joined until none are. */
export function joined(boxes: readonly Box[], gap: number): Box[] {
  let out: Box[] = []
  // Sorted, so that neighbours meet early; then over again until nothing changes.
  let rest = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)
  for (let rounds = 0; rounds < 12; rounds++) {
    out = []
    for (const b of rest) {
      const i = out.findIndex((o) => near(o, b, gap))
      if (i < 0) out.push({ ...b })
      else out[i] = both(out[i], b)
    }
    if (out.length === rest.length) break
    rest = out
  }
  return out
}
const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h)
const inside = (x: number, y: number, b: Box) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h
/** The part of a box that is on the page. */
const onPage = (b: Box, page: { width: number; height: number }): Box => {
  const [x, y] = [Math.max(0, b.x), Math.max(0, b.y)]
  return { x, y, w: Math.min(page.width, b.x + b.w) - x, h: Math.min(page.height, b.y + b.h) - y }
}

/**
 * `tables` are the places taken by tables, whose own lines and shading are no drawing. With `tiny`, the smallest drawings
 * count too, such as drawn bullets and the key of a chart: a slide has a place for them, and running text has not.
 */
export function regionsOf(page: ReadPage, tables: readonly Box[], tiny = false): Region[] {
  const { walked } = page
  const whole = page.width * page.height
  const inTable = (b: Box) => tables.some((t) => inside(b.x + b.w / 2, b.y + b.h / 2, t))
  const out: Region[] = []

  // Scanners cut a page into strips; pictures that touch are one.
  const photos = page.pictures.map((p) => ({ ...onPage(p, page), at: Number(p.key) })).filter((p) => p.w > 4 && p.h > 4)
  for (const b of joined(photos, 1)) out.push({ ...b, drawing: false, at: photos.filter((p) => near(p, b, 0)).map((p) => p.at) })

  const shapes = walked.shapes.map((s) => onPage(s, page)).filter((s) => s.w >= 0 && s.h >= 0 && s.w + s.h > 1 && area(s) < whole * 0.7 && !inTable(s))
  const formulas = formulasOf(page, tables)
  // The straight lines and filled boxes of a chart belong to it, when they are near its other strokes.
  const others = [...walked.rules.map((r) => ({ x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 })), ...walked.fills].map((b) => onPage(b, page)).filter((b) => area(b) < whole * 0.5 && !inTable(b))
  const lettersIn = (b: Box) => page.words.filter((w) => inside(w.x + w.width / 2, w.y - w.size * 0.3, b)).reduce((n, w) => n + w.str.trim().length, 0)
  const cores = joined(shapes, 5)
  // Bars and lines alone can be a chart as well: several near each other, of all sizes, with next to nothing written in them.
  const small = others.filter((b) => area(b) < whole * 0.1 && Math.max(b.w, b.h) < page.width * 0.8)
  for (const b of joined(small, 22)) {
    const parts = small.filter((s) => near(s, b, 0))
    const bars = parts.filter((s) => s.w > 3 && s.h > 3)
    if (b.w > 60 && b.h > 40 && bars.length >= 3 && new Set(bars.map((s) => Math.round(Math.max(s.w, s.h) / 3))).size > 1 && lettersIn(b) < bars.length * 12) cores.push(b)
  }
  const specks: Box[] = []
  const letters = page.words.reduce((n, w) => n + w.str.trim().length, 0)
  for (const core of joined([...cores, ...others.filter((o) => cores.some((c) => near(o, c, 5)))], 5)) {
    if (core.w < 16 || core.h < 12) {
      // A bullet, a tick, the dot of a list.
      if (tiny && specks.length < 60 && core.w > 1.5 && core.h > 1.5 && !lettersIn(core)) specks.push(core)
      continue
    }
    const held = lettersIn(core)
    // An ornament round the writing is not a drawing of it.
    if (held > letters * 0.5 && held > 40) continue
    const at = out.findIndex((r) => near(r, core, 0))
    if (at >= 0) out[at] = { ...both(out[at], core), drawing: true, at: out[at].at }
    // The labels along a chart's edges stand just outside its lines.
    else out.push({ ...core, drawing: true, at: [] })
  }
  // The figures along a chart's edges stand a little way off its lines: short, and not part of any running text.
  const labels = linesOf(page.words, 1.2)
    .map((l) => ({ x: l.x, y: l.y - l.size, w: l.right - l.x, h: l.size * 1.25, letters: textOf(l).length, size: l.size }))
    .filter((l, _, all) => l.letters < 20 && l.size < 14 && !tables.some((t) => near(l, t, 0)) && !all.some((o) => o.letters > 30 && Math.abs(o.y - l.y) < 2.2 * l.size && near(o, l, l.size)))
  const grown = out.map((r) => {
    if (!r.drawing) return r
    let b: Box = r
    // Twice: a chart's axis has a name beyond its figures.
    for (let k = 0; k < 2; k++) for (const l of labels) if (near(l, b, k ? 5 : 13) && l.x > b.x - 60 && l.x + l.w < b.x + b.w + 60) b = both(b, l)
    return { ...r, ...onPage({ x: b.x - 2.5, y: b.y - 2.5, w: b.w + 5, h: b.h + 5 }, page) }
  })
  const dots = specks.map((s): Region => ({ ...onPage({ x: s.x - 0.5, y: s.y - 0.5, w: s.w + 1, h: s.h + 1 }, page), drawing: true, at: [] })).filter((s) => !grown.some((r) => near(r, s, 0)))
  return [...grown, ...dots, ...formulas.map((f): Region => ({ ...onPage({ x: f.x - 1, y: f.y - 1, w: f.w + 2, h: f.h + 2 }, page), drawing: true, at: [] })).filter((f) => !grown.some((r) => near(r, f, 0)))]
}

/** Formulas set on lines of their own: signs built from several pieces, or one thing over another with a bar between. */
function formulasOf(page: ReadPage, tables: readonly Box[]): Box[] {
  const box = (w: Word): Box => ({ x: w.x, y: w.y - w.size, w: w.width, h: w.size * 1.25 })
  const bars = page.walked.rules.filter((r) => r.y1 === r.y2 && r.x2 - r.x1 < 160 && !tables.some((t) => near({ x: r.x1, y: r.y1, w: r.x2 - r.x1, h: 0 }, t, 0)))
  const over = bars.filter((r) => {
    const beside = (from: number, to: number) => page.words.some((w) => w.y > r.y1 + from && w.y < r.y1 + to && w.x + w.width > r.x1 - 1 && w.x < r.x2 + 1 && w.width < r.x2 - r.x1 + 4)
    return beside(-7, 0.5) && beside(4, 15)
  })
  const seeds = [...page.signs, ...over.map((r) => ({ x: r.x1, y: r.y1 - 10, w: r.x2 - r.x1, h: 20 }))]
  if (!seeds.length || seeds.length > 400) return []
  const out: Box[] = []
  for (const seed of joined(seeds, 14)) {
    let b = seed
    // Its other pieces: short, on much the same line, one after another.
    for (let k = 0; k < 6; k++) for (const w of page.words) if (w.str.trim().length < 12 && near(box(w), b, 9) && w.y > b.y - 4 && w.y - w.size < b.y + b.h + 4) b = both(b, box(w))
    // In the middle of a sentence it can't be lifted out; there its letters stay as letters.
    if (page.words.some((w) => w.str.trim().length >= 12 && Math.abs(w.y - (b.y + b.h / 2)) < b.h / 2 && near(box(w), b, 12))) continue
    // Its number, at the end of the line.
    const number = page.words.find((w) => /^\(\d+(\.\d+)*[a-z]?\)$/.test(w.str.trim()) && w.x > b.x + b.w && w.x < b.x + b.w + 300 && Math.abs(w.y - w.size * 0.3 - (b.y + b.h / 2)) < 8 && !page.words.some((v) => v !== w && v.x > b.x + b.w && v.x < w.x && Math.abs(v.y - w.y) < 8))
    out.push(number ? both(b, box(number)) : b)
  }
  return out
}

/** The words not taken along by a drawing. */
export const wordsLeft = (page: ReadPage, regions: readonly Region[]) => page.words.filter((w) => !regions.some((r) => r.drawing && inside(w.x + w.width / 2, w.y - w.size * 0.3, r)))
