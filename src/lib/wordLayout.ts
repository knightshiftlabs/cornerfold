// Word (.docx) to PDF, second half: laying the blocks read from the file (wordRead.ts) out on pages, with real,
// selectable text. It runs in the export engine, which already has the PDF library. It is not Word: lines and pages
// break where they break here, and columns and text boxes are not kept. Each section keeps its own page size and
// margins, and headers and footers are drawn as text, with page numbers. Text in scripts the standard PDF fonts
// lack (Hindi, Chinese, Arabic and the rest) is drawn with the device's own fonts, still selectable (scriptText.ts).

import { PDFDocument, StandardFonts, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, rgb, type PDFFont, type PDFPage } from '@cantoo/pdf-lib'
import type { Block, Edge, Notes, Section, Setup, Span } from './wordRead'
import { RTL, drawDeviceText, measure, type Look } from './scriptText'
import type { Pictures } from './paint'
import { MOST_PAGES, TOO_LONG } from './fileTrouble'

/** Word's own word for these is "style": the size headings get over the body text, from the largest down. */
const HEADING_SCALE = [1.8, 1.45, 1.25, 1.1, 1, 1]

/** Characters the standard PDF fonts can't show, mapped to ones they can; anything left becomes "?". */
const STAND_INS: Record<string, string> = {
  '\t': '    ', '‑': '-', '‐': '-', '−': '-', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
  ' ': ' ', '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≠': '!=', '­': '',
  '​': '', '‌': '', '‍': '', '﻿': '', '⁠': '', '●': '•', '▪': '•', '◦': '•',
  '': '•', '✓': 'v', '✔': 'v',
}

// ---- Laying it out ------------------------------------------------------------------------------------------

interface Fonts {
  regular: PDFFont
  bold: PDFFont
  italic: PDFFont
  boldItalic: PDFFont
}
const pick = (f: Fonts, s: Span) => (s.bold ? (s.italic ? f.boldItalic : f.bold) : s.italic ? f.italic : f.regular)


/** Text the standard fonts can show: known stand-ins, then "?" for anything else, counted. */
export function cleanText(text: string, shown: Set<number>, notes: Notes): string {
  let out = ''
  for (const ch of text.normalize('NFC')) {
    if (ch === '\n' || shown.has(ch.codePointAt(0)!)) out += ch
    else if (ch in STAND_INS) out += STAND_INS[ch]
    else {
      out += '?'
      notes.replaced++
    }
  }
  return out
}

/**
 * The text split into what the standard font writes (with stand-ins such as "->" for "→") and what the device's
 * fonts draw instead.
 */
export function runs(text: string, shown: Set<number>): { text: string; device: boolean }[] {
  const out: { text: string; device: boolean }[] = []
  for (const ch of text.normalize('NFC')) {
    const device = !(ch === '\n' || shown.has(ch.codePointAt(0)!) || ch in STAND_INS)
    // Spaces join whichever run they sit in, so a sentence in one script stays one run.
    const t = device ? ch : ch in STAND_INS && !shown.has(ch.codePointAt(0)!) ? STAND_INS[ch] : ch
    const last = out[out.length - 1]
    if (last && (last.device === device || (ch === ' ' && last.device))) last.text += t
    else out.push({ text: t, device })
  }
  return out
}

interface Piece {
  text: string
  font: PDFFont
  size: number
  width: number
  span: Span
  /** How the device draws it, for text the standard font can't write. */
  device?: Look
}
const widthOf = (p: Pick<Piece, 'font' | 'size' | 'device'>, text: string) => (p.device ? measure(text, p.device) : p.font.widthOfTextAtSize(text, p.size))
type Line = { pieces: Piece[]; width: number; height: number; size: number }

const INK = rgb(0.07, 0.07, 0.09)
const RULE = rgb(0.62, 0.64, 0.68)

/** Blocks with any text boxes opened up into their contents (inside a table cell, a frame would only crowd it). */
const flat = (blocks: Block[]): Block[] => blocks.flatMap((b) => (b.kind === 'box' ? flat(b.blocks) : [b]))

/**
 * The most of `count` things that still fit. Looks at a few, then twice as many, then narrows down, so a line of a word
 * of millions of letters costs no more than a line of a short one.
 */
export function mostThatFit(count: number, fits: (n: number) => boolean): number {
  let [yes, no] = [0, 1]
  while (no <= count && fits(no)) (yes = no), (no *= 2)
  no = Math.min(no, count + 1)
  while (no - yes > 1) {
    const mid = (yes + no) >> 1
    if (fits(mid)) yes = mid
    else no = mid
  }
  return yes
}

class Layout {
  page!: PDFPage
  y = 0
  /** The section being laid out, and each page's section and number, for headers and footers. */
  section: Section
  sectionIndex = 0
  pages: { page: PDFPage; section: number; number: number; firstOfSection: boolean }[] = []
  /** The column being filled, where this band of columns starts down the page, and where each earlier column ended. */
  col = 0
  top = 0
  ends: number[] = []
  /** How far a text box being drawn keeps its contents in from the column's sides. */
  inset = { left: 0, right: 0 }
  constructor(
    readonly doc: PDFDocument,
    readonly setup: Setup,
    readonly fonts: Fonts,
    readonly shown: Set<number>,
    readonly notes: Notes,
  ) {
    this.section = setup.sections[0] ?? { size: setup.size, margins: setup.margins, header: 36, footer: 36, start: 'page', titlePage: false, columns: [], headers: {}, footers: {} }
    this.newPage(true)
  }
  get left() {
    let x = this.section.margins.left
    for (const c of this.section.columns.slice(0, this.col)) x += c.width + c.gap
    return x + this.inset.left
  }
  get width() {
    return this.columnWidth - this.inset.left - this.inset.right
  }
  get columnWidth() {
    return this.section.columns[this.col]?.width ?? this.section.size[0] - this.section.margins.left - this.section.margins.right
  }
  get pageTop() {
    return this.section.size[1] - this.section.margins.top
  }
  get bottom() {
    return this.section.margins.bottom
  }
  get bodyHeight() {
    return this.section.size[1] - this.section.margins.top - this.section.margins.bottom
  }
  newPage(firstOfSection = false) {
    if (this.pages.length >= MOST_PAGES) throw new Error(TOO_LONG)
    const last = this.pages[this.pages.length - 1]
    const number = firstOfSection && this.section.restart !== undefined ? this.section.restart : (last?.number ?? 0) + 1
    this.page = this.doc.addPage(this.section.size)
    this.pages.push({ page: this.page, section: this.sectionIndex, number, firstOfSection })
    this.y = this.top = this.pageTop
    this.col = 0
    this.ends = []
  }
  /** Whether the column being filled has anything in it yet. */
  get fresh() {
    return this.y >= this.top - 0.01
  }
  /** Whether the page has anything on it yet. */
  get pageFresh() {
    return this.col === 0 && this.top >= this.pageTop - 0.01 && this.fresh
  }
  /** On to the next column, or the next page after the last one. */
  nextColumn() {
    if (this.col < this.section.columns.length - 1) {
      this.ends.push(this.y)
      this.col++
      this.y = this.top
    } else this.newPage()
  }

  /** A new section: its own page size and margins, on a new page unless it carries on the same one. */
  startSection(index: number) {
    const next = this.setup.sections[index]
    if (!next) return
    const sameSize = next.size[0] === this.section.size[0] && next.size[1] === this.section.size[1]
    const fresh = this.pageFresh
    this.section = next
    this.sectionIndex = index
    if (next.start === 'continuous' && sameSize && !fresh) {
      // Carries on down the same page, below everything so far, in its own columns.
      this.y = this.top = Math.min(this.y, ...this.ends)
      this.col = 0
      this.ends = []
      return
    }
    // An empty page left by the section before is used rather than kept blank.
    if (fresh) {
      this.doc.removePage(this.doc.getPageCount() - 1)
      this.pages.pop()
    }
    this.newPage(true)
    // A section that starts on an even or odd page gets a blank page before it when needed.
    const n = this.pages[this.pages.length - 1].number
    if ((next.start === 'even' && n % 2) || (next.start === 'odd' && !(n % 2))) {
      this.pages[this.pages.length - 1].firstOfSection = false
      this.newPage()
      this.pages[this.pages.length - 1].firstOfSection = true
    }
  }

  /** Headers and footers on every page, once the number of pages is known. */
  async edges() {
    const total = this.pages.length
    const size = this.setup.base * 0.9
    for (const p of this.pages) {
      const sec = this.setup.sections[p.section]
      if (!sec) continue
      const which = (e: Section['headers']) => (sec.titlePage && p.firstOfSection ? e.first : this.setup.evenAndOdd && p.number % 2 === 0 ? (e.even ?? e.default) : e.default)
      const fill = (t: string) => t.replace(/\u0001P\u0001/g, String(p.number)).replace(/\u0001N\u0001/g, String(total))
      const draw = async (edge: Edge | undefined, top: boolean) => {
        if (!edge?.length) return
        const lead = size * 1.25
        for (const [i, line] of edge.entries()) {
          const y = top ? sec.size[1] - sec.header - size * 0.98 - i * lead : sec.footer + (edge.length - 1 - i) * lead + size * 0.22
          const right = sec.size[0] - sec.margins.right
          await this.text(fill(line.left), size, sec.margins.left, y, 'left', p.page)
          await this.text(fill(line.center), size, (sec.margins.left + right) / 2, y, 'center', p.page)
          await this.text(fill(line.right), size, right, y, 'right', p.page)
        }
      }
      await draw(which(sec.headers), true)
      await draw(which(sec.footers), false)
    }
  }

  /** A short line of plain text at `x`, lined up on its left, middle or right; in any script. */
  async text(text: string, size: number, x: number, y: number, align: 'left' | 'center' | 'right', page = this.page) {
    if (!text.trim()) return
    const device = runs(text, this.shown).some((r) => r.device)
    const look = { size, serif: this.setup.serif }
    const clean = device ? text : cleanText(text, this.shown, this.notes)
    const w = device ? measure(text, look) : this.fonts.regular.widthOfTextAtSize(clean, size)
    const at = align === 'left' ? x : align === 'center' ? x - w / 2 : x - w
    if (device) await drawDeviceText(this.doc, page, text, { ...look, color: [INK.red, INK.green, INK.blue] }, { x: at, y })
    else page.drawText(clean, { x: at, y, size, font: this.fonts.regular, color: INK })
  }
  room(h: number) {
    // A column that starts part way down a page (below a section on the same page) moves on even when empty.
    if (this.y - h < this.bottom && (!this.fresh || this.top < this.pageTop - 0.01)) this.nextColumn()
  }

  /** Breaks spans into lines no wider than `width`, splitting at spaces, and inside a word only if it has to. */
  lines(spans: Span[], size: number, width: number): Line[] {
    const lines: Line[] = []
    let line: Line = { pieces: [], width: 0, height: size * 1.25, size }
    const push = () => {
      // A space at the end of a line takes no room.
      const last = line.pieces[line.pieces.length - 1]
      if (last && /\s$/.test(last.text)) {
        const trimmed = last.text.replace(/\s+$/, '')
        const w = widthOf(last, trimmed)
        line.width -= last.width - w
        last.text = trimmed
        last.width = w
      }
      lines.push(line)
      line = { pieces: [], width: 0, height: size * 1.25, size }
    }
    for (const span of spans) {
      const font = pick(this.fonts, span)
      const s = span.shift ? size * 0.7 : size
      for (const run of runs(span.text, this.shown)) {
        const how = { font, size: s, device: run.device ? { size: s, bold: span.bold, italic: span.italic, serif: this.setup.serif } : undefined }
        const wid = (t: string) => widthOf(how, t)
        for (const part of run.text.split(/(\n)/)) {
          if (part === '\n') {
            push()
            continue
          }
          // Words, at spaces; Chinese and Japanese have none, so a long run breaks between any two characters.
          for (const word of part.match(/\S+\s*|\s+/g) ?? []) {
            if (!line.pieces.length && !word.trim()) continue // no spaces at the start of a line
            const bare = wid(word.trimEnd())
            if (line.width + bare > width && line.pieces.length && !(run.device && /[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff]/.test(word))) push()
            if (!line.pieces.length && !word.trim()) continue
            if (line.width + bare > width) {
              // More than the line holds: as much as fits on each line.
              const chars = [...word]
              for (let at = 0; at < chars.length; ) {
                const first = (n: number) => chars.slice(at, at + n).join('')
                const n = mostThatFit(chars.length - at, (k) => wid(first(k)) <= width - line.width)
                if (!n && line.pieces.length) {
                  push()
                  continue
                }
                const chunk = first(n || 1)
                const cw = wid(chunk)
                line.pieces.push({ text: chunk, ...how, width: cw, span })
                line.width += cw
                at += n || 1
                if (at < chars.length) push()
              }
              continue
            }
            const w = wid(word)
            line.pieces.push({ text: word, ...how, width: w, span })
            line.width += w
          }
        }
      }
    }
    if (line.pieces.length || !lines.length) push()
    return lines
  }

  async drawLine(line: Line, x: number, top: number) {
    const baseline = top - line.size * 0.98
    let cx = x
    // Neighbouring pieces the device draws in the same style are drawn as one: fewer pictures, and a sentence
    // written right to left (Arabic, Hebrew) comes out in its own order.
    const pieces: Piece[] = []
    for (const p of line.pieces) {
      const last = pieces[pieces.length - 1]
      if (last?.device && p.device && JSON.stringify([last.device, last.span.shift, last.span.underline, last.span.strike]) === JSON.stringify([p.device, p.span.shift, p.span.underline, p.span.strike])) {
        pieces[pieces.length - 1] = { ...last, text: last.text + p.text, width: last.width + p.width }
      } else pieces.push({ ...p })
    }
    for (const p of pieces) {
      const y = baseline + (p.span.shift === 'up' ? line.size * 0.35 : p.span.shift === 'down' ? -line.size * 0.15 : 0)
      if (p.device && p.text.trim()) await drawDeviceText(this.doc, this.page, p.text, { ...p.device, color: [INK.red, INK.green, INK.blue] }, { x: cx, y })
      else if (p.text) this.page.drawText(p.text, { x: cx, y, size: p.size, font: p.font, color: INK })
      const thick = Math.max(0.5, p.size / 18)
      if (p.span.underline) this.page.drawLine({ start: { x: cx, y: y - p.size * 0.12 }, end: { x: cx + p.width, y: y - p.size * 0.12 }, thickness: thick, color: INK })
      if (p.span.strike) this.page.drawLine({ start: { x: cx, y: y + p.size * 0.3 }, end: { x: cx + p.width, y: y + p.size * 0.3 }, thickness: thick, color: INK })
      cx += p.width
    }
  }

  /** A list's number or bullet, ending at `right`; numbering in another script (一、, १.) is drawn by the device. */
  marker(text: string, size: number, right: number, y: number) {
    return this.text(text, size, right, y, 'right')
  }

  /** A paragraph, at `x` if given, otherwise at the left of whichever column each line lands in. */
  async para(b: Extract<Block, { kind: 'para' }>, at?: number, width = this.width) {
    const base = this.setup.base
    const size = b.heading ? base * HEADING_SCALE[b.heading - 1] : base
    const spans = b.heading ? b.spans.map((s) => ({ ...s, bold: true })) : b.spans
    const indent = b.level * base * 1.6
    const lines = this.lines(spans, size, width - indent)
    const rtl = RTL.test(spans.map((s) => s.text).join(''))
    if (b.heading && !this.fresh) this.y -= size * 0.7
    // Keep a heading with the first line after it: move both if only the heading would fit.
    if (b.heading) this.room(lines.reduce((h, l) => h + l.height, 0) + base * 2.6)
    for (const [i, line] of lines.entries()) {
      this.room(line.height)
      const x = at ?? this.left
      if (i === 0 && b.marker) {
        await this.marker(b.marker, size, x + indent - size * 0.45, this.y - size * 0.98)
      }
      // A paragraph in Arabic or Hebrew lines up on the right, as it reads.
      await this.drawLine(line, rtl ? x + width - line.width : x + indent, this.y)
      this.y -= line.height
    }
    this.y -= b.heading ? size * 0.3 : size * 0.55
  }

  async block(b: Block) {
    if (b.kind === 'para') await this.para(b)
    else if (b.kind === 'image') await this.image(b)
    else if (b.kind === 'table') await this.table(b)
    else if (b.kind === 'box') await this.box(b)
    else if (b.kind === 'section') this.startSection(b.index)
    else if (b.kind === 'column') this.nextColumn()
    else if (!this.pageFresh) this.newPage()
  }

  /**
   * A text box: its contents in the flow, inside a thin frame as wide as the box was (at most the column). Where it
   * runs on to another page, each part gets its own frame.
   */
  async box(b: Extract<Block, { kind: 'box' }>) {
    const pad = 6
    const width = Math.min(b.width > 0 ? b.width + 2 * pad : this.width, this.width)
    const saved = { ...this.inset }
    this.room(this.setup.base * 1.25 + 2 * pad)
    let start = { page: this.page, x: this.left, top: this.y }
    this.y -= pad
    this.inset = { left: saved.left + pad, right: saved.right + (this.width - width) + pad }
    for (const inner of b.blocks) {
      const before = { page: this.page, col: this.col, y: this.y }
      await this.block(inner)
      // Moved on to another column or page: close the frame where it was and open one at the top of the new place.
      if (this.page !== before.page || this.col !== before.col) {
        start.page.drawRectangle({ x: start.x, y: this.bottom, width, height: start.top - this.bottom, borderColor: RULE, borderWidth: 0.6 })
        start = { page: this.page, x: this.left - this.inset.left + saved.left, top: this.top }
      }
    }
    this.y -= pad / 2
    this.inset = saved
    this.page.drawRectangle({ x: start.x, y: this.y, width, height: start.top - this.y, borderColor: RULE, borderWidth: 0.6 })
    this.y -= this.setup.base * 0.6
  }

  private pictures: Promise<Pictures> | undefined
  private seen = 0
  async image(b: Extract<Block, { kind: 'image' }>) {
    // Any kind the browser knows, and the old Windows drawings it doesn't.
    this.pictures ??= import('./paint').then(async ({ Pictures }) => new Pictures(this.doc, new (await import('./textSet')).Type(this.doc)))
    const img = await (await this.pictures).get(String(this.seen++), b.bytes)
    if (!img) {
      this.notes.pictures++
      return
    }
    // At the size the document shows it, or else at 96 to the inch as Word shows an unscaled picture; never wider
    // than the text or taller than a page.
    let [w, h] = b.size ?? [img.width * 0.75, img.height * 0.75]
    const scale = Math.min(1, this.width / w, (this.bodyHeight * 0.9) / h)
    w *= scale
    h *= scale
    this.room(h + 6)
    const name = this.page.node.newXObject('Picture', img.ref)
    this.page.pushOperators(pushGraphicsState(), concatTransformationMatrix(w, 0, 0, h, this.left, this.y - h), drawObject(name), popGraphicsState())
    this.y -= h + this.setup.base * 0.55
  }

  async table(b: Extract<Block, { kind: 'table' }>) {
    const cols = Math.max(...b.rows.map((r) => r.reduce((n, c) => n + c.span, 0)))
    const colWidth = this.width / cols
    const pad = 4
    const size = this.setup.base * 0.92
    for (const row of b.rows) {
      // Each cell's lines, measured before anything is drawn, so the row is as tall as its tallest cell.
      let x = 0
      const cells = row.map((c) => {
        const w = colWidth * c.span
        const lines: { line: Line; indent: number; marker?: string; gap: number }[] = []
        for (const blk of flat(c.blocks)) {
          if (blk.kind !== 'para') continue
          const indent = blk.level * size * 1.6
          const ls = this.lines(blk.spans, size, w - 2 * pad - indent)
          ls.forEach((line, i) => lines.push({ line, indent, marker: i === 0 ? blk.marker : undefined, gap: i === ls.length - 1 ? size * 0.3 : 0 }))
        }
        const cell = { x, w, lines, height: lines.reduce((h, l) => h + l.line.height + l.gap, 0) + 2 * pad }
        x += w
        return cell
      })
      const height = Math.max(size * 1.25 + 2 * pad, ...cells.map((c) => c.height))
      if (height > this.bodyHeight) {
        // A row taller than a page: its cells' text one after another instead, so none of it is lost.
        for (const c of row) for (const blk of flat(c.blocks)) if (blk.kind === 'para') await this.para(blk)
        continue
      }
      this.room(height)
      const top = this.y
      for (const c of cells) {
        let y = top - pad
        for (const l of c.lines) {
          if (l.marker) {
            await this.marker(l.marker, size, this.left + c.x + pad + l.indent - size * 0.4, y - size * 0.98)
          }
          await this.drawLine(l.line, this.left + c.x + pad + l.indent, y)
          y -= l.line.height + l.gap
        }
        this.page.drawRectangle({ x: this.left + c.x, y: top - height, width: c.w, height, borderColor: RULE, borderWidth: 0.6 })
      }
      this.y -= height
    }
    this.y -= this.setup.base * 0.6
  }
}

/** Fonts that look like the document's: Times for a serif body, Helvetica for anything else. */
async function embedFonts(doc: PDFDocument, serif: boolean): Promise<Fonts> {
  const F = StandardFonts
  const [regular, bold, italic, boldItalic] = await Promise.all(
    (serif ? [F.TimesRoman, F.TimesRomanBold, F.TimesRomanItalic, F.TimesRomanBoldItalic] : [F.Helvetica, F.HelveticaBold, F.HelveticaOblique, F.HelveticaBoldOblique]).map((f) => doc.embedFont(f)),
  )
  return { regular, bold, italic, boldItalic }
}

export async function layOut(blocks: Block[], setup: Setup): Promise<{ bytes: Uint8Array; notes: Notes }> {
  // No title, creator or producer: like every Cornerfold file, it carries no details nobody chose to add.
  const doc = await PDFDocument.create({ updateMetadata: false })
  const fonts = await embedFonts(doc, setup.serif)
  const shown = new Set(fonts.regular.getCharacterSet())
  const notes: Notes = { replaced: 0, pictures: 0 }
  const layout = new Layout(doc, setup, fonts, shown, notes)
  for (const b of blocks) await layout.block(b)
  await layout.edges()
  return { bytes: await doc.save(), notes }
}

