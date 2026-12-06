// Word (.docx) to PDF, first half: reading. mammoth reads the document's content (headings, paragraphs, lists,
// tables, pictures) and this file turns it into plain blocks, with the page size and font the file asks for. The
// export engine then lays the blocks out on pages (wordLayout.ts), with the PDF library it already has. Loaded only
// when a Word file is added, so the start of the app does not carry it.

import { DOMParser } from '@xmldom/xmldom'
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
  return out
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
  const spans = inline(node, {}, pictures)
  if (spans.some((s) => s.text.trim()) || marker) out.push({ kind: 'para', spans, level, heading, marker })
  out.push(...pictures)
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

export interface Setup {
  /** Width and height in points. */
  size: [number, number]
  margins: { top: number; right: number; bottom: number; left: number }
  /** Body text size in points. */
  base: number
  serif: boolean
}

const A4: [number, number] = [595.28, 841.89]
const twips = (v: string | null | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) / 20 : fallback)

/** Reads the page size, margins, body text size and whether the body font has serifs, from the file itself. */
export async function readSetup(zip: JSZip): Promise<Setup> {
  const setup: Setup = { size: A4, margins: { top: 72, right: 72, bottom: 72, left: 72 }, base: 11, serif: false }
  const parse = async (path: string) => {
    const text = await zip.file(path)?.async('string')
    return text ? (new DOMParser({ errorHandler: () => {} }).parseFromString(text, 'text/xml') as unknown as Document) : null
  }
  const attr = (e: Element | undefined, name: string) => e?.getAttribute(`w:${name}`) ?? null
  const doc = await parse('word/document.xml')
  if (doc) {
    const sizes = doc.getElementsByTagName('w:pgSz')
    const margins = doc.getElementsByTagName('w:pgMar')
    const sz = sizes[sizes.length - 1]
    const mar = margins[margins.length - 1]
    const w = twips(attr(sz, 'w'), A4[0])
    const h = twips(attr(sz, 'h'), A4[1])
    if (w > 72 && h > 72 && w < 14400 && h < 14400) setup.size = [w, h]
    const m = (k: string, f: number) => Math.min(Math.max(twips(attr(mar, k), f), 0), Math.min(setup.size[0], setup.size[1]) / 4)
    setup.margins = { top: m('top', 72), right: m('right', 72), bottom: m('bottom', 72), left: m('left', 72) }
  }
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
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new NotWordError()
  }
  if (!zip.file('word/document.xml')) throw new NotWordError()
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  // Each picture is numbered in its alt text as mammoth meets it, in document order, to match it to its size.
  let seen = 0
  const convertImage = mammoth.images.imgElement(async (image) => ({ src: `data:${image.contentType};base64,${await image.read('base64')}`, alt: String(seen++) }))
  const [setup, sizes, html] = await Promise.all([
    readSetup(zip),
    readPictureSizes(zip),
    // The browser build of mammoth reads `arrayBuffer`, the Node one (used by the tests) `buffer`.
    mammoth.convertToHtml({ arrayBuffer: copy, buffer: copy } as { arrayBuffer: ArrayBuffer }, { styleMap: STYLE_MAP, includeDefaultStyleMap: true, convertImage }),
  ])
  // Sizes are only trusted when every picture mammoth found has one: pictures in footnotes, say, would shift them.
  return { blocks: htmlToBlocks(html.value, seen === sizes.length ? sizes : []), setup }
}

/** A sentence about what was left out, or null when everything came across. */
export function describeNotes(name: string, notes: Notes): string | null {
  const parts: string[] = []
  if (notes.replaced) parts.push(`${notes.replaced} ${notes.replaced === 1 ? 'character' : 'characters'} outside Latin letters became “?”`)
  if (notes.pictures) parts.push(`${notes.pictures} ${notes.pictures === 1 ? 'picture' : 'pictures'} in a format other than PNG or JPEG ${notes.pictures === 1 ? 'was' : 'were'} left out`)
  return parts.length ? `${name}: ${parts.join(', and ')}.` : null
}
