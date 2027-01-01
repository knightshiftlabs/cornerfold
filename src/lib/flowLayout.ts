// Puts a document that flows (flow.ts) on pages. Columns are filled one after another from a place in the document, and
// what comes of it is only kept once it is known to be right: a picture may turn out to push away lines that were there
// before it, or columns may have to be made even. So a column can always be filled again from the same place.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, type PDFDocument, type PDFPage, type PDFRef } from '@cantoo/pdf-lib'
import type { Block, Cell, Edge, Float, Flowing, Link, Note, Para, Row, Section, Table, Turn } from './flow'
import { atomsOf, dashes, drawLine, height, labelShift, nextLine, type Atom, type Line, type Place } from './flowLines'
import { BLACK, type Colour } from './officeColour'
import { throwIfTooMany } from './pageLimit'
import { Pen, type Box } from './paint'
import type { Type } from './textSet'
import { formatNumber } from './numerals'

type Paint = (pen: Pen, x: number, y: number) => Promise<void> | void
/** A piece of a column that isn't cut: a line, some rows of a table. */
interface Strip {
  y: number
  h: number
  paint: Paint
  /** Nothing may come between it and the next. */
  hold?: boolean
  notes?: Note[]
  marks?: string[]
  headings?: { title: string; level: number }[]
  /** Draws the line that closes it when the page ends under it, or opens it again at the top of the next. */
  shut?: Paint
  reopen?: Paint
}
/** A place that text keeps clear of, on the sheet or in the box it stands in. */
interface Hole {
  float: Float
  x0: number
  x1: number
  y0: number
  y1: number
  /** Nothing stands beside it either. */
  tops: boolean
}
interface Cursor {
  i: number
  atom?: number
  row?: number
  /** How much of each cell was shown already. */
  cells?: Map<Cell, number>
}
/** What a float's place is told from, seen from where the text begins. */
interface Ground {
  page: Box
  margin: Box
}
interface Frame {
  x: number
  w: number
  top: number
  bottom: number
  /** Space before the first paragraph counts: the page was begun on purpose. */
  open: boolean
  ground?: Ground
  /** A cell, which may go on over the page: the tables in it are made of pieces a page can end between. */
  cell?: boolean
}
interface Filled {
  next: Cursor
  why: 'done' | 'full' | 'page' | 'column'
  /** Where it ends, with the space after the last paragraph, and how wide its widest line is. */
  y: number
  used: number
  strips: Strip[]
  floats: { behind: boolean; order: number; paint: Paint }[]
  /** Holes made over what was there already: the page has to be filled again with them in place. */
  late: Hole[]
  notes: Strip[]
  noteHeight: number
  carry: Strip[]
}
interface Boxed {
  strips: Strip[]
  h: number
  used: number
  /** What stands before the text in it. */
  front?: Paint
}
class Sheet {
  readonly back: { order: number; paint: Paint }[] = []
  readonly main: { x: number; dy: number; strip: Strip }[] = []
  readonly front: { order: number; paint: Paint }[] = []
  readonly edges: Paint[] = []
  holes: Hole[] = []
  /** Where the notes at its foot begin. */
  floor = Infinity
  constructor(
    readonly w: number,
    readonly h: number,
    readonly shown: string,
    readonly number: number,
  ) {}
}
interface Spot {
  sheet: number
  y: number
}

const SLACK = 0.5
/** The line over the notes at the foot of a page, and the room round it. */
const OVER_NOTES = 9
/** Text doesn't go into a gap narrower than this beside a picture. */
const NARROWEST = 60

const same = (a: Edge | undefined, b: Edge | undefined) => a === b || (!!a && !!b && a.width === b.width && a.kind === b.kind && a.colour.join() === b.colour.join() && a.space === b.space)
const SIDES = ['top', 'bottom', 'left', 'right', 'between'] as const
/** Whether the box round one paragraph goes on round the next. */
const joined = (a: Block | undefined, b: Para) => a?.kind === 'para' && !!(b.edges || b.back) && a.left === b.left && a.right === b.right && Math.min(a.first, 0) === Math.min(b.first, 0) && !!a.edges === !!b.edges && SIDES.every((s) => same(a.edges?.[s], b.edges?.[s]))

class Layout {
  readonly sheets: Sheet[] = []
  readonly places = new Map<string, Spot>()
  readonly headings: { title: string; level: number; at: Spot }[] = []
  /** Whether anything asked for what is only known at the end. */
  asked = false
  private place: Place
  constructor(
    readonly type: Type,
    readonly flow: Flowing,
    /** From the time before: how many pages there are, and where each place is. */
    readonly known: { pages: string; at: Map<string, string> },
  ) {
    this.place = this.placeOn('1')
  }

  private placeOn(page: string): Place {
    const ask = <T>(v: T) => ((this.asked = true), v)
    const { known } = this
    return {
      page,
      get pages() {
        return ask(known.pages)
      },
      get section() {
        return ask(known.pages)
      },
      at: (name) => ask(known.at.get(name)),
      format: (n, how) => (/^\d+$/.test(n) ? formatNumber(Number(n), how) : n),
    }
  }

  // ---- One column ----

  private atoms = new WeakMap<Para, Atom[]>()
  private atomsFor(p: Para): Atom[] {
    const kept = this.atoms.get(p)
    if (kept) return kept
    const atoms = atomsOf(p, this.type, this.place)
    // What says a page's number is made anew for each page.
    if (!p.inline.some((i) => i.kind === 'number')) this.atoms.set(p, atoms)
    return atoms
  }

  /** The gaps between what stands in the way at this height, and where to go on if there are none. */
  private gaps(holes: readonly Hole[], dx: number, y: number, h: number, x0: number, x1: number): { gaps: [number, number][]; below?: number } {
    const near = holes.filter((o) => o.y0 < y + h - 0.01 && o.y1 > y + 0.01 && o.x0 < x1 + dx - 0.01 && o.x1 > x0 + dx + 0.01)
    if (!near.length) return { gaps: [[x0, x1]] }
    const below = Math.min(...near.map((o) => o.y1))
    if (near.some((o) => o.tops)) return { gaps: [], below }
    let free: [number, number][] = [[x0, x1]]
    for (const o of near) free = free.flatMap(([a, b]): [number, number][] => (o.x1 - dx <= a || o.x0 - dx >= b ? [[a, b]] : ([[a, o.x0 - dx], [o.x1 - dx, b]] as [number, number][]).filter(([p, q]) => q - p > 1)))
    const least = Math.min(NARROWEST, (x1 - x0) * 0.6)
    free = free.filter(([a, b]) => b - a >= least)
    return { gaps: free, below }
  }

  private fullHeights = new WeakMap<Para, Map<number, { heights: number[]; extra: [number, number]; notes: number }>>()
  /** How tall a paragraph's lines are when nothing stands in their way, and the notes they bring to the foot of the page. */
  private measure(p: Para, w: number): { heights: number[]; extra: [number, number]; notes: number } {
    const kept = this.fullHeights.get(p)?.get(w)
    if (kept) return kept
    const atoms = this.atomsFor(p)
    const heights: number[] = []
    let notes = 0
    for (let at = 0; at < atoms.length && heights.length < 400; ) {
      const line = nextLine(p, atoms, at, p.left + (at ? 0 : p.first + labelShift(p, atoms)), Math.max(p.left + 1, w - p.right), this.type, [0, w])
      heights.push(height(line, p, this.pitch).h)
      for (const n of line.notes) for (const s of this.noteStrips(n, w)) notes += s.h
      at = line.next
      if (line.ended === 'page' || line.ended === 'column') break
    }
    const [t, b] = [p.edges?.top, p.edges?.bottom]
    const out = { heights, extra: [t ? t.width + (t.space ?? 0) : 0, b ? b.width + (b.space ?? 0) : 0] as [number, number], notes }
    if (!this.fullHeights.has(p)) this.fullHeights.set(p, new Map())
    this.fullHeights.get(p)!.set(w, out)
    return out
  }
  private pitch: number | undefined

  private between(a: Block | undefined, b: Block): number {
    const like = a?.kind === 'para' && b.kind === 'para' && a.style === b.style
    const listed = a?.kind === 'para' && b.kind === 'para' && a.list !== undefined && a.list === b.list
    const after = a?.kind === 'para' && !(like && a.tight) && !(listed && a.soft?.after) ? a.after : 0
    const before = b.kind === 'para' && !(like && b.tight) && !(listed && b.soft?.before) ? b.before : 0
    return this.flow.added ? after + before : Math.max(after, before)
  }

  /** How much room a block needs for it to begin here at all, with all that has to stay with it. */
  private needs(blocks: readonly Block[], i: number, w: number): number {
    let h = 0
    let noted = false
    for (let j = i; j < blocks.length && j < i + 200; j++) {
      const b = blocks[j]
      if (j > i) h += this.between(blocks[j - 1], b)
      if (b.kind === 'table') return h + this.rowsNeeded(b, 0, this.tableFor(b, w))
      const { heights, extra, notes } = this.measure(b, w)
      if (notes) h += notes + (noted ? 0 : OVER_NOTES)
      noted ||= notes > 0
      const all = heights.reduce((t, x) => t + x, 0) + extra[0] + extra[1]
      if (b.keepNext && j < blocks.length - 1) {
        h += all
        continue
      }
      if (b.keepLines || heights.length < 4) return h + all
      return h + extra[0] + (b.loose ? heights[0] : heights[0] + heights[1])
    }
    return h
  }

  /** Fills one column with what comes from `start` on. */
  fill(blocks: readonly Block[], start: Cursor, frame: Frame, holes: Hole[], carried: readonly Strip[] = []): Filled {
    const out: Filled = { next: start, why: 'done', y: frame.top, used: 0, strips: [], floats: [], late: [], notes: [], noteHeight: 0, carry: [] }
    let { y } = { y: frame.top }
    let fresh = true
    let closed = false
    const boxed = frame.bottom === Infinity
    const bottom = () => (closed ? -Infinity : frame.bottom - (out.noteHeight ? out.noteHeight + OVER_NOTES : 0))
    const notesOf = (list: readonly Note[]) => list.flatMap((n) => this.noteStrips(n, frame.w))
    /** Whether something that ends here fits, with the notes it brings to the foot of the page. */
    const fits = (end: number, notes?: readonly Note[]) => {
      if (end > bottom() + SLACK) return false
      if (!notes?.length || boxed) return true
      const first = this.noteStrips(notes[0], frame.w)[0]
      return end + (out.noteHeight ? 0 : OVER_NOTES) + (first?.h ?? 0) <= bottom() + SLACK
    }
    const note = (strips: readonly Strip[], end: number) => {
      for (const s of strips) {
        const over = out.noteHeight ? 0 : OVER_NOTES
        if (out.carry.length || (end + over + s.h > bottom() + SLACK && (out.notes.length || end > frame.top))) {
          out.carry.push(s)
          closed = true
          continue
        }
        const at = out.noteHeight
        out.notes.push({ ...s, y: at, paint: (pen, x, dy) => s.paint(pen, x, dy + at - s.y) })
        out.noteHeight += s.h
      }
    }
    const put = (s: Strip) => {
      out.strips.push(s)
      if (s.notes?.length && !boxed) note(notesOf(s.notes), s.y + s.h)
      y = s.y + s.h
      fresh = false
    }
    if (carried.length) {
      note(carried, frame.top)
      closed = out.carry.length > 0
    }
    const end = (next: Cursor, why: Filled['why']): Filled => ({ ...out, next, why, y })

    for (let i = start.i; i < blocks.length; i++) {
      const b = blocks[i]
      const resumed = i === start.i && (start.atom !== undefined || start.row !== undefined)
      const before = blocks[i - 1]
      // At the top of a page that came by itself there is no space before a paragraph.
      const space = resumed ? 0 : fresh ? (frame.open && b.kind === 'para' && !b.soft?.before ? b.before : 0) : this.between(before, b)
      if (b.kind === 'para' && b.newPage && !fresh && !resumed && !boxed) return end({ i }, 'page')
      // What has to stay with what follows goes on together from the first of it. When that is too much for a page, nothing is moved.
      const clings = (b.kind === 'para' ? b.keepNext : b.rows[0]?.keepNext) && !(before?.kind === 'para' ? before.keepNext : before?.rows.at(-1)?.keepNext)
      if (clings && !resumed && !fresh && !boxed) {
        const need = this.needs(blocks, i, frame.w)
        if (y + space + need > bottom() + SLACK && need <= frame.bottom - frame.top) return end({ i }, 'full')
      }
      if (b.kind === 'table') {
        const r = this.rows(b, resumed ? start : { i }, this.clear(b, y + space, frame, holes), frame, { fresh, boxed, fits, bottom, put, holes })
        if (r) return end({ i, ...r }, 'full')
        out.used = Math.max(out.used, this.tableFor(b, frame.w).total + Math.max(0, b.left))
        fresh = false
        continue
      }
      const p = b
      const atoms = this.atomsFor(p)
      let at = resumed ? (start.atom ?? 0) : 0
      y += space
      const linked = !resumed && !fresh && joined(before, p)
      const follows = blocks[i + 1]
      const goesOn = follows?.kind === 'para' && joined(p, follows)
      const top = p.edges?.top && !linked && !resumed ? p.edges.top : linked && p.edges?.between ? p.edges.between : undefined
      if (top) y += top.width + (top.space ?? 0)
      const from = y
      // What stands on the page by itself is put there first, as the lines go round it.
      const anchored: Hole[] = []
      if (at === 0) for (const a of atoms) for (const f of a.floats ?? []) anchored.push(this.stand(f, from, frame, holes, out, boxed))

      let first = at === 0
      /** The lines from here that fit, and two more, to see what would be left alone. */
      const lines: { parts: { line: Line; x0: number; x1: number }[]; y: number; h: number; base: number; next: number; ended: Line['ended']; notes: Note[]; marks: string[] }[] = []
      let over = 0
      let [go, yy] = [at, y]
      let whole = false
      const waiting: Note[] = []
      while (over < 3) {
        const set = this.row(p, atoms, go, first && lines.length === 0, yy, frame, holes)
        const bare = set.ended === 'end' && !set.parts.some((q) => q.line.sets.some((s) => s.w > 0 || s.bit.thing))
        // Nothing left to show after a break to the next page or column: the paragraph ended with it.
        if (bare && go > 0 && ['page', 'column'].includes(atoms[go - 1].what ?? '') && !p.back && !p.edges) {
          whole = true
          break
        }
        lines.push(set)
        waiting.push(...set.notes)
        yy = set.y + set.h
        if (over || !fits(yy, waiting)) over++
        go = set.next
        if (set.ended === 'end' || set.ended === 'page' || set.ended === 'column') {
          whole = set.ended === 'end'
          break
        }
      }
      let n = over ? lines.length - over : lines.length
      let cut = lines.length > n
      if (cut) {
        if (p.keepLines && !resumed) n = 0
        else if (!p.loose) {
          const left = lines.length - n
          if (whole && left === 1 && n > 0) n--
          if (n === 1 && at === 0 && !(whole && lines.length === 1)) n = 0
        }
        if (n <= 0) {
          if (!fresh) {
            this.forget(anchored, holes, out)
            return end(at ? { i, atom: at } : { i }, 'full')
          }
          // Something taller than the page has to go somewhere.
          n = Math.max(1, lines.length - over)
          cut = lines.length > n
        }
      }
      const bottomEdge = p.edges?.bottom && !goesOn && !cut && whole ? p.edges.bottom : undefined
      const [x0, x1] = [Math.min(p.left, p.left + p.first), frame.w - p.right]
      const side = { l: p.edges?.left, r: p.edges?.right }
      const box = { l: x0 - (side.l ? (side.l.space ?? 0) + side.l.width / 2 : 0), r: x1 + (side.r ? (side.r.space ?? 0) + side.r.width / 2 : 0) }
      for (let k = 0; k < n; k++) {
        const l = lines[k]
        const starts = k === 0 && first
        const ends = k === n - 1
        // From where the box round this line begins to where it ends: with the space above it, if the box goes on from before.
        const line = from - (top ? (top.space ?? 0) + top.width / 2 : 0)
        const upper = !starts ? (k ? lines[k - 1].y + lines[k - 1].h : l.y) : linked ? from - (top ? top.width + (top.space ?? 0) : 0) - space : line
        const lower = l.y + l.h + (ends && bottomEdge ? (bottomEdge.space ?? 0) + bottomEdge.width / 2 : 0)
        const boxes = p.back || p.edges
        const title = starts && p.heading ? textOf(p) : ''
        put({
          y: l.y,
          h: l.h,
          notes: l.notes.length ? l.notes : undefined,
          marks: l.marks.length ? l.marks : undefined,
          headings: title ? [{ title, level: p.heading! }] : undefined,
          hold: (!(frame.cell && this.flow.looseCells) && (p.keepLines || (!p.loose && ((k === 0 && at === 0 && lines.length > 1) || (whole && k === lines.length - 2))) || (ends && whole && p.keepNext))) || undefined,
          paint: async (pen, x, dy) => {
            if (boxes) {
              if (p.back) pen.rect({ x: x + box.l, y: upper + dy, w: box.r - box.l, h: lower - upper + (ends && !goesOn ? 0 : 0.35) }, p.back)
              if (side.l) edge(pen, side.l, x + box.l, upper + dy, x + box.l, lower + dy)
              if (side.r) edge(pen, side.r, x + box.r, upper + dy, x + box.r, lower + dy)
              if (starts && top) edge(pen, top, x + box.l, line + dy, x + box.r, line + dy)
              if (ends && bottomEdge) edge(pen, bottomEdge, x + box.l, lower + dy, x + box.r, lower + dy)
            }
            for (const t of p.tabs) if (t.align === 'bar') pen.rect({ x: x + t.at, y: l.y + dy, w: 0.5, h: l.h }, BLACK)
            for (const part of l.parts) await this.paintLine(pen, p, part.line, x, l.y + dy + l.base, frame.w)
          },
        })
        for (const { line } of l.parts) out.used = Math.max(out.used, line.end + p.right)
        first = false
      }
      if (bottomEdge) y += bottomEdge.width + (bottomEdge.space ?? 0)
      if (!cut && whole) continue
      const last = lines[n - 1]
      const rest = { i, atom: last.next }
      if (cut) return end(rest, 'full')
      // A break to the next page or column. With nothing after it, the next paragraph begins there.
      const tail = atoms.slice(last.next)
      const done = tail.every((a) => a.kind === 'end' || (a.kind === 'word' && !a.bits.some((q) => q.thing || q.text?.trim())))
      if (boxed) {
        if (done) continue
        // In a cell or a box there is no next page: the text goes on below.
        const r = this.fill([p], { i: 0, atom: last.next }, { ...frame, top: y }, holes)
        r.strips.forEach(put)
        continue
      }
      return end(done ? { i: i + 1 } : rest, last.ended === 'column' ? 'column' : 'page')
    }
    const last = blocks.at(-1)
    if (last?.kind === 'para') y += last.after
    return end({ i: blocks.length }, 'done')
  }

  /** Where a table can begin from here on without standing on something the text goes round. */
  private clear(t: Table, y: number, frame: Frame, holes: readonly Hole[]): number {
    if (!holes.length) return y
    const { left, total, heights } = this.tableFor(t, frame.w)
    for (let tries = 0; tries < 50; tries++) {
      const { gaps, below } = this.gaps(holes, frame.x, y, heights[0] ?? 1, left, left + total)
      if (below === undefined || gaps.some(([a, b]) => b - a >= total - 1)) return y
      y = below
    }
    return y
  }

  /** One line, or as many pieces of it as there are gaps between what stands in its way. */
  private row(p: Para, atoms: Atom[], from: number, first: boolean, y: number, frame: Frame, holes: readonly Hole[]) {
    const x0 = p.left + (first ? p.first + labelShift(p, atoms) : 0)
    const x1 = Math.max(x0 + 1, frame.w - p.right)
    let h = 0
    for (let tries = 0; ; tries++) {
      const probe = h || height({ above: atoms[from]?.bits[0]?.above ?? 9, below: atoms[from]?.bits[0]?.below ?? 3, letters: [0, 0] }, p, this.pitch).h
      const { gaps, below } = holes.length ? this.gaps(holes, frame.x, y, probe, x0, x1) : { gaps: [[x0, x1]] as [number, number][], below: undefined }
      if (!gaps.length && below !== undefined && tries < 50) {
        y = below
        h = 0
        continue
      }
      const parts: { line: Line; x0: number; x1: number }[] = []
      let at = from
      for (const [a, b] of gaps.length ? gaps : ([[x0, x1]] as [number, number][])) {
        const line = nextLine(p, atoms, at, a, b, this.type, [0, frame.w])
        parts.push({ line, x0: a, x1: b })
        at = line.next
        if (line.ended !== 'full') break
      }
      const sizes = parts.map((q) => height(q.line, p, this.pitch))
      const tall = Math.max(...sizes.map((s) => s.h))
      // Taller than was thought: something lower down may be in the way of it.
      if (holes.length && tall > probe + 0.01 && tries < 50) {
        h = tall
        continue
      }
      return { parts, y, h: tall, base: Math.max(...sizes.map((s) => s.base)), next: at, ended: parts.at(-1)!.line.ended, notes: parts.flatMap((q) => q.line.notes), marks: parts.flatMap((q) => q.line.marks) }
    }
  }

  private async paintLine(pen: Pen, p: Para, line: Line, x: number, base: number, wide: number) {
    const spare = line.room[1] - line.end
    const spread = (p.align === 'justify' && (line.ended === 'full' || line.ended === 'line')) || p.align === 'spread'
    const gap = line.spaces > 0 && (spread && spare > 0 || p.give && spare < 0) ? spare / line.spaces : 0
    const shift = p.align === 'center' ? spare / 2 : p.align === 'right' ? spare : 0
    await drawLine(pen, line, this.type, x, base, wide, Math.abs(shift) < 0.005 ? 0 : shift, gap, !!p.rtl, (link, box) => this.lead(pen, link, box))
  }
  private lead(pen: Pen, link: Link, box: Box) {
    if ('url' in link) pen.link(link.url, box)
    else if (pen.linkOffset) this.onJump(pen, link.to, box)
  }
  onJump: (pen: Pen, to: string, box: Box) => void = () => {}

  // ---- What stands by itself ----

  /** Gives a float its place, draws it there, and has the text keep clear of it. */
  private stand(f: Float, para: number, frame: Frame, holes: Hole[], out: Filled, boxed: boolean): Hole {
    const ground = frame.ground ?? { page: { x: 0, y: frame.top, w: frame.w, h: 1e6 }, margin: { x: 0, y: frame.top, w: frame.w, h: 1e6 } }
    // One that says no width is as wide as its widest line.
    const wide = f.w ?? (f.blocks ? Math.min(frame.w, this.boxed(f.blocks, frame.w).used + 0.5) : 0)
    const inside = f.blocks ? this.boxed(f.blocks, wide) : undefined
    const w = wide
    const h = f.h ?? inside?.h ?? 0
    const known = holes.find((o) => o.float === f)
    let x: number
    let y: number
    if (known) [x, y] = [(f.side === 'right' ? known.x1 - f.room.r - w : known.x0 + f.room.l) - frame.x, known.y0 + f.room.t]
    else {
      const { page, margin } = ground
      const across = f.x.from === 'page' ? page : f.x.from === 'margin' ? margin : f.x.from === 'left' ? { ...page, w: margin.x - page.x } : f.x.from === 'right' ? { ...page, x: margin.x + margin.w, w: page.x + page.w - margin.x - margin.w } : { x: 0, w: frame.w }
      x = f.x.align ? across.x + (f.x.align === 'left' ? 0 : f.x.align === 'center' ? (across.w - w) / 2 : across.w - w) : across.x + (f.x.at ?? 0)
      const down = f.y.from === 'page' ? page : f.y.from === 'margin' ? margin : f.y.from === 'top' ? { ...page, h: margin.y - page.y } : f.y.from === 'bottom' ? { ...page, y: margin.y + margin.h, h: page.y + page.h - margin.y - margin.h } : { y: para, h: 0 }
      y = f.y.align ? down.y + (f.y.align === 'top' ? 0 : f.y.align === 'center' ? (down.h - h) / 2 : down.h - h) : down.y + (f.y.at ?? 0)
      // It isn't let run off the bottom of the page.
      if (f.y.from === 'para' && !boxed && y + h > page.y + page.h) y = Math.max(page.y, page.y + page.h - h)
    }
    const hole: Hole = known ?? { float: f, x0: f.side === 'right' ? -1e5 : x + frame.x - f.room.l, x1: f.side === 'left' ? 1e5 : x + frame.x + w + f.room.r, y0: y - f.room.t, y1: y + h + f.room.b, tops: f.wrap === 'tops' }
    const box = { x, y, w, h }
    const paint: Paint = async (pen, dx, dy) => {
      if (f.thing) await f.thing.draw(pen, { ...box, x: box.x + dx, y: box.y + dy })
      if (inside) await paintBox(inside, pen, box.x + dx, box.y + dy)
    }
    out.floats.push({ behind: f.behind, order: f.order, paint })
    if (f.wrap === 'none' || known) return hole
    holes.push(hole)
    if (!boxed && out.strips.some((s) => s.y + s.h > hole.y0 + 0.5 && s.y < hole.y1 - 0.5) && hole.y0 < para - 0.5) out.late.push(hole)
    return hole
  }
  /** Takes floats back, when the paragraph they belong to goes to the next page after all. */
  private forget(gone: readonly Hole[], holes: Hole[], out: Filled) {
    if (!gone.length) return
    for (const g of gone) {
      const i = holes.indexOf(g)
      if (i >= 0) holes.splice(i, 1)
      const l = out.late.indexOf(g)
      if (l >= 0) out.late.splice(l, 1)
    }
    out.floats.splice(out.floats.length - gone.length, gone.length)
  }

  private boxes = new WeakMap<readonly Block[], Map<number, Boxed>>()
  /** Blocks in a box of this width and as tall as they make it. */
  boxed(blocks: readonly Block[], w: number, ground?: Ground, cell = false): Boxed {
    const kept = ground ? undefined : this.boxes.get(blocks)?.get(w)
    if (kept) return kept
    const r = this.fill(blocks, { i: 0 }, { x: 0, w: Math.max(1, w), top: 0, bottom: Infinity, open: true, ground, cell }, [])
    const all = (list: Filled['floats']): Paint => async (pen, x, y) => { for (const f of list.sort((a, b) => a.order - b.order)) await f.paint(pen, x, y) } // prettier-ignore
    const [back, front] = [r.floats.filter((f) => f.behind), r.floats.filter((f) => !f.behind)]
    const strips = back.length ? [{ y: 0, h: 0, hold: true, paint: all(back) }, ...r.strips] : r.strips
    const out: Boxed = { strips, h: r.y, used: r.used, ...(front.length ? { front: all(front) } : {}) }
    if (!ground && !this.numbered(blocks)) {
      if (!this.boxes.has(blocks)) this.boxes.set(blocks, new Map())
      this.boxes.get(blocks)!.set(w, out)
    }
    return out
  }
  private numbers = new WeakMap<readonly Block[], boolean>()
  /** Whether a page's number is said anywhere in it. */
  private numbered(blocks: readonly Block[]): boolean {
    let has = this.numbers.get(blocks)
    if (has === undefined) {
      has = blocks.some((b) => (b.kind === 'para' ? b.inline.some((i) => i.kind === 'number' || (i.kind === 'float' && i.float.blocks && this.numbered(i.float.blocks))) : b.rows.some((r) => r.cells.some((c) => this.numbered(c.blocks)))))
      this.numbers.set(blocks, has)
    }
    return has
  }
  private noteStrips(n: Note, w: number): Strip[] {
    return this.boxed(n.blocks, w).strips
  }

  // ---- Tables ----

  private tables = new WeakMap<Table, Map<number, Laid>>()
  private tableFor(t: Table, w: number): Laid {
    let laid = this.tables.get(t)?.get(w)
    if (!laid) {
      laid = this.layTable(t, w)
      // One that says the page's number somewhere is laid out anew for each page.
      if (this.numbered([t])) return laid
      if (!this.tables.has(t)) this.tables.set(t, new Map())
      this.tables.get(t)!.set(w, laid)
    }
    return laid
  }
  private layTable(t: Table, w: number): Laid {
    const xs = [0]
    for (const c of t.widths) xs.push(xs.at(-1)! + c)
    const total = xs.at(-1)!
    const left = t.align === 'center' ? (w - total) / 2 + t.left : t.align === 'right' ? w - total : t.left
    const cells = new Map<Cell, CellLaid>()
    const tops = t.rows.map((r) => Math.max(0, ...r.cells.map((c) => c.edges.top?.width ?? 0)))
    // Cells that stand apart have a line of their own on each side, where others share theirs with the row below.
    const feet = t.rows.map((r) => (t.gap ? t.gap + Math.max(0, ...r.cells.map((c) => c.edges.bottom?.width ?? 0)) : 0))
    const heights = t.rows.map((r) => (r.height?.exact ? r.height.points : Math.max(r.height?.points ?? 0, 0)))
    for (const [r, row] of t.rows.entries())
      for (const c of row.cells) {
        const wide = xs[Math.min(xs.length - 1, c.at + c.across)] - xs[c.at] - t.gap
        const inner = Math.max(1, wide - c.pad.l - c.pad.r)
        // Text that runs up or down has the height of its row for a line, or as much as it needs.
        const room = c.turn ? (row.height ? Math.max(1, row.height.points - c.pad.t - c.pad.b) : 10_000) : inner
        const box = this.boxed(c.blocks, room, undefined, !c.turn)
        const h = c.turn ? (row.height ? room : box.used + 1) : box.h
        cells.set(c, { box, h, room: c.turn && !row.height ? box.used + 1 : room })
        if (c.down === 1 && !row.height?.exact) heights[r] = Math.max(heights[r], h + c.pad.t + c.pad.b + tops[r] + feet[r])
      }
    for (const [r, row] of t.rows.entries())
      for (const c of row.cells) {
        if (c.down < 2) continue
        const last = Math.min(t.rows.length, r + c.down) - 1
        const has = heights.slice(r, last + 1).reduce((a, h) => a + h, 0)
        const wants = cells.get(c)!.h + c.pad.t + c.pad.b + tops[r] + feet[last]
        if (wants > has && !t.rows[last].height?.exact) heights[last] += wants - has
      }
    const last = t.rows.at(-1)
    const foot = t.gap ? 0 : Math.max(0, ...(last?.cells ?? []).map((c) => c.edges.bottom?.width ?? 0))
    let heads = 0
    while (heads < t.rows.length - 1 && t.rows[heads].head) heads++
    return { xs, total, left, cells, heights, tops, foot, heads }
  }
  /** The room the first rows from `r` need to stand together. */
  private rowsNeeded(t: Table, r: number, laid: Laid): number {
    let h = 0
    let k = r
    for (; k < t.rows.length; k++) {
      h += laid.heights[k]
      if (!(t.rows[k].keepNext || (k < laid.heads && r === 0))) break
    }
    return h
  }

  /** Puts rows in a column from `start` on. Says where to go on in the next one, or nothing when the table is done. */
  private rows(t: Table, start: Cursor, y: number, frame: Frame, s: { fresh: boolean; boxed: boolean; fits: (end: number, notes?: readonly Note[]) => boolean; bottom: () => number; put: (strip: Strip) => void; holes: Hole[] }): Omit<Cursor, 'i'> | null {
    const laid = this.tableFor(t, frame.w)
    let r = start.row ?? 0
    const taken = new Map(start.cells)
    let fresh = s.fresh
    /** The rows that are drawn together, and what each shows of its cells. */
    let run: Shown[] = []
    const flush = () => {
      if (!run.length) return
      const rows = run
      run = []
      const notes = this.notesIn(t, rows, laid, taken)
      const shown = this.contents(t, rows, laid, taken)
      const first = rows[0]
      const h = rows.at(-1)!.y + rows.at(-1)!.h - first.y + (rows.at(-1)!.r === t.rows.length - 1 && !rows.at(-1)!.cut ? laid.foot : 0)
      const ends = frame.cell ? this.ends(t, rows, laid, shown) : []
      if (ends.length > 1) {
        // In a cell, so that a page may end between two of its lines.
        ends.forEach((end, i) => {
          const from = i ? ends[i - 1] : first.y
          const to = i < ends.length - 1 ? end : first.y + h
          const mine = shown.flatMap((c) => this.standing(c, t, rows, laid).filter((q) => q.y >= from - 0.01 && (q.y < to - 0.01 || i === ends.length - 1)).map((q) => q.strip))
          const band = (span: [number, number], parts: 'all' | 'top' | 'bottom' = 'all'): Paint => (pen, x, dy) => this.paintRows(pen, t, rows, laid, shown, x + laid.left, dy, { span, parts })
          s.put({ y: from, h: to - from, notes: i ? undefined : notes.length ? notes : undefined, marks: mine.flatMap((q) => q.marks ?? []), headings: mine.flatMap((q) => q.headings ?? []), paint: band([from, to]), shut: band([from, to], 'bottom'), reopen: band([from, to], 'top') })
        })
        y = first.y + h
        fresh = false
        return
      }
      s.put({ y: first.y, h, notes: notes.length ? notes : undefined, marks: shown.flatMap((c) => c.strips.flatMap((x) => x.marks ?? [])), headings: rows.some((x) => x.again) ? undefined : shown.flatMap((c) => c.strips.flatMap((x) => x.headings ?? [])), paint: (pen, x, dy) => this.paintRows(pen, t, rows, laid, shown, x + laid.left, dy) })
      y = first.y + h
      fresh = false
    }
    if (r > 0 && laid.heads && r >= laid.heads && !s.boxed) for (let k = 0; k < laid.heads; k++) {
      run.push({ r: k, y, h: laid.heights[k], again: true })
      y += laid.heights[k]
    }
    const own = () => run.some((x) => !x.again)
    for (; r < t.rows.length; r++) {
      const row = t.rows[r]
      const resumed = row.cells.some((c) => c.down === 1 && taken.has(c))
      const h = resumed ? this.restOf(row, laid, taken, laid.tops[r]) : laid.heights[r]
      if (s.boxed) {
        run.push({ r, y, h })
        y += h
        // Rows that share a cell are never parted here.
        if (!t.rows.slice(0, r + 1).some((q, k) => q.cells.some((c) => k + c.down > r + 1))) flush()
        continue
      }
      const need = row.keepNext && !resumed && (own() || !fresh) ? this.rowsNeeded(t, r, laid) : h
      const notes = row.cells.flatMap((c) => laid.cells.get(c)!.box.strips.flatMap((x) => x.notes ?? []))
      // What its notes leave of the page has to be known before the next row.
      if (notes.length) flush()
      if (s.fits(y + h, notes) && (need <= h || y + need <= s.bottom() + SLACK || need > frame.bottom - frame.top)) {
        run.push({ r, y, h })
        y += h
        if (notes.length) flush()
        continue
      }
      // Some of it may still fit here.
      // One that should stay whole is parted all the same when no page is tall enough for it.
      const part = row.height?.exact || (row.whole && h <= frame.bottom - frame.top) ? null : this.part(row, laid, taken, s.bottom() - y, laid.tops[r])
      if (part) {
        run.push({ r, y, h: part.h, cut: part.to })
        flush()
        for (const [c, n] of part.to) taken.set(c, n)
        return { row: r, cells: taken }
      }
      if (fresh && !own()) {
        // Taller than a whole page, and not to be parted: it is shown as far as it goes.
        run.push({ r, y, h })
        y += h
        r++
      }
      flush()
      return r < t.rows.length ? { row: r, cells: taken } : null
    }
    flush()
    return null
  }
  /** What is still to come of a row that was begun on the page before. */
  private restOf(row: Row, laid: Laid, taken: ReadonlyMap<Cell, number>, top: number) {
    let h = 0
    for (const c of row.cells) {
      if (c.down > 1) continue
      const { box } = laid.cells.get(c)!
      const from = taken.get(c) ?? 0
      const rest = from < box.strips.length ? box.h - box.strips[from].y : 0
      h = Math.max(h, rest + c.pad.t + c.pad.b)
    }
    return h + top
  }
  /** As much of a row as there is room for. Null when a cell would show nothing of what it has. */
  private part(row: Row, laid: Laid, taken: ReadonlyMap<Cell, number>, room: number, top: number): { h: number; to: Map<Cell, number> } | null {
    const to = new Map<Cell, number>()
    let h = 0
    let more = false
    for (const c of row.cells) {
      if (c.turn) return null
      if (c.down > 1) continue
      const { strips } = laid.cells.get(c)!.box
      const from = taken.get(c) ?? 0
      if (from >= strips.length) {
        to.set(c, from)
        continue
      }
      const spare = room - c.pad.t - c.pad.b - top
      let n = from
      while (n < strips.length && strips[n].y + strips[n].h - strips[from].y <= spare + SLACK) n++
      if (n < strips.length) {
        more = true
        while (n > from && strips[n - 1].hold) n--
      }
      if (n === from) return null
      to.set(c, n)
      h = Math.max(h, strips[n - 1].y + strips[n - 1].h - strips[from].y + c.pad.t + c.pad.b + top)
    }
    return more && to.size ? { h: Math.min(room, Math.max(h, 1)), to } : null
  }
  private notesIn(t: Table, rows: readonly Shown[], laid: Laid, taken: ReadonlyMap<Cell, number>) {
    return rows.filter((x) => !x.again).flatMap((x) => t.rows[x.r].cells.flatMap((c) => laid.cells.get(c)!.box.strips.slice(taken.get(c) ?? 0, x.cut?.get(c)).flatMap((q) => q.notes ?? [])))
  }

  /** The lines and rows a cell shows, and where each of them stands. */
  private standing(c: CellShown, t: Table, rows: readonly Shown[], laid: Laid): { y: number; strip: Strip }[] {
    const { top } = this.insideOf(c, t, rows, laid)
    return c.strips.map((strip) => ({ y: top + strip.y, strip }))
  }
  /** Where what a cell holds begins, how much room it has, and whether it has to be cut off. */
  private insideOf({ cell, y0, y1, top, strips, whole, lift }: CellShown, t: Table, rows: readonly Shown[], laid: Laid) {
    const { box } = laid.cells.get(cell)!
    const h = y1 - y0 - top - t.gap - cell.pad.t - cell.pad.b
    const used = strips.length ? (whole ? box.h : strips.at(-1)!.y + strips.at(-1)!.h - lift) : 0
    const lead = whole && h > used ? (cell.stand === 'center' ? (h - used) / 2 : cell.stand === 'bottom' ? h - used : 0) : 0
    return { top: y0 + top + t.gap / 2 + cell.pad.t + lead - lift, over: used > h + 1 && rows.some((r) => t.rows[r.r].height?.exact) }
  }
  /** Where a page could end in these rows: under lines that end at the same height in all of their cells. */
  private ends(t: Table, rows: readonly Shown[], laid: Laid, shown: readonly CellShown[]): number[] {
    if (shown.some((c) => c.cell.turn || this.insideOf(c, t, rows, laid).over) || rows.some((r) => t.rows[r.r].whole)) return []
    const spans = shown.flatMap((c) => {
      const all = this.standing(c, t, rows, laid)
      // What holds on to the next is one with it.
      return all.map(({ y, strip }, i): [number, number] => [y, strip.hold && all[i + 1] ? all[i + 1].y + all[i + 1].strip.h : y + strip.h])
    })
    const out: number[] = []
    let end = -Infinity
    for (const [a, b] of spans.sort((p, q) => p[0] - q[0])) {
      if (a >= end - 0.01 && end > -Infinity && b > a) out.push(end)
      end = Math.max(end, b)
    }
    return end > -Infinity ? [...out.filter((v, i) => v > (out[i - 1] ?? rows[0].y) + 0.5), end] : []
  }

  /** What each cell shows in this run of rows, and where: one that goes over several rows has the room of all of them. */
  private contents(t: Table, rows: readonly Shown[], laid: Laid, taken: Map<Cell, number>): CellShown[] {
    const out: CellShown[] = []
    const seen = new Set<Cell>()
    for (const [k, shown] of rows.entries()) {
      // Cells begun in a row above that come down as far as this.
      for (let r = shown.again ? shown.r : 0; r <= shown.r; r++) {
        for (const c of t.rows[r].cells) {
          if (r + c.down <= shown.r || seen.has(c)) continue
          if (r < shown.r && !shown.again && rows.slice(0, k).some((x) => !x.again && x.r >= r)) continue
          seen.add(c)
          let end = k
          while (end + 1 < rows.length && rows[end + 1].r < r + c.down && rows[end + 1].r === rows[end].r + 1) end++
          const [y0, y1] = [shown.y, rows[end].y + rows[end].h]
          const { box } = laid.cells.get(c)!
          const from = shown.again ? 0 : (taken.get(c) ?? 0)
          const last = rows[end].r >= Math.min(t.rows.length, r + c.down) - 1 && !(c.down > 1 && rows[end].cut)
          let to = c.down === 1 ? (rows[end].cut?.get(c) ?? box.strips.length) : box.strips.length
          if (c.down > 1 && !last) {
            const spare = y1 - y0 - c.pad.t - c.pad.b - laid.tops[shown.r]
            to = from
            while (to < box.strips.length && box.strips[to].y + box.strips[to].h - box.strips[from].y <= spare + SLACK) to++
          }
          if (c.down > 1 && !shown.again) taken.set(c, to)
          out.push({ cell: c, y0, y1, from, strips: box.strips.slice(from, to), lift: from ? (box.strips[from]?.y ?? 0) : 0, whole: from === 0 && to === box.strips.length, top: laid.tops[shown.r] })
        }
      }
    }
    return out
  }

  /** Draws these rows: all of them, or what of them stands in this span, or only the line along its top or bottom. */
  private async paintRows(pen: Pen, t: Table, rows: readonly Shown[], laid: Laid, shown: readonly CellShown[], x: number, dy: number, only?: { span: [number, number]; parts: 'all' | 'top' | 'bottom' }) {
    const { xs, total } = laid
    const [from, to] = only?.span ?? [-Infinity, Infinity]
    const at = (c: Cell): [number, number] => {
      const [a, b] = [xs[c.at], xs[Math.min(xs.length - 1, c.at + c.across)]]
      return t.rtl ? [x + total - b, x + total - a] : [x + a, x + b]
    }
    const half = t.gap / 2
    if (only && only.parts !== 'all') {
      // Where the page ended, the table is closed with the lines its cells have there, or that go round them.
      const y = only.parts === 'top' ? from : to
      for (const c of shown) {
        if (c.y0 > y + 0.01 || c.y1 < y - 0.01) continue
        const e = only.parts === 'top' ? c.cell.edges.top : c.cell.edges.bottom
        const [a, b] = at(c.cell)
        if (e) edge(pen, e, a, y + dy, b, y + dy)
      }
      return
    }
    for (const c of shown) {
      if (!c.cell.back || c.y1 <= from || c.y0 >= to) continue
      const [a, b] = at(c.cell)
      const [p, q] = [Math.max(c.y0 + half, from), Math.min(c.y1 - half, to)]
      // A hair more where it goes on, or a light line shows between the two.
      if (q > p) pen.rect({ x: a + half, y: p + dy, w: b - a - t.gap, h: q - p + (q < c.y1 - half - 0.01 ? 0.35 : 0) }, c.cell.back)
    }
    for (const c of shown) {
      const { cell } = c
      const [a, b] = at(cell)
      const l = laid.cells.get(cell)!
      const inside = { x: a + half + cell.pad.l, y: c.y0 + c.top + half + cell.pad.t, w: b - a - t.gap - cell.pad.l - cell.pad.r, h: c.y1 - c.y0 - c.top - t.gap - cell.pad.t - cell.pad.b }
      if (cell.turn) {
        await pen.withinAsync(async () => {
          const kept = pen.linkOffset
          pen.linkOffset = null
          const spare = inside.w - l.box.h
          const lead = cell.stand === 'center' ? spare / 2 : cell.stand === 'bottom' ? spare : 0
          // Turned about the corner its first line begins in.
          if (cell.turn === 270) pen.matrix(0, -1, 1, 0, inside.x + lead, inside.y + dy + Math.max(inside.h, 0))
          else pen.matrix(0, 1, -1, 0, inside.x + inside.w - lead, inside.y + dy)
          await paintBox({ ...l.box, strips: c.strips }, pen, 0, 0)
          pen.linkOffset = kept
        })
        continue
      }
      const { top, over } = this.insideOf(c, t, rows, laid)
      const { strips } = l.box
      const draw = async () => {
        for (const s of c.strips) if (top + s.y >= from - 0.01 && (top + s.y < to - 0.01 || to >= c.y1)) await s.paint(pen, inside.x, top + dy)
        if (only) return
        if (c.from > 0) await c.strips[0]?.reopen?.(pen, inside.x, top + dy)
        if (c.strips.length && c.strips.at(-1) !== strips.at(-1)) await c.strips.at(-1)!.shut?.(pen, inside.x, top + dy)
        if (c.from === 0) await l.box.front?.(pen, inside.x, top + dy)
      }
      if (!over) await draw()
      else
        await pen.withinAsync(async () => {
          // A row that may not grow hides what doesn't fit in it.
          const [p, q] = [c.y0 + dy, c.y1 + dy]
          pen.clip([['M', a, p], ['L', b, p], ['L', b, q], ['L', a, q], ['Z']])
          await draw()
        })
    }
    if (only && from <= rows[0].y + 0.01) for (const c of shown) if (c.from === 0) await laid.cells.get(c.cell)!.box.front?.(pen, at(c.cell)[0] + half + c.cell.pad.l, this.insideOf(c, t, rows, laid).top + dy)
    if (t.gap > 0) {
      for (const c of shown) {
        if (c.y1 <= from || c.y0 >= to) continue
        const [a, b] = [at(c.cell)[0] + half, at(c.cell)[1] - half]
        const [p, q] = [Math.max(c.y0 + half, from) + dy, Math.min(c.y1 - half, to) + dy]
        const e = c.cell.edges
        if (e.top && c.y0 >= from - 0.01) edge(pen, e.top, a, p, b, p)
        if (e.bottom && c.y1 <= to + 0.01) edge(pen, e.bottom, a, q, b, q)
        if (e.left) edge(pen, e.left, a, p, a, q)
        if (e.right) edge(pen, e.right, b, p, b, q)
      }
      return
    }
    // Two cells share the line between them: the stronger of what each asks for is drawn, once, and in one piece with
    // the lines it goes on in.
    const n = xs.length - 1
    const grid = rows.map(() => new Array<CellShown | undefined>(n))
    for (const c of shown) for (const [k, r] of rows.entries()) if (r.y >= c.y0 - 0.01 && r.y + r.h <= c.y1 + 0.01) for (let i = c.cell.at; i < Math.min(n, c.cell.at + c.cell.across); i++) grid[k][i] = c
    const gx = (i: number) => (t.rtl ? x + total - xs[i] : x + xs[i])
    for (let k = 0; k <= rows.length; k++) {
      const y = k < rows.length ? rows[k].y : rows[k - 1].y + rows[k - 1].h
      if (y < from - 0.01 || (y >= to - 0.01 && k < rows.length)) continue
      if (k === rows.length && y > to + 0.01) continue
      let [begun, now]: [number, Edge | undefined] = [0, undefined]
      for (let i = 0; i <= n; i++) {
        const [up, down] = [k ? grid[k - 1][i] : undefined, k < rows.length ? grid[k][i] : undefined]
        const line = i === n || (up && up === down) ? undefined : stronger(up?.cell.edges.bottom, down?.cell.edges.top)
        if (same(line, now)) continue
        if (now) edge(pen, now, gx(begun), y + now.width / 2 + dy, gx(i), y + now.width / 2 + dy)
        ;[begun, now] = [i, line]
      }
    }
    for (let i = 0; i <= n; i++) {
      let [begun, now]: [number, Edge | undefined] = [0, undefined]
      for (let k = 0; k <= rows.length; k++) {
        const [a, b] = k < rows.length ? [i ? grid[k][i - 1] : undefined, grid[k][i]] : [undefined, undefined]
        const line = k === rows.length || (a && a === b) ? undefined : stronger(t.rtl ? a?.cell.edges.left : a?.cell.edges.right, t.rtl ? b?.cell.edges.right : b?.cell.edges.left)
        if (same(line, now)) continue
        const [p, q] = now ? [Math.max(rows[begun].y, from), Math.min(rows[k - 1].y + rows[k - 1].h, to)] : [0, 0]
        if (now && q > p) edge(pen, now, gx(i), p + dy, gx(i), q + dy)
        ;[begun, now] = [k, line]
      }
    }
  }

  // ---- Pages ----

  run() {
    let sheet: Sheet | undefined
    let number = 0
    let y = 0
    for (const [k, s] of this.flow.sections.entries()) {
      this.pitch = s.pitch
      const before = this.flow.sections[k - 1]
      const here = !!sheet && s.start === 'here' && s.size.join() === before!.size.join()
      let open = true
      let first = true
      const fresh = (): Sheet => {
        number = first && s.restart !== undefined ? s.restart : number + 1
        if (first && ((s.start === 'even' && number % 2) || (s.start === 'odd' && number % 2 === 0)) && k) {
          // The page in between stays empty.
          this.sheets.push(new Sheet(...s.size, String(number), number))
          number++
        }
        throwIfTooMany(this.sheets.length + 1)
        const made = new Sheet(...s.size, formatNumber(number, s.format ?? 'decimal'), number)
        this.place = this.placeOn(made.shown)
        this.sheets.push(made)
        return made
      }
      if (here && s.restart !== undefined) number = s.restart
      let cur: Cursor = { i: 0 }
      let carry: Strip[] = []
      let body: { top: number; bottom: number } | undefined
      for (let turns = 0; ; turns++) {
        const going = here && first
        if (!going) sheet = fresh()
        const on = sheet!
        if (!going) body = this.dress(on, s, first)
        else body = { top: y, bottom: Math.min(on.h - s.margins.bottom, on.floor) }
        // Too little room left on the page for a single line: the section begins on the next.
        if (going && body.bottom - body.top < 12) {
          first = true
          sheet = fresh()
          body = this.dress(sheet, s, true)
        }
        const page = sheet!
        const frames = this.frames(s, body.top, body.bottom, open && !going ? true : going)
        let r = this.page(s.blocks, cur, page, frames, carry)
        const next = this.flow.sections[k + 1]
        const last = r.at(-1)!
        if (last.why === 'done' && frames.length > 1 && next?.start === 'here') r = this.even(s.blocks, cur, page, s, body, carry) ?? r
        y = this.keep(page, s, r, frames, body, last.why === 'done')
        first = false
        const end = r.at(-1)!
        if (end.why === 'done' && !end.carry.length) break
        // A page that takes nothing would be followed by another, for ever.
        const stuck = !r.some((x) => x.strips.length || x.notes.length) && end.next.i === cur.i && end.next.atom === cur.atom && end.next.row === cur.row && end.why !== 'page'
        cur = stuck ? { i: cur.i + 1 } : end.next
        carry = end.carry
        open = end.why === 'page'
      }
    }
  }
  private frames(s: Section, top: number, bottom: number, open: boolean): Frame[] {
    const [w, h] = s.size
    const columns = s.columns.length ? s.columns : [{ width: w - s.margins.left - s.margins.right, gap: 0 }]
    let x = s.margins.left
    return columns.map((c, i) => {
      const f: Frame = { x, w: Math.max(10, c.width), top, bottom, open: open && i === 0, ground: { page: { x: -x, y: 0, w, h }, margin: { x: s.margins.left - x, y: s.margins.top, w: w - s.margins.left - s.margins.right, h: h - s.margins.top - s.margins.bottom } } }
      x += c.width + c.gap
      return f
    })
  }
  /** Fills the columns of a page, again if something turned out to stand in the way of what was there. */
  private page(blocks: readonly Block[], start: Cursor, sheet: Sheet, frames: readonly Frame[], carry: readonly Strip[]): Filled[] {
    let early: Hole[] = []
    for (let tries = 0; ; tries++) {
      const holes = [...sheet.holes, ...early]
      const out: Filled[] = []
      let cur = start
      let opens = frames[0].open
      let notes = carry
      for (const f of frames) {
        const r = this.fill(blocks, cur, { ...f, open: opens }, holes, notes)
        out.push(r)
        cur = r.next
        notes = r.carry
        opens = r.why === 'column'
        if (r.why === 'done' || r.why === 'page') break
      }
      const late = out.flatMap((r) => r.late).filter((l) => !early.includes(l))
      if (!late.length || tries > 4) {
        // Columns that were broken off by a page break leave the rest of the page empty.
        sheet.holes = holes
        return out
      }
      early = [...early, ...late]
    }
  }
  /** The last page of a section in columns, with its columns as even as they get. */
  private even(blocks: readonly Block[], start: Cursor, sheet: Sheet, s: Section, body: { top: number; bottom: number }, carry: readonly Strip[]): Filled[] | null {
    const kept = [...sheet.holes]
    let best: Filled[] | null = null
    let [lo, hi] = [0, body.bottom - body.top]
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2
      sheet.holes = kept.filter((h) => !blocksHave(blocks, h.float))
      const r = this.page(blocks, start, sheet, this.frames(s, body.top, body.top + mid, true), carry)
      if (r.at(-1)!.why === 'done' && !r.at(-1)!.carry.length) {
        best = r
        hi = mid
      } else lo = mid
      if (hi - lo < 1) break
    }
    return best
  }
  /** Puts what came of a page on it. Returns how far down it goes. */
  private keep(sheet: Sheet, s: Section, filled: readonly Filled[], frames: readonly Frame[], body: { top: number; bottom: number }, done: boolean): number {
    const index = this.sheets.indexOf(sheet)
    let low = body.top
    for (const r of filled) low = Math.max(low, r.strips.length ? r.strips.at(-1)!.y + r.strips.at(-1)!.h : body.top, r.why === 'done' ? r.y : 0)
    const spare = Math.max(0, body.bottom - low)
    const dy = done || s.stand !== 'spread' ? (s.stand === 'center' ? spare / 2 : s.stand === 'bottom' ? spare : 0) : 0
    filled.forEach((r, i) => {
      const f = frames[i]
      for (const strip of r.strips) {
        sheet.main.push({ x: f.x, dy, strip })
        for (const m of strip.marks ?? []) if (!this.places.has(m)) this.places.set(m, { sheet: index, y: strip.y + dy })
        for (const t of strip.headings ?? []) this.headings.push({ ...t, at: { sheet: index, y: strip.y + dy } })
      }
      for (const fl of r.floats) (fl.behind ? sheet.back : sheet.front).push({ order: fl.order, paint: (pen, x, y) => fl.paint(pen, x + f.x, y) })
      if (!r.notes.length) return
      const from = f.bottom - r.noteHeight
      sheet.floor = Math.min(sheet.floor, from - OVER_NOTES)
      sheet.edges.push((pen) => pen.rect({ x: f.x, y: from - OVER_NOTES / 2, w: Math.min(144, f.w / 3), h: 0.5 }, BLACK))
      for (const n of r.notes) sheet.main.push({ x: f.x, dy: from, strip: n })
    })
    if (s.ruled && filled.length > 1) {
      for (let i = 1; i < frames.length; i++) {
        const x = (frames[i - 1].x + frames[i - 1].w + frames[i].x) / 2
        sheet.edges.push((pen) => pen.rect({ x: x - 0.25, y: body.top, w: 0.5, h: low - body.top }, BLACK))
      }
    }
    return low
  }

  /** A page's header and footer, its frame, and the room they leave for the text. */
  private dress(sheet: Sheet, s: Section, first: boolean): { top: number; bottom: number } {
    const turn: Turn = first && s.titled ? 'first' : this.flow.evenToo && sheet.number % 2 === 0 ? 'even' : 'usual'
    const [w, h] = s.size
    const wide = Math.max(10, w - s.margins.left - s.margins.right)
    let [top, bottom] = [s.margins.top, h - s.margins.bottom]
    const ground = (y: number): Ground => ({ page: { x: -s.margins.left, y: -y, w, h }, margin: { x: 0, y: s.margins.top - y, w: wide, h: h - s.margins.top - s.margins.bottom } })
    const show = (blocks: readonly Block[], y: number, last = false) => {
      const r = this.boxed(blocks, wide, ground(y))
      const paint: Paint = (pen) => paintBox(r, pen, s.margins.left, y)
      // A footer is written after the page's text, for whoever has it read out, unless something in it lies under the page.
      if (last && !blocks.some((b) => b.kind === 'para' && b.inline.some((i) => i.kind === 'float'))) sheet.edges.push(paint)
      else sheet.back.push({ order: -Infinity, paint })
      return r.h
    }
    const head = s.heads[turn]
    if (head?.length) {
      const tall = show(head, s.header)
      if (!s.firm.top) top = Math.max(top, s.header + tall)
    }
    const foot = s.feet[turn]
    if (foot?.length) {
      const tall = this.boxed(foot, wide, ground(0)).h
      show(foot, h - s.footer - tall, true)
      if (!s.firm.bottom) bottom = Math.min(bottom, h - s.footer - tall)
    }
    if (bottom - top < 36) [top, bottom] = [Math.min(top, h / 2 - 18), Math.max(bottom, h / 2 + 18)]
    const e = s.edges
    if (e && (e.on === 'all' || (e.on === 'first') === first)) {
      const gap = (side: 'top' | 'bottom' | 'left' | 'right') => e.lines[side]?.space ?? 0
      const [x0, x1, y0, y1] = e.from === 'page' ? [gap('left'), w - gap('right'), gap('top'), h - gap('bottom')] : [s.margins.left - gap('left'), w - s.margins.right + gap('right'), s.margins.top - gap('top'), h - s.margins.bottom + gap('bottom')]
      sheet.edges.push((pen) => {
        if (e.lines.top) edge(pen, e.lines.top, x0, y0, x1, y0)
        if (e.lines.bottom) edge(pen, e.lines.bottom, x0, y1, x1, y1)
        if (e.lines.left) edge(pen, e.lines.left, x0, y0, x0, y1)
        if (e.lines.right) edge(pen, e.lines.right, x1, y0, x1, y1)
      })
    }
    return { top, bottom }
  }
}
const blocksHave = (blocks: readonly Block[], f: Float): boolean => blocks.some((b) => b.kind === 'para' && b.inline.some((i) => i.kind === 'float' && i.float === f))

async function paintBox(b: Pick<Boxed, 'strips' | 'front'>, pen: Pen, x: number, y: number) {
  for (const s of b.strips) await s.paint(pen, x, y)
  await b.front?.(pen, x, y)
}

interface CellLaid {
  box: Boxed
  h: number
  room: number
}
interface Laid {
  /** Where each column begins, and the last ends. */
  xs: number[]
  total: number
  left: number
  cells: Map<Cell, CellLaid>
  heights: number[]
  /** How thick the line over each row is, which its cells begin under. */
  tops: number[]
  foot: number
  heads: number
}
interface Shown {
  r: number
  y: number
  h: number
  /** One of the first rows, shown again at the top of a later page. */
  again?: boolean
  /** Only so much of each cell. */
  cut?: Map<Cell, number>
}
interface CellShown {
  cell: Cell
  y0: number
  y1: number
  from: number
  strips: Strip[]
  /** Where the first of them stood in its box. */
  lift: number
  whole: boolean
  top: number
}

const light = (c: Colour) => c[0] + c[1] + c[2]
const stronger = (a: Edge | null | undefined, b: Edge | null | undefined): Edge | undefined => (!a ? (b ?? undefined) : !b ? a : a.width !== b.width ? (a.width > b.width ? a : b) : light(a.colour) <= light(b.colour) ? a : b)

/** A straight line of any kind, its middle on these points. */
function edge(pen: Pen, e: Edge, x0: number, y0: number, x1: number, y1: number) {
  const flat = Math.abs(y1 - y0) < 0.001
  const line = (by: number, w: number) => {
    const [dx, dy] = flat ? [0, by] : [by, 0]
    const dash = dashes(e.kind, w)
    if (dash) return pen.stroke([['M', x0 + dx, y0 + dy], ['L', x1 + dx, y1 + dy]], { colour: e.colour, width: w, dash })
    // Made longer by half its own width, so that corners are closed.
    const [a, b] = [Math.min(x0, x1), Math.min(y0, y1)]
    pen.rect(flat ? { x: a - e.width / 2, y: y0 + dy - w / 2, w: Math.abs(x1 - x0) + e.width, h: w } : { x: x0 + dx - w / 2, y: b - e.width / 2, w, h: Math.abs(y1 - y0) + e.width }, e.colour)
  }
  if (e.kind === 'double' || e.kind === 'triple') {
    const w = e.width / (e.kind === 'double' ? 3 : 5)
    for (const by of e.kind === 'double' ? [-w, w] : [-2 * w, 0, 2 * w]) line(by, w)
  } else line(0, e.width)
}

function textOf(p: Para): string {
  const text = [...(p.label?.inline ?? []), { kind: 'text' as const, text: ' ' }, ...p.inline].map((i) => (i.kind === 'text' ? i.text : i.kind === 'tab' || i.kind === 'break' ? ' ' : i.kind === 'number' ? i.said : '')).join('')
  return text.replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** Sets blocks in a box by themselves, for what is written in a shape. */
export function boxer(type: Type): (blocks: readonly Block[], w: number) => { h: number; used: number; paint(pen: Pen, x: number, y: number): Promise<void> } {
  const layout = new Layout(type, { sections: [], evenToo: false }, { pages: '', at: new Map() })
  return (blocks, w) => {
    const set = layout.boxed(blocks, w)
    return {
      h: set.h,
      used: set.used,
      paint: (pen, x, y) => paintBox(set, pen, x, y),
    }
  }
}

/** Lays a document out and draws it. */
export async function layOutFlow(doc: PDFDocument, type: Type, flow: Flowing): Promise<void> {
  let known = { pages: '1', at: new Map<string, string>() }
  let made: Layout
  for (let turn = 0; ; turn++) {
    made = new Layout(type, flow, known)
    made.run()
    const now = { pages: String(made.sheets.length), at: new Map([...made.places].map(([name, s]) => [name, made.sheets[s.sheet].shown])) }
    const settled = !made.asked || (now.pages === known.pages && [...now.at].every(([k, v]) => known.at.get(k) === v) && now.at.size === known.at.size)
    if (settled || turn >= 3) break
    known = now
  }
  const pages: PDFPage[] = made.sheets.map((s) => doc.addPage([s.w, s.h]))
  const N = PDFName.of
  const dest = (at: Spot) => {
    const a = PDFArray.withContext(doc.context)
    for (const v of [pages[at.sheet].ref, N('XYZ'), PDFNumber.of(0), PDFNumber.of(Math.max(0, made.sheets[at.sheet].h - at.y + 4)), PDFNull]) a.push(v)
    return a
  }
  made.onJump = (pen, to, box) => {
    const at = made.places.get(to)
    if (at) pen.jump(box, dest(at))
  }
  for (const [i, s] of made.sheets.entries()) {
    const pen = new Pen(doc, pages[i], type)
    const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order
    if (flow.back) pen.rect({ x: 0, y: 0, w: s.w, h: s.h }, flow.back)
    for (const b of s.back.sort(byOrder)) await b.paint(pen, 0, 0)
    for (const { x, dy, strip } of s.main) await strip.paint(pen, x, dy)
    for (const e of s.edges) await e(pen, 0, 0)
    for (const f of s.front.sort(byOrder)) await f.paint(pen, 0, 0)
    pen.finish()
    // What was drawn is done with: a long document would otherwise be held whole.
    s.back.length = s.main.length = s.front.length = s.edges.length = 0
  }
  outline(doc, made.headings, dest)
}

/** The list of contents a PDF reader shows beside the pages, from the document's headings. */
function outline(doc: PDFDocument, headings: readonly { title: string; level: number; at: Spot }[], dest: (at: Spot) => PDFArray) {
  if (!headings.length) return
  const ctx = doc.context
  const N = PDFName.of
  interface Item {
    ref: PDFRef
    dict: PDFDict
    level: number
    kids: Item[]
  }
  const rootDict = ctx.obj({ Type: 'Outlines' }) as PDFDict
  const root: Item = { ref: ctx.register(rootDict), dict: rootDict, level: 0, kids: [] }
  const open: Item[] = [root]
  for (const h of headings.slice(0, 5000)) {
    while (open.length > 1 && open.at(-1)!.level >= h.level) open.pop()
    const parent = open.at(-1)!
    const dict = ctx.obj({}) as PDFDict
    dict.set(N('Title'), PDFHexString.fromText(h.title))
    dict.set(N('Parent'), parent.ref)
    dict.set(N('Dest'), dest(h.at))
    const item = { ref: ctx.register(dict), dict, level: h.level, kids: [] }
    parent.kids.push(item)
    open.push(item)
  }
  const tie = (i: Item) => {
    if (!i.kids.length) return
    i.dict.set(N('First'), i.kids[0].ref)
    i.dict.set(N('Last'), i.kids.at(-1)!.ref)
    // Closed below the first level, or a long document's list would be as long as itself.
    i.dict.set(N('Count'), PDFNumber.of(i === root ? i.kids.length : -i.kids.length))
    i.kids.forEach((k, n) => {
      if (n) k.dict.set(N('Prev'), i.kids[n - 1].ref)
      if (n < i.kids.length - 1) k.dict.set(N('Next'), i.kids[n + 1].ref)
      tie(k)
    })
  }
  tie(root)
  doc.catalog.set(N('Outlines'), root.ref)
}
