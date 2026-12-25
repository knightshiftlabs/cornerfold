// Excel (.xlsx) to PDF, second half: laying the sheets out on pages and drawing them. What the file says about printing is
// followed. Where it says nothing, Excel would cut a wide sheet into strips of pages; here its columns are kept together on
// one page instead, turned sideways or made smaller (but never too small to read).
import { PDFDocument } from '@cantoo/pdf-lib'
import { throwIfTooMany } from './pageLimit'
import { BLACK, WHITE, hex, mixed, type Colour } from './officeColour'
import type { Package } from './package'
import { Pen, Pictures, boxPath, ellipsePath, type Box, type Seg } from './paint'
import { general, writeNumber, writeText, type Region, type Written } from './numberFormat'
import { kid } from './xml'
import { oldPictures, type OldPicture } from './vml'
import { drawingsOf, type Placed } from './sheetDrawings'
import { looksOf, type Extra, type Looks } from './sheetLook'
import { MAX_COL, colName, readBook, type Book, type Cell, type Edge, type Edges, type FontLook, type Look, type Range, type Row, type Sheet } from './sheetRead'
import { Type, breakLines, faceOf, type Line, type Span, type Style } from './textSet'

export interface OfficeNotes {
  /** Letters no font here can show; pictures and charts that couldn't be drawn. */
  replaced: number
  pictures: number
  /** Hidden sheets or slides, left out as Office leaves them out. */
  hidden: number
  /** Formulas whose results the file doesn't hold; conditional formats that need one worked out. */
  unsaved: number
  rules: number
}
export const NOTHING_TO_PRINT = 'There is nothing in this file to put on a page.'

/** Whether a cell with nothing in it shows. White paint, which many put on to hide the grid, doesn't. */
const marked = (l: Look) => (!!l.fill && !(Array.isArray(l.fill) && l.fill.slice(0, 3).every((v) => v > 0.995))) || Object.keys(l.edges).length > 0
/** Between a cell's edge and its text. */
const PAD = 2
/** The smallest a sheet is made to keep its columns together: 11-point text comes out at 5. */
const SMALLEST = 0.45
/** The smallest when they won't go on one page anyway. */
const EASY = 0.7
/** Excel leaves a little more between lines than a font asks for. */
const LEADING = 1.1

export async function layOutBook(file: Package, region: Region, name: string, today: Date): Promise<{ bytes: Uint8Array; notes: OfficeNotes }> {
  const book = readBook(file, region)
  const doc = await PDFDocument.create({ updateMetadata: false })
  const type = new Type(doc)
  const pictures = new Pictures(doc, type)
  const plans = book.sheets.map((s) => new Plan(s, book, type)).filter((p) => p.pages.length)
  const total = plans.reduce((n, p) => n + p.pages.length, 0)
  if (!total) throw new Error(NOTHING_TO_PRINT)
  let rules = 0
  let done = 0
  for (const plan of plans) {
    rules += plan.looks.missed
    let number = plan.sheet.setup.firstPage ?? done + 1
    for (const [i, p] of plan.pages.entries()) {
      throwIfTooMany(doc.getPageCount() + 1)
      const page = doc.addPage(plan.paper)
      const pen = new Pen(doc, page, type)
      await plan.draw(pen, p, pictures)
      await plan.edges(pen, pictures, { first: i === 0, number: number++, total, name, today })
      pen.finish()
      done++
    }
  }
  return { bytes: await doc.save(), notes: { replaced: type.notes.replaced, pictures: type.notes.pictures, hidden: book.hidden, unsaved: book.unsaved, rules } }
}

interface Part {
  rows: [number, number]
  cols: [number, number]
}
/** A cell with everything that decides how it looks worked out. */
interface Shown {
  look: Look
  font: FontLook
  colour: Colour
  fill?: Look['fill']
  edges: Edges
  extra?: Extra
  written?: Written
}

class Plan {
  readonly looks: Looks
  readonly pages: Part[] = []
  paper: [number, number]
  private scale = 1
  private range: Range[]
  /** Where each column and row starts, from the sheet's corner, in points: x[c] is the left of column c, x[c + 1] its right. */
  private x: Float64Array
  private y: Float64Array
  private colLooks: (number | undefined)[] = []
  private merged = new Map<number, Range>()
  /** Those too large to list cell by cell. */
  private vast: Range[] = []
  private merges: Range[] = []
  private drawings: Placed[]
  private shown = new Map<number, Shown>()

  constructor(
    readonly sheet: Sheet,
    readonly book: Book,
    readonly type: Type,
  ) {
    this.looks = looksOf(sheet, book)
    this.drawings = drawingsOf(sheet, book)
    for (const d of this.drawings) this.pin(d)
    const { setup } = sheet
    const last = this.extent()
    const reach = setup.areas ? [Math.max(last[0], ...setup.areas.map((a) => Math.min(a.r2, last[0]))), Math.max(last[1], ...setup.areas.map((a) => Math.min(a.c2, Math.max(last[1], a.c1 < MAX_COL && a.c2 < MAX_COL ? a.c2 : last[1]))))] : last
    this.x = this.columns(reach[1])
    // Text that runs on past the last column keeps its room.
    this.y = this.heights(reach[0])
    this.range = (setup.areas ?? [{ r1: 1, c1: 1, r2: last[0], c2: last[1] }]).map((a) => ({ r1: a.r1, c1: a.c1, r2: Math.min(a.r2, setup.areas && a.r2 < 1_048_576 ? Math.max(last[0], Math.min(a.r2, reach[0])) : last[0]), c2: Math.min(a.c2, setup.areas && a.c2 < MAX_COL ? reach[1] : last[1]) })).filter((a) => a.r2 >= a.r1 && a.c2 >= a.c1)
    this.paper = setup.paper
    this.arrange()
  }

  /** Finds the cells that something with a size, or a place, of its own reaches from and to. */
  private pin(d: Placed) {
    if (!d.size) return
    const walk = (from: number, by: number, size: (i: number) => number, most: number): [number, number] => {
      let [i, left] = [from, by]
      while (left > size(i) && i < most) left -= size(i++)
      return [i, left]
    }
    const col = (i: number) => {
      const c = this.sheet.cols.find((x) => i >= x.from && i <= x.to)
      return c?.hidden ? 0 : (c?.width ?? this.sheet.defaultWidth)
    }
    const row = (i: number) => {
      const r = this.sheet.rows.get(i)
      return r?.hidden ? 0 : (r?.height ?? this.sheet.defaultHeight)
    }
    if (d.at) {
      const [[c, x], [r, y]] = [walk(1, d.at[0], col, 2000), walk(1, d.at[1], row, 20_000)]
      ;[d.from, d.fromBy] = [[r, c], [x, y]]
    }
    const [[c, x], [r, y]] = [walk(d.from[1], d.fromBy[0] + d.size[0], col, 2000), walk(d.from[0], d.fromBy[1] + d.size[1], row, 20_000)]
    ;[d.to, d.toBy] = [[r, c], [x, y]]
  }

  /** The last row and column worth printing: with something in them, or drawn on, or framed or coloured just past that. */
  private extent(): [number, number] {
    const { sheet, book } = this
    let [rows, cols] = sheet.last
    for (const d of this.drawings) (rows = Math.max(rows, d.to[0])), (cols = Math.max(cols, d.to[1]))
    const drawn = (i: number | undefined) => {
      const l = i === undefined ? undefined : book.looks[i]
      return !!l && marked(l)
    }
    if (rows) {
      for (const r of sheet.rows.values()) if (r.r <= rows) for (const c of r.cells) if (c.c > cols && c.c <= cols + 60 && drawn(c.look)) cols = c.c
      // Empty boxes to be filled in by hand go on below the last words.
      for (let r = rows + 1; r <= rows + 200; r++) {
        if (!sheet.rows.get(r)?.cells.some((c) => c.c <= cols && Object.keys(book.looks[c.look]?.edges ?? {}).length)) break
        rows = r
      }
      // A coloured band below them, too, unless it goes on and on, as the colour of a whole column does.
      let end = rows
      while (end < rows + 61 && sheet.rows.get(end + 1)?.cells.some((c) => c.c <= cols && drawn(c.look))) end++
      if (end <= rows + 60) rows = end
    }
    for (const m of sheet.merges) if (m.r1 <= rows && m.c1 <= cols) (rows = Math.max(rows, Math.min(m.r2, rows + 200))), (cols = Math.max(cols, Math.min(m.c2, cols + 200)))
    for (const m of sheet.merges) {
      if (m.r1 > rows || m.c1 > cols) continue
      const inside = { r1: m.r1, c1: m.c1, r2: Math.min(m.r2, rows), c2: Math.min(m.c2, cols) }
      this.merges.push(inside)
      const cells = (inside.r2 - inside.r1 + 1) * (inside.c2 - inside.c1 + 1)
      if (this.merged.size + cells > 2_000_000) this.vast.length < 100 && this.vast.push(inside)
      else for (let r = inside.r1; r <= inside.r2; r++) for (let c = inside.c1; c <= inside.c2; c++) this.merged.set(key(r, c), inside)
    }
    return [rows, cols]
  }

  /** The merged cell that a cell is part of. */
  private mergeAt(r: number, c: number): Range | undefined {
    return this.merged.get(key(r, c)) ?? (this.vast.length ? this.vast.find((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) : undefined)
  }
  private columns(last: number) {
    const x = new Float64Array(last + 2)
    const width = new Float64Array(last + 1).fill(this.sheet.defaultWidth)
    for (const c of this.sheet.cols)
      for (let i = c.from; i <= Math.min(c.to, last); i++) {
        if (c.hidden) width[i] = 0
        else if (c.width !== undefined) width[i] = c.width
        this.colLooks[i] = c.look
      }
    for (let i = 1; i <= last; i++) x[i + 1] = x[i] + width[i]
    return x
  }
  private heights(last: number) {
    const y = new Float64Array(last + 2)
    for (let r = 1; r <= last; r++) {
      const row = this.sheet.rows.get(r)
      y[r + 1] = y[r] + (row ? (row.hidden ? 0 : (row.height ?? this.natural(row))) : this.sheet.defaultHeight)
    }
    return y
  }
  /** How tall a row is when the file leaves it to its contents. */
  private natural(row: Row) {
    let tallest = this.sheet.defaultHeight
    for (const c of row.cells) {
      if (c.value === null) continue
      const s = this.show(row.r, c)
      const one = lineHeight(s.font) * LEADING
      if (this.mergeAt(row.r, c.c)) continue
      const text = String(c.value)
      if (one <= tallest && !s.look.wrap && !text.includes('\n') && !s.look.turn) continue
      if (typeof s.look.turn === 'number' && s.look.turn) {
        const long = this.type.width(this.textOf(s), this.style(s.font, s.colour))
        tallest = Math.max(tallest, Math.min(409, long * Math.abs(Math.sin((s.look.turn * Math.PI) / 180)) + one))
      } else if (s.look.wrap) tallest = Math.max(tallest, Math.min(409, this.linesOf(c, s, this.x[c.c + 1] - this.x[c.c] - 2 * PAD).length * one + 1))
      else tallest = Math.max(tallest, one + 1)
    }
    return tallest
  }

  // ---- Pages ----

  private arrange() {
    const { setup } = this.sheet
    if (!this.range.length) return
    const wide = Math.max(...this.range.map((a) => this.x[a.c2 + 1] - this.x[a.c1]))
    const [short, long] = [Math.min(...setup.paper), Math.max(...setup.paper)]
    const { left, right } = setup.margins
    let landscape = setup.landscape
    const room = (sideways: boolean) => (sideways ? long : short) - left - right
    if (landscape === undefined) landscape = setup.scale === undefined && !setup.fit && !setup.colBreaks.length && room(false) / wide < 0.8
    this.paper = landscape ? [long, short] : [short, long]
    if (setup.scale !== undefined) this.scale = setup.scale
    else if (setup.fit) {
      const [across, down] = setup.fit
      const tall = this.range.reduce((n, a) => n + this.y[a.r2 + 1] - this.y[a.r1], 0)
      this.scale = Math.min(1, across ? (across * this.width) / wide : 1, down ? (down * this.height) / tall : 1)
      this.tighten(across, down * this.range.length)
    } else if (!setup.colBreaks.length) {
      // Too wide for one page even at the smallest: over as many as it takes to be easy to read.
      const across = this.width / wide >= SMALLEST ? 1 : Math.ceil((EASY * wide) / this.width)
      this.scale = Math.min(1, (across * this.width) / wide)
      if (across > 1) this.tighten(across, 0)
    }
    this.scale = Math.min(4, Math.max(0.1, this.scale))
    for (const area of this.range) {
      const { cols, rows } = this.cut(area)
      const add = (r: [number, number], c: [number, number]) => {
        throwIfTooMany(this.pages.length + 1)
        this.pages.push({ rows: r, cols: c })
      }
      // An area someone chose is printed whole; otherwise only what has something on it.
      if (!setup.areas) for (const [i, j] of this.inked(rows, cols)) add(rows[i], cols[j])
      else if (setup.overThenDown) for (const r of rows) for (const c of cols) add(r, c)
      else for (const c of cols) for (const r of rows) add(r, c)
    }
  }
  /** Rows and columns aren't cut in two, so it may take a little less than was worked out to fit so many pages (0: any). */
  private tighten(across: number, down: number) {
    for (let i = 0; i < 40; i++) {
      const { cols, rows } = this.cut(this.range[0])
      if ((!across || cols.length <= across) && (!down || rows.length <= down)) break
      this.scale *= 0.97
    }
  }
  /** The room on a page between its margins. */
  private get width() {
    const { left, right } = this.sheet.setup.margins
    return Math.max(36, this.paper[0] - left - right)
  }
  private get height() {
    const { top, bottom } = this.sheet.setup.margins
    return Math.max(36, this.paper[1] - top - bottom)
  }
  private cut(a: Range) {
    const { setup } = this.sheet
    // Told to fit so many pages across or down, Excel takes no notice of the breaks set by hand that way.
    const [colBreaks, rowBreaks] = [setup.fit?.[0] ? [] : setup.colBreaks, setup.fit?.[1] ? [] : setup.rowBreaks]
    const head = setup.headings ? [28, 13] : [0, 0]
    const split = (at: Float64Array, from: number, to: number, room: number, breaks: number[], whole: [number, number][], repeat?: [number, number]) => {
      const out: [number, number][] = []
      const again = repeat ? at[Math.min(repeat[1], to) + 1] - at[Math.min(repeat[0], to)] : 0
      let start = from
      for (let i = from; i <= to; i++) {
        const spent = repeat && start > repeat[1] ? again : 0
        if (i > start && at[i + 1] - at[start] > room - spent + 0.05) {
          // A chart or picture goes whole on to the next page, unless that would leave this one mostly empty.
          let end = i
          for (let again = true; again; ) {
            again = false
            for (const [a, b] of whole) if (a < end && b >= end && at[a] - at[start] > (room - spent) / 2 && at[b + 1] - at[a] <= room - spent) (end = a), (again = true)
          }
          out.push([start, end - 1])
          i = start = end
        }
        if (breaks.includes(i) && i < to) (out.push([start, i]), (start = i + 1))
      }
      if (start <= to) out.push([start, to])
      return out
    }
    return {
      cols: split(this.x, a.c1, a.c2, this.width / this.scale - head[0], colBreaks, this.drawings.map((d) => [d.from[1], Math.min(a.c2, d.to[1])]), setup.repeatCols),
      rows: split(this.y, a.r1, a.r2, this.height / this.scale - head[1], rowBreaks, this.drawings.map((d) => [d.from[0], Math.min(a.r2, d.to[0])]), setup.repeatRows),
    }
  }
  /** Which of the pages that rows and columns were cut into have anything on them, in the order they come. */
  private inked(rows: [number, number][], cols: [number, number][]): [number, number][] {
    const over = this.sheet.setup.overThenDown
    const found = new Set<number>()
    const mark = (i: number, j: number) => {
      found.add(over ? i * cols.length + j : j * rows.length + i)
      throwIfTooMany(found.size)
    }
    const area = { r1: rows[0][0], c1: cols[0][0], r2: rows.at(-1)![1], c2: cols.at(-1)![1] }
    /** The page a row or column is on. */
    const at = (parts: [number, number][], n: number) => {
      let [low, high] = [0, parts.length - 1]
      while (low < high) {
        const mid = (low + high) >> 1
        if (parts[mid][1] < n) low = mid + 1
        else high = mid
      }
      return low
    }
    const markAll = (r1: number, c1: number, r2: number, c2: number) => {
      if (r1 > area.r2 || c1 > area.c2 || r2 < area.r1 || c2 < area.c1) return
      const [i2, j2] = [at(rows, r2), at(cols, c2)]
      for (let i = at(rows, r1); i <= i2; i++) for (let j = at(cols, c1); j <= j2; j++) mark(i, j)
    }
    for (const row of this.sheet.rows.values()) {
      if (row.r < area.r1 || row.r > area.r2 || this.y[row.r + 1] <= this.y[row.r]) continue
      const i = at(rows, row.r)
      for (const c of row.cells) {
        if (c.c < area.c1 || c.c > area.c2 || this.x[c.c + 1] <= this.x[c.c] || !this.shows(c)) continue
        let j = at(cols, c.c)
        mark(i, j)
        // Words may run on to the next page.
        if (typeof c.value === 'string') while (++j < cols.length && this.runsTo(row.r, c, cols[j][0])) mark(i, j)
      }
    }
    for (const m of this.merges) if (this.sheet.rows.get(m.r1)?.cells.some((c) => c.c === m.c1 && this.shows(c))) markAll(m.r1, m.c1, m.r2, m.c2)
    for (const d of this.drawings) markAll(d.from[0], d.from[1], d.to[0], d.to[1])
    return [...found].sort((a, b) => a - b).map((k) => (over ? [Math.floor(k / cols.length), k % cols.length] : [k % rows.length, Math.floor(k / rows.length)]))
  }
  private shows(c: Cell) {
    const look = this.book.looks[c.look]
    return c.value !== null || (!!look && marked(look))
  }
  /** Whether a cell's words are long enough to come as far as a column. */
  private runsTo(r: number, c: Cell, col: number) {
    const s = this.show(r, c)
    const [text, gap] = [this.textOf(s), this.x[col] - this.x[c.c]]
    return text.length * s.font.size * 1.5 > gap && this.type.width(text.slice(0, 2000), this.style(s.font, s.colour)) > gap
  }

  // ---- A cell's look ----

  /** Everything about a cell, from its own style, the table it is in, and the rules that apply to it. */
  private show(r: number, cell: Pick<Cell, 'c' | 'look' | 'value' | 'error'>): Shown {
    const id = key(r, cell.c)
    const known = this.shown.get(id)
    if (known) return known
    const look = this.book.looks[cell.look] ?? this.book.looks[0]
    const plain = this.book.looks[0].font
    const table = this.looks.table(r, cell.c)
    const rule = this.looks.rule(r, cell.c)
    // A table's style gives way to what the cell has been given itself, and a rule to nothing.
    const own = (Object.keys(look.font) as (keyof FontLook)[]).filter((k) => String(look.font[k]) !== String(plain[k]))
    const font: FontLook = { ...look.font, ...table?.font, ...Object.fromEntries(own.map((k) => [k, look.font[k]])), ...rule?.font }
    const format = rule?.format ?? look.format
    let written: Written | undefined
    const v = cell.value
    if (typeof v === 'number') written = writeNumber(v, format, this.book.region, this.book.from1904)
    else if (typeof v === 'boolean') written = { text: v ? 'TRUE' : 'FALSE' }
    else if (typeof v === 'string') written = cell.error ? { text: v } : writeText(v, format)
    if (rule?.alone || (v === 0 && !this.sheet.zeros)) written = undefined
    const s: Shown = { look, font, colour: (written?.colour ? NAMED(written.colour) : undefined) ?? font.colour ?? BLACK, fill: rule?.fill ?? look.fill ?? table?.fill, edges: { ...table?.edges, ...look.edges, ...rule?.edges }, extra: rule?.bar || rule?.icon ? rule : undefined, written }
    if (this.shown.size > 200_000) this.shown.clear()
    this.shown.set(id, s)
    return s
  }
  private style(f: FontLook, colour: Colour, size = f.size): Style {
    return { font: f.font, size, bold: f.bold, italic: f.italic, underline: f.underline, strike: f.strike, shift: f.shift, colour }
  }
  private textOf(s: Shown) {
    return s.written?.text ?? ''
  }
  private spans(cell: Cell, s: Shown, shrink = 1): Span[] {
    if (cell.rich && s.written) return cell.rich.map((p) => ({ text: p.text, style: this.style({ ...s.font, ...p.font }, p.font?.colour ?? s.colour, (p.font?.size ?? s.font.size) * shrink) }))
    return [{ text: this.textOf(s), style: this.style(s.font, s.colour, s.font.size * shrink) }]
  }
  private linesOf(cell: Cell, s: Shown, width: number, shrink = 1, seen = 20_000): Line[] {
    const wrap = s.look.wrap || s.look.across === 'justify'
    let spans = this.spans(cell, s, shrink)
    // A row is at most 409 points tall and a page so wide: what could never be seen of a very long text isn't set.
    let room = Math.ceil((wrap ? (Math.max(1, width) + s.font.size) * 420 : seen * s.font.size) / (s.font.size * s.font.size * 0.15)) + 200
    if (spans.reduce((n, x) => n + x.text.length, 0) > room) spans = spans.flatMap((x) => ((x = { ...x, text: x.text.slice(0, Math.max(0, room)) }), (room -= x.text.length), x.text ? [x] : []))
    return breakLines(this.type, spans, Math.max(1, width), wrap)
  }

  // ---- Drawing ----

  async draw(pen: Pen, p: Part, pictures: Pictures) {
    const { setup } = this.sheet
    const k = this.scale
    const { left, top } = setup.margins
    const titles = setup.repeatRows && p.rows[0] > setup.repeatRows[1] ? setup.repeatRows : undefined
    const sides = setup.repeatCols && p.cols[0] > setup.repeatCols[1] ? setup.repeatCols : undefined
    const [hw, hh] = setup.headings ? [28, 13] : [0, 0]
    const span = (at: Float64Array, r: [number, number] | undefined) => (r ? at[Math.min(r[1], at.length - 2) + 1] - at[Math.min(r[0], at.length - 1)] : 0)
    const [tw, th] = [span(this.x, sides), span(this.y, titles)]
    const [w, h] = [hw + tw + span(this.x, p.cols), hh + th + span(this.y, p.rows)]
    const ox = left + (setup.centreAcross ? Math.max(0, (this.width - w * k) / 2) : 0)
    const oy = top + (setup.centreDown ? Math.max(0, (this.height - h * k) / 2) : 0)
    // Each part that is repeated is drawn as a small page of its own beside the rest.
    for (const [rows, dy] of [[titles, hh], [p.rows, hh + th]] as const)
      for (const [cols, dx] of [[sides, hw], [p.cols, hw + tw]] as const) {
        if (!rows || !cols) continue
        const box: Box = { x: this.x[cols[0]], y: this.y[rows[0]], w: span(this.x, cols), h: span(this.y, rows) }
        // A sheet that reads from the right has its first column there.
        const flip = this.sheet.rightToLeft
        await pen.withinAsync(async () => {
          pen.matrix(k, 0, 0, k, ox + dx * k, oy + dy * k)
          pen.linkOffset = flip ? null : [ox + (dx - box.x) * k, oy + (dy - box.y) * k, k]
          pen.move(-box.x, -box.y)
          await this.region(pen, rows, cols, box, pictures)
        })
      }
    if (setup.headings)
      await pen.withinAsync(async () => {
        pen.matrix(k, 0, 0, k, ox, oy)
        await this.headings(pen, p, hw, hh, tw, th)
      })
  }

  /** The sideways place of a column's left edge: mirrored in a sheet that reads from the right. */
  private at(x1: number, x2: number, box: Box): [number, number] {
    return this.sheet.rightToLeft ? [box.x + box.x + box.w - x2, box.x + box.x + box.w - x1] : [x1, x2]
  }

  private async region(pen: Pen, [r1, r2]: readonly [number, number], [c1, c2]: readonly [number, number], box: Box, pictures: Pictures) {
    const { x, y, sheet } = this
    const lines = new Lines()
    const texts: { cell: Cell; r: number; s: Shown; at: Box; room: [number, number] }[] = []
    const done = new Set<Range>()
    const frames: { b: Box; s: Shown }[] = []
    for (let r = r1; r <= r2; r++) {
      const height = y[r + 1] - y[r]
      if (height <= 0) continue
      const row = sheet.rows.get(r)
      const cells = row?.cells ?? []
      let run: { from: number; to: number; colour: Colour } | null = null
      const fillRun = () => {
        if (run) {
          const [a, b] = this.at(run.from, run.to, box)
          // A hair over, so neighbours of the same colour leave no line between them.
          pen.rect({ x: a, y: y[r], w: b - a, h: height }, run.colour)
        }
        run = null
      }
      let i = cells.findIndex((c) => c.c >= c1)
      if (i < 0) i = cells.length
      for (let c = c1; c <= c2; c++) {
        while (i < cells.length && cells[i].c < c) i++
        const cell = cells[i]?.c === c ? cells[i] : undefined
        if (x[c + 1] <= x[c]) continue
        const merge = this.mergeAt(r, c)
        const base = cell ?? (row?.look !== undefined ? { c, look: row.look, value: null } : this.colLooks[c] !== undefined ? { c, look: this.colLooks[c]!, value: null } : null)
        const s = base ? this.show(r, base) : this.looks.table(r, c) || this.looks.rule(r, c) ? this.show(r, { c, look: 0, value: null }) : null
        if (merge) {
          fillRun()
          if (s) this.outline(lines, s.edges, r, c, box, merge)
          if (!done.has(merge)) {
            done.add(merge)
            const first = sheet.rows.get(merge.r1)?.cells.find((k) => k.c === merge.c1)
            const main = this.show(merge.r1, first ?? { c: merge.c1, look: 0, value: null })
            const [a, b] = this.at(x[merge.c1], x[merge.c2 + 1], box)
            const whole = { x: a, y: y[merge.r1], w: b - a, h: y[merge.r2 + 1] - y[merge.r1] }
            if (main.fill) pen.fill(boxPath(clipTo(whole, box)), main.fill, whole)
            if (first && first.value !== null) texts.push({ cell: first, r: merge.r1, s: main, at: whole, room: [a, b] })
          }
          continue
        }
        if (!s) {
          fillRun()
          continue
        }
        const [a, b] = this.at(x[c], x[c + 1], box)
        if (s.fill && Array.isArray(s.fill)) {
          const f: Colour = s.fill
          const now: { from: number; to: number; colour: Colour } | null = run
          if (now && (now as { colour: Colour }).colour.join() === f.join()) (now as { to: number }).to = x[c + 1]
          else fillRun(), (run = { from: x[c], to: x[c + 1], colour: f })
        } else {
          fillRun()
          if (s.fill) pen.fill(boxPath({ x: a, y: y[r], w: b - a, h: height }), s.fill, { x: a, y: y[r], w: b - a, h: height })
        }
        if (s.extra) frames.push({ b: { x: a, y: y[r], w: b - a, h: height }, s })
        this.outline(lines, s.edges, r, c, box)
        if (cell && cell.value !== null && s.written?.text) texts.push({ cell, r, s, at: { x: a, y: y[r], w: b - a, h: height }, room: this.spill(r, c, cells, i, s, box) })
      }
      fillRun()
      // Words that begin on the page before this one, or after it, may reach into it.
      for (const [from, step] of [[c1 - 1, -1], [c2 + 1, 1]] as const) {
        const cell = step < 0 ? cells.findLast((c) => c.c <= from && c.value !== null) : cells.find((c) => c.c >= from && c.value !== null)
        if (!cell || typeof cell.value !== 'string' || this.mergeAt(r, cell.c) || cell.c >= x.length - 1) continue
        const s = this.show(r, cell)
        const room = this.spill(r, cell.c, cells, cells.indexOf(cell), s, box)
        const reach = this.type.width(this.textOf(s).slice(0, 4000), this.style(s.font, s.colour))
        const [a, b] = this.at(x[cell.c], x[cell.c + 1], box)
        if (s.written?.text && reach > b - a && room[1] > box.x && room[0] < box.x + box.w && (step < 0 ? a + reach > box.x : b - reach < box.x + box.w)) texts.push({ cell, r, s, at: { x: a, y: y[r], w: b - a, h: height }, room: [Math.max(room[0], box.x), Math.min(room[1], box.x + box.w)] })
      }
    }
    if (sheet.setup.gridLines) {
      const grid: Edge = { width: 0.3, colour: [0.75, 0.75, 0.75, 1] }
      for (let c = c1; c <= c2 + 1; c++) {
        const [a] = this.at(x[c], x[c], box)
        lines.down(a, box.y, box.y + box.h, grid, true)
      }
      for (let r = r1; r <= r2 + 1; r++) lines.across(y[r], box.x, box.x + box.w, grid, true)
    }
    for (const f of frames) this.extras(pen, f.b, f.s)
    lines.draw(pen)
    for (const t of texts) await this.words(pen, t.cell, t.s, t.at, t.room, box)
    for (const l of sheet.links) {
      const { r1: a, r2: b, c1: from, c2: to } = l.range
      if (b < r1 || a > r2 || to < c1 || from > c2) continue
      const [m, n] = [Math.max(from, c1), Math.min(to, c2)]
      pen.link(l.url, { x: x[m], y: y[Math.max(a, r1)], w: x[n + 1] - x[m], h: y[Math.min(b, r2) + 1] - y[Math.max(a, r1)] })
    }
    for (const d of this.drawings) {
      if (d.to[0] < r1 || d.from[0] > r2 || d.to[1] < c1 || d.from[1] > c2) continue
      await pen.withinAsync(async () => {
        pen.clip(boxPath(box))
        await d.draw(pen, this.place(d, box), pictures)
      })
    }
  }

  /** Where something drawn on the sheet is, from the cells it is pinned to. */
  private place(d: Placed, box: Box): Box {
    const spot = ([r, c]: [number, number], [dx, dy]: [number, number]): [number, number] => {
      const [cx, cy] = [Math.min(c, this.x.length - 2), Math.min(r, this.y.length - 2)]
      return [this.x[cx] + Math.min(dx, Math.max(0, this.x[cx + 1] - this.x[cx])), this.y[cy] + Math.min(dy, Math.max(0, this.y[cy + 1] - this.y[cy]))]
    }
    const [x1, y1] = d.at ?? spot(d.from, d.fromBy)
    const [x2, y2] = d.size ? [x1 + d.size[0], y1 + d.size[1]] : spot(d.to, d.toBy)
    const [a, b] = this.at(x1, x2, box)
    return { x: a, y: y1, w: Math.max(0, b - a), h: Math.max(0, y2 - y1) }
  }

  /** How far a text may run over the empty cells beside its own. */
  private spill(r: number, c: number, cells: Cell[], i: number, s: Shown, box: Box): [number, number] {
    const [a, b] = [this.x[c], this.x[c + 1]]
    if (typeof cells[i].value !== 'string' || s.look.wrap || s.look.turn || s.look.shrink || s.look.across === 'fill') return this.at(a, b, box)
    const how = s.look.across
    const free = (k: number) => !this.mergeAt(r, k)
    let [from, to] = [c, c]
    if (how === 'general' || how === 'left' || how === 'center' || how === 'centerContinuous') {
      const next = cells.slice(i + 1).find((x) => x.value !== null)?.c ?? this.x.length - 1
      while (to + 1 < next && to + 2 < this.x.length && free(to + 1)) to++
      // Past the last column there is only paper.
      if (to + 2 >= this.x.length && next >= this.x.length - 1) return this.at(from === c && (how === 'center' || how === 'centerContinuous') ? this.x[from] - 2000 : a, this.x[to + 1] + 2000, box)
    }
    if (how === 'right' || how === 'center' || how === 'centerContinuous') {
      const before = cells.slice(0, i).findLast((x) => x.value !== null)?.c ?? 0
      while (from - 1 > before && free(from - 1)) from--
    }
    return this.at(this.x[from], this.x[to + 1], box)
  }

  /** A cell's own lines, or inside a merged cell only those on its outside. */
  private outline(lines: Lines, e: Edges, r: number, c: number, box: Box, merge?: Range) {
    const { x, y } = this
    const [a, b] = this.at(x[c], x[c + 1], box)
    const [left, right] = this.sheet.rightToLeft ? [e.right, e.left] : [e.left, e.right]
    const [onLeft, onRight] = this.sheet.rightToLeft ? [merge?.c2 === c, merge?.c1 === c] : [merge?.c1 === c, merge?.c2 === c]
    if (e.top && (!merge || merge.r1 === r)) lines.across(y[r], a, b, e.top)
    if (e.bottom && (!merge || merge.r2 === r)) lines.across(y[r + 1], a, b, e.bottom)
    if (left && (!merge || onLeft)) lines.down(a, y[r], y[r + 1], left)
    if (right && (!merge || onRight)) lines.down(b, y[r], y[r + 1], right)
    if (!merge || (merge.r1 === r && merge.c1 === c)) {
      const [x2, y2] = merge ? [this.at(x[merge.c1], x[merge.c2 + 1], box)[1], y[merge.r2 + 1]] : [b, y[r + 1]]
      if (e.up) lines.slant([['M', a, y2], ['L', x2, y[r]]], e.up)
      if (e.down) lines.slant([['M', a, y[r]], ['L', x2, y2]], e.down)
    }
  }

  private extras(pen: Pen, b: Box, s: Shown) {
    const { bar, icon } = s.extra!
    if (bar && bar.to > bar.from) {
      const inner = { x: b.x + 1.5, y: b.y + 1.5, w: b.w - 3, h: b.h - 3 }
      const box = { ...inner, x: inner.x + bar.from * inner.w, w: (bar.to - bar.from) * inner.w }
      pen.fill(boxPath(box), { gradient: { angle: 0, stops: [{ at: 0, colour: bar.colour }, { at: 1, colour: mixed(bar.colour, WHITE, 0.7) }] } }, box)
    }
    if (icon) drawIcon(pen, icon, { x: b.x + 2, y: b.y + (b.h - 9) / 2, w: 9, h: 9 })
  }

  private async words(pen: Pen, cell: Cell, s: Shown, b: Box, room: [number, number], page: Box) {
    const { look } = s
    const number = typeof cell.value === 'number'
    let how = look.across
    const text = this.textOf(s)
    if (how === 'general') how = number ? 'right' : typeof cell.value === 'boolean' || cell.error ? 'center' : /^[^\p{L}]*[\u0590-\u08ff]/u.test(text) || this.sheet.rightToLeft ? 'right' : 'left'
    if (how === 'justify' || how === 'fill' || how === 'distributed') how = 'left'
    const indent = look.indent * this.book.digit * 0.75 * 1.3 + (s.extra?.icon ? 11 : 0)
    if (look.turn) return this.turned(pen, cell, s, b, how, page)
    const inner = b.w - 2 * PAD - (how === 'center' ? 0 : indent)
    let shrink = 1
    let written = s
    if (!look.wrap) {
      // Far longer than any cell is wide: how much longer doesn't matter.
      const long = this.type.width(text.slice(0, 2000), this.style(s.font, s.colour))
      if (number && long > inner) {
        // A number is never cut: first it loses decimals no one asked for, then it is squeezed in. Excel would show ####.
        if (s.written?.general) {
          let t = text
          for (let most = 10; most >= 5 && this.type.width(t, this.style(s.font, s.colour)) > inner; most--) t = general(cell.value as number, most, this.book.region)
          written = { ...s, written: { ...s.written, text: t } }
        }
        const now = this.type.width(this.textOf(written), this.style(s.font, s.colour))
        if (now > inner) shrink = Math.max(0.3, inner / now)
      } else if (look.shrink && long > inner) shrink = Math.max(0.2, inner / long)
    }
    const lines = this.linesOf(cell, written, inner, shrink, how === 'left' ? room[1] - b.x : undefined)
    const heights = lines.map((l) => (l.above + l.below) * LEADING)
    const tall = heights.reduce((a, h) => a + h, 0)
    let top = look.down === 'top' || look.down === 'justify' || look.down === 'distributed' ? b.y + 0.5 : look.down === 'center' ? b.y + (b.h - tall) / 2 : b.y + b.h - tall - 0.5
    // More lines than fit are cut off at the bottom, as on the screen.
    if (tall > b.h && lines.length > 1) top = look.down === 'bottom' ? b.y + b.h - tall : b.y
    const widest = Math.max(...lines.map((l) => l.width))
    const over = widest > b.w || tall > b.h + 1.5 || room[0] > b.x || room[1] < b.x + b.w
    const fill = s.written?.fill
    const paint = async () => {
      for (const [i, l] of lines.entries()) {
        const base = top + (heights[i] - (l.above + l.below)) / 2 + l.above
        const x = how === 'left' ? b.x + PAD + indent : how === 'center' || how === 'centerContinuous' ? b.x + (b.w - l.width) / 2 : b.x + b.w - PAD - indent - l.width
        if (top + heights[i] > page.y - 1 && top < page.y + page.h + 1) {
          if (fill && lines.length === 1 && number && fill.with === ' ' && shrink === 1) {
            // "$        12.00": what stands before the filling goes to the left of the cell.
            const t = this.textOf(written)
            const st = this.style(s.font, s.colour)
            await pen.text(t.slice(0, fill.at), st, b.x + PAD, base)
            const rest = t.slice(fill.at)
            await pen.text(rest, st, b.x + b.w - PAD - this.type.width(rest, st), base)
          } else await pen.line(l, x, base, look.across === 'justify' && i < lines.length - 1 ? gapFor(l, inner) : 0)
        }
        top += heights[i]
      }
    }
    if (!over) return paint()
    await pen.withinAsync(async () => {
      pen.clip(boxPath(clipTo({ x: room[0], y: b.y, w: room[1] - room[0], h: b.h }, { x: page.x - (room[0] < page.x ? 0 : 2000), y: page.y, w: page.w + 4000, h: page.h })))
      await paint()
    })
  }

  /** Text that runs up or down its cell, slants, or has its letters one above another. */
  private async turned(pen: Pen, cell: Cell, s: Shown, b: Box, how: string, page: Box) {
    const { turn } = s.look
    await pen.withinAsync(async () => {
      pen.clip(boxPath(clipTo({ x: b.x - (turn === 'stack' || Math.abs(turn as number) === 90 ? 0 : b.h), y: b.y, w: b.w + 2 * b.h, h: b.h }, page)))
      const kept = pen.linkOffset
      pen.linkOffset = null
      if (turn === 'stack') {
        const style = this.style(s.font, s.colour)
        const pitch = lineHeight(s.font)
        const letters = [...this.textOf(s)]
        const tall = letters.length * pitch
        let y = s.look.down === 'top' ? b.y : s.look.down === 'center' ? b.y + (b.h - tall) / 2 : b.y + b.h - tall
        for (const ch of letters) {
          await pen.text(ch, style, b.x + (b.w - this.type.width(ch, style)) / 2, y + faceOf(s.font.font).above * s.font.size)
          y += pitch
        }
      } else {
        const t = ((turn as number) * Math.PI) / 180
        const upright = Math.abs(turn as number) === 90
        const lines = this.linesOf(cell, s, upright ? b.h - 2 * PAD : 1e5)
        const pitch = lines.map((l) => (l.above + l.below) * (upright ? LEADING : 1))
        const across = pitch.reduce((a, h) => a + h, 0)
        const long = Math.max(...lines.map((l) => l.width))
        // The middle of the block of text, turned about itself.
        const [w, h] = [long * Math.abs(Math.cos(t)) + across * Math.abs(Math.sin(t)), long * Math.abs(Math.sin(t)) + across * Math.abs(Math.cos(t))]
        const cx = how === 'left' ? b.x + PAD + w / 2 : how === 'right' ? b.x + b.w - PAD - w / 2 : b.x + b.w / 2
        const cy = s.look.down === 'top' ? b.y + PAD + h / 2 : s.look.down === 'center' ? b.y + b.h / 2 : b.y + b.h - PAD - h / 2
        pen.turn(-(turn as number), upright && s.look.across === 'general' ? b.x + (s.look.across === 'general' ? w / 2 + PAD : b.w / 2) : cx, cy)
        const mid = upright && s.look.across === 'general' ? b.x + w / 2 + PAD : cx
        let y = cy - across / 2
        for (const [i, l] of lines.entries()) {
          await pen.line(l, mid - long / 2 + (s.look.down === 'center' ? (long - l.width) / 2 : 0), y + l.above)
          y += pitch[i]
        }
      }
      pen.linkOffset = kept
    })
  }

  private async headings(pen: Pen, p: Part, w: number, h: number, tw: number, th: number) {
    const style: Style = { font: 'Calibri', size: 9, colour: [0.35, 0.35, 0.35, 1] }
    const line: Edge = { width: 0.3, colour: [0.75, 0.75, 0.75, 1] }
    const say = async (t: string, b: Box) => {
      pen.stroke(boxPath(b), line)
      await pen.text(t, style, b.x + (b.w - this.type.width(t, style)) / 2, b.y + b.h / 2 + 3)
    }
    for (let c = p.cols[0]; c <= p.cols[1]; c++) if (this.x[c + 1] > this.x[c]) await say(colName(c), { x: w + tw + this.x[c] - this.x[p.cols[0]], y: 0, w: this.x[c + 1] - this.x[c], h })
    for (let r = p.rows[0]; r <= p.rows[1]; r++) if (this.y[r + 1] > this.y[r]) await say(String(r), { x: 0, y: h + th + this.y[r] - this.y[p.rows[0]], w, h: this.y[r + 1] - this.y[r] })
  }

  /** The header and footer, whose text says what stands left, in the middle and right, and in which letters. */
  private logos: OldPicture[] | undefined
  async edges(pen: Pen, pictures: Pictures, o: { first: boolean; number: number; total: number; name: string; today: Date }) {
    const { setup } = this.sheet
    const even = o.number % 2 === 0
    const header = o.first && setup.firstHeader !== undefined ? setup.firstHeader : even && setup.evenHeader !== undefined ? setup.evenHeader : setup.header
    const footer = o.first && setup.firstFooter !== undefined ? setup.firstFooter : even && setup.evenFooter !== undefined ? setup.evenFooter : setup.footer
    const plain = this.book.looks[0].font
    const serial = Math.floor((Date.UTC(o.today.getFullYear(), o.today.getMonth(), o.today.getDate()) - Date.UTC(1899, 11, 30)) / 86_400_000) + (o.today.getHours() * 60 + o.today.getMinutes()) / 1440
    const say = (code: string) => (code === 'P' ? String(o.number) : code === 'N' ? String(o.total) : code === 'D' ? writeNumber(serial, this.book.region.short, this.book.region).text : code === 'T' ? writeNumber(serial, 'h:mm AM/PM', this.book.region).text : code === 'F' ? o.name : code === 'A' ? this.sheet.name : '')
    for (const [text, top] of [[header, true], [footer, false]] as const) {
      // Pictures up there (a letterhead, a logo) are kept apart, named for where they stand: "LH", "CF"...
      for (const m of /&G/i.test(text) ? text.matchAll(/&G/gi) : []) {
        const side = (/.*&([LCR])/is.exec(text.slice(0, m.index).replace(/&&/g, ''))?.[1] ?? 'C').toUpperCase()
        const id = side + (top ? 'H' : 'F') + ((top ? header === setup.firstHeader : footer === setup.firstFooter) && o.first ? 'FIRST' : (top ? setup.evenHeader : setup.evenFooter) !== undefined && even ? 'EVEN' : '')
        const p = (this.logos ??= oldPictures(this.book.file, this.book.file.linked(this.sheet.part, kid(this.sheet.xml, 'legacyDrawingHF')?.attrs['r:id']))).find((x) => x.ids.some((i) => i.toUpperCase() === id))
        const image = p && (await pictures.get(p.part, this.book.file.bytes(p.part)))
        if (!p || !image) continue
        const [w, h] = [p.width || image.width * 0.75, p.height || image.height * 0.75]
        const x = side === 'L' ? setup.margins.left : side === 'R' ? this.paper[0] - setup.margins.right - w : setup.margins.left + (this.width - w) / 2
        pen.picture({ image }, { x, y: top ? setup.margins.header : this.paper[1] - setup.margins.footer - h, w, h })
      }
      for (const [where, spans] of Object.entries(headerParts(text, { ...plain, size: 10 }, say))) {
        if (!spans.length) continue
        const lines = breakLines(this.type, spans, this.width, true)
        const heights = lines.map((l) => (l.above + l.below) * 1.05)
        let y = top ? setup.margins.header : this.paper[1] - setup.margins.footer - heights.reduce((a, h) => a + h, 0)
        for (const [i, l] of lines.entries()) {
          const x = where === 'left' ? setup.margins.left : where === 'right' ? this.paper[0] - setup.margins.right - l.width : setup.margins.left + (this.width - l.width) / 2
          await pen.line(l, x, y + l.above)
          y += heights[i]
        }
      }
    }
  }
}

const key = (r: number, c: number) => r * 16_385 + c
const lineHeight = (f: FontLook) => (faceOf(f.font).above + faceOf(f.font).below) * f.size
const clipTo = (a: Box, b: Box): Box => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }
}
const gapFor = (l: Line, width: number) => {
  const gaps = l.spans.reduce((n, s) => n + (s.text.match(/ /g)?.length ?? 0), 0)
  return gaps ? Math.max(0, (width - l.width) / gaps) : 0
}
const NUMBERED = ['000000', 'ffffff', 'ff0000', '00ff00', '0000ff', 'ffff00', 'ff00ff', '00ffff', '800000', '008000', '000080', '808000', '800080', '008080', 'c0c0c0', '808080']
const NAMED = (s: string): Colour | undefined => hex(({ black: '000000', blue: '0000ff', cyan: '00ffff', green: '00ff00', magenta: 'ff00ff', red: 'ff0000', white: 'ffffff', yellow: 'ffff00' } as Record<string, string>)[s] ?? NUMBERED[Number(s.slice(5)) - 1])

/** "&L...&C...&R..." as the text in each place. */
export function headerParts(text: string, plain: FontLook, say: (code: string) => string): Record<'left' | 'center' | 'right', Span[]> {
  const out: Record<'left' | 'center' | 'right', Span[]> = { left: [], center: [], right: [] }
  let where: keyof typeof out = 'center'
  let font: FontLook = { ...plain }
  let colour = BLACK
  const add = (t: string) => t && out[where].push({ text: t, style: { font: font.font, size: font.size, bold: font.bold, italic: font.italic, underline: font.underline, strike: font.strike, shift: font.shift, colour } })
  for (const m of text.replace(/\r\n?/g, '\n').matchAll(/&(?:([LCR])|"([^"]*)"|(\d{1,3})|K([0-9A-F]{6}|\d\d[+-]\d{3})|([PNDTFAZG])(?:([+-]\d+)(?!\d))?|([BIUSXYE])|(&))|([^&]+)|&/gi)) {
    if (m[1]) (where = m[1].toUpperCase() === 'L' ? 'left' : m[1].toUpperCase() === 'R' ? 'right' : 'center'), (font = { ...plain }), (colour = BLACK)
    else if (m[2] !== undefined) {
      const [name, look = ''] = m[2].split(',')
      font = { ...font, font: name && name !== '-' ? name : font.font, bold: /bold/i.test(look), italic: /italic|oblique/i.test(look) }
    } else if (m[3]) font = { ...font, size: Math.min(409, Math.max(1, Number(m[3]))) }
    else if (m[4]) colour = hex(m[4]) ?? BLACK
    else if (m[5]) {
      const said = say(m[5].toUpperCase())
      add(m[6] && /^p$/i.test(m[5]) ? String(Number(said) + Number(m[6])) : said + (m[6] ?? ''))
    } else if (m[7]) {
      const c = m[7].toUpperCase()
      if (c === 'B') font = { ...font, bold: !font.bold }
      else if (c === 'I') font = { ...font, italic: !font.italic }
      else if (c === 'U' || c === 'E') font = { ...font, underline: !font.underline }
      else if (c === 'S') font = { ...font, strike: !font.strike }
      else font = { ...font, shift: font.shift ? undefined : c === 'X' ? 'up' : 'down' }
    } else add(m[8] ? '&' : (m[9] ?? ''))
  }
  return out
}

/** Lines between cells, gathered so that one that runs along ten cells is drawn as one. */
class Lines {
  private sets = new Map<string, { edge: Edge; flat: boolean; at: number; parts: [number, number][] }>()
  private slants: { segs: Seg[]; edge: Edge }[] = []
  private add(flat: boolean, at: number, from: number, to: number, edge: Edge, under: boolean) {
    const id = `${under ? 0 : 1}|${flat}|${at.toFixed(2)}|${edge.width}|${edge.colour}|${edge.dash}|${edge.double}`
    let s = this.sets.get(id)
    if (!s) this.sets.set(id, (s = { edge, flat, at, parts: [] }))
    const last = s.parts.at(-1)
    if (last && Math.abs(last[1] - from) < 0.01) last[1] = to
    else if (!(last && last[0] === from && last[1] === to)) s.parts.push([from, to])
  }
  across(y: number, x1: number, x2: number, e: Edge, under = false) {
    this.add(true, y, x1, x2, e, under)
  }
  down(x: number, y1: number, y2: number, e: Edge, under = false) {
    this.add(false, x, y1, y2, e, under)
  }
  slant(segs: Seg[], edge: Edge) {
    this.slants.push({ segs, edge })
  }
  draw(pen: Pen) {
    // Grid lines first, then thin ones, then thick, so where two meet the stronger is seen.
    const all = [...this.sets.entries()].sort(([a, x], [b, y]) => Number(a[0]) - Number(b[0]) || x.edge.width - y.edge.width)
    for (const [, { edge, flat, at, parts }] of all) {
      const off = edge.double ? [-0.8, 0.8] : [0]
      const segs = off.flatMap((o) => parts.flatMap(([a, b]): Seg[] => (flat ? [['M', a, at + o], ['L', b, at + o]] : [['M', at + o, a], ['L', at + o, b]])))
      pen.stroke(segs, { colour: edge.colour, width: edge.width, dash: edge.dash })
    }
    for (const s of this.slants) pen.stroke(s.segs, { colour: s.edge.colour, width: s.edge.width, dash: s.edge.dash })
  }
}

const [RED, AMBER, GREEN, GREY]: Colour[] = [[0.85, 0.24, 0.2, 1], [0.95, 0.72, 0.15, 1], [0.27, 0.62, 0.32, 1], [0.55, 0.55, 0.55, 1]]
/** The small signs of an icon set: arrows that point as the value stands, and lights for the rest. */
function drawIcon(pen: Pen, { kind, step, steps }: NonNullable<Extra['icon']>, b: Box) {
  const share = step / (steps - 1)
  const colour = /Gray|Black/.test(kind) ? GREY : share < 0.34 ? RED : share > 0.66 ? GREEN : AMBER
  const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2]
  if (/Arrows/.test(kind))
    pen.within(() => {
      pen.turn(90 - share * 180, cx, cy)
      const u = b.w / 10
      pen.fill([['M', b.x + u, cy - 1.4 * u], ['L', cx + 0.5 * u, cy - 1.4 * u], ['L', cx + 0.5 * u, b.y + u], ['L', b.x + b.w, cy], ['L', cx + 0.5 * u, b.y + b.h - u], ['L', cx + 0.5 * u, cy + 1.4 * u], ['L', b.x + u, cy + 1.4 * u], ['Z']], colour, b)
    })
  else if (/Rating|Quarters/.test(kind)) {
    for (let i = 0; i < 4; i++) pen.rect({ x: b.x + i * 2.3, y: b.y + b.h - 2 - i * 2, w: 1.8, h: 2 + i * 2 }, i <= share * 4 - 0.01 ? [0.25, 0.42, 0.75, 1] : [0.85, 0.85, 0.85, 1])
  } else pen.fill(ellipsePath(b), colour, b)
}
