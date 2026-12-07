// Word to PDF: what a .docx holds comes out as real, selectable text, laid out on the document's own page size.
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { describeNotes, htmlToBlocks, NotWordError, readPictureSizes, readSetup, readWord } from '../src/lib/wordRead'
import { cleanText, layOut } from '../src/lib/wordLayout'
import { pageSize, pdfText, sampleDocx, sectionedDocx } from './helpers/word'
import { PDFDocument } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'

installBrowserImageApis()

/** Both halves, as the app runs them: read on the page, laid out in the engine. */
async function wordToPdf(bytes: Uint8Array, title: string) {
  const { blocks, setup } = await readWord(bytes)
  return layOut(blocks, setup)
}

describe('Word to PDF', () => {
  it('keeps the text, in order, as text that can be selected and searched', async () => {
    const { bytes, notes } = await wordToPdf(await sampleDocx(), 'report')
    const pages = await pdfText(bytes)
    const all = pages.join('\n')
    for (const words of ['Quarterly report', 'Summary', 'twelve percent', 'fell slightly', 'First point', 'Nested point', 'Open the file', 'Check the totals', 'Region', 'Revenue', 'North', '4,200'])
      expect(all).toContain(words)
    expect(all.indexOf('Summary')).toBeLessThan(all.indexOf('Region'))
    expect(all).toMatch(/1\.\s*Open the file/)
    expect(all).toMatch(/2\.\s*Check the totals/)
    // Greek letters aren't in the standard fonts: the device's fonts draw them, and they stay searchable text.
    expect(all).toContain('Greek: αβγ end.')
    expect(notes).toEqual({ replaced: 0, pictures: 0 })
  })

  it('keeps text in other scripts, drawn with the device’s fonts and still searchable, wrapping long lines', async () => {
    const chinese = '这是一段很长的中文文字，没有空格，所以必须在字与字之间换行才能放进页面里。'.repeat(4)
    const extra = ['हिन्दी में एक वाक्य, जो खोजा जा सकता है।', chinese, 'مرحبا بالعالم', '日本語のテキスト']
    const { bytes, notes } = await wordToPdf(await sampleDocx({ extra }), 'scripts')
    const all = (await pdfText(bytes)).join('\n')
    const bare = all.replace(/\s+/g, '')
    for (const t of extra) expect(bare, JSON.stringify(all.slice(all.indexOf('Greek')))).toContain(t.replace(/\s+/g, ''))
    expect(notes.replaced).toBe(0)
  })

  it('gives each section its own page size, and draws headers and footers with page numbers', async () => {
    const { bytes } = await wordToPdf(await sectionedDocx(), 'sections')
    const doc = await PDFDocument.load(bytes)
    const sizes = doc.getPages().map((p) => p.getSize()).map(({ width, height }) => (width > height ? 'landscape' : 'portrait'))
    expect(sizes).toEqual(['portrait', 'landscape', 'landscape', 'portrait'])
    const pages = await pdfText(bytes)
    // The cover has its own (empty) header and footer.
    expect(pages[0]).not.toContain('Acme')
    expect(pages[0]).not.toContain('Page')
    // The landscape section counts from 1 again, and the count carries on after it.
    expect(pages[1]).toContain('Page 1 of 4')
    expect(pages[2]).toContain('Page 2 of 4')
    expect(pages[3]).toContain('Page 3 of 4')
    for (const p of pages.slice(1)) {
      expect(p).toContain('Acme Ltd')
      expect(p).toContain('Annual report')
      expect(p).toContain('गोपनीय')
    }
    expect(pages[3]).toContain('Back to portrait.')
  })

  it('starts a new page where the document has a page break', async () => {
    const pages = await pdfText((await wordToPdf(await sampleDocx(), 'report')).bytes)
    expect(pages).toHaveLength(2)
    expect(pages[0]).not.toContain('Appendix')
    expect(pages[1]).toContain('Appendix')
    expect(pages[1]).toContain('The last page.')
  })

  it('runs long text on to more pages, with every word kept', async () => {
    const pages = await pdfText((await wordToPdf(await sampleDocx({ filler: 30 }), 'long')).bytes)
    expect(pages.length).toBeGreaterThan(3)
    const words = pages.join(' ').match(/fill the page/g) ?? []
    expect(words).toHaveLength(30 * 4)
  })

  it('uses the page size from the file, A4 by default', async () => {
    const a4 = await pageSize((await wordToPdf(await sampleDocx(), 'a4')).bytes)
    expect(a4.width).toBeCloseTo(595.3, 0)
    expect(a4.height).toBeCloseTo(841.9, 0)
    const letter = await pageSize((await wordToPdf(await sampleDocx({ letter: true }), 'letter')).bytes)
    expect(letter).toEqual({ width: 612, height: 792 })
  })

  it('reads whether the body font has serifs, and the body text size', async () => {
    const setup = async (font?: string) => readSetup(await JSZip.loadAsync(await sampleDocx({ font })))
    expect(await setup('Times New Roman')).toMatchObject({ serif: true, base: 11 })
    expect(await setup('Calibri')).toMatchObject({ serif: false })
    expect(await setup('Open Sans')).toMatchObject({ serif: false })
  })

  it('shows pictures at the size the document gives them, not their pixel size', async () => {
    const { blocks } = await readWord(await sampleDocx())
    const picture = blocks.find((b) => b.kind === 'image')
    // A 2×2 pixel picture set to 120×120 pixels in Word: 90 points square.
    expect(picture).toMatchObject({ type: 'image/png', size: [90, 90] })
  })

  it('reads picture sizes from current and older Word files, skipping drawn shapes', async () => {
    const zip = new JSZip()
    zip.file(
      'word/document.xml',
      `<w:document xmlns:w="w" xmlns:wp="wp" xmlns:a="a" xmlns:v="v"><w:body>
        <w:p><w:r><w:drawing><wp:inline><wp:extent cx="1270000" cy="635000"/><a:graphic><a:blip/></a:graphic></wp:inline></w:drawing></w:r></w:p>
        <w:p><w:r><w:drawing><wp:anchor><wp:extent cx="99" cy="99"/><a:graphic><wps:wsp xmlns:wps="wps"/></a:graphic></wp:anchor></w:drawing></w:r></w:p>
        <w:p><w:r><w:pict><v:shape style="position:absolute;width:1in;height:36pt"><v:imagedata/></v:shape></w:pict></w:r></w:p>
        <w:p><w:r><w:pict><v:shape style="width:auto"><v:imagedata/></v:shape></w:pict></w:r></w:p>
      </w:body></w:document>`,
    )
    expect(await readPictureSizes(zip)).toEqual([[100, 50], [72, 36], null])
  })

  it('refuses a file that is not a Word document', async () => {
    await expect(wordToPdf(new TextEncoder().encode('not a zip'), 'x')).rejects.toBeInstanceOf(NotWordError)
    const zip = new JSZip()
    zip.file('content.xml', '<x/>')
    await expect(wordToPdf(await zip.generateAsync({ type: 'uint8array' }), 'x')).rejects.toBeInstanceOf(NotWordError)
  })
})

describe('reading what mammoth writes', () => {
  it('turns headings, styled text, lists, tables, pictures and breaks into blocks', () => {
    const blocks = htmlToBlocks(
      '<h2>Title</h2><p>One <strong>two</strong> <em>three</em> x<sup>2</sup></p><ul><li>a<ul><li>b</li></ul></li></ul><ol><li><p>c</p></li></ol>' +
        '<table><tr><th>H</th><td colspan="2">wide</td></tr></table><hr /><p><img src="data:image/png;base64,AAEC" /></p>',
    )
    expect(blocks.map((b) => b.kind)).toEqual(['para', 'para', 'para', 'para', 'para', 'table', 'break', 'image'])
    expect(blocks[0]).toMatchObject({ heading: 2 })
    expect(blocks[1]).toMatchObject({ spans: [{ text: 'One ' }, { text: 'two', bold: true }, { text: ' ' }, { text: 'three', italic: true }, { text: ' x' }, { text: '2', shift: 'up' }] })
    expect(blocks[2]).toMatchObject({ level: 1, marker: '•' })
    expect(blocks[3]).toMatchObject({ level: 2, marker: '–' })
    expect(blocks[4]).toMatchObject({ level: 1, marker: '1.', spans: [{ text: 'c' }] })
    const table = blocks[5] as Extract<(typeof blocks)[number], { kind: 'table' }>
    expect(table.rows[0].map((c) => c.span)).toEqual([1, 2])
    expect(table.rows[0][0].blocks[0]).toMatchObject({ spans: [{ text: 'H', bold: true }] })
    expect(blocks[7]).toMatchObject({ type: 'image/png', bytes: Uint8Array.of(0, 1, 2) })
  })

  it('keeps characters the standard fonts have, swaps common ones they lack, and counts the rest', () => {
    const shown = new Set([...'abc -?•'].map((c) => c.codePointAt(0)!))
    const notes = { replaced: 0, pictures: 0 }
    expect(cleanText('a‑b\tc­​', shown, notes)).toBe('a-b    c')
    expect(cleanText('a漢字b', shown, notes)).toBe('a??b')
    expect(notes.replaced).toBe(2)
  })

  it('says what was left out, only when something was', () => {
    expect(describeNotes('memo.docx', { replaced: 0, pictures: 0 })).toBeNull()
    expect(describeNotes('memo.docx', { replaced: 1, pictures: 2 })).toBe(
      'memo.docx: 1 character outside Latin letters became “?”, and 2 pictures in a format other than PNG or JPEG were left out.',
    )
  })
})
