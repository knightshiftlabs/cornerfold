// Small Excel and PowerPoint files made from the few parts a test cares about, and ways to see what came of them.
import { createCanvas } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import { PDFDocument } from '@cantoo/pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PLAIN_REGION, type Region } from '../../src/lib/numberFormat'
import { Package } from '../../src/lib/package'
import { layOutBook, type OfficeNotes } from '../../src/lib/sheetPage'
import { layOutSlides } from '../../src/lib/slidePage'
import { Type } from '../../src/lib/textSet'
import { rels, zip, type Parts } from './parts'
import { officeToPdf, type OfficeKind, type Typefaces } from '../../src/lib/officeToPdf'
import { TYPE_FILES } from '../../src/lib/typeNames'

export * from './parts'

export interface SheetParts {
  name?: string
  state?: string
  /** The inside of <worksheet>, or just the rows when it starts with "<row". */
  xml: string
  rels?: string
}
export function xlsx(sheets: (SheetParts | string)[], more: { styles?: string; names?: string; strings?: string; parts?: Parts; book?: string } = {}): Uint8Array {
  const all = sheets.map((s, i) => ({ name: `Sheet${i + 1}`, ...(typeof s === 'string' ? { xml: s } : s) }))
  return zip({
    '_rels/.rels': rels(['r1', 'officeDocument', 'xl/workbook.xml']),
    'xl/workbook.xml': `<workbook>${more.book ?? ''}<sheets>${all.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="s${i + 1}"/>`).join('')}</sheets>${more.names ? `<definedNames>${more.names}</definedNames>` : ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': rels(...all.map((_, i): [string, string, string] => [`s${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['st', 'styles', 'styles.xml'], ['ss', 'sharedStrings', 'sharedStrings.xml']),
    'xl/styles.xml': more.styles ?? '<styleSheet><fonts><font><sz val="11"/><name val="Arial"/></font></fonts><cellXfs><xf/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml': more.strings ?? '<sst/>',
    ...Object.fromEntries(all.flatMap((s, i) => [[`xl/worksheets/sheet${i + 1}.xml`, `<worksheet>${s.xml.startsWith('<row') ? `<sheetData>${s.xml}</sheetData>` : s.xml}</worksheet>`], ...(s.rels ? [[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, s.rels]] : [])])),
    ...more.parts,
  })
}
/** Rows of plain values, from A1. */
export const rowsOf = (values: (string | number | null)[][], from = 1) =>
  values.map((row, r) => `<row r="${r + from}">${row.map((v, c) => (v === null ? '' : `<c r="${String.fromCharCode(65 + c)}${r + from}"${typeof v === 'string' ? ' t="inlineStr"><is><t xml:space="preserve">' + v + '</t></is></c>' : `><v>${v}</v></c>`}`)).join('')}</row>`).join('')

const EMPTY_TREE = '<nvGrpSpPr><cNvPr id="1" name=""/></nvGrpSpPr><grpSpPr/>'
/** A deck with one master and one layout, 720 by 540 points. Each slide is what goes in its tree of shapes, or a whole slide. */
export function pptx(slides: string[], more: { layout?: string; master?: string; theme?: string; parts?: Parts; slideRels?: [string, string, string, boolean?][]; deck?: string } = {}): Uint8Array {
  const whole = (kind: string, xml: string) => (xml.startsWith(`<${kind}`) ? xml : `<${kind}><cSld><spTree>${EMPTY_TREE}${xml}</spTree></cSld></${kind}>`)
  return zip({
    '_rels/.rels': rels(['r1', 'officeDocument', 'ppt/presentation.xml']),
    'ppt/presentation.xml': `<presentation><sldIdLst>${slides.map((_, i) => `<sldId id="${256 + i}" r:id="s${i + 1}"/>`).join('')}</sldIdLst><sldSz cx="9144000" cy="6858000"/>${more.deck ?? ''}</presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(...slides.map((_, i): [string, string, string] => [`s${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])),
    ...Object.fromEntries(slides.flatMap((s, i) => [[`ppt/slides/slide${i + 1}.xml`, whole('sld', s)], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(['lay', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ...(more.slideRels ?? []))]])),
    'ppt/slideLayouts/slideLayout1.xml': whole('sldLayout', more.layout ?? ''),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels(['m', 'slideMaster', '../slideMasters/slideMaster1.xml']),
    'ppt/slideMasters/slideMaster1.xml': whole('sldMaster', more.master ?? ''),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(['t', 'theme', '../theme/theme1.xml']),
    'ppt/theme/theme1.xml': more.theme ?? '<theme/>',
    ...more.parts,
  })
}
const E = (v: number) => Math.round(v * 12_700)
export const xfrm = (x: number, y: number, w: number, h: number, more = '') => `<xfrm${more}><off x="${E(x)}" y="${E(y)}"/><ext cx="${E(w)}" cy="${E(h)}"/></xfrm>`
export const solid = (hex: string) => `<solidFill><srgbClr val="${hex}"/></solidFill>`
export const shape = (box: string, inside: string, text = '', geometry = '<prstGeom prst="rect"/>') => `<sp><nvSpPr><cNvPr id="2" name=""/><cNvSpPr/><nvPr/></nvSpPr><spPr>${box}${geometry}${inside}</spPr>${text ? `<txBody><bodyPr/>${text}</txBody>` : ''}</sp>`
export const para = (text: string, pPr = '', rPr = '') => `<p>${pPr}<r>${rPr}<t>${text}</t></r></p>`

/** A document laid out by one of the converters, with the fonts every PDF program has. */
export async function laidOut(lay: (type: Type) => Promise<OfficeNotes>): Promise<{ bytes: Uint8Array; notes: OfficeNotes }> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const type = new Type(doc)
  const notes = await lay(type)
  return { bytes: await doc.save(), notes }
}
export const book = (bytes: Uint8Array, region: Region = PLAIN_REGION, name = 'Book', today = new Date(2026, 11, 25, 9, 5)) => laidOut((type) => layOutBook(new Package(bytes), type, region, name, today))
export const deck = (bytes: Uint8Array, region: Region = PLAIN_REGION) => laidOut((type) => layOutSlides(new Package(bytes), type, region))

/** An Office file as the app turns it into pages: with the open fonts it asks for, read from where the build takes them. */
export async function converted(kind: OfficeKind, bytes: Uint8Array, name = 'File'): Promise<{ bytes: Uint8Array; notes: OfficeNotes; asked: string[][] }> {
  const fonts: Typefaces = {}
  const asked: string[][] = []
  for (;;) {
    const made = await officeToPdf(kind, bytes, name, { ...fonts })
    if (!('fonts' in made)) return { ...made, asked }
    asked.push(made.fonts)
    for (const f of made.fonts) fonts[f] = new Uint8Array(readFileSync(f.endsWith('.ttf') ? `${FONTS}${f}` : TYPE_FILES.find((t) => t.file === f)!.from))
  }
}

const FONTS = new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname
export interface Words {
  text: string
  x: number
  /** From the top of the page. */
  y: number
  size: number
  width: number
}
/** The pages as anyone would find them: how large, which words where, and what colour a spot has. */
export async function look(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), standardFontDataUrl: FONTS, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise
  const pages = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const view = page.getViewport({ scale: 1 })
    let drawn: Promise<Uint8ClampedArray> | undefined
    const words: Words[] = (await page.getTextContent()).items.flatMap((t) => ('str' in t && t.str.trim() ? [{ text: t.str, x: t.transform[4], y: view.height - t.transform[5], size: Math.hypot(t.transform[2], t.transform[3]), width: t.width }] : []))
    pages.push({
      width: view.width,
      height: view.height,
      words,
      text: words.map((w) => w.text).join(' '),
      find: (text: string) => words.find((w) => w.text.includes(text)),
      links: (await page.getAnnotations()).flatMap((a) => (a.unsafeUrl ?? a.url ? [{ url: String(a.unsafeUrl ?? a.url), rect: a.rect as number[] }] : [])),
      /** The colour at a point, from the top left, as "rrggbb". */
      async colour(x: number, y: number) {
        const [w, h] = [Math.ceil(view.width), Math.ceil(view.height)]
        drawn ??= (async () => {
          const c = createCanvas(w, h)
          const g = c.getContext('2d')
          await page.render({ canvas: c as never, canvasContext: g as never, viewport: view }).promise
          return g.getImageData(0, 0, w, h).data as Uint8ClampedArray
        })()
        const d = await drawn
        const at = (Math.floor(y) * w + Math.floor(x)) * 4
        return [d[at], d[at + 1], d[at + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')
      },
    })
  }
  return pages
}
/** Whether two colours are the same to the eye. */
export const near = (a: string, b: string, by = 12) => [0, 2, 4].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= by)

/** A small PNG, each dot's colour given by where it is. */
export function pngOf(w: number, h: number, colour: (x: number, y: number) => number[]) {
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, gr, b, a = 255] = colour(x, y)
      g.fillStyle = `rgba(${r},${gr},${b},${a / 255})`
      g.fillRect(x, y, 1, 1)
    }
  return new Uint8Array(c.toBuffer('image/png'))
}
