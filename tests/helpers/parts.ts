// Office files put together from raw parts, so that a test says exactly what is in them.
import { strToU8, zipSync } from 'fflate'

export type Parts = Record<string, string | Uint8Array>
export const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
/** What a part points to: number, kind, where; a fourth word when it is outside the file. */
export const rels = (...links: [string, string, string, boolean?][]) => `<Relationships>${links.map(([id, type, target, outside]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`
export const zip = (parts: Parts) => zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])))

const SPACES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
export interface WordParts {
  styles?: string
  numbering?: string
  settings?: string
  /** Word's own number for how it lays out: 15 since 2013. */
  mode?: number
  links?: [string, string, string, boolean?][]
  /** Headers, footers and notes by the name of their part: what goes in them. */
  parts?: Parts
  /** What goes round the body: a colour of paper. */
  before?: string
}
const ROOTS: [RegExp, string][] = [[/header/, 'hdr'], [/footer/, 'ftr'], [/footnotes/, 'footnotes'], [/endnotes/, 'endnotes']]
/** A Word file of raw parts. Its letters are 10-point Arial unless a style says otherwise, and its page is 400 by 500 points with margins of 50. */
export function docx(body: string, more: WordParts = {}): Uint8Array {
  const whole = (name: string, xml: string) => `<w:${name} ${SPACES}>${xml}</w:${name}>`
  return zip({
    '_rels/.rels': rels(['r1', 'officeDocument', 'word/document.xml']),
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?>${whole('document', `${more.before ?? ''}<w:body>${body}${/<\/w:sectPr>$/.test(body) ? '' : sect()}</w:body>`)}`,
    'word/_rels/document.xml.rels': rels(['st', 'styles', 'styles.xml'], ['nu', 'numbering', 'numbering.xml'], ['se', 'settings', 'settings.xml'], ...(more.links ?? [])),
    'word/styles.xml': whole('styles', more.styles ?? plainStyles()),
    'word/numbering.xml': whole('numbering', more.numbering ?? ''),
    'word/settings.xml': whole('settings', `${more.settings ?? ''}<w:compat><w:compatSetting w:name="compatibilityMode" w:val="${more.mode ?? 15}"/></w:compat>`),
    ...Object.fromEntries(Object.entries(more.parts ?? {}).map(([name, v]) => { const root = ROOTS.find(([is]) => is.test(name))?.[1]; return [name, typeof v === 'string' && root && !v.startsWith('<Relationships') ? whole(root, v) : v] })), // prettier-ignore
  })
}
export const plainStyles = (run = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="20"/>', para = '', more = '') => `<w:docDefaults><w:rPrDefault><w:rPr>${run}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>${para}</w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>${more}`
export const sect = (more = '', size = '<w:pgSz w:w="8000" w:h="10000"/>', margins = 'w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="400" w:footer="400"') => `<w:sectPr>${more}${size}<w:pgMar ${margins}/></w:sectPr>`
/** A run of letters, and a paragraph of runs or of plain words. */
export const run = (text: string, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
export const wp = (inside = '', pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inside.startsWith('<') ? inside : inside ? run(inside) : ''}</w:p>`
const LINE = 'w:val="single" w:sz="8" w:space="0" w:color="000000"'
export const wtbl = (rows: string[], widths: number[], pr = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} ${LINE}/>`).join('')}</w:tblBorders>`) => `<w:tbl><w:tblPr>${pr}</w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w * 20}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`
export const wtr = (cells: string[], pr = '') => `<w:tr>${pr ? `<w:trPr>${pr}</w:trPr>` : ''}${cells.join('')}</w:tr>`
/** A cell of this width in points, or one that says no width when it is 0. */
export const wtc = (inside: string, width = 0, pr = '') => `<w:tc><w:tcPr>${width ? `<w:tcW w:w="${width * 20}" w:type="dxa"/>` : ''}${pr}</w:tcPr>${inside.startsWith('<w:p') || inside.startsWith('<w:tbl') ? inside : wp(inside)}</w:tc>`
