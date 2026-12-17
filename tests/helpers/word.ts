// Word files for tests, written with the docx library, so each test knows exactly what the file holds.
import {
  AlignmentType, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat, PageNumber, PageOrientation, Packer, PageBreak, Paragraph, SectionType, Tab,
  Table, TableCell, TableRow, TabStopType, TextRun, WidthType,
} from 'docx'
import { PDFDocument } from '@cantoo/pdf-lib'

/** A 2×2 red PNG, made by pdf-lib-free means: the smallest valid PNG is easiest kept as bytes. */
export const RED_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
)

const LONG = 'This sentence is here to fill the page with ordinary words so the text runs on to a second page. '

export interface WordOptions {
  /** Page size in twips (1/20 of a point) and font, to check they are read from the file. */
  letter?: boolean
  font?: string
  /** Paragraphs of filler, to make the document run over several pages. */
  filler?: number
  /** Extra paragraphs, added after the Greek. */
  extra?: string[]
}

/** A small report: a title, headings, styled text, lists, a table, a picture, a page break and some Greek. */
export async function sampleDocx(o: WordOptions = {}): Promise<Uint8Array> {
  const doc = new Document({
    styles: { default: { document: { run: { font: o.font ?? 'Calibri', size: 22 } } } },
    numbering: {
      config: [{ reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }] }],
    },
    sections: [
      {
        properties: o.letter ? { page: { size: { width: 12240, height: 15840 } } } : {},
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('Quarterly report')] }),
          new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Summary')] }),
          new Paragraph({
            children: [new TextRun('Sales rose by '), new TextRun({ text: 'twelve percent', bold: true }), new TextRun(' and costs '), new TextRun({ text: 'fell slightly', italics: true }), new TextRun('.')],
          }),
          new Paragraph({ text: 'First point', bullet: { level: 0 } }),
          new Paragraph({ text: 'Nested point', bullet: { level: 1 } }),
          new Paragraph({ text: 'Open the file', numbering: { reference: 'steps', level: 0 } }),
          new Paragraph({ text: 'Check the totals', numbering: { reference: 'steps', level: 0 } }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({ children: [new TableCell({ children: [new Paragraph('Region')] }), new TableCell({ children: [new Paragraph('Revenue')] })] }),
              new TableRow({ children: [new TableCell({ children: [new Paragraph('North')] }), new TableCell({ children: [new Paragraph('4,200')] })] }),
            ],
          }),
          new Paragraph({ children: [new ImageRun({ type: 'png', data: RED_PNG, transformation: { width: 120, height: 120 } })] }),
          new Paragraph({ children: [new TextRun('Greek: αβγ end.')] }),
          ...(o.extra ?? []).map((t) => new Paragraph(t)),
          ...Array.from({ length: o.filler ?? 0 }, () => new Paragraph(LONG.repeat(4))),
          new Paragraph({ children: [new PageBreak()] }),
          new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Appendix')] }),
          new Paragraph('The last page.'),
        ],
      },
    ],
  })
  return new Uint8Array(await Packer.toBuffer(doc))
}

/** Every page's text, as pdf.js reads it, in order. */
export async function pdfText(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const pages: string[] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent()
    pages.push(content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''))
  }
  await pdf.loadingTask.destroy()
  return pages
}

export const pageSize = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPage(0).getSize()

/**
 * Three sections: a portrait A4 cover with no header, a landscape section whose page numbers start again at 1, and
 * a portrait one that carries on. Headers name the report; footers number the pages "Page n of N".
 */
export async function sectionedDocx(): Promise<Uint8Array> {
  const header = new Header({
    children: [new Paragraph({ tabStops: [{ type: TabStopType.CENTER, position: 4500 }, { type: TabStopType.RIGHT, position: 9000 }], children: [new TextRun('Acme Ltd'), new TextRun({ children: [new Tab(), 'Annual report', new Tab(), 'गोपनीय'] })] })],
  })
  const footer = new Footer({
    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES] })] })],
  })
  const doc = new Document({
    sections: [
      {
        properties: { titlePage: true, page: { size: { width: 11906, height: 16838 } } },
        headers: { default: header, first: new Header({ children: [] }) },
        footers: { default: footer, first: new Footer({ children: [] }) },
        children: [new Paragraph('Cover page.')],
      },
      {
        properties: { type: SectionType.NEXT_PAGE, page: { size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE }, pageNumbers: { start: 1 } } },
        headers: { default: header },
        footers: { default: footer },
        children: [new Paragraph('A wide table page.'), new Paragraph({ children: [new PageBreak()] }), new Paragraph('Still wide.')],
      },
      {
        properties: { type: SectionType.NEXT_PAGE, page: { size: { width: 11906, height: 16838 } } },
        headers: { default: header },
        footers: { default: footer },
        children: [new Paragraph('Back to portrait.')],
      },
    ],
  })
  return new Uint8Array(await Packer.toBuffer(doc))
}

/** Each line of text on each page (per column), with where it starts, in points from the bottom left. */
export async function pdfPlaces(bytes: Uint8Array): Promise<{ str: string; x: number; y: number }[][]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const pages: { str: string; x: number; y: number }[][] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent()
    const items = content.items.flatMap((it) => ('str' in it && it.str.trim() ? [{ str: it.str, x: it.transform[4], y: it.transform[5] }] : []))
    // Words drawn one by one on the same line, and close together, are one piece of text.
    const rows: { str: string; x: number; y: number; end: number }[] = []
    for (const it of items.sort((a, b) => b.y - a.y || a.x - b.x)) {
      const row = rows.find((r) => Math.abs(r.y - it.y) < 0.5 && it.x - r.end < 40 && it.x >= r.x)
      if (row) (row.str += ` ${it.str}`), (row.end = it.x + it.str.length * 6)
      else rows.push({ ...it, end: it.x + it.str.length * 6 })
    }
    pages.push(rows.map(({ str, x, y }) => ({ str, x, y })))
  }
  await pdf.loadingTask.destroy()
  return pages
}

/** A .docx built with the docx library, its document.xml then changed by `edit` (for what the library can't write). */
export async function editedDocx(doc: Document, edit: (xml: string) => string = (x) => x): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc))
  zip.file('word/document.xml', edit(await zip.file('word/document.xml')!.async('string')))
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}
