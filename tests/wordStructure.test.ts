// Word files: list numbering as Word shows it, columns, and text boxes.
import { describe, expect, it } from 'vitest'
import { DOMParser } from '@xmldom/xmldom'
import { AlignmentType, ColumnBreak, Document, HeadingLevel, LevelFormat, Paragraph, SectionType, TextRun, Textbox } from 'docx'
import { readWord, type Block } from '../src/lib/wordRead'
import { layOut } from '../src/lib/wordLayout'
import { bulletText, formatNumber, readLists, readStyleNumbering, writeLabels } from '../src/lib/wordNumbering'
import { installBrowserImageApis } from './helpers/canvas'
import { editedDocx, pdfPlaces, pdfText } from './helpers/word'

installBrowserImageApis()

const paras = (blocks: Block[]) => blocks.flatMap((b): Extract<Block, { kind: 'para' }>[] => (b.kind === 'para' ? [b] : b.kind === 'box' ? paras(b.blocks) : []))
const text = (b: Extract<Block, { kind: 'para' }>) => b.spans.map((s) => s.text).join('')
const markers = (blocks: Block[]) => paras(blocks).map((p) => [p.marker ?? '', text(p)])

describe('numbers as Word writes them', () => {
  it('formats', () => {
    expect([1, 2, 26, 27, 53].map((n) => formatNumber(n, 'lowerLetter'))).toEqual(['a', 'b', 'z', 'aa', 'aaa'])
    expect(formatNumber(28, 'upperLetter')).toBe('BB')
    expect([1, 4, 9, 14, 40, 1994].map((n) => formatNumber(n, 'lowerRoman'))).toEqual(['i', 'iv', 'ix', 'xiv', 'xl', 'mcmxciv'])
    expect(formatNumber(12, 'upperRoman')).toBe('XII')
    expect(formatNumber(4000, 'upperRoman')).toBe('4000')
    expect([3, 12].map((n) => formatNumber(n, 'decimalZero'))).toEqual(['03', '12'])
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map((n) => formatNumber(n, 'ordinal'))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th'])
    expect(formatNumber(3, 'decimalEnclosedCircle')).toBe('③')
    expect(formatNumber(21, 'decimalEnclosedCircle')).toBe('21')
    expect(formatNumber(12, 'decimalFullWidth')).toBe('１２')
    expect(formatNumber(7, 'none')).toBe('')
    expect(formatNumber(7, 'decimal')).toBe('7')
    expect(formatNumber(7, 'cardinalText')).toBe('7')
  })

  it('bullets in Symbol and Wingdings become the characters they look like', () => {
    expect(bulletText('')).toBe('•')
    expect(bulletText('')).toBe('▪')
    expect(bulletText('')).toBe('➢')
    expect(bulletText('')).toBe('✓')
    expect(bulletText('')).toBe('•') // an unknown one
    expect(bulletText('o')).toBe('◦')
    expect(bulletText('–')).toBe('–')
    expect(bulletText('')).toBe('•')
  })
})

describe('labels worked out from the numbering rules', () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const parse = (x: string) => new DOMParser().parseFromString(x, 'text/xml') as unknown as Document
  const lvl = (i: number, fmt: string, t: string, extra = '') => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${t}"/>${extra}</w:lvl>`
  const numbering = (abstracts: string, nums: string) => parse(`<w:numbering ${W}>${abstracts}${nums}</w:numbering>`)
  const p = (numId: string, ilvl: number, t: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`
  const labels = (body: string, num: Document, styles: Document | null = null) => {
    const doc = parse(`<w:document ${W}><w:body>${body}</w:body></w:document>`)
    writeLabels(doc, readLists(num), readStyleNumbering(styles))
    return Array.from(doc.getElementsByTagName('w:p')).map((e) => (e.textContent ?? '').replace(/(.*?)/, '[$1] '))
  }
  const outline = numbering(`<w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '%1.')}${lvl(1, 'decimal', '%1.%2.')}${lvl(2, 'lowerLetter', '(%3)')}${lvl(3, 'lowerRoman', '%4)')}</w:abstractNum>`, `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num><w:num w:numId="3"><w:abstractNumId w:val="0"/></w:num>`)

  it('counts each level, carries numbers into deeper labels, and starts lower levels again', () => {
    expect(labels(p('1', 0, 'A') + p('1', 1, 'B') + p('1', 1, 'C') + p('1', 2, 'D') + p('1', 3, 'E') + p('1', 3, 'F') + p('1', 2, 'G') + p('1', 0, 'H') + p('1', 1, 'I'), outline)).toEqual([
      '[1.] A', '[1.1.] B', '[1.2.] C', '[(a)] D', '[i)] E', '[ii)] F', '[(b)] G', '[2.] H', '[2.1.] I',
    ])
  })

  it('carries on across a paragraph in between and across lists sharing the same rules, but a list with its own start counts alone', () => {
    expect(labels(p('1', 0, 'A') + '<w:p><w:r><w:t>plain</w:t></w:r></w:p>' + p('1', 0, 'B') + p('3', 0, 'C') + p('2', 0, 'D') + p('2', 0, 'E'), outline)).toEqual(['[1.] A', 'plain', '[2.] B', '[3.] C', '[5.] D', '[6.] E'])
  })

  it('a deeper level skipped over takes its starting number', () => {
    expect(labels(p('1', 0, 'A') + p('1', 2, 'B'), outline)).toEqual(['[1.] A', '[(a)] B'])
    expect(labels(p('1', 1, 'A'), outline)).toEqual(['[1.1.] A'])
  })

  it('keeps a lower level counting when its rule says never to start again, and legal numbering is plain numbers', () => {
    const n = numbering(`<w:abstractNum w:abstractNumId="0">${lvl(0, 'upperRoman', '%1.')}${lvl(1, 'decimal', '%1.%2', '<w:lvlRestart w:val="0"/><w:isLgl/>')}</w:abstractNum>`, `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`)
    expect(labels(p('1', 0, 'A') + p('1', 1, 'B') + p('1', 0, 'C') + p('1', 1, 'D'), n)).toEqual(['[I.] A', '[1.1] B', '[II.] C', '[2.2] D'])
  })

  it('a level that starts again only after a higher one', () => {
    const n = numbering(`<w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '%1')}${lvl(1, 'decimal', '%2')}${lvl(2, 'decimal', '%3', '<w:lvlRestart w:val="1"/>')}</w:abstractNum>`, `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`)
    expect(labels(p('1', 2, 'a') + p('1', 2, 'b') + p('1', 1, 'c') + p('1', 2, 'd') + p('1', 0, 'e') + p('1', 2, 'f'), n)).toEqual(['[1] a', '[2] b', '[1] c', '[3] d', '[1] e', '[1] f'])
  })

  it('bullets, levels with no number, and paragraphs whose list is missing or switched off', () => {
    const n = numbering(`<w:abstractNum w:abstractNumId="0">${lvl(0, 'bullet', '')}${lvl(1, 'none', '')}${lvl(2, 'none', 'Note:')}</w:abstractNum>`, `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`)
    expect(labels(p('1', 0, 'A') + p('1', 1, 'B') + p('1', 2, 'C') + p('0', 0, 'D') + p('9', 0, 'E') + p('1', 5, 'F'), n)).toEqual(['[•] A', '[] B', '[Note:] C', 'D', 'E', 'F'])
  })

  it('a list redefined at one level for one list only', () => {
    const n = numbering(`<w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '%1.')}</w:abstractNum>`, `<w:num w:numId="1"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0">${lvl(0, 'upperLetter', '%1)')}</w:lvlOverride></w:num>`)
    expect(labels(p('1', 0, 'A') + p('1', 0, 'B'), n)).toEqual(['[A)] A', '[B)] B'])
  })

  it('headings numbered through their style, and lists defined by a style', () => {
    const styles = parse(`<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:basedOn w:val="Heading1"/><w:pPr><w:numPr><w:ilvl w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Loop"><w:basedOn w:val="Loop"/></w:style></w:styles>`)
    const n = numbering(`<w:abstractNum w:abstractNumId="0"><w:styleLink w:val="Outline"/>${lvl(0, 'decimal', '%1', '<w:pStyle w:val="Heading1"/>')}${lvl(1, 'decimal', '%1.%2')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:numStyleLink w:val="Outline"/></w:abstractNum>`, `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>`)
    const h = (style: string, t: string) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`
    expect(labels(h('Heading1', 'Scope') + h('Heading2', 'Terms') + h('Heading1', 'Price') + h('Loop', 'x') + p('2', 1, 'linked'), n, styles)).toEqual(['[1] Scope', '[1.1] Terms', '[2] Price', 'x', '[2.1] linked'])
  })
})

describe('Word files with lists, columns and text boxes', () => {
  const steps = {
    config: [
      {
        reference: 'outline',
        levels: [
          { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START },
          { level: 1, format: LevelFormat.DECIMAL, text: '%1.%2.', alignment: AlignmentType.START },
          { level: 2, format: LevelFormat.LOWER_LETTER, text: '(%3)', alignment: AlignmentType.START },
          { level: 3, format: LevelFormat.LOWER_ROMAN, text: '%4)', alignment: AlignmentType.START },
        ],
      },
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '', alignment: AlignmentType.START }] },
    ],
  }
  const item = (t: string, level: number, reference = 'outline') => new Paragraph({ text: t, numbering: { reference, level } })

  it('lists come out with the labels Word shows', async () => {
    const bytes = await editedDocx(new Document({ numbering: steps, sections: [{ children: [item('Scope', 0), item('Parts', 1), item('Bolts', 2), item('Steel', 3), item('Brass', 3), item('Nuts', 2), item('Price', 0), item('Note', 0, 'bullets'), new Paragraph({ text: 'Terms', heading: HeadingLevel.HEADING_1, numbering: { reference: 'outline', level: 0 } })] }] }))
    const { blocks, setup } = await readWord(bytes)
    expect(markers(blocks)).toEqual([
      ['1.', 'Scope'], ['1.1.', 'Parts'], ['(a)', 'Bolts'], ['i)', 'Steel'], ['ii)', 'Brass'], ['(b)', 'Nuts'], ['2.', 'Price'], ['•', 'Note'], ['', '3. Terms'], // a heading numbered outside a list: its number starts its text
    ])
    const out = (await pdfText((await layOut(blocks, setup)).bytes))[0]
    for (const t of ['1.1.', '(a)', 'ii)', 'Brass', '3.']) expect(out).toContain(t)
  })

  it('two columns: text fills the first, then the second, then the next page; a column break moves on at once', async () => {
    const lines = Array.from({ length: 90 }, (_, i) => new Paragraph(`Line ${i + 1} of text.`))
    const bytes = await editedDocx(new Document({ sections: [{ properties: { column: { count: 2, space: 720 } }, children: [new Paragraph({ children: [new TextRun('Left'), new ColumnBreak(), new TextRun('Right')] }), ...lines] }] }))
    const { blocks, setup } = await readWord(bytes)
    expect(setup.sections[0].columns.map((c) => Math.round(c.width))).toEqual([208, 208]) // A4, inch margins, half-inch gap
    const pages = await pdfPlaces((await layOut(blocks, setup)).bytes)
    const at = (s: string) => pages.flatMap((p, page) => p.filter((t) => t.str.startsWith(s)).map((t) => ({ ...t, page })))[0]
    const left = at('Left')
    const right = at('Right')
    expect(left.x).toBeCloseTo(72, 0)
    expect(right.x).toBeCloseTo(72 + 207.64 + 36, 0)
    expect(right.y).toBeCloseTo(left.y, 0) // both at the top
    const first = at('Line 1 ')
    expect(first.x).toBeCloseTo(right.x, 0) // the lines start after the break, in the second column
    // The long article runs on: the second page has text in its first column and further on in its second.
    expect(pages.length).toBeGreaterThan(1)
    const xs = new Set(pages[1].map((t) => Math.round(t.x)))
    expect([...xs].sort((a, b) => a - b)).toEqual([72, 316])
    // Nothing lost: every line is there once.
    const all = pages.flat().map((t) => t.str).join('\n')
    for (let i = 1; i <= 90; i++) expect(all.split(`Line ${i} of`).length - 1).toBe(1)
  })

  it('a one-column heading over a two-column body on the same page', async () => {
    const doc = new Document({
      sections: [
        { properties: {}, children: [new Paragraph({ text: 'Report title', heading: HeadingLevel.HEADING_1 })] },
        { properties: { type: SectionType.CONTINUOUS, column: { count: 2, space: 720 } }, children: [new Paragraph({ children: [new TextRun('Left text'), new ColumnBreak(), new TextRun('Right text')] })] },
      ],
    })
    const { blocks, setup } = await readWord(await editedDocx(doc))
    const pages = await pdfPlaces((await layOut(blocks, setup)).bytes)
    expect(pages).toHaveLength(1)
    const [title, left, right] = ['Report title', 'Left text', 'Right text'].map((s) => pages[0].find((t) => t.str.startsWith(s))!)
    expect(left.y).toBeLessThan(title.y)
    expect(right.y).toBeCloseTo(left.y, 0)
    expect(right.x).toBeGreaterThan(300)
  })

  it('a text box’s text comes out once, after the paragraph it is attached to, in a frame', async () => {
    const box = new Textbox({ alignment: AlignmentType.CENTER, children: [new Paragraph('Inside the box')], style: { width: '200pt', height: '50pt' } })
    const { blocks, setup } = await readWord(await editedDocx(new Document({ sections: [{ children: [new Paragraph('Before'), box, new Paragraph('After')] }] })))
    const shape = blocks.map((b) => (b.kind === 'box' ? `box ${b.width}: ${paras(b.blocks).map(text).join('|')}` : b.kind === 'para' ? text(b) : b.kind))
    expect(shape).toEqual(['Before', 'box 200: Inside the box', 'After'])
    const out = (await pdfText((await layOut(blocks, setup)).bytes))[0]
    expect(out.split('Inside the box')).toHaveLength(2)
  })

  it('a text box saved in both the new and the old way comes out once; one saved only the new way still comes out', async () => {
    const both = (inner: string) => `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="2540000" cy="635000"/><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>${inner}</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape style="width:200pt;height:50pt"><v:textbox><w:txbxContent><w:p><w:r><w:t>${inner}</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent>`
    const modern = (inner: string) => `<w:drawing><wp:anchor><wp:extent cx="1270000" cy="635000"/><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>${inner}</w:t></w:r></w:p><w:p><w:r><w:t>second line</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>`
    const bytes = await editedDocx(new Document({ sections: [{ children: [new Paragraph('Anchor one'), new Paragraph('Anchor two'), new Paragraph('End')] }] }), (x) =>
      x
        .replace('<w:t xml:space="preserve">Anchor one</w:t></w:r>', `<w:t xml:space="preserve">Anchor one</w:t></w:r><w:r>${both('Twice saved')}</w:r>`)
        .replace('<w:t xml:space="preserve">Anchor two</w:t></w:r>', `<w:t xml:space="preserve">Anchor two</w:t></w:r><w:r>${modern('New only')}</w:r><w:r>${modern('Second box')}</w:r>`),
    )
    const { blocks, setup } = await readWord(bytes)
    const shape = blocks.map((b) => (b.kind === 'box' ? `box ${b.width}: ${paras(b.blocks).map(text).join('|')}` : b.kind === 'para' ? text(b) : b.kind))
    expect(shape).toEqual(['Anchor one', 'box 200: Twice saved', 'Anchor two', 'box 100: New only|second line', 'box 100: Second box|second line', 'End'])
    const out = (await pdfText((await layOut(blocks, setup)).bytes)).join('\n')
    expect(out.split('Twice saved')).toHaveLength(2)
  })

  it('a text box longer than the page carries on, framed, on the next one', async () => {
    const box = new Textbox({ alignment: AlignmentType.LEFT, children: Array.from({ length: 70 }, (_, i) => new Paragraph(`Boxed line ${i + 1}`)), style: { width: '300pt', height: '50pt' } })
    const { blocks, setup } = await readWord(await editedDocx(new Document({ sections: [{ children: [new Paragraph('Start'), box] }] })))
    const pages = await pdfText((await layOut(blocks, setup)).bytes)
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.join('\n').split('Boxed line').length - 1).toBe(70)
  })
})
