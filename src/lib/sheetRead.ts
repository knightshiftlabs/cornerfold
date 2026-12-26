// Excel (.xlsx) to PDF, first half: reading. What each cell shows, how it looks and how the sheet is meant to be printed,
// turned into plain values for sheetPage.ts to lay out. Formulas are not worked out: the results Excel saved are used.
import { BLACK, WHITE, mixed, readTheme, sheetColour, type Colour, type Theme } from './officeColour'
import { BadOfficeError, type Package } from './package'
import type { Fill } from './paint'
import { knownFormat, type Region } from './numberFormat'
import { flag, kid, kids, num, parseXml, readXml, type Node } from './xml'

export interface FontLook {
  font: string
  size: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** Undefined: automatic, which is black. */
  colour?: Colour
  shift?: 'up' | 'down'
}
export interface Edge {
  /** In points; 0 for none. */
  width: number
  colour: Colour
  dash?: number[]
  double?: boolean
}
export type Side = 'left' | 'right' | 'top' | 'bottom'
export type Edges = Partial<Record<Side | 'up' | 'down', Edge>>
export interface Look {
  font: FontLook
  fill?: Fill
  edges: Edges
  across: string
  down: string
  wrap: boolean
  shrink: boolean
  indent: number
  /** Degrees anticlockwise, or letters one above another. */
  turn: number | 'stack'
  format: string
}
/** What a conditional format or a table's style changes. */
export interface Change {
  font?: Partial<FontLook>
  fill?: Fill
  edges?: Edges
  format?: string
}
export interface Rich {
  text: string
  font?: Partial<FontLook>
}
export interface Cell {
  c: number
  look: number
  value: number | string | boolean | null
  rich?: Rich[]
  /** An error such as #N/A, shown as it is. */
  error?: boolean
}
export interface Row {
  r: number
  /** In points, when the file says. */
  height?: number
  hidden: boolean
  look?: number
  cells: Cell[]
}
export interface Range {
  r1: number
  c1: number
  r2: number
  c2: number
}
export interface Setup {
  /** In points. */
  paper: [number, number]
  margins: { left: number; right: number; top: number; bottom: number; header: number; footer: number }
  /** What the file asks for; undefined where it leaves it open. */
  scale?: number
  fit?: [number, number]
  landscape?: boolean
  areas?: Range[]
  repeatRows?: [number, number]
  repeatCols?: [number, number]
  rowBreaks: number[]
  colBreaks: number[]
  gridLines: boolean
  headings: boolean
  centreAcross: boolean
  centreDown: boolean
  overThenDown: boolean
  header: string
  footer: string
  firstHeader?: string
  firstFooter?: string
  evenHeader?: string
  evenFooter?: string
  firstPage?: number
}
export interface Sheet {
  name: string
  part: string
  rows: Map<number, Row>
  /** The last row and column with anything in them, from 1. */
  last: [number, number]
  cols: { from: number; to: number; width?: number; hidden: boolean; look?: number }[]
  defaultWidth: number
  defaultHeight: number
  merges: Range[]
  links: { range: Range; url: string }[]
  setup: Setup
  rightToLeft: boolean
  zeros: boolean
  /** The rest of the sheet's own part, for what is drawn on it and what colours it. */
  xml: Node
}
export interface Book {
  sheets: Sheet[]
  looks: Look[]
  changes: Change[]
  theme: Theme
  from1904: boolean
  region: Region
  file: Package
  /** How wide a digit is in the everyday font, in pixels: what column widths are counted in. */
  digit: number
  /** Sheets that are hidden, which Excel doesn't print either; and formulas saved without a result. */
  hidden: number
  unsaved: number
  /** What is on the hidden ones, read only when a chart asks. */
  unseen: Map<string, () => Sheet>
}

/** More cells than any screen could be scrolled through, and about what a tab can hold. */
export const MOST_CELLS = 3_000_000
export const TOO_MANY_CELLS = 'This workbook has more cells than Cornerfold can open.'

/** "BC12" as [12, 55]; a missing part is 0. */
export function cellRef(s: string): [number, number] {
  let c = 0
  let i = 0
  if (s[0] === '$') i++
  for (; i < s.length; i++) {
    const n = s.charCodeAt(i) & 0xdf
    if (n < 65 || n > 90) break
    c = c * 26 + n - 64
  }
  if (s[i] === '$') i++
  return [Number(s.slice(i)) || 0, c]
}
export function rangeRef(s: string): Range {
  const [a, b = a] = s.split(':')
  const [[r1, c1], [r2, c2]] = [cellRef(a), cellRef(b)]
  // A whole column has no rows, and a whole row no columns.
  return { r1: Math.min(r1 || 1, r2 || MAX_ROW), c1: Math.min(c1 || 1, c2 || MAX_COL), r2: Math.max(r1, r2 || MAX_ROW), c2: Math.max(c1, c2 || MAX_COL) }
}
export const MAX_ROW = 1_048_576
export const MAX_COL = 16_384
export const colName = (c: number): string => (c > 0 ? colName(Math.floor((c - 1) / 26)) + String.fromCharCode(65 + ((c - 1) % 26)) : '')

export function readBook(file: Package, region: Region): Book {
  const root = file.first('', 'officeDocument') ?? 'xl/workbook.xml'
  const xml = file.xml(root)
  if (xml?.name !== 'workbook') throw new BadOfficeError()
  const theme = readTheme(file.xml(file.first(root, 'theme')))
  const { looks, changes } = readStyles(file.xml(file.first(root, 'styles')), theme, region)
  const strings = readStrings(file.text(file.first(root, 'sharedStrings') ?? ''), theme)
  const font = looks[0]?.font
  const book: Book = { sheets: [], looks, changes, theme, from1904: flag(kid(xml, 'workbookPr')?.attrs.date1904), region, file, digit: digitWidth(font?.font ?? 'Calibri', font?.size ?? 11), hidden: 0, unsaved: 0, unseen: new Map() }
  const names = kids(kid(xml, 'definedNames'), 'definedName')
  let cells = 0
  const count = () => {
    if (++cells > MOST_CELLS) throw new Error(TOO_MANY_CELLS)
  }
  for (const [i, s] of kids(kid(xml, 'sheets'), 'sheet').entries()) {
    const part = file.linked(root, s.attrs['r:id'])
    if (s.attrs.state && s.attrs.state !== 'visible') {
      book.hidden++
      // A chart may still be made from it.
      let read: Sheet | undefined
      if (part) book.unseen.set(s.attrs.name ?? '', () => (read ??= readSheet(file.text(part)!, part, s.attrs.name ?? '', { area: '', titles: '' }, { ...book }, strings, count)))
      continue
    }
    // A chart on a sheet of its own has no cells; it is drawn from its picture (sheetPage.ts).
    if (!part) continue
    const mine = (name: string) => names.find((n) => n.attrs.name?.toLowerCase() === `_xlnm.${name}` && num(n.attrs.localSheetId, -1) === i)?.text ?? ''
    const sheet = readSheet(file.text(part)!, part, s.attrs.name ?? '', { area: mine('print_area'), titles: mine('print_titles') }, book, strings, count)
    book.sheets.push(sheet)
  }
  return book
}

/** How wide the widest digit is on a screen, in whole pixels. */
function digitWidth(font: string, size: number) {
  const em = /calibri|carlito|aptos narrow/i.test(font) ? 0.507 : /times|cambria|garamond/i.test(font) ? 0.5 : /courier|consolas/i.test(font) ? 0.6 : /verdana/i.test(font) ? 0.636 : 0.556
  return Math.max(1, Math.floor((em * size * 96) / 72 + 0.2))
}

// ---- Styles ----

export function readFont(n: Node | undefined, theme: Theme): Partial<FontLook> {
  if (!n) return {}
  const on = (name: string) => {
    const k = kid(n, name)
    return k ? flag(k.attrs.val, true) : undefined
  }
  const scheme = kid(n, 'scheme')?.attrs.val
  const under = kid(n, 'u')
  const raised = kid(n, 'vertAlign')?.attrs.val
  const out: Partial<FontLook> = {
    font: (kid(n, 'name') ?? kid(n, 'rFont'))?.attrs.val || (scheme === 'major' ? theme.fonts.major : scheme === 'minor' ? theme.fonts.minor : '') || undefined,
    size: num(kid(n, 'sz')?.attrs.val) || undefined,
    bold: on('b'),
    italic: on('i'),
    strike: on('strike'),
    underline: under ? under.attrs.val !== 'none' : undefined,
    colour: sheetColour(kid(n, 'color'), theme),
    shift: raised === 'superscript' ? 'up' : raised === 'subscript' ? 'down' : undefined,
  }
  for (const k of Object.keys(out) as (keyof FontLook)[]) if (out[k] === undefined) delete out[k]
  return out
}

/** How much of a pattern is its lines, as they look from a step away. */
const PATTERNS: Record<string, number> = { darkGray: 0.75, mediumGray: 0.5, lightGray: 0.25, gray125: 0.125, gray0625: 0.0625, darkHorizontal: 0.5, darkVertical: 0.5, darkDown: 0.5, darkUp: 0.5, darkGrid: 0.5, darkTrellis: 0.75, lightHorizontal: 0.25, lightVertical: 0.25, lightDown: 0.25, lightUp: 0.25, lightGrid: 0.44, lightTrellis: 0.4 }
/** A cell's fill. In a conditional format a plain colour is written as the background, not the foreground. */
function readFill(n: Node | undefined, theme: Theme, palette: string[] | undefined, conditional = false): Fill | undefined {
  const g = kid(n, 'gradientFill')
  if (g) {
    const stops = kids(g, 'stop').map((s) => ({ at: num(s.attrs.position), colour: sheetColour(kid(s, 'color'), theme, palette) ?? WHITE }))
    if (stops.length > 1) return { gradient: g.attrs.type === 'path' ? { stops, from: [num(g.attrs.left, 0.5), num(g.attrs.top, 0.5)] } : { stops, angle: num(g.attrs.degree) } }
  }
  const p = kid(n, 'patternFill')
  if (!p) return undefined
  const [front, back] = [sheetColour(kid(p, 'fgColor'), theme, palette), sheetColour(kid(p, 'bgColor'), theme, palette)]
  const kind = p.attrs.patternType ?? (conditional ? 'solid' : 'none')
  if (kind === 'none') return undefined
  if (kind === 'solid') return conditional ? (back ?? front) : front
  return mixed(back ?? WHITE, front ?? BLACK, PATTERNS[kind] ?? 0.5)
}

const LINES: Record<string, Omit<Edge, 'colour'>> = {
  hair: { width: 0.25, dash: [0.5, 1] }, thin: { width: 0.6 }, dotted: { width: 0.6, dash: [1, 1.2] }, dashed: { width: 0.6, dash: [2.5, 1.5] }, dashDot: { width: 0.6, dash: [5, 2, 1.5, 2] }, dashDotDot: { width: 0.6, dash: [5, 2, 1.5, 2, 1.5, 2] },
  medium: { width: 1.3 }, mediumDashed: { width: 1.3, dash: [6, 2.5] }, mediumDashDot: { width: 1.3, dash: [6, 2.5, 2, 2.5] }, mediumDashDotDot: { width: 1.3, dash: [6, 2.5, 2, 2.5, 2, 2.5] }, slantDashDot: { width: 1.3, dash: [7, 2, 3, 2] },
  thick: { width: 2 }, double: { width: 0.6, double: true },
}
function readEdges(n: Node | undefined, theme: Theme, palette?: string[]): Edges {
  const out: Edges = {}
  if (!n) return out
  const read = (k: Node | undefined): Edge | undefined => (k && LINES[k.attrs.style] ? { ...LINES[k.attrs.style], colour: sheetColour(kid(k, 'color'), theme, palette) ?? BLACK } : undefined)
  const put = (side: keyof Edges, e: Edge | undefined) => e && (out[side] = e)
  put('left', read(kid(n, 'left') ?? kid(n, 'start')))
  put('right', read(kid(n, 'right') ?? kid(n, 'end')))
  put('top', read(kid(n, 'top')))
  put('bottom', read(kid(n, 'bottom')))
  if (flag(n.attrs.diagonalUp)) put('up', read(kid(n, 'diagonal')))
  if (flag(n.attrs.diagonalDown)) put('down', read(kid(n, 'diagonal')))
  return out
}

function readStyles(xml: Node | undefined, theme: Theme, region: Region): { looks: Look[]; changes: Change[] } {
  const own = kids(kid(xml, 'colors', 'indexedColors'), 'rgbColor').map((c) => c.attrs.rgb.slice(-6))
  const palette = own.length ? own : undefined
  const formats = new Map(kids(kid(xml, 'numFmts'), 'numFmt').map((f) => [num(f.attrs.numFmtId), f.attrs.formatCode ?? 'General']))
  const plain: FontLook = { font: theme.fonts.minor || 'Calibri', size: 11 }
  const fonts = kids(kid(xml, 'fonts'), 'font').map((f): FontLook => ({ ...plain, ...readFont(f, theme) }))
  const fills = kids(kid(xml, 'fills'), 'fill').map((f) => readFill(f, theme, palette))
  const edges = kids(kid(xml, 'borders'), 'border').map((b) => readEdges(b, theme, palette))
  const looks = kids(kid(xml, 'cellXfs'), 'xf').map((x): Look => {
    const a = kid(x, 'alignment')?.attrs ?? {}
    const turn = num(a.textRotation)
    const id = num(x.attrs.numFmtId)
    return {
      font: fonts[num(x.attrs.fontId)] ?? plain,
      fill: fills[num(x.attrs.fillId)],
      edges: edges[num(x.attrs.borderId)] ?? {},
      across: a.horizontal ?? 'general',
      down: a.vertical ?? 'bottom',
      wrap: flag(a.wrapText) || a.horizontal === 'justify' || a.vertical === 'justify' || a.horizontal === 'distributed',
      shrink: flag(a.shrinkToFit),
      indent: num(a.indent),
      turn: turn === 255 ? 'stack' : turn > 90 ? 90 - turn : turn,
      format: formats.get(id) ?? knownFormat(id, region),
    }
  })
  if (!looks.length) looks.push({ font: plain, edges: {}, across: 'general', down: 'bottom', wrap: false, shrink: false, indent: 0, turn: 0, format: 'General' })
  const changes = kids(kid(xml, 'dxfs'), 'dxf').map((d): Change => ({ font: readFont(kid(d, 'font'), theme), fill: readFill(kid(d, 'fill'), theme, palette, true), edges: readEdges(kid(d, 'border'), theme, palette), format: kid(d, 'numFmt')?.attrs.formatCode }))
  return { looks, changes }
}

// ---- Words ----

type Words = string | Rich[]
/** Texts that many cells share, by number: plain, or in several styles. */
function readStrings(xml: string | undefined, theme: Theme): Words[] {
  const out: Words[] = []
  if (!xml) return out
  const read = richReader(theme)
  readXml(xml, {
    open(name, attrs) {
      if (name === 'si') read.start()
      else read.open(name, attrs)
    },
    close(name) {
      if (name === 'si') out.push(read.end())
      else read.close(name)
    },
    text: (t) => read.text(t),
  })
  return out
}
/** Gathers a text and its styles from the tags inside <si> and <is>. How to pronounce it (rPh) is left out. */
function richReader(theme: Theme) {
  let parts: Rich[] = []
  let inText = false
  let skip = 0
  let look: Node | null = null
  return {
    start() {
      parts = []
      inText = false
      skip = 0
      look = null
    },
    open(name: string, attrs: Record<string, string>) {
      if (name === 'rPh') skip++
      else if (skip) return
      else if (name === 't') inText = true
      else if (name === 'r') parts.push({ text: '' })
      else if (name === 'rPr') look = { name, attrs, kids: [], text: '' }
      else look?.kids.push({ name, attrs, kids: [], text: '' })
    },
    close(name: string) {
      if (name === 'rPh') skip--
      else if (skip) return
      else if (name === 't') inText = false
      else if (name === 'rPr' && look) {
        const last = parts.at(-1)
        if (last) last.font = readFont(look, theme)
        look = null
      }
    },
    text(t: string) {
      if (!inText || skip) return
      if (!parts.length) parts.push({ text: '' })
      // Characters XML can't hold are written _x000D_.
      parts[parts.length - 1].text += t.includes('_x') ? t.replace(/_x([0-9A-F]{4})_/gi, (_, h: string) => (/^000d$/i.test(h) ? '' : String.fromCharCode(parseInt(h, 16)))) : t
    },
    end(): Words {
      for (const p of parts) p.text = p.text.replace(/\r\n?/g, '\n')
      const full = parts.filter((p) => p.text)
      return full.some((p) => p.font && Object.keys(p.font).length) ? full : full.map((p) => p.text).join('')
    },
  }
}

// ---- A sheet ----

/** Paper by Excel's numbers, in points. */
const MM = 72 / 25.4
const PAPERS: Record<number, [number, number]> = {
  1: [612, 792], 2: [612, 792], 3: [792, 1224], 4: [1224, 792], 5: [612, 1008], 6: [396, 612], 7: [522, 756], 8: [297 * MM, 420 * MM], 9: [210 * MM, 297 * MM], 10: [210 * MM, 297 * MM], 11: [148 * MM, 210 * MM], 12: [257 * MM, 364 * MM], 13: [182 * MM, 257 * MM],
  14: [612, 936], 17: [792, 1224], 20: [297, 684], 27: [110 * MM, 220 * MM], 28: [162 * MM, 229 * MM], 66: [420 * MM, 594 * MM], 70: [105 * MM, 148 * MM],
}

function readSheet(text: string, part: string, name: string, names: { area: string; titles: string }, book: Book, strings: Words[], count: () => void): Sheet {
  // The cells are read as they pass, since there may be a million; everything round them as a tree.
  const open = /<(?:[\w.-]+:)?sheetData(?=[\s>/])/.exec(text)
  const from = open?.index ?? text.length
  const close = /<\/(?:[\w.-]+:)?sheetData\s*>/g
  close.lastIndex = from
  const end = open && close.exec(text) ? close.lastIndex : open ? text.indexOf('>', from) + 1 : from
  const xml = parseXml(text.slice(0, from) + text.slice(end))
  const rows = new Map<number, Row>()
  const last: [number, number] = [0, 0]
  let row: Row | null = null
  let cell: Cell | null = null
  let kind = ''
  let value = ''
  let inValue = false
  let formula = false
  let inline = false
  const rich = richReader(book.theme)
  readXml(text.slice(from, end), {
    open(tag, a) {
      if (inline) rich.open(tag, a)
      else if (tag === 'row') {
        const r: number = num(a.r) || (row ? row.r + 1 : 1)
        row = { r, hidden: flag(a.hidden), cells: [], ...(a.ht !== undefined ? { height: num(a.ht) } : {}), ...(a.s !== undefined && flag(a.customFormat) ? { look: num(a.s) } : {}) }
        if (r <= MAX_ROW) rows.set(r, row)
      } else if (tag === 'c' && row) {
        count()
        const c = a.r ? cellRef(a.r)[1] : (row.cells.at(-1)?.c ?? 0) + 1
        cell = { c, look: num(a.s), value: null }
        kind = a.t ?? 'n'
        value = ''
        formula = false
      } else if (tag === 'v') inValue = true
      else if (tag === 'f') formula = true
      else if (tag === 'is') {
        inline = true
        rich.start()
      }
    },
    close(tag) {
      if (tag === 'is') {
        inline = false
        const words = rich.end()
        if (cell) set(cell, words)
      } else if (inline) rich.close(tag)
      else if (tag === 'v') inValue = false
      else if (tag === 'c' && cell && row) {
        if (value !== '' || kind === 'str') {
          if (kind === 's') set(cell, strings[num(value)] ?? '')
          else if (kind === 'str' || kind === 'd') cell.value = value.slice(0, LONGEST).replace(/\r\n?/g, '\n') || null
          else if (kind === 'b') cell.value = value === '1' || value === 'true'
          else if (kind === 'e') (cell.value = value), (cell.error = true)
          else if (kind !== 'inlineStr') cell.value = Number.isFinite(Number(value)) ? Number(value) : value
        } else if (formula && cell.value === null) book.unsaved++
        if (cell.c >= 1 && cell.c <= MAX_COL && row.r <= MAX_ROW) {
          row.cells.push(cell)
          if (cell.value !== null) (last[0] = Math.max(last[0], row.r)), (last[1] = Math.max(last[1], cell.c))
        }
        cell = null
      }
    },
    text(t) {
      if (inline) rich.text(t)
      else if (inValue) value += t
    },
  })
  for (const r of rows.values()) if (r.cells.some((c, i) => i && c.c <= r.cells[i - 1].c)) r.cells = [...new Map(r.cells.map((c) => [c.c, c])).values()].sort((a, b) => a.c - b.c)

  const f = kid(xml, 'sheetFormatPr')?.attrs ?? {}
  const px = (chars: number) => Math.trunc(((256 * chars + Math.trunc(128 / book.digit)) / 256) * book.digit)
  const base = num(f.baseColWidth, 8) * book.digit + 5
  const view = kid(xml, 'sheetViews', 'sheetView')?.attrs ?? {}
  const rels = book.file.rels(part)
  return {
    name,
    part,
    rows,
    last,
    cols: kids(kid(xml, 'cols'), 'col').map((c) => ({ from: num(c.attrs.min, 1), to: Math.min(MAX_COL, num(c.attrs.max, 1)), width: c.attrs.width === undefined ? undefined : px(num(c.attrs.width)) * 0.75, hidden: flag(c.attrs.hidden) || c.attrs.width === '0', look: c.attrs.style === undefined ? undefined : num(c.attrs.style) })),
    defaultWidth: (f.defaultColWidth ? px(num(f.defaultColWidth)) : Math.ceil(base / 8) * 8) * 0.75,
    defaultHeight: flag(f.zeroHeight) ? 0 : num(f.defaultRowHeight, 15) || 15,
    merges: kids(kid(xml, 'mergeCells'), 'mergeCell').map((m) => rangeRef(m.attrs.ref ?? '')).filter((m) => m.r2 > m.r1 || m.c2 > m.c1),
    links: kids(kid(xml, 'hyperlinks'), 'hyperlink').flatMap((h) => {
      const to = rels.get(h.attrs['r:id'])
      return to?.outside ? [{ range: rangeRef(h.attrs.ref ?? ''), url: to.target }] : []
    }),
    setup: readSetup(xml, names, book.region),
    rightToLeft: flag(view.rightToLeft),
    zeros: flag(view.showZeros, true),
    xml,
  }
}
/** The most Excel lets a cell hold. A file can claim far more, once, and show it in every cell. */
const LONGEST = 32_767
function set(cell: Cell, words: Words) {
  if (typeof words === 'string') cell.value = words.slice(0, LONGEST) || null
  else {
    cell.value = words.map((w) => w.text).join('')
    cell.rich = words
  }
}

/** The ranges in a print area: "Sheet1!$A$1:$F$40,'My sheet'!$H$1:$J$9". */
function areasIn(s: string): string[] {
  return (s.match(/(?:'(?:[^']|'')*'|[^,'])+/g) ?? []).map((p) => p.slice(p.lastIndexOf('!') + 1).trim()).filter((p) => /^\$?[A-Z]*\$?\d*(:\$?[A-Z]*\$?\d*)?$/i.test(p) && p)
}

function readSetup(xml: Node, names: { area: string; titles: string }, region: Region): Setup {
  const page = kid(xml, 'pageSetup')?.attrs ?? {}
  const m = kid(xml, 'pageMargins')?.attrs
  const print = kid(xml, 'printOptions')?.attrs ?? {}
  const edge = kid(xml, 'headerFooter')
  const inch = (v: string | undefined, or: number) => Math.min(288, Math.max(0, num(v, or) * 72))
  const breaks = (name: string) => kids(kid(xml, name), 'brk').map((b) => num(b.attrs.id)).filter((id) => id > 0).sort((a, b) => a - b)
  const paper = PAPERS[num(page.paperSize, 0)]
  const areas = areasIn(names.area).map(rangeRef)
  const setup: Setup = {
    paper: paper ?? (region.locale === 'en-US' ? PAPERS[1] : PAPERS[9]),
    margins: { left: inch(m?.left, 0.7), right: inch(m?.right, 0.7), top: inch(m?.top, 0.75), bottom: inch(m?.bottom, 0.75), header: inch(m?.header, 0.3), footer: inch(m?.footer, 0.3) },
    rowBreaks: breaks('rowBreaks'),
    colBreaks: breaks('colBreaks'),
    gridLines: flag(print.gridLines),
    headings: flag(print.headings),
    centreAcross: flag(print.horizontalCentered),
    centreDown: flag(print.verticalCentered),
    overThenDown: page.pageOrder === 'overThenDown',
    header: kid(edge, 'oddHeader')?.text ?? '',
    footer: kid(edge, 'oddFooter')?.text ?? '',
  }
  if (flag(kid(xml, 'sheetPr', 'pageSetUpPr')?.attrs.fitToPage)) setup.fit = [num(page.fitToWidth, 1), num(page.fitToHeight, 1)]
  else if (page.scale !== undefined && num(page.scale) >= 10 && num(page.scale) <= 400) setup.scale = num(page.scale) / 100
  if (page.orientation === 'landscape' || page.orientation === 'portrait') setup.landscape = page.orientation === 'landscape'
  if (areas.length) setup.areas = areas
  for (const t of areasIn(names.titles)) {
    const r = rangeRef(t)
    if (/[A-Z]/i.test(t)) setup.repeatCols = [r.c1, r.c2]
    else setup.repeatRows = [r.r1, r.r2]
  }
  if (flag(edge?.attrs.differentFirst)) (setup.firstHeader = kid(edge, 'firstHeader')?.text ?? ''), (setup.firstFooter = kid(edge, 'firstFooter')?.text ?? '')
  if (flag(edge?.attrs.differentOddEven)) (setup.evenHeader = kid(edge, 'evenHeader')?.text ?? ''), (setup.evenFooter = kid(edge, 'evenFooter')?.text ?? '')
  if (flag(page.useFirstPageNumber)) setup.firstPage = num(page.firstPageNumber, 1)
  return setup
}
