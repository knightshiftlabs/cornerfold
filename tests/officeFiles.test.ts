// The Word and Excel files themselves: opened again, their parts looked at. Also what all the pages of a file share.
import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { JSDOM } from 'jsdom'
import { buildDoc, headingLevels } from '../src/lib/officeDoc'
import { writeDocx } from '../src/lib/docxWrite'
import { sheetsOf, writeXlsx } from '../src/lib/xlsxWrite'
import { esc } from '../src/lib/ooxml'
import type { PageParts, Word } from '../src/lib/pageModel'
import type { Rule } from '../src/lib/pageWalk'

const w = (str: string, x: number, y: number, more: Partial<Word> = {}): Word => ({ str, x, y, size: 10, width: [...str].length * 5, font: 'Arial', ...more })
const page = (words: Word[], more: Partial<PageParts> = {}): PageParts => ({ width: 600, height: 800, words, rules: [], fills: [], pictures: [], ...more })
const LINE = 'This is a line that fills the column from one side to the other one'
const text = (y: number, n = 3) => Array.from({ length: n }, (_, i) => w(LINE, 60, y + i * 12))
const { DOMParser } = new JSDOM('').window
const open = (bytes: Uint8Array) => {
  const parts = Object.fromEntries(Object.entries(unzipSync(bytes)).map(([k, v]) => [k, k.startsWith('word/media') ? v : strFromU8(v)])) as Record<string, string>
  // Every part must be proper XML, or Word calls the file damaged.
  for (const [name, xml] of Object.entries(parts)) {
    if (typeof xml !== 'string') continue
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')?.textContent, name).toBeUndefined()
  }
  // And every part that another points to must be there.
  for (const [name, xml] of Object.entries(parts)) if (name.endsWith('.rels')) for (const [, target, mode] of xml.matchAll(/Target="([^"]*)"( TargetMode="External")?/g)) if (!mode) expect(parts[name === '_rels/.rels' ? target : `${name.split('/')[0]}/${target}`], `${name}: ${target}`).toBeDefined()
  return parts
}
const word = (pages: PageParts[], more = {}) => open(writeDocx({ ...buildDoc(pages), images: {}, ...more }))
const body = (parts: Record<string, string>) => parts['word/document.xml']
/** The words of a part, a line for each paragraph. */
const plain = (xml: string) =>
  [...new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('w:p')].map((p) => [...p.getElementsByTagName('*')].map((e) => (e.nodeName === 'w:t' ? e.textContent : e.nodeName === 'w:tab' && e.parentNode?.nodeName === 'w:r' ? '\t' : '')).join('')).join('\n')
const h = (x1: number, x2: number, y: number): Rule => ({ x1, x2, y1: y, y2: y })
const v = (x: number, y1: number, y2: number): Rule => ({ x1: x, x2: x, y1, y2 })

describe('Word', () => {
  it('has real headings, paragraphs and lists', () => {
    const xml = body(word([page([w('Report', 60, 60, { size: 20 }), ...text(100), w('• Pens', 60, 150), w('• Paper', 60, 162), w('1. First', 60, 190), w('2. Second', 60, 202)])]))
    expect(xml).toMatch(/<w:pStyle w:val="Heading1"\/>.*?Report/)
    expect(plain(xml).trim().split('\n').filter(Boolean)).toEqual(['Report', `${LINE} ${LINE} ${LINE}`, 'Pens', 'Paper', 'First', 'Second'])
    expect([...xml.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1])).toEqual(['1', '1', '2', '2'])
  })
  it('numbers that go on are one list, and those that start afresh another', () => {
    const parts = word([page([w('1. One', 60, 100), w('2. Two', 60, 112), w('A line between', 60, 150), w('3. Three', 60, 180), w('1. One again', 60, 210), w('5) Five', 60, 240)])])
    expect([...body(parts).matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1])).toEqual(['2', '2', '2', '3', '4'])
    expect([...parts['word/numbering.xml'].matchAll(/<w:startOverride w:val="(\d+)"\/>/g)].map((m) => m[1])).toEqual(['1', '1', '5'])
  })
  it('words that look like XML, and signs XML can’t hold, do no harm', () => {
    const xml = body(word([page([w('</w:t><evil a="1">&\u0001\u0008 \ud800 end', 60, 100)])], { title: 'A <b> & "c"' }))
    expect(plain(xml)).toContain('</w:t><evil a="1">&')
    expect(xml).not.toContain('<evil')
    expect(esc('😀\ud83d')).toBe('😀')
  })
  it('links lead where they led, and only to the web, mail or a phone', () => {
    const parts = word([page([w('here', 60, 100, { link: 'https://example.com/?a=1&b="2"' })])])
    expect(parts['word/_rels/document.xml.rels']).toContain('Target="https://example.com/?a=1&amp;b=&quot;2&quot;" TargetMode="External"')
    expect(body(parts)).toMatch(/<w:hyperlink r:id="rL1">/)
  })
  it('tables with their widths, merged cells, shading and lines', () => {
    const rules = [h(60, 360, 100), h(60, 360, 120), h(160, 360, 140), h(60, 360, 160), v(60, 100, 160), v(360, 100, 160), v(160, 120, 160), v(260, 120, 160)]
    const xml = body(word([page([w('Across', 65, 113), w('Down', 65, 143), w('a', 165, 133), w('b', 265, 133), w('c', 165, 153), w('d', 265, 153)], { rules: rules.map((r) => ({ ...r, color: '#ff0000', thick: 1 })), fills: [{ x: 60, y: 100, w: 300, h: 20, color: '#dddddd' }] })]))
    expect(xml.match(/<w:gridCol w:w="2000"\/>/g)).toHaveLength(3)
    expect(xml).toContain('<w:gridSpan w:val="3"/>')
    expect(xml.match(/<w:vMerge/g)).toHaveLength(2)
    expect(xml).toContain('w:fill="DDDDDD"')
    expect(xml).toContain('<w:insideH w:val="single" w:sz="8" w:space="0" w:color="FF0000"/>')
    // Each row says as many columns as the table has.
    for (const [row] of xml.matchAll(/<w:tr>.*?<\/w:tr>/g)) expect([...row.matchAll(/<w:tc>.*?<\/w:tc>/g)].reduce((n, [c]) => n + Number(/gridSpan w:val="(\d+)"/.exec(c)?.[1] ?? 1), 0)).toBe(3)
  })
  it('columns, with a break between them, and pages of their own size', () => {
    const left = Array.from({ length: 6 }, (_, i) => w(LINE.slice(0, 44), 60, 100 + i * 12))
    const parts = word([page([...left, ...left.map((x) => ({ ...x, x: 300 }))]), page(text(100), { width: 800, height: 600 })])
    const xml = body(parts)
    expect(xml).toContain('<w:cols w:num="2" w:equalWidth="0">')
    expect(xml.match(/<w:br w:type="column"\/>/g)).toHaveLength(1)
    expect(xml).toContain('<w:pgSz w:w="12000" w:h="16000"/>')
    expect(xml).toContain('<w:pgSz w:w="16000" w:h="12000" w:orient="landscape"/>')
  })
  it('each page starts on a page of its own', () => {
    const xml = body(word([page(text(100)), page(text(100)), page(text(100))]))
    expect(xml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2)
    expect(body(word([page([]), page(text(100)), page([])]))).toBeTruthy()
  })
  it('a picture goes in once, however often it is shown', () => {
    const images = { logo: { bytes: new Uint8Array([1, 2, 3]), type: 'png' as const } }
    const pictures = [{ x: 60, y: 60, w: 100, h: 50, key: 'logo' }, { x: 60, y: 700, w: 100, h: 50, key: 'logo' }]
    const parts = open(writeDocx({ ...buildDoc([page(text(200), { pictures })]), images }))
    expect(Object.keys(parts).filter((k) => k.startsWith('word/media'))).toEqual(['word/media/image1.png'])
    expect(body(parts).match(/r:embed="rP1"/g)).toHaveLength(2)
    expect(body(parts)).toContain('<wp:extent cx="1270000" cy="635000"/>')
  })
  it('a picture beside the words floats where it was', () => {
    const images = { a: { bytes: new Uint8Array([1]), type: 'jpeg' as const } }
    const xml = body(open(writeDocx({ ...buildDoc([page(text(100), { pictures: [{ x: 420, y: 95, w: 100, h: 40, key: 'a' }] })]), images })))
    expect(xml).toMatch(/<wp:anchor .*?<wp:positionH relativeFrom="page"><wp:posOffset>5334000</)
  })
  it('shading, lines under titles, panels, tabs, raised letters and narrow ones', () => {
    const xml = body(word([page([w('Title', 60, 60, { size: 20 }), ...text(100), w('Name', 60, 200), w('Asha', 160, 200), w('10', 60, 300), w('2', 70, 296, { size: 6, width: 3, stretch: 58 }), w('x', 80, 300, { lined: 'under' })], { rules: [{ ...h(60, 390, 70), color: '#00aa00', thick: 2 }], fills: [{ x: 0, y: 0, w: 600, h: 800, color: '#fafafa' }, { x: 50, y: 85, w: 360, h: 45, color: '#ffeecc' }] })]))
    expect(xml).toMatch(/<w:bottom w:val="single" w:sz="16" w:space="\d+" w:color="00AA00"\/>/)
    expect(xml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="FFEECC"/>')
    expect(xml).toContain('<a:srgbClr val="FAFAFA"/>')
    expect(xml).toMatch(/<w:tab w:val="left" w:pos="2000"\/>/)
    expect(xml).toContain('<w:vertAlign w:val="superscript"/>')
    expect(xml).toContain('<w:w w:val="58"/>')
  })
  it('says nothing about who made it or when', () => {
    const parts = word([page(text(100))])
    expect(Object.keys(parts)).not.toContain('docProps/app.xml')
    expect(parts['docProps/core.xml']).not.toMatch(/creator|created|modified/)
    expect(writeDocx({ ...buildDoc([page(text(100))]), images: {} })).toEqual(writeDocx({ ...buildDoc([page(text(100))]), images: {} }))
  })
})

describe('what all pages share', () => {
  const pages = (foot: (i: number) => string, n = 4) => Array.from({ length: n }, (_, i) => page([w('Example Ltd', 60, 40), ...text(100), w(foot(i), 280, 770)]))
  it('a repeated line is the header or footer, and the page’s number counts by itself', () => {
    const doc = buildDoc(pages((i) => `Page ${i + 1} of 4`))
    const parts = open(writeDocx({ ...doc, images: {} }))
    expect(plain(parts['word/header1.xml']).trim()).toBe('Example Ltd')
    expect(parts['word/footer1.xml']).toMatch(/Page .*<w:instrText xml:space="preserve"> PAGE <\/w:instrText>.* of 4/)
    expect(plain(body(parts))).not.toContain('Example Ltd')
    expect(doc.firstPlain).toBe(false)
  })
  it('a first page without them, as with a cover', () => {
    const [, ...rest] = pages((i) => String(i + 1), 5)
    const doc = buildDoc([page(text(100)), ...rest])
    expect([!!doc.header, !!doc.footer, doc.firstPlain]).toEqual([true, true, true])
    expect(body(open(writeDocx({ ...doc, images: {} })))).toContain('<w:titlePg/>')
  })
  it('numbers that Word would count differently stay where they are', () => {
    for (const foot of [(i: number) => `Page ${i + 11}`, (i: number) => `Ref ${i * 7}`]) expect(buildDoc(pages(foot)).footer).toBeUndefined()
    expect(buildDoc(pages(() => 'Two pages are no pattern', 2)).footer).toBeUndefined()
    expect(buildDoc(pages((i) => 'abcd'[i])).footer).toBeUndefined()
  })
  it('sizes much bigger than the text are headings, biggest first', () => {
    const level = headingLevels([page([w('A', 60, 50, { size: 24 }), w('B', 60, 80, { size: 16 }), ...text(100, 9)])])
    expect([24, 16, 11, 10].map(level)).toEqual([1, 2, 0, 0])
    expect(headingLevels([page([])])(20)).toBe(0)
  })
  it('pages of a tagged file go by their tags; others beside them by their looks', () => {
    const tagged = page([w('Tagged', 60, 50, { role: 'H2' }), w('Big but not a heading', 60, 80, { size: 20, role: 'P' }), ...text(100).map((x) => ({ ...x, role: 'P' }))])
    const heads = buildDoc([tagged, page([w('Looks', 60, 50, { size: 20 }), ...text(100)])]).pages.map((p) => p.bands[0].columns[0].blocks.map((b) => (b.kind === 'para' ? b.heading : 0)))
    expect(heads).toEqual([[2, undefined, undefined], [1, undefined]])
  })
})

describe('Excel', () => {
  const grid = (rows: string[][], y = 100, more: Partial<Word> = {}) => ({
    words: rows.flatMap((r, i) => r.map((c, k) => w(c, 65 + k * 100, y + 13 + i * 20, i ? {} : more)).filter((x) => x.str)),
    rules: [...Array.from({ length: rows.length + 1 }, (_, i) => h(60, 60 + rows[0].length * 100, y + i * 20)), ...Array.from({ length: rows[0].length + 1 }, (_, k) => v(60 + k * 100, y, y + rows.length * 20))],
  })
  const excel = (pages: PageParts[]) => {
    const { sheets, tables } = sheetsOf(buildDoc(pages))
    return { sheets, tables, parts: tables ? open(writeXlsx(sheets)) : {} }
  }
  const HEAD = ['Date', 'What', 'Amount']
  it('numbers and dates are what they are, and codes stay text', () => {
    const g = grid([HEAD, ['25/12/2026', 'Pens', '1,234.50'], ['04/12/2026', '=1+1', '(10.00)'], ['05/12/2026', '000123', '']])
    const { parts, tables, sheets } = excel([page(g.words, { rules: g.rules })])
    expect(tables).toBe(1)
    expect(sheets[0].heads).toBe(1)
    const xml = parts['xl/worksheets/sheet1.xml']
    expect(xml).toMatch(/<c r="A2" s="\d+"><v>46381<\/v><\/c>/)
    expect(xml).toMatch(/<c r="A3" s="\d+"><v>46360<\/v><\/c>/)
    expect(xml).toMatch(/<c r="C2" s="\d+"><v>1234.5<\/v><\/c>/)
    expect(xml).toMatch(/<c r="C3" s="\d+"><v>-10<\/v><\/c>/)
    // Never a formula, whatever it looks like.
    expect(xml).toMatch(/<c r="B3" s="\d+" t="inlineStr"><is><t xml:space="preserve">=1\+1<\/t>/)
    expect(xml).not.toContain('<f>')
    expect(xml).toMatch(/000123/)
    expect(xml).toContain('state="frozen"')
  })
  it('a table that goes on over pages is one, its heads said once', () => {
    const one = grid([HEAD, ['25/12/2026', 'Pens', '5.00'], ['26/12/2026', 'Clips', '6.00']], 600)
    const two = grid([HEAD, ['27/12/2026', 'Paper', '7.00']], 60)
    const { sheets, tables } = excel([page([...text(100), ...one.words], { rules: one.rules }), page([...two.words, ...text(300)], { rules: two.rules })])
    expect(tables).toBe(1)
    expect(sheets[0].rows.map((r) => r[1]?.text)).toEqual(['What', 'Pens', 'Clips', 'Paper'])
    expect(sheets[1].name).toBe('Other text')
  })
  it('but not one with other columns, or with words between', () => {
    const a = grid([['A', 'B'], ['x', '1']], 600)
    const b = grid([['A', 'B', 'C'], ['x', '1', '2']], 60)
    expect(excel([page(a.words, { rules: a.rules }), page(b.words, { rules: b.rules })]).tables).toBe(2)
    const c = grid([['A', 'B'], ['x', '1']], 200)
    expect(excel([page([...a.words, w('After', 60, 670)], { rules: a.rules }), page([...text(100), ...c.words], { rules: c.rules })]).tables).toBe(2)
  })
  it('merged cells, colours, and nothing at all', () => {
    const rules = [h(60, 260, 100), h(60, 260, 120), h(60, 260, 140), v(60, 100, 140), v(260, 100, 140), v(160, 120, 140)]
    const { parts } = excel([page([w('Across', 65, 113), w('a', 65, 133), w('b', 165, 133)], { rules, fills: [{ x: 60, y: 100, w: 200, h: 20, color: '#ffcc00' }] })])
    expect(parts['xl/worksheets/sheet1.xml']).toContain('<mergeCell ref="A1:B1"/>')
    expect(parts['xl/styles.xml']).toContain('FFFFCC00')
    expect(excel([page(text(100))]).tables).toBe(0)
  })
  it('a wide table names its columns past Z', () => {
    const g = grid([Array.from({ length: 30 }, (_, i) => `h${i}`), Array.from({ length: 30 }, (_, i) => String(i))])
    expect(excel([page(g.words, { rules: g.rules, width: 3200 })]).parts['xl/worksheets/sheet1.xml']).toContain('r="AD2"')
  })
})
