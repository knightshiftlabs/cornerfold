// Hindi and other scripts whose letters join: the words the file gives, in place of the shapes read off the page.
import { beforeAll, describe, expect, it } from 'vitest'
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
    describe(file, () => {
      let { page, items, marks, said }: Awaited<ReturnType<typeof read>> & { said: object[] } = {} as never
      beforeAll(async () => {
        ;({ page, items, marks } = await read(new Uint8Array(readFileSync(`tests/fixtures/${file}.pdf`))))
        said = say(items, marks!)!
      })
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
  it('how wide the last sign is, when its number is one pdf.js takes for a space', async () => {
    const cid = (d: PDFDocument, more: object) => ({ Subtype: 'Type0', DescendantFonts: [{ Subtype: 'CIDFontType2', ...more }], Encoding: 'Identity-H' })
    const tails = async (shows: string, fonts: (d: PDFDocument) => object, before = '') => marksOn(await page(`${before}/Span <</ActualText (a)>> BDC ${shows} EMC`, {}, (d) => ({ Font: fonts(d) }) as never), 0)
    const simple = { Subtype: 'TrueType', FirstChar: 8, Widths: [100, 200, 300, 400, 500, 600] }
    // One byte for each sign: the ninth is a tab.
    expect(await tails('/F 10 Tf (AB\\011) Tj', () => ({ F: simple }))).toEqual([['Span', 'a', 0.2]])
    expect(await tails('/F 10 Tf <41420D> Tj', () => ({ F: simple }))).toEqual([['Span', 'a', 0.6]])
    for (const show of ['(A\\011) \'', '0 0 (A\\011) "', '[(A) -3 (\\011) 2] TJ']) expect(await tails(`/F 10 Tf ${show}`, () => ({ F: simple })), show).toEqual([['Span', 'a', 0.2]])
    expect(await tails('/F 10 Tf (\\011A) Tj', () => ({ F: simple }))).toEqual([['Span', 'a']])
    expect(await tails('/F 10 Tf (\\011) Tj (A) Tj', () => ({ F: simple }))).toEqual([['Span', 'a']])
    expect(await tails('/F 10 Tf ( ) Tj', () => ({ F: { Subtype: 'TrueType' } }))).toEqual([['Span', 'a']]) // no widths: nothing to add
    expect(await tails('/G 10 Tf (\\011) Tj', () => ({ F: simple }))).toEqual([['Span', 'a']]) // a font that isn't there
    // The font chosen before the stretch began.
    expect(await tails('(\\011) Tj', () => ({ F: simple }), '/F 10 Tf ')).toEqual([['Span', 'a', 0.2]])
    // Two bytes for each: a list of widths, a run of the same, and the usual width.
    const W = [3, [10, 20], 9, [310, 320], 11, 12, 700, 32, 32, 250]
    for (const [sign, wide] of [['0009', 0.31], ['000A', 0.32], ['000B', 0.7], ['000C', 0.7], ['000D', 1], ['0020', 0.25]] as const) expect(await tails(`/F 10 Tf <0041${sign}> Tj`, (d) => ({ F: cid(d, { W }) })), sign).toEqual([['Span', 'a', wide]])
    expect(await tails('/F 10 Tf <000D> Tj', (d) => ({ F: cid(d, { W, DW: 555 }) }))).toEqual([['Span', 'a', 0.555]])
    expect(await tails('/F 10 Tf <0109> Tj', (d) => ({ F: cid(d, { W }) }))).toEqual([['Span', 'a']]) // 265, not 9
    // A sign the font says the letter of is read by pdf.js, and its width with it.
    const known = (d: PDFDocument) => d.context.register(d.context.stream('1 beginbfchar <000a> <0915> endbfchar'))
    expect(await tails('/F 10 Tf <000A> Tj', (d) => ({ F: { ...cid(d, { W }), ToUnicode: known(d) } }))).toEqual([['Span', 'a']])
    expect(await tails('/F 10 Tf <0009> Tj', (d) => ({ F: { ...cid(d, { W }), ToUnicode: known(d) } }))).toEqual([['Span', 'a', 0.31]])
  })
  it('a drawing within a stretch belongs to it, and uses its own fonts', async () => {
    const doc = await page('/Span <</ActualText (a)>> BDC /X1 Do EMC /P BMC /F 1 Tf (\\011) Tj EMC', {}, (d) => {
      const font = (w: number) => ({ Subtype: 'TrueType', FirstChar: 9, Widths: [w] })
      return { Font: { F: font(100) }, XObject: { X1: d.context.register(d.context.stream('/F 1 Tf (\\011) Tj', { Subtype: 'Form', Resources: { Font: { F: font(900) } } })) } } as never
    })
    expect(marksOn(doc, 0)).toEqual([['Span', 'a', 0.9], ['P', null]])
  })
  it('words that only look like steps of drawing aren’t taken for them, and steps with something missing do no harm', async () => {
    const F = { Subtype: 'TrueType', FirstChar: 9, Widths: [500] }
    const pic = (d: PDFDocument) => d.context.register(d.context.stream('/Span BMC EMC', { Subtype: 'Image' }))
    const marks = async (content: string) => marksOn(await page(content, {}, (d) => ({ Font: { F }, Properties: { M: { ActualText: 'name' }, S: { ActualText: PDFString.of('by name') } }, XObject: { X: pic(d) } }) as never), 0)
    const a = '/Span <</ActualText (a)>> BDC'
    expect(await marks(`/Tag (BMC) Tj /BMC gs /BDC gs (Do) Tj /F 1 (Tf) Tj ${a} EMC`)).toEqual([['Span', 'a']])
    expect(await marks(`BDC EMC ${a} EMC (x) BMC EMC (x) (y) BDC EMC 1 /M BMC EMC`)).toEqual([['', null], ['Span', 'a'], ['', null], ['', null], ['M', null]])
    expect(await marks(`/P /S BMC EMC /P <</ActualText (b)>> BMC EMC /P /S BDC EMC /P /M BDC EMC /P /None BDC EMC`)).toEqual([['S', null], ['', null], ['P', 'by name'], ['P', null], ['P', null]])
    // A picture is no drawing with marks of its own; nor is something that isn't there.
    expect(await marks(`Do (X) Do /X Do /None Do /X gs ${a} EMC`)).toEqual([['Span', 'a']])
    // The outermost that says something is the one that gets the last sign's width, and only while it is open.
    expect(await marks(`/F 1 Tf (\\011) Tj /P BMC ${a} ${a} (\\011) Tj EMC EMC EMC ${a} EMC (\\011) Tj`)).toEqual([['P', null], ['Span', 'a', 0.5], ['Span', 'a'], ['Span', 'a']])
    expect(await marks(`/F 1 Tf ${a} ${a} EMC (\\011) Tj EMC (\\011) Tj`)).toEqual([['Span', 'a', 0.5], ['Span', 'a']])
    expect(await marks(`EMC EMC /F 1 Tf ${a} (\\011) Tj T* Tj 5 Tj EMC`)).toEqual([['Span', 'a', 0.5]])
  })
  it('drawings within drawings are followed only so far', async () => {
    const deep = async (n: number) => {
      const doc = await page('/X Do', {}, (d) => {
        let ref = d.context.register(d.context.stream('/Span <</ActualText (a)>> BDC EMC', { Subtype: 'Form' }))
        for (let i = 1; i < n; i++) ref = d.context.register(d.context.stream('/X Do', { Subtype: 'Form', Resources: { XObject: { X: ref } } }))
        return { XObject: { X: ref } } as never
      })
      return marksOn(doc, 0)
    }
    expect(await deep(15)).toEqual([['Span', 'a']])
    expect(await deep(40)).toBeNull()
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
    expect(all('BI ID ab EI')).toEqual(['w:BI', 'w:ID'])
    expect(all('BI ID aEI EIb EI\nq')).toEqual(['w:BI', 'w:ID', 'w:q'])
    expect(all('<</ActualText /N (no)>> <</Lang (no)>> <</ActualText <0041> /X 1>> > )q')).toEqual(['{null}', '{null}', '{\u0000A}', 'o:>', 'o:)', 'w:q'])
    expect(all('% (a\rq % <<\nQ')).toEqual(['w:q', 'w:Q'])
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
  it('writing that runs up the page, too', () => {
    const up = (str: string, y: number, width: number) => ({ str, transform: [0, 10, -10, 0, 200, y], width, height: 10 })
    expect(say([open, up('ि', 50, 3), up('क', 53, 7), end], marks)).toEqual([open, up('कि', 50, 10), end])
    expect(say([open, up('क', 53, 7), up('ि', 50, 3), end], marks)).toEqual([open, up('कि', 50, 10), end])
    expect(spaced([up('a', 50, 5), up('b', 55, 5), up('c', 63, 5)]).map((i) => i.str)).toEqual(['a', 'b', ' c'])
  })
  it('stands on the line of its widest piece, however high the others are set, and takes in a last sign left out', () => {
    const high = { ...text('ि', 50, 3), transform: [10, 0, 0, 10, 50, 104] }
    expect(say([open, high, text('क', 53, 7), end], marks)![1]).toMatchObject({ transform: [10, 0, 0, 10, 50, 100], width: 10 })
    expect(say([open, text('ि', 50, 3), text('क', 53, 7), end], [['Span', 'कि', 0.4]])![1]).toMatchObject({ width: 14 })
  })
  it('soft hyphens and signs that show nothing are left out, and a stretch that says nothing goes', () => {
    expect(say([open, text('ab', 50, 10), end], [['Span', ' a\u00ad\u200bb ']])![1]).toEqual(text('ab', 50, 10))
    expect(say([open, text('•', 50, 10), end], [['Span', '']])).toEqual([open, end])
    expect(say([open, text(' ', 50, 10), end], marks)).toEqual([open, end])
  })
  it('the end of a line is kept, whichever piece carries it', () => {
    const line = { ...text('', 0, 0), hasEOL: true }
    expect(say([text('a', 50, 5), open, line, text('क', 53, 7), end], marks)).toEqual([text('a', 50, 5), open, line, text('कि', 53, 7), end])
  })
  it('a gap smaller than a space is part of the word before it', () => {
    const wide = (gap: number, more = {}) => (say([text('a', 50, 5, more), text('b', 55 + gap, 5), open, end], marks)![0] as { width: number }).width
    expect([0, 1, 1.9, 2, 5, -1].map((g) => +wide(g).toFixed(6))).toEqual([5, 6, 6.9, 5, 5, 5])
    expect(wide(1, { hasEOL: true })).toBe(5)
    // Not across lines, nor past something in between.
    expect(say([text('a', 50, 5), { ...text('b', 56, 5), transform: [10, 0, 0, 10, 56, 104] }, open, end], marks)![0]).toEqual(text('a', 50, 5))
  })
  it('nothing is changed when the marks aren’t the same ones', () => {
    expect(say([open, text('ि', 50, 3), end], [])).toBeNull()
    expect(say([open, text('ि', 50, 3), end], [['P', 'कि']])).toBeNull()
    expect(say([open, end, { ...open, tag: 'P' }, end], [['Span', 'a'], ['Span', 'b']])).toBeNull()
  })
  it('the outer of two counts, one with nothing in it is passed over, and one never closed is left as it was', () => {
    expect(say([open, open, text('ि', 50, 3), end, text('क', 53, 7), end], [['Span', 'कि'], ['Span', 'x']])!.filter((i) => 'str' in i)).toEqual([text('कि', 50, 10)])
    expect(say([open, end, text('क', 53, 7)], marks)).toEqual([open, end, text('क', 53, 7)])
    expect(say([open, text('क', 53, 7)], marks)).toEqual([open, text('क', 53, 7)])
  })
  it('spaces go where there is room for one', () => {
    expect(spaced([text('a', 50, 5), text('b', 55, 5), text('c', 63, 5), text(' d', 80, 5)]).map((i) => i.str)).toEqual(['a', 'b', ' c', ' d'])
    expect(spaced([text('a b', 50, 15), open, text('', 65, 0), text('c d', 70, 15), text('e ', 88, 5), text('f', 98, 5)]).map((i) => ('str' in i ? i.str : i))).toEqual(['a b', open, '', ' c d', ' e ', 'f'])
  })
  it('boxes on two lines, or far apart, stay two', () => {
    const b = (x: number, y: number) => ({ x, y, w: 0.05, h: 0.02 })
    expect(oneBox([b(0.1, 0.1), b(0.151, 0.1), b(0.3, 0.1), b(0.1, 0.13)], 1.4)).toMatchObject([{ x: 0.1 }, { x: 0.3 }, { y: 0.13 }])
    // The one box covers all of both, and those given are left as they are.
    const two = [{ x: 0.1, y: 0.1, w: 0.05, h: 0.02 }, { x: 0.15, y: 0.096, w: 0.05, h: 0.022 }, { x: 0.16, y: 0.099, w: 0.01, h: 0.025 }]
    const kept = structuredClone(two)
    const [one, ...more] = oneBox(two, 1.4)
    expect(more).toEqual([])
    expect([one.x, one.y, one.w, one.h].map((n) => +n.toFixed(4))).toEqual([0.1, 0.096, 0.1, 0.028])
    expect(two).toEqual(kept)
    // On a wide page the same gap is a larger part of a letter's height.
    const apart = [b(0.1, 0.1), b(0.162, 0.1)]
    expect([oneBox(apart, 1.4), oneBox(apart, 0.7)].map((o) => o.length)).toEqual([1, 2])
    expect(oneBox([b(0.1, 0.1), b(0.1, 0.1)], 1.4)).toHaveLength(2)
  })
  it('is only asked for where a script needs it', () => {
    expect(isJoined([{ str: 'Plain' }, { type: 'x' }])).toBe(false)
    expect(isJoined([{ str: 'हिंदी' }])).toBe(true)
  })
})
