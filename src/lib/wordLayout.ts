// Word (.docx) to PDF, second half: laying the blocks read from the file (wordRead.ts) out on pages, with real,
// selectable text. It runs in the export engine, which already has the PDF library. It is not Word: lines and pages
// break where they break here, and headers, footers, columns and text boxes are not kept.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from '@cantoo/pdf-lib'
import type { Block, Notes, Setup, Span } from './wordRead'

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

interface Piece {
  text: string
  font: PDFFont
  size: number
  width: number
  span: Span
}
type Line = { pieces: Piece[]; width: number; height: number; size: number }

const INK = rgb(0.07, 0.07, 0.09)
const RULE = rgb(0.62, 0.64, 0.68)

class Layout {
  page!: PDFPage
  y = 0
  constructor(
    readonly doc: PDFDocument,
    readonly setup: Setup,
    readonly fonts: Fonts,
    readonly shown: Set<number>,
    readonly notes: Notes,
  ) {
    this.newPage()
  }
  get left() {
    return this.setup.margins.left
  }
  get width() {
    return this.setup.size[0] - this.setup.margins.left - this.setup.margins.right
  }
  get bottom() {
    return this.setup.margins.bottom
  }
  get bodyHeight() {
    return this.setup.size[1] - this.setup.margins.top - this.setup.margins.bottom
  }
  newPage() {
    this.page = this.doc.addPage(this.setup.size)
    this.y = this.setup.size[1] - this.setup.margins.top
  }
  /** Whether the page has anything on it yet. */
  get fresh() {
    return this.y >= this.setup.size[1] - this.setup.margins.top - 0.01
  }
  room(h: number) {
    if (this.y - h < this.bottom && !this.fresh) this.newPage()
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
        const w = last.font.widthOfTextAtSize(trimmed, last.size)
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
      const text = cleanText(span.text, this.shown, this.notes)
      for (const part of text.split(/(\n)/)) {
        if (part === '\n') {
          push()
          continue
        }
        for (const word of part.match(/\S+\s*|\s+/g) ?? []) {
          if (!line.pieces.length && !word.trim()) continue // no spaces at the start of a line
          let w = font.widthOfTextAtSize(word, s)
          const bare = font.widthOfTextAtSize(word.trimEnd(), s)
          if (line.width + bare > width && line.pieces.length) push()
          if (!line.pieces.length && !word.trim()) continue
          if (bare > width) {
            // A word longer than the line: as much as fits on each line.
            let rest = word
            while (rest) {
              let n = rest.length
              while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), s) > width - line.width) n--
              const chunk = rest.slice(0, n)
              line.pieces.push({ text: chunk, font, size: s, width: font.widthOfTextAtSize(chunk, s), span })
              line.width += font.widthOfTextAtSize(chunk, s)
              rest = rest.slice(n)
              if (rest) push()
            }
            continue
          }
          w = font.widthOfTextAtSize(word, s)
          line.pieces.push({ text: word, font, size: s, width: w, span })
          line.width += w
        }
      }
    }
    if (line.pieces.length || !lines.length) push()
    return lines
  }

  drawLine(line: Line, x: number, top: number) {
    const baseline = top - line.size * 0.98
    let cx = x
    for (const p of line.pieces) {
      const y = baseline + (p.span.shift === 'up' ? line.size * 0.35 : p.span.shift === 'down' ? -line.size * 0.15 : 0)
      if (p.text) this.page.drawText(p.text, { x: cx, y, size: p.size, font: p.font, color: INK })
      const thick = Math.max(0.5, p.size / 18)
      if (p.span.underline) this.page.drawLine({ start: { x: cx, y: y - p.size * 0.12 }, end: { x: cx + p.width, y: y - p.size * 0.12 }, thickness: thick, color: INK })
      if (p.span.strike) this.page.drawLine({ start: { x: cx, y: y + p.size * 0.3 }, end: { x: cx + p.width, y: y + p.size * 0.3 }, thickness: thick, color: INK })
      cx += p.width
    }
  }

  para(b: Extract<Block, { kind: 'para' }>, x = this.left, width = this.width) {
    const base = this.setup.base
    const size = b.heading ? base * HEADING_SCALE[b.heading - 1] : base
    const spans = b.heading ? b.spans.map((s) => ({ ...s, bold: true })) : b.spans
    const indent = b.level * base * 1.6
    const lines = this.lines(spans, size, width - indent)
    if (b.heading && !this.fresh) this.y -= size * 0.7
    // Keep a heading with the first line after it: move both if only the heading would fit.
    if (b.heading) this.room(lines.reduce((h, l) => h + l.height, 0) + base * 2.6)
    lines.forEach((line, i) => {
      this.room(line.height)
      if (i === 0 && b.marker) {
        const m = cleanText(b.marker, this.shown, this.notes)
        const f = this.fonts.regular
        this.page.drawText(m, { x: x + indent - f.widthOfTextAtSize(m, size) - size * 0.45, y: this.y - size * 0.98, size, font: f, color: INK })
      }
      this.drawLine(line, x + indent, this.y)
      this.y -= line.height
    })
    this.y -= b.heading ? size * 0.3 : size * 0.55
  }

  async image(b: Extract<Block, { kind: 'image' }>) {
    let img
    try {
      img = b.type === 'image/png' ? await this.doc.embedPng(b.bytes) : b.type === 'image/jpeg' || b.type === 'image/jpg' ? await this.doc.embedJpg(b.bytes) : null
    } catch {
      img = null
    }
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
    this.page.drawImage(img, { x: this.left, y: this.y - h, width: w, height: h })
    this.y -= h + this.setup.base * 0.55
  }

  table(b: Extract<Block, { kind: 'table' }>) {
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
        for (const blk of c.blocks) {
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
        for (const c of row) for (const blk of c.blocks) if (blk.kind === 'para') this.para(blk)
        continue
      }
      this.room(height)
      const top = this.y
      for (const c of cells) {
        let y = top - pad
        for (const l of c.lines) {
          if (l.marker) {
            const m = cleanText(l.marker, this.shown, this.notes)
            this.page.drawText(m, { x: this.left + c.x + pad + l.indent - this.fonts.regular.widthOfTextAtSize(m, size) - size * 0.4, y: y - size * 0.98, size, font: this.fonts.regular, color: INK })
          }
          this.drawLine(l.line, this.left + c.x + pad + l.indent, y)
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
  for (const b of blocks) {
    if (b.kind === 'para') layout.para(b)
    else if (b.kind === 'image') await layout.image(b)
    else if (b.kind === 'table') layout.table(b)
    else if (!layout.fresh) layout.newPage()
  }
  return { bytes: await doc.save(), notes }
}

