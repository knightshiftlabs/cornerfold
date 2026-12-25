// Real PDFs read into parts, through pdf.js as in the app, and on to what a Word file is made of.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib'
import { familyOf, readParts } from '../src/lib/pageParts'
import { regionsOf, wordsLeft, joined } from '../src/lib/pageRegions'
import { buildDoc } from '../src/lib/officeDoc'
import { toMarkdown } from '../src/lib/markdown'
import type { Block } from '../src/lib/pageModel'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const FONTS = resolve('node_modules/pdfjs-dist/standard_fonts') + '/'
async function read(bytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true, standardFontDataUrl: FONTS }).promise
  const out = []
  for (let i = 1; i <= pdf.numPages; i++) out.push(await readParts((await pdf.getPage(i)) as never, pdfjs.OPS as never))
  await pdf.loadingTask.destroy()
  return out
}
async function make(draw: (page: import('@cantoo/pdf-lib').PDFPage, fonts: Record<'plain' | 'bold' | 'slanted' | 'mono', import('@cantoo/pdf-lib').PDFFont>, doc: PDFDocument) => void | Promise<void>, size: [number, number] = [600, 800]) {
  const doc = await PDFDocument.create()
  const fonts = { plain: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), slanted: await doc.embedFont(StandardFonts.TimesRomanItalic), mono: await doc.embedFont(StandardFonts.Courier) }
  await draw(doc.addPage(size), fonts, doc)
  return doc.save()
}
const blocksOf = (d: ReturnType<typeof buildDoc>): Block[] => d.pages.flatMap((p) => p.bands.flatMap((b) => b.columns.flatMap((c) => c.blocks)))

describe('font names', () => {
  it('as Word knows them', () => {
    const all: [string, string][] = [['ABCDEF+Helvetica-Bold', 'Arial'], ['ArialMT', 'Arial'], ['Arial,BoldItalic', 'Arial'], ['TimesNewRomanPS-BoldMT', 'Times New Roman'], ['LiberationSerif', 'Times New Roman'], ['CourierNewPSMT', 'Courier New'], ['Calibri-Light', 'Calibri'], ['Carlito-Bold', 'Calibri'], ['BCDEEE+Cambria,Bold', 'Cambria'], ['CMR10', 'Cambria'], ['CMBX12', 'Cambria'], ['CMTT10', 'Courier New'], ['TrebuchetMS-Bold', 'Trebuchet MS'], ['OpenSans-Regular', 'Open Sans'], ['Georgia', 'Georgia'], ['', 'Calibri']]
    for (const [pdf, word] of all) expect(familyOf(pdf), pdf).toBe(word)
  })
  it('a name made of nothing but endings is done with at once', () => {
    const t = performance.now()
    familyOf(`${'PSMT'.repeat(5000)}x`)
    familyOf(`x${'PSMT'.repeat(5000)}`)
    expect(performance.now() - t).toBeLessThan(200)
  })
})

describe('words', () => {
  it('where they stand, how big, in what font and colour, and what they link to', async () => {
    const [p] = await read(
      await make((page, f, doc) => {
        page.drawText('Plain', { x: 60, y: 700, size: 12, font: f.plain })
        page.drawText('Bold red', { x: 60, y: 680, size: 12, font: f.bold, color: rgb(1, 0, 0) })
        page.drawText('Slanted', { x: 60, y: 660, size: 14, font: f.slanted })
        const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [55, 695, 100, 715], A: { S: 'URI', URI: PDFString.of('https://example.com/') } }))
        const bad = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [55, 655, 200, 675], A: { S: 'URI', URI: PDFString.of('file:///etc/passwd') } }))
        page.node.set(PDFName.of('Annots'), doc.context.obj([link, bad]))
      }),
    )
    expect(p.words).toMatchObject([
      { str: 'Plain', x: 60, y: 100, size: 12, font: 'Arial', bold: false, italic: false, link: 'https://example.com/' },
      { str: 'Bold red', y: 120, font: 'Arial', bold: true, color: '#ff0000' },
      { str: 'Slanted', y: 140, size: 14, font: 'Times New Roman', italic: true },
    ])
    expect(p.words[0].color).toBeUndefined()
    expect(p.words[2].link).toBeUndefined()
  })
  it('letters drawn narrower than they are', async () => {
    const [p] = await read(await make((page, f) => page.drawText('Narrow', { x: 60, y: 700, size: 12, font: f.mono })))
    expect(p.words[0].stretch).toBeUndefined()
    const doc = await PDFDocument.create()
    const page = doc.addPage([600, 800])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: font.ref } }))
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('BT /F1 12 Tf 60 Tz 60 700 Td (Narrow) Tj ET')))
    expect((await read(await doc.save()))[0].words[0].stretch).toBe(60)
  })
  it('a page written sideways is turned to be read; words at a slant are set aside', async () => {
    const [side] = await read(await make((page, f) => ['Everything here', 'is written up the page'].forEach((t, i) => page.drawText(t, { x: 100 + i * 14, y: 60, size: 12, font: f.plain, rotate: degrees(90) }))))
    expect(side).toMatchObject({ width: 800, height: 600, rotation: 90, turned: [] })
    expect(side.words.map((x) => x.str)).toEqual(['Everything here', 'is written up the page'])
    const [mixed] = await read(
      await make((page, f) => {
        page.drawText('Most of the words on this page are level.', { x: 60, y: 700, size: 12, font: f.plain })
        page.drawText('DRAFT', { x: 200, y: 300, size: 60, font: f.plain, rotate: degrees(45) })
      }),
    )
    expect(mixed).toMatchObject({ rotation: 0, turned: ['DRAFT'] })
    expect(toMarkdown([{ ...mixed, pieces: mixed.words }])).toBe('Most of the words on this page are level.\n\nDRAFT\n')
  })
  it('a page the file itself turns is read as it is seen', async () => {
    const [p] = await read(
      await make((page, f) => {
        page.setRotation(degrees(90))
        page.drawText('Seen level', { x: 100, y: 60, size: 12, font: f.plain, rotate: degrees(90) })
      }),
    )
    expect(p).toMatchObject({ width: 800, height: 600, rotation: 90 })
    expect(p.words[0].str).toBe('Seen level')
  })
  it('the round marks of a list are found when they are drawn, not written', async () => {
    const [p] = await read(
      await make((page, f) =>
        ['One', 'Two'].forEach((t, i) => {
          page.drawCircle({ x: 64, y: 704 - i * 16, size: 1.8, color: rgb(0, 0, 0) })
          page.drawText(t, { x: 76, y: 700 - i * 16, size: 12, font: f.plain })
        }),
      ),
    )
    expect(blocksOf(buildDoc([p])).map((b) => b.kind === 'para' && [b.runs[0].text, b.list?.ordered])).toEqual([['One', false], ['Two', false]])
  })
  it('a tagged file says which its headings are', async () => {
    const parts = await read(new Uint8Array(readFileSync('tests/fixtures/tagged.pdf')))
    expect(parts[0].tree).toBeTruthy()
    expect(blocksOf(buildDoc(parts)).filter((b) => b.kind === 'para' && b.heading).length).toBeGreaterThan(0)
  })
})

describe('what becomes a picture', () => {
  const chart = async (page: import('@cantoo/pdf-lib').PDFPage, f: Record<string, import('@cantoo/pdf-lib').PDFFont>) => {
    page.drawText('The chart shows how sales went over the year, by quarter, in lakhs.', { x: 60, y: 740, size: 11, font: f.plain })
    for (let i = 0; i < 4; i++) page.drawRectangle({ x: 100 + i * 50, y: 500, width: 30, height: 40 + i * 30, color: rgb(0.2, 0.4, 0.9) }), page.drawText(`Q${i + 1}`, { x: 108 + i * 50, y: 486, size: 9, font: f.plain })
    page.drawSvgPath('M 100 200 C 150 150 200 180 290 100', { x: 0, y: 800, borderColor: rgb(1, 0, 0), borderWidth: 1.5 })
    page.drawText('50', { x: 76, y: 560, size: 9, font: f.plain })
    page.drawLine({ start: { x: 95, y: 500 }, end: { x: 300, y: 500 }, thickness: 1 })
    page.drawText('What it means is explained in the text that follows underneath it.', { x: 60, y: 420, size: 11, font: f.plain })
  }
  it('a chart, with the figures along its edges, and not the words around it', async () => {
    const [p] = await read(await make(chart))
    const regions = regionsOf(p, [])
    expect(regions).toHaveLength(1)
    expect(regions[0].drawing).toBe(true)
    expect(wordsLeft(p, regions).map((x) => x.str)).toEqual(['The chart shows how sales went over the year, by quarter, in lakhs.', 'What it means is explained in the text that follows underneath it.'])
  })
  it('a chart of nothing but bars, yes; boxes with writing in them, no', async () => {
    const bars = async (label: string) =>
      regionsOf(
        (await read(await make((page, f) => [40, 90, 60, 120].forEach((h, i) => (page.drawRectangle({ x: 100 + i * 45, y: 300, width: 30, height: h, color: rgb(0.1, 0.5, 0.3) }), page.drawText(label, { x: 101 + i * 45, y: 310, size: 6, font: f.plain }))))))[0],
        [],
      )
    expect(await bars('12')).toMatchObject([{ drawing: true }])
    expect(await bars('A label long enough')).toEqual([])
  })
  it('strips of one scan are one picture; boxes far apart stay apart', () => {
    expect(joined([{ x: 0, y: 0, w: 100, h: 20 }, { x: 0, y: 20, w: 100, h: 20 }, { x: 0, y: 40, w: 100, h: 20 }], 1)).toEqual([{ x: 0, y: 0, w: 100, h: 60 }])
    expect(joined([{ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 50, w: 10, h: 10 }], 5)).toHaveLength(2)
  })
  it('not a table’s lines, nor an ornament round the writing', async () => {
    const [p] = await read(
      await make((page, f) => {
        page.drawSvgPath('M 40 40 C 40 30 560 30 560 40 L 560 400 C 560 410 40 410 40 400 Z', { x: 0, y: 800, borderColor: rgb(0, 0, 0), borderWidth: 1 })
        for (let i = 0; i < 8; i++) page.drawText('Writing inside a frame with round corners, which is no drawing of it.', { x: 60, y: 720 - i * 14, size: 11, font: f.plain })
      }),
    )
    expect(regionsOf(p, [])).toEqual([])
    expect(regionsOf({ ...p, walked: { ...p.walked, shapes: [{ x: 100, y: 100, w: 40, h: 40 }] } }, [{ x: 60, y: 60, w: 300, h: 300 }])).toEqual([])
  })
})
