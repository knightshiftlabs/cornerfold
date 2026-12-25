// Word (.docx) to PDF, first half: reading. mammoth reads the document's content (headings, paragraphs, lists,
// tables, pictures) and this file turns it into plain blocks, with the page size and font the file asks for. The
// export engine then lays the blocks out on pages (wordLayout.ts), with the PDF library it already has. Loaded only
// when a Word file is added, so the start of the app does not carry it.

export { isOldOffice } from './package'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { LABEL_MARK, readLists, readStyleNumbering, writeLabels } from './wordNumbering'
import { boundedZip, ZipTooLargeError } from './safeZip'
import JSZip from 'jszip'
import mammoth from 'mammoth'

// ---- What a document is made of, once read -----------------------------------------------------------------

export interface Span {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** Raised or lowered, smaller: footnote marks, x², H₂O. */
  shift?: 'up' | 'down'
}
export type Block =
  | { kind: 'para'; spans: Span[]; level: number; heading?: number; marker?: string }
  | { kind: 'image'; bytes: Uint8Array; type: string; /** The size Word shows it at, in points, when known. */ size?: [number, number] }
  | { kind: 'table'; rows: { span: number; blocks: Block[] }[][] }
  | { kind: 'break' }
  /** Where a new section of the document starts: its page size, margins, headers and footers (Setup.sections). */
  | { kind: 'section'; index: number }
  /** Where the document breaks to the next column. */
  | { kind: 'column' }
  /** A text box's contents, drawn in a frame `width` points wide (0: as wide as the text). */
  | { kind: 'box'; width: number; blocks: Block[] }

/** Where a text box starts and ends, while reading; folded into a 'box' block (see fold). */
type BoxEdge = { kind: 'boxStart'; width: number } | { kind: 'boxEnd' }
type Read = Block | BoxEdge

const SKIP_TAGS = new Set(['script', 'style'])
const INLINE: Record<string, Partial<Span>> = {
  strong: { bold: true }, b: { bold: true }, em: { italic: true }, i: { italic: true }, u: { underline: true },
  s: { strike: true }, del: { strike: true }, sup: { shift: 'up' }, sub: { shift: 'down' },
}

type El = { nodeType: number; nodeName: string; childNodes: ArrayLike<El>; nodeValue: string | null; getAttribute(n: string): string | null }
const kids = (e: El) => Array.from(e.childNodes)
const tag = (e: El) => e.nodeName.toLowerCase()

/** The size each picture is shown at, by its number in the document; set while blocks are being read. */
let shownSizes: readonly ([number, number] | null)[] = []

/**
 * Turns the HTML mammoth writes into blocks. mammoth's HTML is well formed, so it is read as XML. `sizes` gives the
 * size Word shows each picture at, by the number written in its alt text (see readWord).
 */
export function htmlToBlocks(html: string, sizes: readonly ([number, number] | null)[] = []): Block[] {
  const doc = new DOMParser({ errorHandler: () => {} }).parseFromString(`<root>${html}</root>`, 'text/xml') as unknown as { documentElement: El }
  const out: Block[] = []
  shownSizes = sizes
  try {
    walkBlocks(doc.documentElement, 0, out)
  } finally {
    shownSizes = []
  }
  return fold(out)
}

/** Gathers what sits between a text box's start and end into one 'box' block (boxes can hold boxes). */
function fold(blocks: Read[]): Block[] {
  const stack: { width: number; blocks: Block[] }[] = [{ width: 0, blocks: [] }]
  for (const b of blocks) {
    if (b.kind === 'boxStart') stack.push({ width: b.width, blocks: [] })
    else if (b.kind === 'boxEnd') {
      if (stack.length > 1) {
        const box = stack.pop()!
        if (box.blocks.length) stack[stack.length - 1].blocks.push({ kind: 'box', width: box.width, blocks: box.blocks })
      }
    } else stack[stack.length - 1].blocks.push(b)
  }
  // A box left open (its end lost) keeps its text.
  while (stack.length > 1) {
    const box = stack.pop()!
    if (box.blocks.length) stack[stack.length - 1].blocks.push({ kind: 'box', width: box.width, blocks: box.blocks })
  }
  return stack[0].blocks
}

function walkBlocks(parent: El, level: number, out: Block[]) {
  let loose: Span[] = [] // text sitting directly in a container, outside any paragraph
  const flush = () => {
    if (loose.some((s) => s.text.trim())) out.push({ kind: 'para', spans: loose, level })
    loose = []
  }
  for (const node of kids(parent)) {
    if (node.nodeType === 3) {
      loose.push({ text: node.nodeValue ?? '' })
      continue
    }
    if (node.nodeType !== 1) continue
    const t = tag(node)
    if (SKIP_TAGS.has(t)) continue
    const h = /^h([1-6])$/.exec(t)
    if (t === 'p' || h) {
      flush()
      paragraph(node, level, out, h ? Number(h[1]) : undefined)
    } else if (t === 'ul' || t === 'ol') {
      flush()
      list(node, level, t === 'ol', out)
    } else if (t === 'table') {
      flush()
      table(node, out)
    } else if (t === 'hr') {
      flush()
      out.push({ kind: 'break' })
    } else if (t === 'img') {
      flush()
      image(node, out)
    } else if (t === 'br') loose.push({ text: '\n' })
    else if (INLINE[t] || t === 'a' || t === 'span') loose.push(...inline(node, {}, out))
    else {
      flush()
      walkBlocks(node, level, out) // div, blockquote, anything else: its contents
    }
  }
  flush()
}

/** A paragraph's text, with any pictures or page breaks in it after it. */
function paragraph(node: El, level: number, out: Block[], heading?: number, marker?: string) {
  const pictures: Block[] = []
  let spans = inline(node, {}, pictures)
  const all = spans.map((s) => s.text).join('')
  const section = SECTION_MARK.exec(all)
  if (section) return void out.push({ kind: 'section', index: Number(section[1]) })
  const box = BOX_START.exec(all)
  if (box) return void (out as Read[]).push({ kind: 'boxStart', width: Number(box[1]) })
  if (all === BOX_END) return void (out as Read[]).push({ kind: 'boxEnd' })
  // The label Word shows for a numbered paragraph (see prepare): the list's marker, or, for a paragraph numbered
  // outside a list (often a heading, "2.1 Scope"), the start of its text.
  const label = new RegExp(`^${LABEL_MARK}([^${LABEL_MARK}]*)${LABEL_MARK}`).exec(all)
  if (label) {
    spans = cut(spans, label[0].length)
    if (marker !== undefined) marker = label[1]
    else if (label[1].trim()) spans = [{ ...spans[0], text: `${label[1]} ` }, ...spans]
  }
  // Column breaks split the paragraph where they are.
  const parts: Span[][] = [[]]
  for (const sp of spans)
    sp.text.split(COLUMN_MARK).forEach((text, i) => {
      if (i > 0) parts.push([])
      if (text) parts[parts.length - 1].push({ ...sp, text })
    })
  parts.forEach((part, i) => {
    if (i > 0) out.push({ kind: 'column' })
    const m = i === 0 ? marker : undefined
    if (part.some((x) => x.text.trim()) || m !== undefined) out.push({ kind: 'para', spans: part, level, heading, marker: m })
  })
  out.push(...pictures)
}

/** The spans without their first `n` characters. */
function cut(spans: Span[], n: number): Span[] {
  const out: Span[] = []
  for (const s of spans) {
    if (n >= s.text.length) {
      n -= s.text.length
      continue
    }
    out.push(n ? { ...s, text: s.text.slice(n) } : s)
    n = 0
  }
  return out
}

function inline(node: El, style: Partial<Span>, pictures: Block[]): Span[] {
  const spans: Span[] = []
  for (const n of kids(node)) {
    if (n.nodeType === 3) spans.push({ ...style, text: n.nodeValue ?? '' })
    else if (n.nodeType === 1) {
      const t = tag(n)
      if (t === 'br') spans.push({ ...style, text: '\n' })
      else if (t === 'img') image(n, pictures)
      else if (t === 'hr') pictures.push({ kind: 'break' }) // a page break mapped by the style map sits inside a paragraph
      else if (!SKIP_TAGS.has(t)) spans.push(...inline(n, { ...style, ...INLINE[t] }, pictures))
    }
  }
  return spans
}

function list(node: El, level: number, numbered: boolean, out: Block[]) {
  let n = 0
  for (const li of kids(node)) {
    if (li.nodeType !== 1 || tag(li) !== 'li') continue
    n++
    const marker = numbered ? `${n}.` : level % 2 ? '–' : '•'
    // An item is its own text, then any lists or tables inside it, one level in.
    const text: El[] = []
    const inner: El[] = []
    for (const c of kids(li)) (c.nodeType === 1 && ['ul', 'ol', 'table', 'p'].includes(tag(c)) ? inner : text).push(c)
    const firstP = !text.some((c) => c.nodeType === 1 || (c.nodeValue ?? '').trim()) ? inner.findIndex((c) => tag(c) === 'p') : -1
    const own = firstP >= 0 ? inner.splice(firstP, 1)[0] : ({ childNodes: text, nodeName: 'p', nodeType: 1, nodeValue: null, getAttribute: () => null } as El)
    paragraph(own, level + 1, out, undefined, marker)
    walkBlocks({ childNodes: inner, nodeName: 'div', nodeType: 1, nodeValue: null, getAttribute: () => null }, level + 1, out)
  }
}

function table(node: El, out: Block[]) {
  const rows: { span: number; blocks: Block[] }[][] = []
  const collect = (e: El) => {
    for (const c of kids(e)) {
      if (c.nodeType !== 1) continue
      const t = tag(c)
      if (t === 'tr') {
        const row: { span: number; blocks: Block[] }[] = []
        for (const cell of kids(c)) {
          if (cell.nodeType !== 1 || !['td', 'th'].includes(tag(cell))) continue
          const blocks: Block[] = []
          walkBlocks(cell, 0, blocks)
          blocks.splice(0, blocks.length, ...fold(blocks))
          if (tag(cell) === 'th') for (const b of blocks) if (b.kind === 'para') b.spans = b.spans.map((s) => ({ ...s, bold: true }))
          row.push({ span: Math.max(1, Number(cell.getAttribute('colspan')) || 1), blocks })
        }
        if (row.length) rows.push(row)
      } else if (['thead', 'tbody', 'tfoot'].includes(t)) collect(c)
    }
  }
  collect(node)
  if (rows.length) out.push({ kind: 'table', rows })
}

function image(node: El, out: Block[]) {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(node.getAttribute('src') ?? '')
  if (!m) return
  const bin = atob(m[2])
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const size = shownSizes[Number(node.getAttribute('alt'))]
  out.push({ kind: 'image', bytes, type: m[1].toLowerCase(), ...(size ? { size } : {}) })
}

const EMU_PER_POINT = 12700

/**
 * The size each picture in the body is shown at, in points, in document order. Word keeps it next to the picture
 * (wp:extent for current files, a VML style for old ones), apart from the picture's own pixel size. Charts and
 * drawn shapes, which mammoth leaves out, are not counted.
 */
export async function readPictureSizes(zip: JSZip): Promise<([number, number] | null)[]> {
  const text = await zip.file('word/document.xml')?.async('string')
  if (!text) return []
  const doc = new DOMParser({ errorHandler: () => {} }).parseFromString(text, 'text/xml') as unknown as Document
  const sizes: ([number, number] | null)[] = []
  const walk = (e: Element) => {
    const name = e.nodeName
    if ((name === 'wp:inline' || name === 'wp:anchor') && e.getElementsByTagName('a:blip').length) {
      const ext = e.getElementsByTagName('wp:extent')[0]
      const w = Number(ext?.getAttribute('cx')) / EMU_PER_POINT
      const h = Number(ext?.getAttribute('cy')) / EMU_PER_POINT
      sizes.push(w > 0 && h > 0 ? [w, h] : null)
      return
    }
    if (name === 'mc:Choice') return // mammoth reads the fallback of such alternatives, so only it counts
    if (name === 'v:shape' && e.getElementsByTagName('v:imagedata').length) {
      const style = e.getAttribute('style') ?? ''
      const get = (k: string) => {
        const m = new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([\\d.]+)(pt|in|px|cm|mm)?`).exec(style)
        if (!m) return 0
        const unit = { pt: 1, in: 72, px: 0.75, cm: 72 / 2.54, mm: 72 / 25.4 }[m[2] ?? 'pt'] ?? 1
        return Number(m[1]) * unit
      }
      const w = get('width')
      const h = get('height')
      sizes.push(w > 0 && h > 0 ? [w, h] : null)
      return
    }
    for (const c of Array.from(e.childNodes)) if (c.nodeType === 1) walk(c as Element)
  }
  const body = doc.getElementsByTagName('w:body')[0]
  if (body) walk(body)
  return sizes
}

// ---- The page the document asks for ------------------------------------------------------------------------

/** One line of a header or footer: what sits on the left, in the middle and on the right. */
export interface EdgeLine {
  left: string
  center: string
  right: string
}
/** A header or footer, by line. `\u0001P\u0001` stands for the page number and `\u0001N\u0001` for the page count. */
export type Edge = EdgeLine[]
export interface Edges {
  default?: Edge
  first?: Edge
  even?: Edge
}

/** A part of the document with its own page size and margins, headers and footers. */
export interface Section {
  /** Width and height in points. */
  size: [number, number]
  margins: { top: number; right: number; bottom: number; left: number }
  /** How far headers sit from the top of the page, and footers from the bottom, in points. */
  header: number
  footer: number
  /** How the section starts: on a new page (the usual), on the same page, or on the next even or odd page. */
  start: 'page' | 'continuous' | 'even' | 'odd'
  /** The page number the section's first page gets, when it starts the count again. */
  restart?: number
  /** The first page has its own header and footer (often none). */
  titlePage: boolean
  /** Columns of text: each one's width and the gap after it, in points. One column fills the page between margins. */
  columns: { width: number; gap: number }[]
  headers: Edges
  footers: Edges
}

export interface Setup {
  /** The first section's page, kept for the layout of anything before the first section break. */
  size: [number, number]
  margins: { top: number; right: number; bottom: number; left: number }
  /** Body text size in points. */
  base: number
  serif: boolean
  /** Every section, in order; the blocks mark where each one after the first starts. */
  sections: Section[]
  /** Even pages have their own headers and footers. */
  evenAndOdd: boolean
}

const A4: [number, number] = [595.28, 841.89]
const twips = (v: string | null | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) / 20 : fallback)
/** An attribute's value, or null when it isn't there (some XML readers give "" for that). */
const attr = (e: Element | null | undefined, name: string) => e?.getAttribute(`w:${name}`) || null
/** The first child element with this name (not any deeper one, as getElementsByTagName finds). */
const child = (e: Element | null | undefined, name: string) => (e ? (Array.from(e.childNodes).find((c) => c.nodeName === name) as Element | undefined) : undefined)
const xml = (text: string) => new DOMParser({ errorHandler: () => {} }).parseFromString(text, 'text/xml') as unknown as Document

/** Brackets the text of a text box, moved into the document's text: \uE003box:width\uE003 … \uE003/box\uE003. */
const BOX_MARK = '\uE003'
const BOX_START = /^\uE003box:([\d.]+)\uE003$/
const BOX_END = '\uE003/box\uE003'

/**
 * Text boxes float over the page in Word, placed by rules this layout doesn't follow. Their text is moved into the
 * document's own text just after the paragraph they are attached to, between marker paragraphs giving the box's
 * width, so it comes out once, in a frame, near where it was. (mammoth on its own reads some text boxes as plain
 * paragraphs and drops those saved without an older-style copy.)
 */
function moveTextBoxes(doc: Document, lastAfter: Map<Node, Node>) {
  const done = new Set<Node>()
  let moved = 0
  for (const content of Array.from(doc.getElementsByTagName('w:txbxContent'))) {
    // A box inside another box moves with it.
    let up: Node | null = content.parentNode
    let nested = false
    let shape: Element | null = null
    let anchor: Element | null = null
    for (; up; up = up.parentNode) {
      const n = up.nodeName
      if (n === 'w:txbxContent') nested = true
      if (!anchor && (n === 'mc:AlternateContent' || n === 'w:drawing' || n === 'w:pict')) shape = up as Element
      if (n === 'mc:AlternateContent') shape = up as Element
      if (n === 'w:p' && shape) {
        anchor = up as Element
        break
      }
    }
    if (nested || !shape || !anchor || done.has(shape)) continue
    done.add(shape)
    const extent = shape.getElementsByTagName('wp:extent')[0]
    let width = Number(extent?.getAttribute('cx')) / EMU_PER_POINT
    if (!(width > 0)) {
      const style = (shape.getElementsByTagName('v:shape')[0] ?? shape.getElementsByTagName('v:rect')[0])?.getAttribute('style') ?? ''
      const m = /(?:^|;)\s*width\s*:\s*([\d.]+)(pt|in|px|cm|mm)?/.exec(style)
      width = m ? Number(m[1]) * ({ pt: 1, in: 72, px: 0.75, cm: 72 / 2.54, mm: 72 / 25.4 }[m[2] ?? 'pt'] ?? 1) : 0
    }
    const marker = (text: string) => {
      const p = doc.createElementNS(W, 'w:p')
      const r = doc.createElementNS(W, 'w:r')
      const t = doc.createElementNS(W, 'w:t')
      t.appendChild(doc.createTextNode(text))
      r.appendChild(t)
      p.appendChild(r)
      return p
    }
    const nodes = [marker(`${BOX_MARK}box:${width > 0 ? width.toFixed(1) : '0'}${BOX_MARK}`), ...(Array.from(content.childNodes).filter((c) => c.nodeName === 'w:p' || c.nodeName === 'w:tbl') as Element[]), marker(BOX_END)]
    let after: Node = lastAfter.get(anchor) ?? anchor
    for (const node of nodes) {
      anchor.parentNode!.insertBefore(node, after.nextSibling)
      after = node
    }
    lastAfter.set(anchor, after)
    shape.parentNode!.removeChild(shape)
    moved++
  }
  return moved
}

/** Written where a column break was: the layout moves to the next column there. */
const COLUMN_MARK = '\uE002'

/** A paragraph written where each new section starts, which mammoth passes through as text (see readWord). */
const SECTION_MARK = /^cornerfold-section-(\d+)$/

/** The text of a header or footer, by paragraph, with page number fields kept as stand-ins. */
export function readEdge(doc: Document): Edge {
  const lines: Edge = []
  for (const p of Array.from(doc.getElementsByTagName('w:p'))) {
    let text = ''
    // A field is either one element (w:fldSimple) or a run of parts: begin, its instruction, separate, the value
    // Word last showed, end. Page numbers are written by the layout, so the stored value is skipped.
    let inValue = false
    const field = (instr: string) => (/^\s*PAGE\b/i.test(instr) ? '\u0001P\u0001' : /^\s*(NUMPAGES|SECTIONPAGES)\b/i.test(instr) ? '\u0001N\u0001' : '')
    const walk = (e: Element) => {
      for (const c of Array.from(e.childNodes) as Element[]) {
        if (c.nodeType !== 1) continue
        const n = c.nodeName
        if (n === 'w:fldSimple') {
          const f = field(attr(c, 'instr') ?? '')
          if (f) text += f
          else walk(c)
        } else if (n === 'w:fldChar') {
          const kind = attr(c, 'fldCharType')
          if (kind === 'separate') inValue = true
          if (kind === 'end') inValue = false
        } else if (n === 'w:instrText') text += field(c.textContent ?? '')
        else if (n === 'w:t') text += inValue ? '' : (c.textContent ?? '')
        else if (n === 'w:tab' && e.nodeName === 'w:r' && !inValue) text += '\t'
        else if (n === 'w:pPr' || n === 'w:rPr' || n === 'w:txbxContent') continue
        else walk(c)
      }
    }
    walk(p)
    if (!text.replace(/\t/g, '').trim()) continue
    // Tabs in a header go to its middle and its right edge; without tabs the paragraph's alignment decides.
    const parts = text.split('\t')
    if (parts.length > 1) lines.push({ left: parts[0], center: parts[1] ?? '', right: parts.slice(2).join(' ') })
    else {
      const jc = attr(child(child(p, 'w:pPr'), 'w:jc'), 'val') ?? 'left'
      const where = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : 'left'
      lines.push({ left: '', center: '', right: '', [where]: text })
    }
  }
  return lines
}

/** Reads each section's page, from its w:sectPr, with the headers and footers it uses. */
async function readSections(zip: JSZip, doc: Document): Promise<Section[]> {
  const rels = await zip.file('word/_rels/document.xml.rels')?.async('string')
  const targets = new Map<string, string>()
  if (rels) for (const r of Array.from(xml(rels).getElementsByTagName('Relationship'))) targets.set(r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '')
  const edges = new Map<string, Promise<Edge | undefined>>()
  const edge = (id: string | null) => {
    if (!id || !targets.has(id)) return Promise.resolve(undefined)
    if (!edges.has(id)) {
      const target = targets.get(id)!.replace(/^\/?(word\/)?/, '')
      edges.set(id, zip.file(`word/${target}`)?.async('string').then((t) => readEdge(xml(t))) ?? Promise.resolve(undefined))
    }
    return edges.get(id)!
  }
  const sections: Section[] = []
  let before: Section | undefined
  for (const sp of Array.from(doc.getElementsByTagName('w:sectPr'))) {
    const sz = child(sp, 'w:pgSz')
    const mar = child(sp, 'w:pgMar')
    let size: [number, number] = before?.size ?? A4
    const w = twips(attr(sz, 'w'), size[0])
    const h = twips(attr(sz, 'h'), size[1])
    if (w > 72 && h > 72 && w < 14400 && h < 14400) size = [w, h]
    const m = (k: string, f: number) => Math.min(Math.max(twips(attr(mar, k), f), 0), Math.min(size[0], size[1]) / 4)
    const type = attr(child(sp, 'w:type'), 'val')
    const restart = Number(attr(child(sp, 'w:pgNumType'), 'start') ?? NaN)
    // Headers and footers a section doesn't name are the ones before it.
    const headers: Edges = { ...before?.headers }
    const footers: Edges = { ...before?.footers }
    for (const [tagName, into] of [['w:headerReference', headers], ['w:footerReference', footers]] as const) {
      for (const ref of Array.from(sp.childNodes).filter((c) => c.nodeName === tagName) as Element[]) {
        const kind = (attr(ref, 'type') ?? 'default') as keyof Edges
        if (kind === 'default' || kind === 'first' || kind === 'even') into[kind] = await edge(ref.getAttribute('r:id'))
      }
    }
    const titlePg = child(sp, 'w:titlePg')
    const margins = { top: m('top', 72), right: m('right', 72), bottom: m('bottom', 72), left: m('left', 72) }
    const body = size[0] - margins.left - margins.right
    const cols = child(sp, 'w:cols')
    const count = Math.min(Math.max(Math.round(Number(attr(cols, 'num') ?? 1)) || 1, 1), 6)
    const gap = Math.min(twips(attr(cols, 'space'), 36), body / 4)
    let columns = Array.from({ length: count }, (_, i) => ({ width: (body - gap * (count - 1)) / count, gap: i < count - 1 ? gap : 0 }))
    const own = Array.from(cols?.childNodes ?? []).filter((c) => c.nodeName === 'w:col') as Element[]
    if (count > 1 && attr(cols, 'equalWidth') === '0' && own.length === count) {
      const given = own.map((c, i) => ({ width: twips(attr(c, 'w'), 0), gap: i < count - 1 ? twips(attr(c, 'space'), gap) : 0 }))
      const total = given.reduce((t, c) => t + c.width + c.gap, 0)
      // As given, scaled to the page if they don't quite fit it.
      if (given.every((c) => c.width > 18) && total > 0) columns = given.map((c) => ({ width: (c.width * body) / total, gap: (c.gap * body) / total }))
    }
    const section: Section = {
      size,
      margins,
      header: m('header', 36),
      footer: m('footer', 36),
      start: type === 'continuous' ? 'continuous' : type === 'evenPage' ? 'even' : type === 'oddPage' ? 'odd' : 'page',
      restart: Number.isInteger(restart) && restart >= 0 ? restart : undefined,
      titlePage: !!titlePg && attr(titlePg, 'val') !== '0' && attr(titlePg, 'val') !== 'false',
      columns: columns.length > 1 ? columns : [],
      headers,
      footers,
    }
    sections.push(section)
    before = section
  }
  return sections
}

/** Reads the pages, margins, headers and footers, body text size and whether the body font has serifs. */
export async function readSetup(zip: JSZip): Promise<Setup> {
  const setup: Setup = { size: A4, margins: { top: 72, right: 72, bottom: 72, left: 72 }, base: 11, serif: false, sections: [], evenAndOdd: false }
  const parse = async (path: string) => {
    const text = await zip.file(path)?.async('string')
    return text ? xml(text) : null
  }
  const doc = await parse('word/document.xml')
  if (doc) setup.sections = await readSections(zip, doc)
  if (setup.sections.length) Object.assign(setup, { size: setup.sections[0].size, margins: setup.sections[0].margins })
  const settings = await parse('word/settings.xml')
  const even = settings?.getElementsByTagName('w:evenAndOddHeaders')[0]
  setup.evenAndOdd = !!even && attr(even, 'val') !== '0' && attr(even, 'val') !== 'false'
  const styles = await parse('word/styles.xml')
  let font = ''
  if (styles) {
    const defaults = styles.getElementsByTagName('w:rPrDefault')[0]
    const normal = Array.from(styles.getElementsByTagName('w:style')).find((s) => attr(s, 'styleId') === 'Normal')
    for (const where of [defaults, normal]) {
      const sz = where?.getElementsByTagName('w:sz')[0]
      const half = Number(attr(sz, 'val'))
      if (half >= 12 && half <= 72) setup.base = half / 2
      const fonts = where?.getElementsByTagName('w:rFonts')[0]
      font = attr(fonts, 'ascii') ?? (attr(fonts, 'asciiTheme') ? `theme:${attr(fonts, 'asciiTheme')}` : font)
    }
  }
  if (font.startsWith('theme:')) {
    const theme = await parse('word/theme/theme1.xml')
    const which = font.includes('major') ? 'a:majorFont' : 'a:minorFont'
    font = theme?.getElementsByTagName(which)[0]?.getElementsByTagName('a:latin')[0]?.getAttribute('typeface') ?? ''
  }
  setup.serif = /times|georgia|cambria|garamond|palatino|baskerville|minion|book antiqua|century|serif(?!.*sans)/i.test(font) && !/sans/i.test(font)
  return setup
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/**
 * The document made ready for mammoth, with what it would otherwise lose written in as text between private marks:
 * each numbered paragraph's label as Word shows it (wordNumbering.ts), a mark for each column break, and a marker
 * paragraph after each paragraph that ends a section, so the layout knows where the page size, margins, columns,
 * headers and footers change. Returned unchanged (and not rewritten) when there is nothing to add.
 */
async function prepare(zip: JSZip, bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const text = await zip.file('word/document.xml')!.async('string')
  const doc = xml(text)
  // What was moved after each paragraph, so a section's end goes after its text boxes too.
  const after = new Map<Node, Node>()
  let changed = moveTextBoxes(doc, after)
  const numbering = await zip.file('word/numbering.xml')?.async('string')
  if (numbering) {
    const styles = await zip.file('word/styles.xml')?.async('string')
    changed += writeLabels(doc, readLists(xml(numbering)), readStyleNumbering(styles ? xml(styles) : null))
  }
  for (const br of Array.from(doc.getElementsByTagName('w:br')).filter((b) => attr(b, 'type') === 'column')) {
    const t = doc.createElementNS(W, 'w:t')
    t.appendChild(doc.createTextNode(COLUMN_MARK))
    br.parentNode!.replaceChild(t, br)
    changed++
  }
  const ends = Array.from(doc.getElementsByTagName('w:sectPr')).filter((s) => s.parentNode?.nodeName === 'w:pPr')
  ends.forEach((sp, i) => {
    const p = sp.parentNode!.parentNode as Element
    const mark = doc.createElementNS(W, 'w:p')
    const r = doc.createElementNS(W, 'w:r')
    const t = doc.createElementNS(W, 'w:t')
    t.appendChild(doc.createTextNode(`\uE000cornerfold-section-${i + 1}\uE000`))
    r.appendChild(t)
    mark.appendChild(r)
    p.parentNode!.insertBefore(mark, (after.get(p) ?? p).nextSibling)
    changed++
  })
  if (!changed) return bytes
  zip.file('word/document.xml', new XMLSerializer().serializeToString(doc as never))
  return zip.generateAsync({ type: 'arraybuffer' })
}

/** What was left out or changed, to tell the person. */
export interface Notes {
  replaced: number
  pictures: number
}

/** Word's own styles that mean a heading or a forced new page, beyond the ones mammoth knows. */
const STYLE_MAP = ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh", "br[type='page'] => hr", 'u => u']

export class NotWordError extends Error {}

/** What a .docx file holds, ready to lay out. */
export async function readWord(bytes: Uint8Array): Promise<{ blocks: Block[]; setup: Setup }> {
  let zip: JSZip
  try {
    bytes = boundedZip(bytes)
    zip = await JSZip.loadAsync(bytes)
  } catch (e) {
    if (e instanceof ZipTooLargeError) throw e
    throw new NotWordError()
  }
  if (!zip.file('word/document.xml')) throw new NotWordError()
  const setup = await readSetup(zip)
  const copy = await prepare(zip, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  // From the document as mammoth will read it, with text boxes moved into the text.
  const sizes = await readPictureSizes(zip)
  // Each picture is numbered in its alt text as mammoth meets it, in document order, to match it to its size.
  let seen = 0
  const convertImage = mammoth.images.imgElement(async (image) => ({ src: `data:${image.contentType};base64,${await image.read('base64')}`, alt: String(seen++) }))
  // The browser build of mammoth reads `arrayBuffer`, the Node one (used by the tests) `buffer`.
  const html = await mammoth.convertToHtml({ arrayBuffer: copy, buffer: copy } as { arrayBuffer: ArrayBuffer }, { styleMap: STYLE_MAP, includeDefaultStyleMap: true, convertImage })
  // Sizes are only trusted when every picture mammoth found has one: pictures in footnotes, say, would shift them.
  return { blocks: htmlToBlocks(html.value, seen === sizes.length ? sizes : []), setup }
}

/** A sentence about what was left out, or null when everything came across. */
export function describeNotes(name: string, notes: Notes): string | null {
  const parts: string[] = []
  if (notes.replaced) parts.push(`${notes.replaced} ${notes.replaced === 1 ? 'character' : 'characters'} outside Latin letters became “?”`)
  if (notes.pictures) parts.push(`${notes.pictures} ${notes.pictures === 1 ? 'picture' : 'pictures'} couldn’t be shown and ${notes.pictures === 1 ? 'was' : 'were'} left out`)
  return parts.length ? `${name}: ${parts.join(', and ')}.` : null
}
