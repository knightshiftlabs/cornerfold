// Writes tables as an Excel workbook: a sheet for each, with numbers and dates as Excel knows them.
import { XML, esc, pack, relsXml } from './ooxml'
import { asDate, asNumber, dateOrder, type Value } from './cellValue'
import type { OfficeDoc } from './officeDoc'
import type { Cell, Table } from './pageModel'

export interface SheetCell {
  text: string
  bold?: boolean
  fill?: string
  align?: 'left' | 'center' | 'right'
  span?: number
  down?: number
}
export interface Sheet {
  name: string
  /** Column widths, in points. */
  cols: number[]
  rows: (SheetCell | null)[][]
  ruled?: boolean
  /** How many rows at the top name the columns. */
  heads?: number
}

const textOf = (c: Cell) => c.paras.map((p) => `${p.list ? (p.list.ordered ? `${p.list.n}${p.list.close} ` : '• ') : ''}${p.runs.map((r) => r.text).join('')}`.replace(/\t/g, ' ')).join('\n').trim()
const rowText = (r: (SheetCell | null)[]) => r.map((c) => c?.text.replace(/\s+/g, ' ') ?? '').join('\u0001')

function sheetOf(t: Table): Omit<Sheet, 'name'> {
  const rows = t.rows.map((r) => r.cells.map((c): SheetCell | null => (c ? { text: textOf(c), bold: c.paras.length > 0 && c.paras.every((p) => p.runs.every((x) => x.bold || !x.text.trim())), fill: c.fill, align: c.paras[0]?.align === 'both' ? 'left' : c.paras[0]?.align, span: c.span, down: c.down } : null)))
  // The first row names the columns when it holds words and the rows below it figures, or when it alone is bold.
  const words = (r: (SheetCell | null)[]) => r.every((c) => !c?.text || !(asNumber(c.text) || asDate(c.text, 'dmy')))
  const [first, ...rest] = rows
  const heads = first && rest.length && words(first) && first.filter((c) => c?.text).length > 1 && (rest.some((r) => !words(r)) || (first.every((c) => !c?.text || c.bold) && !rest.every((r) => r.every((c) => !c?.text || c.bold)))) ? 1 : 0
  return { cols: t.cols, rows, ruled: t.ruled, heads }
}

/** The tables of a file, those that go on over a page's end joined into one, and the words outside them. */
export function sheetsOf(doc: OfficeDoc): { sheets: Sheet[]; tables: number } {
  const sheets: Sheet[] = []
  const other: (SheetCell | null)[][] = []
  /** The last table, while nothing but the end of its page has come after it. */
  let open: { sheet: Sheet; page: number } | null = null
  doc.pages.forEach((page, i) => {
    const blocks = page.bands.flatMap((b) => b.columns.flatMap((c) => c.blocks))
    blocks.forEach((b, k) => {
      if (b.kind === 'picture') return
      if (b.kind === 'para') {
        const text = `${b.list ? (b.list.ordered ? `${b.list.n}${b.list.close} ` : '• ') : ''}${b.runs.map((r) => r.text).join('')}`
        other.push([{ text: String(i + 1) }, ...text.split('\t').map((t) => ({ text: t.trim(), bold: b.runs.every((r) => r.bold) }))])
        // A line of small print at the foot, or a title repeated at the top, doesn't end a table that goes on.
        if (open && b.y < page.height * 0.85 && b.y > page.height * 0.2) open = null
        return
      }
      const next = sheetOf(b)
      const wide = (c: number[]) => c.reduce((a, x) => a + x, 0)
      const goesOn = open && open.page === i - 1 && !blocks.slice(0, k).some((x) => x.kind === 'table') && open.sheet.cols.length === next.cols.length && next.cols.every((w, c) => Math.abs(w / wide(next.cols) - open!.sheet.cols[c] / wide(open!.sheet.cols)) < 0.06)
      if (goesOn && open) {
        const { sheet } = open
        const again = sheet.rows[0] && next.rows[0] && rowText(sheet.rows[0]) === rowText(next.rows[0]) ? 1 : 0
        sheet.rows.push(...next.rows.slice(again))
        sheet.cols = sheet.cols.map((w, c) => Math.max(w, next.cols[c]))
        if (!again && next.heads && !sheet.heads) next.heads = 0
        open.page = i
      } else {
        const sheet: Sheet = { name: `Table ${sheets.length + 1}`, ...next }
        sheets.push(sheet)
        open = { sheet, page: i }
      }
    })
  })
  const tables = sheets.length
  if (tables && other.length) sheets.push({ name: 'Other text', cols: [40, 420], rows: [[{ text: 'Page', bold: true }, { text: 'Text', bold: true }], ...other], heads: 1 })
  return { sheets, tables }
}

const letter = (c: number): string => (c >= 26 ? letter(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + (c % 26))
const MOST_ROWS = 1_048_576
const MOST_LETTERS = 32_767

export function writeXlsx(sheets: readonly Sheet[]): Uint8Array {
  const formats = new Map<string, number>()
  const fills = new Map<string, number>()
  const looks = new Map<string, number>([['0|0|0|0||0', 0]])
  const id = <K,>(m: Map<K, number>, k: K, from = 0) => {
    if (!m.has(k)) m.set(k, m.size + from)
    return m.get(k)!
  }
  const look = (c: SheetCell, v: Value | null, ruled: boolean) => {
    const format = v && v.format !== 'General' ? id(formats, v.format, 164) : 0
    const fill = /^#[0-9a-f]{6}$/i.test(c.fill ?? '') ? id(fills, c.fill!.slice(1).toUpperCase(), 2) : 0
    // A number or date is at the right by itself; anything else is said.
    const align = c.align === (v ? 'right' : 'left') ? '' : (c.align ?? '')
    return id(looks, [format, c.bold ? 1 : 0, fill, ruled ? 1 : 0, align, c.text.includes('\n') || c.text.length > 60 ? 1 : 0].join('|'))
  }
  const xml = sheets.map((s) => {
    const merges: string[] = []
    const orders = s.cols.map((_, c) => dateOrder(s.rows.map((r) => r[c]?.text ?? '')))
    const longest = s.cols.map(() => 0)
    const rows = s.rows.slice(0, MOST_ROWS).map((r, i) => {
      const cells = r.map((c, k) => {
        const at = `${letter(k)}${i + 1}`
        if (!c) return s.ruled ? `<c r="${at}" s="${look({ text: '' }, null, true)}"/>` : ''
        if ((c.span ?? 1) > 1 || (c.down ?? 1) > 1) merges.push(`${at}:${letter(k + (c.span ?? 1) - 1)}${i + (c.down ?? 1)}`)
        else if (longest[k] !== undefined) longest[k] = Math.max(longest[k], ...c.text.split('\n').map((t) => t.length))
        const v = i < (s.heads ?? 0) || !c.text ? null : (asNumber(c.text) ?? asDate(c.text, orders[k] ?? null))
        const style = look(c, v, !!s.ruled)
        if (v) return `<c r="${at}" s="${style}"><v>${v.value}</v></c>`
        return c.text ? `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(c.text.slice(0, MOST_LETTERS))}</t></is></c>` : `<c r="${at}" s="${style}"/>`
      })
      return `<row r="${i + 1}">${cells.join('')}</row>`
    })
    const widths = s.cols.map((w, c) => Math.min(80, Math.max(6, Math.min((w * 96) / 72 / 7, 60), Math.min(longest[c], 48) * 1.05 + 2)))
    const last = `${letter(Math.max(0, ...s.rows.map((r) => r.length - 1)))}${Math.max(1, s.rows.length)}`
    return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0">${s.heads ? `<pane ySplit="${s.heads}" topLeftCell="A${s.heads + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<ignoredErrors><ignoredError sqref="A1:${last}" numberStoredAsText="1"/></ignoredErrors></worksheet>`
  })
  const edge = '<left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/>'
  const xfs = [...looks.keys()].map((k) => {
    const [format, bold, fill, border, align, wrap] = k.split('|')
    return `<xf numFmtId="${format}" fontId="${bold}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${`<alignment${align ? ` horizontal="${align}"` : ''} vertical="top"${wrap === '1' ? ' wrapText="1"' : ''}/>`}</xf>`
  })
  const styles = `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.size ? `<numFmts count="${formats.size}">${[...formats].map(([f, n]) => `<numFmt numFmtId="${n}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="${fills.size + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${[...fills.keys()].map((f) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${f}"/></patternFill></fill>`).join('')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${edge}</border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  return pack({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': relsXml([{ id: 'r1', type: 'officeDocument', target: 'xl/workbook.xml' }]),
    'xl/workbook.xml': `${XML}<workbook xmlns="${main}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relsXml([...sheets.map((_, i) => ({ id: `r${i + 1}`, type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` })), { id: 'rS', type: 'styles', target: 'styles.xml' }]),
    'xl/styles.xml': styles,
    ...Object.fromEntries(xml.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x])),
  })
}
