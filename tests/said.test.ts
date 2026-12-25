// Hindi and other scripts whose letters join: the words the file gives, in place of the shapes read off the page.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib'
import { marksOn, tokens, type Mark } from '../src/lib/actualText'
import { oneBox, say, spaced } from '../src/lib/said'
import { isJoined } from '../src/lib/joined'
import { textFromItems } from '../src/lib/text'
import { findInPieces, type Piece } from '../src/lib/findText'
import { readParts } from '../src/lib/pageParts'
import { buildDoc } from '../src/lib/officeDoc'
import type { Block } from '../src/lib/pageModel'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const N = PDFName.of
const read = async (bytes: Uint8Array) => {
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true }).promise
  const page = await pdf.getPage(1)
  return { page, items: (await page.getTextContent({ includeMarkedContent: true })).items as object[], marks: marksOn(await PDFDocument.load(bytes, { updateMetadata: false }), 0) }
}
/** A page with this written in its content, and these things to use. */
const page = async (content: string, resources: Record<string, never> = {}, more?: (doc: PDFDocument) => Record<string, never>) => {
  const doc = await PDFDocument.create()
  const p = doc.addPage()
  p.node.set(N('Resources'), doc.context.obj({ ...resources, ...more?.(doc) }))
  p.node.set(N('Contents'), doc.context.register(doc.context.stream(content)))
  return doc
}

const LINES = ['वार्षिक रिपोर्ट', 'यह एक परीक्षण दस्तावेज़ है। इसमें हिंदी पाठ है और रोगी का नाम सीता कुमारी है।'.normalize('NFC'), 'Plain English here, too.']

describe('real files', () => {
  for (const file of ['hindi-chrome', 'hindi-libreoffice'])
    describe(file, async () => {
      const { page, items, marks } = await read(new Uint8Array(readFileSync(`tests/fixtures/${file}.pdf`)))
      const said = say(items, marks!)!
      it('reads as it was typed', () => {
        const drawn = textFromItems(items.filter((i) => 'str' in i) as never)
        expect(drawn).not.toContain('रिपोर्ट') // the check below is real
        const text = textFromItems(spaced(said).filter((i) => 'str' in i) as never)
        for (const line of LINES) expect(text).toContain(line)
        expect(text).toContain('বাংলা')
        expect(text).toContain('எழுத்து')
      })
      it('words can be found, where they stand', () => {
        const pieces = said.filter((i) => 'str' in i) as unknown as Piece[]
        const find = (q: string, wholeWord = false) => findInPieces(pieces, q, { wholeWord }, (s) => s.length, (x, y) => [x / 595, 1 - y / 842])
        const [hit, ...rest] = find('सीता कुमारी')
        expect(rest).toEqual([])
        const [box, ...more] = oneBox(hit.boxes, 842 / 595)
        expect(more).toEqual([])
        expect(box.w).toBeGreaterThan(0.08)
        expect(box.w).toBeLessThan(0.2)
        expect(find('सीत', true)).toEqual([]) // a vowel sign is part of its word
        expect(find('पाठ', true)).toHaveLength(1)
        // However its dotted letters were typed.
        expect(find('दस्तावेज\u093c')).toHaveLength(1)
        expect(find('दस्तावे\u095b')).toHaveLength(1)
      })
      it('goes into Word and Excel as typed, tables too', async () => {
        const parts = await readParts(page as never, pdfjs.OPS as never, async () => marks)
        const blocks: Block[] = buildDoc([parts]).pages[0].bands.flatMap((b) => b.columns.flatMap((c) => c.blocks))
        const text = blocks.map((b) => (b.kind === 'para' ? b.runs.map((r) => r.text).join('') : b.kind === 'table' ? b.rows.map((r) => r.cells.map((c) => c?.paras.map((p) => p.runs.map((x) => x.text).join('')).join(' ')).join('|')).join('\n') : ''))
        expect(text).toContain(LINES[0])
        expect(text).toContain(LINES[1])
        expect(text.join('\n')).toContain('विवरण|राशि\nकिराया|12,500.00\nबिजली बिल|1,840.50')
      })
    })
})

describe('what a page says', () => {
  it('in the order pdf.js meets it: written out, by name, and in drawings within it', async () => {
    const doc = await page('/P <</MCID 0>> BDC /Span <</ActualText (one)>> BDC EMC EMC /Span /M1 BDC EMC /X1 Do /Artifact BMC EMC', {}, (d) => {
      const inner = d.context.register(d.context.stream('/Span <</ActualText <FEFF0915093F>>> BDC EMC', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] }))
      return { Properties: { M1: { ActualText: PDFString.of('two') } }, XObject: { X1: inner } } as never
    })
    expect(marksOn(doc, 0)).toEqual([['P', null], ['Span', 'one'], ['Span', 'two'], ['Span', 'कि'], ['Artifact', null]])
  })
  it('nothing, when no mark says anything', async () => {
    expect(marksOn(await page('/P <</MCID 0>> BDC (x) Tj EMC'), 0)).toBeNull()
  })
  it('a drawing that draws itself is given up on', async () => {
    const doc = await page('/Span <</ActualText (a)>> BDC EMC /X1 Do', {}, (d) => {
      const ref = d.context.nextRef()
      d.context.assign(ref, d.context.stream('/X1 Do', { Subtype: 'Form', Resources: { XObject: { X1: ref } } }))
      return { XObject: { X1: ref } } as never
    })
    expect(marksOn(doc, 0)).toBeNull()
  })
  it('a page that draws next to nothing, over and over, comes to an end', async () => {
    const doc = await page(`/Span <</ActualText (a)>> BDC EMC ${'/X1 Do '.repeat(200_000)}`, {}, (d) => ({ XObject: { X1: d.context.register(d.context.stream('', { Subtype: 'Form' })) } }) as never)
    const t = performance.now()
    expect(marksOn(doc, 0)).toBeNull()
    expect(performance.now() - t).toBeLessThan(3000)
  })
  it('pieces of drawing are told apart, whatever is inside them', () => {
    const all = (s: string) => [...tokens(s)].map((t) => (t.kind === 'dict' ? `{${t.says}}` : `${t.kind[0]}:${t.text}`))
    expect(all('(a \\) (b) c) Tj % BDC (\n[<41> -2] TJ')).toEqual(['s:(a \\) (b) c)', 'w:Tj', 'o:[', 's:<41>', 'w:-2', 'o:]', 'w:TJ'])
    expect(all('/A#20B<</K<</ActualText(no)>>/ActualText(yes)/Z[1 2]>>BDC')).toEqual(['n:A B', '{yes}', 'w:BDC'])
    expect(all('BI /W 1 ID \x00(<</ EI /P BMC')).toEqual(['w:BI', 'n:W', 'w:1', 'w:ID', 'n:P', 'w:BMC'])
    // Cut short anywhere, it comes to an end.
    const s = '/Span<</ActualText<FEFF0915>/K(a(b)\\))>>BDC [(x)-3<41>]TJ BI ID xx EI EMC'
    for (let i = 0; i <= s.length; i++) expect(all(s.slice(0, i)).length).toBeLessThan(20)
  })
  it('a page of nothing but opening brackets is done with at once', () => {
    const t = performance.now()
    for (const s of ['<<', '(', '[', '/', '%', 'BI ID ']) [...tokens(s.repeat(4000))]
    expect(performance.now() - t).toBeLessThan(1500)
  })
})

describe('putting it in place', () => {
  const text = (str: string, x: number, width: number, more = {}) => ({ str, transform: [10, 0, 0, 10, x, 100], width, height: 10, ...more })
  const open = { type: 'beginMarkedContentProps', tag: 'Span' }
  const end = { type: 'endMarkedContent' }
  const marks: Mark[] = [['Span', 'कि']]
  it('pieces become one, as wide as all of them', () => {
    expect(say([open, text('ि', 50, 3), text('क', 53, 7, { hasEOL: true }), end], marks)).toEqual([open, text('कि', 50, 10, { hasEOL: true }), end])
    // Drawn from right to left as well.
    expect(say([open, text('क', 53, 7), text('ि', 50, 3), end], marks)![1]).toMatchObject({ width: 10, transform: [10, 0, 0, 10, 50, 100] })
  })
  it('nothing is changed when the marks aren’t the same ones', () => {
    expect(say([open, text('ि', 50, 3), end], [])).toBeNull()
    expect(say([open, text('ि', 50, 3), end], [['P', 'कि']])).toBeNull()
  })
  it('the outer of two counts, one with nothing in it is passed over, and one never closed is left as it was', () => {
    expect(say([open, open, text('ि', 50, 3), end, text('क', 53, 7), end], [['Span', 'कि'], ['Span', 'x']])!.filter((i) => 'str' in i)).toEqual([text('कि', 50, 10)])
    expect(say([open, end, text('क', 53, 7)], marks)).toEqual([open, end, text('क', 53, 7)])
    expect(say([open, text('क', 53, 7)], marks)).toEqual([open, text('क', 53, 7)])
  })
  it('spaces go where there is room for one', () => {
    expect(spaced([text('a', 50, 5), text('b', 55, 5), text('c', 63, 5), text(' d', 80, 5)]).map((i) => i.str)).toEqual(['a', 'b', ' c', ' d'])
  })
  it('boxes on two lines, or far apart, stay two', () => {
    const b = (x: number, y: number) => ({ x, y, w: 0.05, h: 0.02 })
    expect(oneBox([b(0.1, 0.1), b(0.151, 0.1), b(0.3, 0.1), b(0.1, 0.13)], 1.4)).toMatchObject([{ x: 0.1 }, { x: 0.3 }, { y: 0.13 }])
  })
  it('is only asked for where a script needs it', () => {
    expect(isJoined([{ str: 'Plain' }, { type: 'x' }])).toBe(false)
    expect(isJoined([{ str: 'हिंदी' }])).toBe(true)
  })
})
