// Word to PDF: what a .docx holds comes out as real, selectable text, and the pages look as they do in Word.
import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib'
import { AlignmentType, Document, LevelFormat, Paragraph, Textbox } from 'docx'
import { describeOffice } from '../src/lib/officeNotes'
import { BAD, OFFICE_TROUBLE } from './helpers/trouble'
import { converted, docx, look, near, plainStyles, pngOf, run, sect, wp, wtbl, wtc, wtr, type WordParts, type Words } from './helpers/office'
import { editedDocx, pageSize, pdfText, sampleDocx, sectionedDocx } from './helpers/word'
import { installBrowserImageApis } from './helpers/canvas'

installBrowserImageApis()

const word = (bytes: Uint8Array) => converted('word', bytes)
/** The pages of a document made of this body. */
const pages = async (body: string, more: WordParts = {}) => look((await word(docx(body, more))).bytes)
const FILLER = 'Some ordinary words that go on for a while so that they fill more than one line of the page they are on.'
const at = (w: Words | undefined) => [Math.round(w?.x ?? NaN), Math.round(w?.y ?? NaN)]

describe('Word to PDF', () => {
  it('keeps the text, in order, as text that can be selected and searched', async () => {
    const { bytes, notes } = await word(await sampleDocx())
    const all = (await pdfText(bytes)).join('\n')
    for (const words of ['Quarterly report', 'Summary', 'twelve percent', 'fell slightly', 'First point', 'Nested point', 'Open the file', 'Check the totals', 'Region', 'Revenue', 'North', '4,200']) expect(all).toContain(words)
    expect(all.indexOf('Summary')).toBeLessThan(all.indexOf('Region'))
    expect(all).toMatch(/1\.\s*Open the file/)
    expect(all).toMatch(/2\.\s*Check the totals/)
    expect(all).toContain('Greek: αβγ end.')
    expect(notes).toMatchObject({ replaced: 0, pictures: 0, tracked: false, comments: 0 })
  })

  it('keeps text in other scripts, drawn with the device’s fonts and still searchable, wrapping long lines', async () => {
    const chinese = '这是一段很长的中文文字，没有空格，所以必须在字与字之间换行才能放进页面里。'.repeat(4)
    const extra = ['हिन्दी में एक वाक्य, जो खोजा जा सकता है।', chinese, '日本語のテキスト', 'Русский текст, ελληνικά, tiếng Việt, zażółć gęślą jaźń, ₹ 100']
    const { bytes, notes } = await word(await sampleDocx({ extra }))
    const bare = (await pdfText(bytes)).join('').replace(/\s+/g, '')
    for (const t of extra) expect(bare).toContain(t.replace(/\s+/g, ''))
    expect(notes.replaced).toBe(0)
  })

  it('gives each section its own page size, and draws headers and footers with page numbers', async () => {
    const { bytes } = await word(await sectionedDocx())
    const sizes = (await PDFDocument.load(bytes)).getPages().map((p) => (p.getWidth() > p.getHeight() ? 'landscape' : 'portrait'))
    expect(sizes).toEqual(['portrait', 'landscape', 'landscape', 'portrait'])
    const text = await pdfText(bytes)
    // The cover has its own (empty) header and footer.
    expect(text[0]).not.toMatch(/Acme|Page/)
    // The landscape section counts from 1 again, and the count carries on after it.
    for (const [i, n] of [[1, 1], [2, 2], [3, 3]]) expect(text[i]).toContain(`Page ${n} of 4`)
    for (const p of text.slice(1)) for (const t of ['Acme Ltd', 'Annual report', 'गोपनीय']) expect(p).toContain(t)
    expect(text[3]).toContain('Back to portrait.')
  })

  it('starts a new page where the document has a page break, and runs long text on to more, every word kept', async () => {
    const two = await pdfText((await word(await sampleDocx())).bytes)
    expect(two).toHaveLength(2)
    expect(two[0]).not.toContain('Appendix')
    expect(two[1]).toMatch(/Appendix[^]*The last page\./)
    const long = await pdfText((await word(await sampleDocx({ filler: 30 }))).bytes)
    expect(long.length).toBeGreaterThan(3)
    expect(long.join(' ').match(/fill the page/g)).toHaveLength(30 * 4)
  })

  it('uses the page size from the file', async () => {
    const a4 = await pageSize((await word(await sampleDocx())).bytes)
    expect([a4.width, a4.height].map(Math.round)).toEqual([595, 842])
    expect(await pageSize((await word(await sampleDocx({ letter: true }))).bytes)).toEqual({ width: 612, height: 792 })
  })

  it('refuses a file that is not a Word document', async () => {
    await expect(word(new TextEncoder().encode('not a zip'))).rejects.toThrow(OFFICE_TROUBLE + BAD)
    const { zipSync, strToU8 } = await import('fflate')
    await expect(word(zipSync({ 'content.xml': strToU8('<x/>') }))).rejects.toThrow(OFFICE_TROUBLE + BAD)
  })

  it('asks for the fonts a document needs, once, and puts only the letters it uses in the PDF', async () => {
    const { bytes, asked } = await word(docx(wp(run('Calibri here', '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>')) + wp(run('Čeština', '<w:rFonts w:ascii="Cambria" w:hAnsi="Cambria"/><w:b/>'))))
    expect(asked).toHaveLength(1)
    expect(asked[0]).toEqual(expect.arrayContaining(['carlito-latin-400-normal.woff', 'caladea-all-Bold.woff', 'LiberationSans-Regular.ttf']))
    const doc = await PDFDocument.load(bytes)
    const names = doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFDict && String(o.get(PDFName.of('Type'))) === '/Font' ? [String(o.get(PDFName.of('BaseFont')))] : []))
    expect(new Set(names.map((n) => n.replace(/^\/[A-Z]{6}\+/, '')))).toEqual(new Set(['Carlito-Regular', 'Caladea-Bold']))
    expect(bytes.length).toBeLessThan(20_000)
  })

  it('still comes out, with the fonts every PDF program has, when none can be fetched', async () => {
    const { officeToPdf } = await import('../src/lib/officeToPdf')
    const made = await officeToPdf('word', docx(wp('Offline and never used before')), 'x')
    expect('bytes' in made && (await pdfText(made.bytes))[0]).toContain('Offline and never used before')
  })

  it('says what was left out or changed, only when something was', async () => {
    const body = wp(run('Kept ') + '<w:ins w:id="1" w:author="a"><w:r><w:t>put in</w:t></w:r></w:ins><w:del w:id="2" w:author="a"><w:r><w:delText>taken out</w:delText></w:r></w:del><w:r><w:commentReference w:id="1"/></w:r>')
    const { bytes, notes } = await word(docx(body))
    expect((await pdfText(bytes))[0]).toMatch(/Kept put in$/)
    expect(describeOffice('memo.docx', 'word', notes)).toBe('memo.docx: 1 comment was left out; and changes that were being tracked are shown as accepted.')
    expect(describeOffice('memo.docx', 'word', (await word(docx(wp('x')))).notes)).toBeNull()
  })
})

describe('letters', () => {
  it('have their font, size, colour, and lines', async () => {
    const body = wp(run('Plain ') + run('large', '<w:sz w:val="40"/>') + run(' ') + run('red', '<w:color w:val="FF0000"/><w:sz w:val="72"/><w:b/>') + run('mark', '<w:highlight w:val="yellow"/><w:sz w:val="72"/>'))
    const [p] = await pages(body)
    expect(p.words.map((w) => [w.text.trim(), Math.round(w.size)])).toEqual([['Plain', 10], ['large', 20], ['red', 36], ['mark', 36]])
    const mark = p.find('mark')!
    expect(near(await p.colour(mark.x + mark.width - 1, mark.y + 3), 'ffff00')).toBe(true)
    const red = p.find('red')!
    const spots = await Promise.all(Array.from({ length: 60 }, (_, i) => p.colour(red.x + i, red.y - 8)))
    expect(spots).toContain('ff0000')
  })

  it('are as wide as in Word: Calibri, Cambria, Arial and Times by the widths of their own letters', async () => {
    const fonts = { Calibri: 1019, Cambria: 1000, Arial: 1139, 'Times New Roman': 909 } // of an "e", in Microsoft's own fonts, where a size is 2048
    const [p] = await pages(Object.keys(fonts).map((f) => wp(run('e'.repeat(20), `<w:rFonts w:ascii="${f}" w:hAnsi="${f}"/>`))).join(''))
    expect(p.words.map((w) => w.width / 200)).toEqual(Object.values(fonts).map((w) => expect.closeTo(w / 2048, 3)))
  })

  it('capitals, small capitals, raised and lowered, spaced, and hidden', async () => {
    const body = wp(run('loud', '<w:caps/>')) + wp(run('Small Caps', '<w:smallCaps/>')) + wp(run('x') + run('2', '<w:vertAlign w:val="superscript"/>') + run('H') + run('2', '<w:vertAlign w:val="subscript"/>')) + wp(run('secret', '<w:vanish/>') + run('seen')) + wp(run('wide', '<w:spacing w:val="200"/>') + run('|')) + wp('wide|')
    const [p] = await pages(body)
    expect(p.text).toContain('LOUD')
    expect(p.text.replace(/ /g, '')).toContain('SMALLCAPS')
    expect(p.text).not.toContain('secret')
    const [up, down] = p.words.filter((w) => w.text === '2')
    expect(up.y).toBeLessThan(p.find('x')!.y)
    expect(down.y).toBeGreaterThan(p.find('H')!.y)
    const ends = [p.words.filter((w) => w.y < p.words.at(-1)!.y - 5).at(-1)!, p.words.at(-1)!].map((w) => w.x + w.width)
    expect(ends[0] - ends[1]).toBeCloseTo(40, 0)
  })

  it('a style’s letters, what it is based on, and bold that turns itself off', async () => {
    const styles = plainStyles(undefined, '', '<w:style w:type="paragraph" w:styleId="A"><w:name w:val="A"/><w:rPr><w:b/><w:sz w:val="60"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="B"><w:name w:val="B"/><w:basedOn w:val="A"/><w:rPr><w:color w:val="0000FF"/></w:rPr></w:style><w:style w:type="character" w:styleId="C"><w:name w:val="C"/><w:rPr><w:b/></w:rPr></w:style>')
    const { bytes } = await word(docx(wp(run('III') + run('III', '<w:rStyle w:val="C"/>'), '<w:pStyle w:val="B"/>'), { styles }))
    const [p] = await look(bytes)
    expect(p.words[0].size).toBeCloseTo(30)
    // Bold of bold is plain: the two are set in two fonts.
    const names = (await PDFDocument.load(bytes)).context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFDict && o.get(PDFName.of('DescendantFonts')) ? [String(o.get(PDFName.of('BaseFont'))).slice(8)] : []))
    expect(names.sort()).toEqual(['LiberationSans-Bold', 'LiberationSans-Regular'])
    expect(near(await p.colour(p.words[0].x + 4, p.words[0].y - 8), '0000ff', 40)).toBe(true)
  })

  it('a formula, as it is written', async () => {
    const r = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`
    const [p] = await pages(wp(`${run('So ')}<m:oMath>${r('x=')}<m:f><m:num>${r('a+b')}</m:num><m:den><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r('c')}</m:e></m:rad></m:den></m:f></m:oMath>`))
    const [top, foot] = [p.find('a')!, p.find('c')!]
    expect(top.y).toBeLessThan(p.find('x')!.y)
    expect(foot.y).toBeGreaterThan(p.find('x')!.y)
    expect(p.text.replace(/\s/g, '')).toContain('So')
  })
})

describe('paragraphs', () => {
  it('stand where they are told to: left, middle, right, and both edges', async () => {
    const [p] = await pages(['left', 'center', 'right'].map((a) => wp('word', `<w:jc w:val="${a}"/>`)).join('') + wp(FILLER, '<w:jc w:val="both"/>'))
    const [left, middle, right] = p.words
    expect(left.x).toBeCloseTo(50, 0)
    expect(middle.x + middle.width / 2).toBeCloseTo(200, 0)
    expect(right.x + right.width).toBeCloseTo(350, 0)
    // Every line but the last ends at the margin.
    const lines = new Map<number, number>()
    for (const w of p.words.slice(3)) lines.set(Math.round(w.y), Math.max(lines.get(Math.round(w.y)) ?? 0, w.x + w.width))
    const ends = [...lines.values()]
    expect(ends.length).toBeGreaterThan(1)
    for (const e of ends.slice(0, -1)) expect(e).toBeCloseTo(350, 0)
    expect(ends.at(-1)!).toBeLessThan(340)
  })

  it('indents, space before and after (the larger counts), and lines apart', async () => {
    const [p] = await pages(wp('one', '<w:ind w:left="400" w:firstLine="200"/><w:spacing w:after="400"/>') + wp('two', '<w:ind w:left="600" w:hanging="200"/><w:spacing w:before="200" w:line="480" w:lineRule="auto"/>') + wp('three', '<w:spacing w:line="600" w:lineRule="exact"/>') + wp('four'))
    const [one, two, three, four] = ['one', 'two', 'three', 'four'].map((t) => p.find(t)!)
    expect(one.x).toBeCloseTo(50 + 20 + 10, 0)
    expect(two.x).toBeCloseTo(50 + 30 - 10, 0)
    const line = 11.5 // Arial at 10 points
    expect(two.y - one.y).toBeCloseTo(line + 20, 0)
    // A line twice as tall, and one of exactly 30 points.
    expect(four.y - two.y).toBeCloseTo(2 * line + 30, 0)
    expect(three.y).toBeGreaterThan(two.y + 2 * line)
  })

  it('a frame round several with the same one, and a colour behind', async () => {
    const box = `<w:pBdr>${['top', 'left', 'bottom', 'right'].map((s) => `<w:${s} w:val="single" w:sz="16" w:space="4" w:color="FF0000"/>`).join('')}</w:pBdr><w:shd w:val="clear" w:fill="DDEEFF"/>`
    const [p] = await pages(wp('first', box) + wp('second', box) + wp('outside'))
    const [a, b] = [p.find('first')!, p.find('second')!]
    expect(near(await p.colour(200, a.y), 'ddeeff')).toBe(true)
    // No line between the two, and one on each side.
    for (let y = a.y; y < b.y; y++) expect(near(await p.colour(200, y), 'ddeeff')).toBe(true)
    expect(near(await p.colour(45, a.y), 'ff0000', 60)).toBe(true)
    expect(near(await p.colour(354.5, b.y), 'ff0000', 60)).toBe(true)
    expect(await p.colour(200, p.find('outside')!.y + 6)).toBe('ffffff')
  })

  it('tabs: to the left, the middle, the right and the point, with dots before them', async () => {
    const tab = '<w:r><w:tab/></w:r>'
    const [p] = await pages(wp(`${tab}${run('mid')}${tab}${run('end')}`, '<w:tabs><w:tab w:val="center" w:pos="3000"/><w:tab w:val="right" w:leader="dot" w:pos="6000"/></w:tabs>') + ['1.5', '12.25'].map((n) => wp(`${tab}${run(n)}`, '<w:tabs><w:tab w:val="decimal" w:pos="2000"/></w:tabs>')).join(''))
    const [mid, end] = [p.find('mid')!, p.find('end')!]
    expect(mid.x).toBeCloseTo(200 - 16.1 / 2, 0) // as wide as an m, an i and a d
    expect(end.x + end.width).toBeCloseTo(350, 0)
    expect(p.text).toMatch(/\.{20}/)
    const [a, b] = [p.find('1.5')!, p.find('12.25')!]
    const wide = (s: string) => (a.width / 3) * s.length // near enough: a figure is as wide as another
    expect(b.x).toBeLessThan(a.x)
    expect(Math.abs(a.x - b.x - wide('1'))).toBeLessThan(2)
  })

  it('stay together as they ask: with the next, unbroken, and never one line alone', async () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => wp(`line ${i}.`)).join('')
    // 400 points of text take 34 lines of 11.5.
    const heading = await pages(lines(33) + wp('Title', '<w:keepNext/>') + wp(FILLER + FILLER))
    expect(heading[0].text).not.toContain('Title')
    expect(heading[1].text).toMatch(/^Title/)
    const kept = await pages(lines(33) + wp(FILLER + FILLER, '<w:keepLines/>'))
    expect(kept[0].text).toMatch(/line 32\.$/)
    // Four lines, where there is room for three: two go on, or one would stand alone.
    const widow = await pages(lines(31) + wp(`${FILLER} ${FILLER}`))
    expect(new Set(widow[1].words.map((w) => Math.round(w.y))).size).toBe(2)
    const alone = await pages(lines(31) + wp(`${FILLER} ${FILLER}`, '<w:widowControl w:val="0"/>'))
    expect(new Set(alone[1].words.map((w) => Math.round(w.y))).size).toBe(1)
  })

  it('run from right to left', async () => {
    const [p] = await pages(wp(run('שלום עולם', '<w:rtl/>'), '<w:bidi/>') + wp(run('123 שלום', '<w:rtl/>'), '<w:bidi/><w:jc w:val="right"/>'))
    const first = p.words.filter((w) => Math.abs(w.y - p.words[0].y) < 1)
    expect(Math.max(...first.map((w) => w.x + w.width))).toBeCloseTo(350, -1)
    const last = p.words.filter((w) => Math.abs(w.y - p.words.at(-1)!.y) < 1)
    expect(Math.min(...last.map((w) => w.x))).toBeCloseTo(50, -1)
  })
})

describe('lists', () => {
  const lvl = (i: number, fmt: string, t: string, extra = '') => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${extra}<w:lvlText w:val="${t}"/><w:pPr><w:ind w:left="${(i + 1) * 720}" w:hanging="360"/></w:pPr></w:lvl>`
  const list = (levels: string, nums: string, id = 0, more = '') => `<w:abstractNum w:abstractNumId="${id}">${more}${levels}</w:abstractNum>${nums}`
  const num = (id: number, of = 0, more = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${of}"/>${more}</w:num>`
  const item = (id: number, level: number, text: string) => wp(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`)
  /** Each line as it reads, its label first. */
  const read = async (body: string, numbering: string, styles?: string) => {
    const [p] = await pages(body, { numbering, styles })
    const rows = new Map<number, Words[]>()
    for (const w of p.words) rows.set(Math.round(w.y), [...(rows.get(Math.round(w.y)) ?? []), w])
    return [...rows.values()].map((r) => r.sort((a, b) => a.x - b.x).map((w) => w.text.trim()).join(' '))
  }
  const outline = list(lvl(0, 'decimal', '%1.') + lvl(1, 'decimal', '%1.%2.') + lvl(2, 'lowerLetter', '(%3)') + lvl(3, 'lowerRoman', '%4)'), num(1) + num(2, 0, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride>') + num(3))

  it('count each level, carry numbers into deeper labels, and start lower levels again', async () => {
    const body = [[0, 'A'], [1, 'B'], [1, 'C'], [2, 'D'], [3, 'E'], [3, 'F'], [2, 'G'], [0, 'H'], [1, 'I']].map(([l, t]) => item(1, l as number, t as string)).join('')
    expect(await read(body, outline)).toEqual(['1. A', '1.1. B', '1.2. C', '(a) D', 'i) E', 'ii) F', '(b) G', '2. H', '2.1. I'])
  })
  it('carry on across a paragraph in between and across lists of the same rules; one with its own start begins there', async () => {
    expect(await read(item(1, 0, 'A') + wp('plain') + item(1, 0, 'B') + item(3, 0, 'C') + item(2, 0, 'D') + item(2, 0, 'E'), outline)).toEqual(['1. A', 'plain', '2. B', '3. C', '5. D', '6. E'])
  })
  it('a deeper level skipped over takes its starting number', async () => {
    expect(await read(item(1, 0, 'A') + item(1, 2, 'B'), outline)).toEqual(['1. A', '(a) B'])
    expect(await read(item(1, 1, 'A'), outline)).toEqual(['1.1. A'])
  })
  it('a lower level that never starts again, one that does only after a higher one, and legal numbers', async () => {
    const legal = list(lvl(0, 'upperRoman', '%1.') + lvl(1, 'decimal', '%1.%2', '<w:lvlRestart w:val="0"/><w:isLgl/>'), num(1))
    expect(await read(item(1, 0, 'A') + item(1, 1, 'B') + item(1, 0, 'C') + item(1, 1, 'D'), legal)).toEqual(['I. A', '1.1 B', 'II. C', '2.2 D'])
    const after = list(lvl(0, 'decimal', '%1') + lvl(1, 'decimal', '%2') + lvl(2, 'decimal', '%3', '<w:lvlRestart w:val="1"/>'), num(1))
    expect(await read(['2a', '2b', '1c', '2d', '0e', '2f'].map((s) => item(1, Number(s[0]), s[1])).join(''), after)).toEqual(['1 a', '2 b', '1 c', '3 d', '1 e', '1 f'])
  })
  it('bullets from the symbol fonts, levels with no number, and lists that are missing or switched off', async () => {
    const symbols = (font: string, code: string, i: number) => lvl(i, 'bullet', code).replace('</w:lvl>', `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr></w:lvl>`)
    const n = list(symbols('Symbol', '&#xF0B7;', 0) + symbols('Wingdings', '&#xF0FC;', 1) + lvl(2, 'none', 'Note:'), num(1))
    expect(await read(item(1, 0, 'A') + item(1, 1, 'B') + item(1, 2, 'C') + item(0, 0, 'D') + item(9, 0, 'E') + item(1, 5, 'F'), n)).toEqual(['• A', '✓ B', 'Note: C', 'D', 'E', 'F'])
  })
  it('a level redefined for one list only, and headings numbered through their style', async () => {
    const own = list(lvl(0, 'decimal', '%1.'), num(1, 0, `<w:lvlOverride w:ilvl="0">${lvl(0, 'upperLetter', '%1)')}</w:lvlOverride>`))
    expect(await read(item(1, 0, 'A') + item(1, 0, 'B'), own)).toEqual(['A) A', 'B) B'])
    const styles = plainStyles(undefined, '', '<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="H2"><w:name w:val="heading 2"/><w:basedOn w:val="H1"/><w:pPr><w:numPr><w:ilvl w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Loop"><w:name w:val="l"/><w:basedOn w:val="Loop"/></w:style>')
    const linked = list(lvl(0, 'decimal', '%1') + lvl(1, 'decimal', '%1.%2'), num(1) + num(2, 1), 0, '<w:styleLink w:val="Outline"/>') + '<w:abstractNum w:abstractNumId="1"><w:numStyleLink w:val="Outline"/></w:abstractNum>'
    const h = (style: string, t: string) => wp(t, `<w:pStyle w:val="${style}"/>`)
    expect(await read(h('H1', 'Scope') + h('H2', 'Terms') + h('H1', 'Price') + h('Loop', 'x') + item(2, 1, 'linked'), linked, styles)).toEqual(['1 Scope', '1.1 Terms', '2 Price', 'x', '2.1 linked'])
  })
  it('hang from their labels', async () => {
    const [p] = await pages(item(1, 0, FILLER), { numbering: outline })
    expect(p.words[0]).toMatchObject({ text: '1.', x: expect.closeTo(50 + 18, 0) })
    const starts = new Set(p.words.slice(1).map((w) => Math.round(w.x)))
    expect(Math.min(...starts)).toBe(86)
  })
  it('as the docx library writes them', async () => {
    const bytes = await editedDocx(new Document({ numbering: { config: [{ reference: 'a', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1)', alignment: AlignmentType.START }] }] }, sections: [{ children: ['one', 'two'].map((t) => new Paragraph({ text: t, numbering: { reference: 'a', level: 0 } })) }] }))
    expect((await pdfText((await word(bytes)).bytes))[0].replace(/\s+/g, ' ')).toBe('1) one 2) two')
  })
})

describe('tables', () => {
  it('keep their columns’ widths, their lines and their colours', async () => {
    const [p] = await pages(wtbl([wtr([wtc('A', 60, '<w:shd w:val="clear" w:fill="FFCC00"/>'), wtc('B', 200)]), wtr([wtc('C', 60), wtc('D', 200)])], [60, 200]))
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((t) => p.find(t)!)
    expect([a.x, c.x]).toEqual([expect.closeTo(55, 0), expect.closeTo(55, 0)])
    expect([b.x, d.x]).toEqual([expect.closeTo(115, 0), expect.closeTo(115, 0)])
    expect(near(await p.colour(100, a.y), 'ffcc00')).toBe(true)
    for (const x of [50, 110, 310]) expect(near(await p.colour(x, a.y), '000000', 140), `a line at ${x}`).toBe(true)
  })

  it('cells over several columns and rows, in the middle or at the bottom of them', async () => {
    const [p] = await pages(wtbl([wtr([wtc('wide', 200, '<w:gridSpan w:val="2"/>'), wtc('tall', 100, '<w:vMerge w:val="restart"/><w:vAlign w:val="center"/>')]), wtr([wtc('l', 100, '<w:vAlign w:val="bottom"/>'), wtc('r', 100), wtc('', 100, '<w:vMerge/>')], '<w:trHeight w:val="1200"/>')], [100, 100, 100]))
    const [wide, tall, l, r] = ['wide', 'tall', 'l', 'r'].map((t) => p.words.find((w) => w.text === t)!)
    expect(tall.x).toBeCloseTo(255, 0)
    expect(l.y).toBeGreaterThan(r.y + 40)
    expect((wide.y + l.y) / 2 - tall.y).toBeLessThan(12)
    // No line goes through the merged cell, and none through the one over two columns.
    expect(await p.colour(300, wide.y + 5)).toBe('ffffff')
    expect(await p.colour(150, wide.y)).toBe('ffffff')
  })

  it('wear their style: the first row, the bands, and what a cell says itself', async () => {
    const shd = (c: string) => `<w:tcPr><w:shd w:val="clear" w:fill="${c}"/></w:tcPr>`
    const styles = plainStyles(undefined, '', `<w:style w:type="table" w:styleId="T"><w:name w:val="T"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblStyleRowBandSize w:val="1"/></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:sz w:val="32"/></w:rPr>${shd('000080')}</w:tblStylePr><w:tblStylePr w:type="band1Horz">${shd('CCFFCC')}</w:tblStylePr></w:style>`)
    const rows = ['Head', 'one', 'two', 'three'].map((t, i) => wtr([wtc(t, 200, i === 3 ? '<w:shd w:val="clear" w:fill="FF8080"/>' : '')]))
    const [p] = await pages(wtbl(rows, [200], '<w:tblStyle w:val="T"/><w:tblLook w:val="0420" w:firstRow="1" w:noHBand="0" w:noVBand="1"/>'), { styles })
    expect(p.find('Head')!.size).toBeCloseTo(16)
    expect(await Promise.all(['Head', 'one', 'two', 'three'].map((t) => p.colour(200, p.find(t)!.y)))).toEqual(['000080', 'ccffcc', 'ffffff', 'ff8080'])
  })

  it('go on over pages with their first rows again, never parting a row that asks not to be', async () => {
    const rows = [wtr([wtc('Heading', 200)], '<w:tblHeader/>'), ...Array.from({ length: 40 }, (_, i) => wtr([wtc(`row ${i}.`, 200)]))]
    const long = await pages(wtbl(rows, [200]))
    expect(long.length).toBe(2)
    for (const p of long) expect(p.words[0].text).toBe('Heading')
    const all = long.map((p) => p.text).join(' ')
    for (let i = 0; i < 40; i++) expect(all.split(`row ${i}.`)).toHaveLength(2)
    const tall = (pr: string) => pages(wp('x').repeat(28) + wtbl([wtr([wtc(Array.from({ length: 12 }, (_, i) => wp(`part ${i}.`)).join(''), 200)], pr)], [200]))
    expect((await tall(''))[0].text).toContain('part 3.')
    expect((await tall('<w:cantSplit/>'))[0].text).not.toContain('part')
  })

  it('stand one in another, in the middle of the page, and wider than what is in them if they like', async () => {
    const inner = wtbl([wtr([wtc('in', 40), wtc('side', 40)])], [40, 40])
    const [p] = await pages(wtbl([wtr([wtc(wp('before') + inner + wp('after'), 160)])], [160], '<w:jc w:val="center"/>'))
    expect(p.find('before')!.x).toBeCloseTo(50 + 70 + 5, 0)
    expect(p.words.map((w) => w.text)).toEqual(['before', 'in', 'side', 'after'])
    const [a, b] = [p.find('in')!, p.find('side')!]
    expect(b.x - a.x).toBeCloseTo(40, 0)
  })

  it('fit themselves to what is in them when nothing says how wide', async () => {
    const [p] = await pages(`<w:tbl><w:tblPr/>${wtr([wtc('a'), wtc(FILLER), wtc('b')])}</w:tbl>`)
    expect(p.find('Some')!.x).toBeLessThan(90)
    expect(p.find('b')!.x).toBeGreaterThan(300)
  })
})

describe('pages', () => {
  const break_ = (what: string) => `<w:r><w:br w:type="${what}"/></w:r>`
  it('columns: one is filled after the other, a break moves on at once, and what ends on the page is made even', async () => {
    const body = Array.from({ length: 50 }, (_, i) => wp(`Line ${i + 1}.`)).join('')
    const cols = sect('<w:cols w:num="2" w:space="400" w:sep="1"/>')
    const [p] = await pages(body + cols)
    expect(p.find('Line 1.')!.x).toBeCloseTo(50, 0)
    expect(p.find('Line 50.')!.x).toBeCloseTo(50 + 140 + 20, 0)
    expect(p.find('Line 35.')!.x).toBeCloseTo(210, 0)
    const [q] = await pages(wp(`${run('Left')}${break_('column')}${run('Right')}`) + cols)
    expect([at(q.find('Left')), at(q.find('Right'))]).toEqual([[50, 59], [210, 59]])
    const even = await pages(wp('Over both') + wp('', sect('<w:type w:val="continuous"/>')) + Array.from({ length: 10 }, (_, i) => wp(`Even ${i}.`)).join('') + wp('', sect('<w:type w:val="continuous"/><w:cols w:num="2" w:space="400"/>')) + wp('Under both') + sect('<w:type w:val="continuous"/>'))
    expect(even).toHaveLength(1)
    expect(even[0].find('Even 5.')!.x).toBeCloseTo(210, 0)
    expect(even[0].find('Even 5.')!.y).toBeCloseTo(even[0].find('Even 0.')!.y, 0)
    expect(even[0].find('Under both')!.y).toBeGreaterThan(even[0].find('Even 4.')!.y)
  })

  it('headers and footers: the first page’s own, the even pages’ own, and a tall one that pushes the text down', async () => {
    const tall = wp('tall header') + wp('').repeat(6) + wp('its last line')
    const kinds = ['default', 'first', 'even']
    const more: WordParts = { settings: '<w:evenAndOddHeaders/>', links: [...kinds.map((k): [string, string, string] => [k, 'header', `header-${k}.xml`]), ['foot', 'footer', 'footer1.xml']], parts: { 'word/header-default.xml': tall, 'word/header-first.xml': wp('first header'), 'word/header-even.xml': wp('even header'), 'word/footer1.xml': wp('footer') } }
    const s = sect(`${kinds.map((k) => `<w:headerReference w:type="${k}" r:id="${k}"/>`).join('')}<w:footerReference w:type="default" r:id="foot"/><w:titlePg/>`)
    const all = await pages(['a', 'b', 'c'].map((t) => wp(run(`page ${t}`) + break_('page'))).join('') + s, more)
    expect(all.slice(0, 3).map((p) => p.words[0].text)).toEqual(['first header', 'even header', 'tall header'])
    expect(all[0].find('page a')!.y).toBeCloseTo(59, 0)
    expect(all[2].find('page c')!.y).toBeGreaterThan(all[2].find('its last line')!.y + 8)
    expect(all[2].find('footer')!.y).toBeCloseTo(500 - 20 - 2.4, 0)
    expect(all[0].text).not.toContain('footer')
  })

  it('numbers: this page’s, how many there are, where something else is, in Roman, and counted from elsewhere', async () => {
    const field = (code: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>99</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`
    const body = wp(`${run('See page ')}${field('PAGEREF there \\h')}${run(' of ')}<w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>98</w:t></w:r></w:fldSimple>`) + wp(break_('page')) + wp(`<w:bookmarkStart w:id="1" w:name="there"/>${run('There, on ')}${field('PAGE')}<w:bookmarkEnd w:id="1"/>`)
    const roman = await pages(body + sect('<w:pgNumType w:fmt="lowerRoman" w:start="4"/>'))
    expect(roman.map((p) => p.text.replace(/\s+/g, ' '))).toEqual(['See page v of 2', 'There, on v'])
  })

  it('notes at the foot of the page they are called on, and those for the end at the end', async () => {
    const notes = (kind: string, texts: string[]) => `<w:${kind} w:type="separator" w:id="-1">${wp('')}</w:${kind}>${texts.map((t, i) => `<w:${kind} w:id="${i + 1}">${wp(`<w:r><w:${kind}Ref/></w:r>${run(` ${t}`)}`)}</w:${kind}>`).join('')}`
    const ref = (kind: string, id: number) => `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`
    const more: WordParts = { links: [['f', 'footnotes', 'footnotes.xml'], ['e', 'endnotes', 'endnotes.xml']], parts: { 'word/footnotes.xml': notes('footnote', ['the first note', 'the second note']), 'word/endnotes.xml': notes('endnote', ['said at the end']) } }
    const all = await pages(wp(run('One') + ref('footnote', 1) + run(' and last') + ref('endnote', 1)) + wp(break_('page')) + wp(run('Two') + ref('footnote', 2)) + wp('The end.'), more)
    expect(all.map((p) => p.text.replace(/\s+/g, ' '))).toEqual(['One 1 and last i 1 the first note', 'Two 2 The end. i said at the end 2 the second note'])
    expect(all[0].find('the first note')!.y).toBeGreaterThan(430)
  })

  it('links on the web and within the document, and its headings as a list of contents', async () => {
    const styles = plainStyles(undefined, '', '<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="H2"><w:name w:val="heading 2"/></w:style>')
    const { bytes } = await word(docx(wp(`<w:hyperlink r:id="web">${run('outside')}</w:hyperlink><w:hyperlink w:anchor="here">${run(' inside')}</w:hyperlink>`) + wp(break_('page')) + wp(`<w:bookmarkStart w:id="1" w:name="here"/>${run('Part one')}`, '<w:pStyle w:val="H1"/>') + wp('Within it', '<w:pStyle w:val="H2"/>') + wp('Part two', '<w:pStyle w:val="H1"/>'), { styles, links: [['web', 'hyperlink', 'https://example.com/a', true]] }))
    expect((await look(bytes))[0].links.map((l) => l.url)).toEqual(['https://example.com/a'])
    const doc = await PDFDocument.load(bytes)
    const annots = doc.getPage(0).node.Annots()!.asArray().map((a) => doc.context.lookup(a, PDFDict))
    const dest = annots.map((a) => a.lookupMaybe(PDFName.of('Dest'), PDFArray)).find(Boolean)
    expect(dest?.get(0)).toBe(doc.getPage(1).ref)
    const titles = (from: PDFDict): unknown[] => {
      const out: unknown[] = []
      for (let r = from.get(PDFName.of('First')); r instanceof PDFRef; ) {
        const d = doc.context.lookup(r, PDFDict)
        const t = d.get(PDFName.of('Title')) as PDFString | PDFHexString
        const inside = titles(d)
        out.push(inside.length ? [t.decodeText(), inside] : t.decodeText())
        r = d.get(PDFName.of('Next'))
      }
      return out
    }
    expect(titles(doc.catalog.lookup(PDFName.of('Outlines'), PDFDict))).toEqual([['Part one', ['Within it']], 'Part two'])
  })

  it('the colour of the paper, only when Word is told to show it, and a frame round the page', async () => {
    const before = '<w:background w:color="FFF2CC"/>'
    const frame = sect('<w:pgBorders w:offsetFrom="page"><w:top w:val="single" w:sz="24" w:space="20" w:color="008000"/></w:pgBorders>')
    const [shown] = await pages(wp('x') + frame, { before, settings: '<w:displayBackgroundShape/>' })
    expect(await shown.colour(5, 5)).toBe('fff2cc')
    expect(near(await shown.colour(200, 20), '008000', 40)).toBe(true)
    expect(await (await pages(wp('x'), { before }))[0].colour(5, 5)).toBe('ffffff')
  })
})

describe('pictures and shapes', () => {
  const E = 12_700
  const red = pngOf(4, 4, () => [255, 0, 0])
  const more: WordParts = { links: [['img', 'image', 'media/a.png'], ['web', 'image', 'https://example.com/tracker.png', true]], parts: { 'word/media/a.png': red } }
  const picture = (id = 'img', w = 90, h = 60) => `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w * E}" cy="${h * E}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic>`
  const inline = (id?: string) => `<w:r><w:drawing><wp:inline><wp:extent cx="${90 * E}" cy="${60 * E}"/>${picture(id)}</wp:inline></w:drawing></w:r>`
  const anchor = (inside: string, x: number, y: number, wrap: string, w = 90, h = 60, behind = 0) => `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" relativeHeight="1" behindDoc="${behind}"><wp:positionH relativeFrom="column"><wp:posOffset>${x * E}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${y * E}</wp:posOffset></wp:positionV><wp:extent cx="${w * E}" cy="${h * E}"/>${wrap}<wp:docPr id="1" name=""/>${inside}</wp:anchor></w:drawing></w:r>`
  const SQUARE = '<wp:wrapSquare wrapText="bothSides"/>'
  const box = (text: string, w = 120, h = 40) => `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w * E}" cy="${h * E}"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FFF2CC"/></a:solidFill></wps:spPr><wps:txbx><w:txbxContent>${wp(text)}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic>`

  it('in a line, at the size they are shown at', async () => {
    const [p] = await pages(wp(run('a') + inline() + run('b')), more)
    const [a, b] = [p.find('a')!, p.find('b')!]
    expect(b.x - a.x - a.width).toBeCloseTo(90, 0)
    expect(a.y).toBeCloseTo(50 + 60, 0)
    expect(near(await p.colour(a.x + a.width + 45, 80), 'ff0000')).toBe(true)
  })

  it('with the text round them, before it, and behind it', async () => {
    const [p] = await pages(wp(anchor(picture(), 0, 0, SQUARE) + run(FILLER.repeat(4))), more)
    const beside = p.words.filter((w) => w.y < 110)
    expect(Math.min(...beside.map((w) => w.x))).toBeGreaterThanOrEqual(139)
    expect(Math.min(...p.words.filter((w) => w.y > 120).map((w) => w.x))).toBeCloseTo(50, 0)
    const [q] = await pages(wp(anchor(picture(), 0, 0, '<wp:wrapTopAndBottom/>') + run('under')), more)
    expect(q.find('under')!.y).toBeGreaterThan(110)
    const [r] = await pages(wp(anchor(picture(), 0, 0, '<wp:wrapNone/>', 90, 60, 1) + run('over')), more)
    expect(at(r.find('over'))).toEqual([50, 59])
    expect(near(await r.colour(100, 90), 'ff0000')).toBe(true)
  })

  it('a text box’s words come out once, in their box, however it was saved', async () => {
    const both = `<w:r><mc:AlternateContent><mc:Choice Requires="wps">${anchor(box('Twice saved'), 100, 50, '<wp:wrapNone/>', 120, 40).replace(/^<w:r>|<\/w:r>$/g, '')}</mc:Choice><mc:Fallback><w:pict><v:shape style="width:120pt;height:40pt"><v:textbox><w:txbxContent>${wp('Twice saved')}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
    const old = `<w:r><w:pict><v:rect style="position:absolute;margin-left:100pt;margin-top:120pt;width:120pt;height:40pt" fillcolor="#ccffcc"><v:textbox><w:txbxContent>${wp('The old way')}</w:txbxContent></v:textbox></v:rect></w:pict></w:r>`
    const [p] = await pages(wp(both + old + run('Beside')))
    expect(p.text.split('Twice saved')).toHaveLength(2)
    expect(p.find('Twice saved')!.x).toBeGreaterThan(150)
    expect(p.find('Twice saved')!.y).toBeGreaterThan(100)
    expect(near(await p.colour(260, 130), 'fff2cc')).toBe(true)
    expect(p.find('The old way')!.y).toBeGreaterThan(170)
    expect(near(await p.colour(260, 200), 'ccffcc')).toBe(true)
  })

  it('as the docx library writes a text box', async () => {
    const t = new Textbox({ alignment: AlignmentType.CENTER, children: [new Paragraph('Inside the box')], style: { width: '200pt', height: '50pt' } })
    const text = (await pdfText((await word(await editedDocx(new Document({ sections: [{ children: [new Paragraph('Before'), t, new Paragraph('After')] }] })))).bytes))[0]
    for (const s of ['Before', 'Inside the box', 'After']) expect(text.split(s)).toHaveLength(2)
  })

  it('one that is kept on the web is left out and said, never fetched', async () => {
    const { notes } = await word(docx(wp(run('x') + inline('web')), more))
    expect(notes.pictures).toBe(1)
    expect(describeOffice('a.docx', 'word', notes)).toBe('a.docx: 1 picture or chart couldn’t be shown and was left out.')
  })

  it('a large first letter, with the text beside it', async () => {
    const [p] = await pages(wp(run('L', '<w:sz w:val="88"/>'), '<w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/><w:spacing w:line="690" w:lineRule="exact"/>') + wp(`orem ${FILLER} ${FILLER} ${FILLER}`))
    const large = p.words.find((w) => w.text === 'L')!
    expect(p.find('orem')!.x).toBeGreaterThan(large.x + large.width - 1)
    const lines = [...new Set(p.words.filter((w) => w !== large).map((w) => Math.round(w.y)))]
    const start = (y: number) => Math.min(...p.words.filter((w) => w !== large && Math.round(w.y) === y).map((w) => w.x))
    expect(lines.slice(0, 3).every((y) => start(y) > 60)).toBe(true)
    expect(start(lines[3])).toBeCloseTo(50, 0)
  })
})
