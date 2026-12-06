// Word files for tests, written with the docx library, so each test knows exactly what the file holds.
import {
  AlignmentType, Document, HeadingLevel, ImageRun, LevelFormat, Packer, PageBreak, Paragraph, Table, TableCell, TableRow, TextRun, WidthType,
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
  await pdf.destroy()
  return pages
}

export const pageSize = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPage(0).getSize()
