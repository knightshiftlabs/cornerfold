// Excel to PDF: what a workbook holds comes out on pages as Excel would print it, and is never cut short in silence.
import { describe, expect, it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { regionHere, PLAIN_REGION } from '../src/lib/numberFormat'
import { cellRef, colName, rangeRef, readBook } from '../src/lib/sheetRead'
import { headerParts, NOTHING_TO_PRINT } from '../src/lib/sheetPage'
import { Package } from '../src/lib/package'
import { book, look, near, rels, rowsOf, xlsx } from './helpers/office'

installBrowserImageApis()
const INDIA = regionHere('en-IN', 'Asia/Kolkata')
const styles = (xfs: string, more = '', fonts = '') => `<styleSheet>${more}<fonts><font><sz val="11"/><name val="Arial"/></font>${fonts}</fonts><fills><fill/><fill/><fill><patternFill patternType="solid"><fgColor rgb="FF00AA55"/></patternFill></fill></fills><borders><border/><border><left style="thin"><color rgb="FFFF0000"/></left><bottom style="thick"><color rgb="FF0000FF"/></bottom></border></borders><cellXfs><xf/>${xfs}</cellXfs></styleSheet>`

describe('where cells are', () => {
  it('reads references however they are pinned', () => {
    expect([cellRef('A1'), cellRef('$BC$12'), cellRef('XFD1048576')]).toEqual([[1, 1], [12, 55], [1_048_576, 16_384]])
    expect(rangeRef('B2:$D$9')).toEqual({ r1: 2, c1: 2, r2: 9, c2: 4 })
    expect(rangeRef('C3')).toEqual({ r1: 3, c1: 3, r2: 3, c2: 3 })
    expect([1, 26, 27, 702, 703, 16_384].map(colName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD'])
  })
})

describe('reading a workbook', () => {
  const read = (bytes: Uint8Array) => readBook(new Package(bytes), PLAIN_REGION)
  it('takes text from the shared list, from the cell, and in pieces with their own look', () => {
    const b = read(xlsx(['<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>in place</t></is></c><c r="D1" t="str"><f>A1</f><v>made</v></c><c r="E1" t="b"><v>1</v></c><c r="F1" t="e"><v>#DIV/0!</v></c><c r="G1" t="s"><v>99</v></c></row>'], { strings: '<sst><si><t>shared</t></si><si><r><t>half </t></r><r><rPr><b/></rPr><t>bold</t></r><rPh><t>ignored</t></rPh></si></sst>' }))
    const cells = b.sheets[0].rows.get(1)!.cells
    expect(cells.map((c) => c.value).slice(0, 6)).toEqual(['shared', 'half bold', 'in place', 'made', true, '#DIV/0!'])
    expect(cells[1].rich?.map((r) => [r.text, r.font?.bold])).toEqual([['half ', undefined], ['bold', true]])
    expect(cells[5].error).toBe(true)
  })
  it('leaves hidden sheets out, and counts them', () => {
    const b = read(xlsx([{ xml: rowsOf([[1]]) }, { xml: rowsOf([[2]]), state: 'hidden' }, { xml: rowsOf([[3]]), state: 'veryHidden' }]))
    expect([b.sheets.length, b.hidden]).toEqual([1, 2])
  })
  it('counts formulas the file has no result for, which can’t be worked out here', () => {
    expect(read(xlsx(['<row r="1"><c r="A1"><f>1+1</f></c><c r="B1"><f>1+1</f><v>2</v></c></row>'])).unsaved).toBe(1)
  })
})

describe('Excel to PDF', () => {
  it('puts each sheet on pages of its own, with its text as text', async () => {
    const pages = await look((await book(xlsx([rowsOf([['Item', 'Price'], ['Tea', 12.5]]), rowsOf([['Second']])]))).bytes)
    expect(pages.map((p) => p.text)).toEqual(['Item Price Tea 12.5', 'Second'])
    expect(pages[0].find('Tea')!.y).toBeGreaterThan(pages[0].find('Item')!.y)
    // Numbers stand at the right of their cell, words at the left.
    expect(pages[0].find('12.5')!.x).toBeGreaterThan(pages[0].find('Price')!.x)
  })

  it('writes numbers, money and dates as the cell says, in this region’s way', async () => {
    const file = xlsx(['<row r="1"><c r="A1" s="1"><v>1234567.891</v></c><c r="B1" s="2"><v>46381</v></c><c r="C1" s="3"><v>0.125</v></c><c r="D1" s="4"><v>-5</v></c></row>'], { styles: styles('<xf numFmtId="4"/><xf numFmtId="14"/><xf numFmtId="10"/><xf numFmtId="164"/>', '<numFmts><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0;[Red](&quot;₹&quot;#,##0)"/></numFmts>') })
    expect((await look((await book(file)).bytes))[0].text).toContain('1,234,567.89 12/25/2026 12.50%')
    const [page] = await look((await book(file, INDIA)).bytes)
    expect(page.text).toContain('12,34,567.89')
    expect(page.text).toMatch(/25[/-]12[/-]2026/)
  })

  it('never shows ##### : a number too wide for its cell is made to fit', async () => {
    const [page] = await look((await book(xlsx(['<cols><col min="1" max="1" width="4" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" s="1"><v>123456789012</v></c><c r="B1"><v>1</v></c></row></sheetData>'], { styles: styles('<xf numFmtId="3"/>') }))).bytes)
    expect(page.text).toBe('123,456,789,012 1')
    expect(page.words[0].width).toBeLessThan(30)
  })

  it('keeps the columns of a wide sheet together on one page when the file says nothing', async () => {
    const wide = [Array.from({ length: 16 }, (_, i) => `Column ${i + 1}`)]
    const pages = await look((await book(xlsx([rowsOf(wide)]))).bytes)
    expect(pages).toHaveLength(1)
    expect(pages[0].width).toBeGreaterThan(pages[0].height) // turned sideways
    expect(pages[0].find('Column 16')!.x + pages[0].find('Column 16')!.width).toBeLessThan(pages[0].width)
  })

  it('splits a sheet too wide for one page at a size that is easy to read, not at the smallest (regression)', async () => {
    const pages = await look((await book(xlsx([rowsOf([Array.from({ length: 26 }, (_, i) => `Column ${i + 1}`)])].map((rows) => `<cols><col min="1" max="26" width="16" customWidth="1"/></cols><sheetData>${rows}</sheetData><pageSetup orientation="portrait"/>`)))).bytes)
    expect(pages.length).toBeGreaterThan(1)
    for (const p of pages) expect(p.words[0].size).toBeGreaterThan(11 * 0.65)
    expect(pages.flatMap((p) => p.words).length).toBe(26)
  })

  it('makes no pages out of cells that are only painted white (regression)', async () => {
    const painted = (rows: number, words: number[]) => Array.from({ length: rows }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="1"${words.includes(i) ? ' t="inlineStr"><is><t>Words</t></is></c>' : '/>'}</row>`).join('')
    const pagesFor = async (hex: string, rows: number, words: number[]) => (await look((await book(xlsx([painted(rows, words)], { styles: `<styleSheet><fonts><font><sz val="11"/><name val="Arial"/></font></fonts><fills><fill/><fill/><fill><patternFill patternType="solid"><fgColor rgb="${hex}"/></patternFill></fill></fills><cellXfs><xf/><xf fillId="2" applyFill="1"/></cellXfs></styleSheet>` }))).bytes)).length
    // The pages in the middle have nothing on them but paint.
    expect([await pagesFor('FFFFFFFF', 150, [0, 149]), await pagesFor('FF00AA00', 150, [0, 149])]).toEqual([2, 4])
    // A band of colour under the last words is kept, but not one that goes on and on.
    expect([await pagesFor('FF00AA00', 65, [10]), await pagesFor('FFFFFFFF', 65, [10]), await pagesFor('FF00AA00', 900, [10])]).toEqual([2, 1, 1])
  })

  it('makes the next page only for words long enough to run on to it (regression)', async () => {
    const pagesFor = async (text: string) => (await look((await book(xlsx([`<sheetData>${rowsOf([[text]])}<row r="100"><c r="C100"><v>1</v></c></row></sheetData><colBreaks count="1"><brk id="1" man="1"/></colBreaks>`]))).bytes)).map((p) => p.text.slice(0, 5))
    expect(await pagesFor('Short')).toEqual(['Short', '1'])
    expect(await pagesFor('Words that run on well past the column they were typed in')).toHaveLength(3)
  })

  it('takes no notice of breaks set by hand in a direction it is told to fit, as in Excel (regression)', async () => {
    const pagesFor = async (fit: string) => (await look((await book(xlsx([`<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetData>${rowsOf([['one', 'two'], ['three', 'four']])}</sheetData><pageSetup orientation="portrait"${fit}/><rowBreaks count="1"><brk id="1" man="1"/></rowBreaks><colBreaks count="1"><brk id="1" man="1"/></colBreaks>`]))).bytes)).map((p) => [p.text, Math.round(p.words[0].size)])
    expect(await pagesFor('')).toEqual([['one two three four', 11]])
    expect(await pagesFor(' fitToHeight="0"')).toEqual([['one two', 11], ['three four', 11]])
  })

  it('follows the page setup the file gives: paper, direction, margins and scale', async () => {
    const sheet = `<sheetData>${rowsOf([['Here']])}</sheetData><pageMargins left="1" right="1" top="2" bottom="1" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" scale="50"/>`
    const [page] = await look((await book(xlsx([sheet]))).bytes)
    expect([Math.round(page.width), Math.round(page.height)]).toEqual([842, 595])
    const here = page.find('Here')!
    expect(here.x).toBeGreaterThan(72)
    expect(here.x).toBeLessThan(76)
    expect(here.y).toBeGreaterThan(144)
    expect(here.size).toBeCloseTo(5.5, 0)
  })

  it('prints only the print area, and repeats title rows on every page', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => [i ? `Row ${i + 1}` : 'Heading', i, 'outside'])
    const pages = await look((await book(xlsx([rowsOf(rows)], { names: '<definedName name="_xlnm.Print_Area" localSheetId="0">Sheet1!$A$1:$B$120</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">Sheet1!$1:$1</definedName>' }))).bytes)
    expect(pages.length).toBeGreaterThan(1)
    for (const p of pages) expect(p.text).toMatch(/^Heading/)
    expect(pages.map((p) => p.text).join(' ')).not.toContain('outside')
    // Every row is there once.
    const all = pages.flatMap((p) => p.words.map((w) => w.text))
    for (let i = 2; i <= 120; i++) expect(all.filter((t) => t === `Row ${i}`)).toHaveLength(1)
  })

  it('breaks pages where the file says', async () => {
    const pages = await look((await book(xlsx([`<sheetData>${rowsOf([['one'], ['two'], ['three']])}</sheetData><rowBreaks count="1"><brk id="2" man="1"/></rowBreaks>`]))).bytes)
    expect(pages.map((p) => p.text)).toEqual(['one two', 'three'])
  })

  it('leaves out hidden rows and columns', async () => {
    const [page] = await look((await book(xlsx(['<cols><col min="2" max="2" width="9" hidden="1"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c></row><row r="2" hidden="1"><c r="A2"><v>4</v></c></row></sheetData>']))).bytes)
    expect(page.text).toBe('1 3')
  })

  it('fills cells, draws their borders, and centres a title over the cells it is merged across', async () => {
    const [page] = await look((await book(xlsx(['<cols><col min="1" max="3" width="20" customWidth="1"/></cols><sheetData><row r="1" ht="30" customHeight="1"><c r="A1" s="1" t="inlineStr"><is><t>Title</t></is></c></row><row r="2" ht="30" customHeight="1"><c r="A2" s="2"/></row></sheetData><mergeCells><mergeCell ref="A1:C1"/></mergeCells>'], { styles: styles('<xf fillId="2" applyAlignment="1"><alignment horizontal="center"/></xf><xf borderId="1"/>') }))).bytes)
    const title = page.find('Title')!
    const left = 50.4
    expect(title.x + title.width / 2).toBeGreaterThan(200)
    expect(near(await page.colour(left + 5, title.y - 3), '00aa55')).toBe(true)
    expect(near(await page.colour(left + 280, title.y - 3), '00aa55')).toBe(true)
    // The second row: a thin red line at the left, a thick blue one below.
    const colours = new Set<string>()
    for (let y = title.y; y < title.y + 50; y++) colours.add(await page.colour(left + 20, y))
    expect([...colours].some((c) => near(c, '0000ff', 40))).toBe(true)
  })

  it('lets long text run over the empty cells beside it, and cuts it where another cell begins', async () => {
    const long = 'A sentence that is far too long for the narrow cell it was typed in'
    const [free] = await look((await book(xlsx([rowsOf([[long]])]))).bytes)
    expect(free.text).toBe(long)
    const [cut] = await look((await book(xlsx([rowsOf([[long, 'next']])]))).bytes)
    // All of it is still there to search and copy; what can't be seen is behind the next cell.
    expect(cut.text).toContain('next')
    expect(near(await cut.colour(cut.find('next')!.x + 60, cut.find('next')!.y - 3), 'ffffff')).toBe(true)
  })

  it('wraps text in a cell that asks for it, and makes the row tall enough', async () => {
    const [page] = await look((await book(xlsx([`<row r="1"><c r="A1" s="1" t="inlineStr"><is><t>one two three four five six seven eight nine ten</t></is></c></row>${rowsOf([['below']], 2)}`], { styles: styles('<xf applyAlignment="1"><alignment wrapText="1"/></xf>') }))).bytes)
    expect(page.words.length).toBeGreaterThan(4)
    expect(page.find('below')!.y).toBeGreaterThan(Math.max(...page.words.filter((w) => w.text !== 'below').map((w) => w.y)))
  })

  it('writes headers and footers: page numbers, the date, the names, and letters of their own', async () => {
    const parts = headerParts('&L&"Arial,Bold"Report &A&CPage &P of &N&R&D && more', { font: 'Arial', size: 10 } as never, (c) => `<${c}>`)
    expect(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.map((s) => s.text).join('')]))).toEqual({ left: 'Report <A>', center: 'Page <P> of <N>', right: '<D> & more' })
    expect(parts.left[0].style.bold).toBe(true)
    const pages = await look((await book(xlsx([`<sheetData>${rowsOf([['a'], ['b']])}</sheetData><headerFooter><oddHeader>&amp;L&amp;F&amp;R&amp;D</oddHeader><oddFooter>&amp;CPage &amp;P of &amp;N</oddFooter></headerFooter><rowBreaks><brk id="1" man="1"/></rowBreaks>`]), PLAIN_REGION, 'Budget')).bytes)
    expect(pages.map((p) => p.find('Page')!.text)).toEqual(['Page 1 of 2', 'Page 2 of 2'])
    expect(pages[0].find('Budget')!.y).toBeLessThan(50)
    expect(pages[0].text).toContain('12/25/2026')
    expect(pages[0].find('Page')!.y).toBeGreaterThan(700)
  })

  it('keeps web links, and only those', async () => {
    const [page] = await look((await book(xlsx([{ xml: `<sheetData>${rowsOf([['site'], ['odd']])}</sheetData><hyperlinks><hyperlink ref="A1" r:id="h1"/><hyperlink ref="A2" r:id="h2"/></hyperlinks>`, rels: rels(['h1', 'hyperlink', 'https://example.com/a?b=1', true], ['h2', 'hyperlink', 'javascript:alert(1)', true]) }]))).bytes)
    expect(page.links.map((l) => l.url)).toEqual(['https://example.com/a?b=1'])
  })

  it('says when there is nothing to print', async () => {
    await expect(book(xlsx(['<sheetData/>']))).rejects.toThrow(NOTHING_TO_PRINT)
    await expect(book(xlsx([{ xml: rowsOf([[1]]), state: 'hidden' }]))).rejects.toThrow(NOTHING_TO_PRINT)
  })

  it('counts what it had to leave out', async () => {
    const { notes } = await book(xlsx([{ xml: '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f>NOW()</f></c></row>' }, { xml: rowsOf([[1]]), state: 'hidden' }]))
    expect(notes).toEqual({ replaced: 0, pictures: 0, hidden: 1, unsaved: 1, rules: 0 })
  })

  it('keeps Hindi, Arabic and Chinese as searchable text', async () => {
    const [page] = await look((await book(xlsx([rowsOf([['कुल राशि'], ['المجموع'], ['总计'], ['₹ 1,20,000']])]))).bytes)
    const bare = page.text.replace(/\s+/g, '')
    for (const t of ['कुलराशि', 'المجموع', '总计', '₹1,20,000']) expect(bare).toContain(t)
  })

  it('counts days from 1904 when the workbook does', async () => {
    const [page] = await look((await book(xlsx(['<row r="1"><c r="A1" s="1"><v>0</v></c></row>'], { styles: styles('<xf numFmtId="14"/>'), book: '<workbookPr date1904="1"/>' }))).bytes)
    expect(page.text).toBe('1/1/1904')
  })
})
