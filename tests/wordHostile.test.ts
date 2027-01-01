// Word files built to keep the engine busy without end, to claim more than can be held, or to reach outside themselves.
import { describe, expect, it } from 'vitest'
import { TOO_LONG } from '../src/lib/fileTrouble'
import { converted, docx, look, plainStyles, run, sect, wp, wtbl, wtc, wtr, type WordParts } from './helpers/office'
import { pdfText } from './helpers/word'
import { installBrowserImageApis } from './helpers/canvas'

installBrowserImageApis()
const word = (body: string, more?: WordParts) => converted('word', docx(body, more))
const text = async (body: string, more?: WordParts) => (await pdfText((await word(body, more)).bytes)).join('').replace(/\s+/g, '')
const soon = async <T>(what: Promise<T>, ms = 20_000) => {
  const t = performance.now()
  const out = await what
  expect(performance.now() - t).toBeLessThan(ms)
  return out
}

describe('Word files made to have no end', () => {
  it('a word of 300,000 letters is broken over lines and pages, none lost, in seconds', async () => {
    const letters = Array.from({ length: 300_000 }, (_, i) => 'abcdefghij'[i % 10]).join('')
    expect(await soon(text(wp(`Start ${letters} end.`)))).toBe(`Start${letters}end.`)
  }, 60_000)
  it('the same in a script the device draws', async () => {
    expect(await soon(text(wp('漢字'.repeat(3000))))).toHaveLength(6000)
  }, 60_000)
  it('gives up at the page limit: page breaks, and lines', async () => {
    await expect(word(wp('<w:r><w:br w:type="page"/></w:r>').repeat(11_000))).rejects.toThrow(TOO_LONG)
    await expect(word(wp().repeat(400_000))).rejects.toThrow(TOO_LONG)
  }, 60_000)
  it('a note that calls itself, two that call each other, and one longer than a page', async () => {
    const note = (id: number, inside: string) => `<w:footnote w:id="${id}">${wp(inside)}</w:footnote>`
    const ref = (id: number) => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`
    const more = (notes: string): WordParts => ({ links: [['f', 'footnotes', 'footnotes.xml']], parts: { 'word/footnotes.xml': notes } })
    expect(await text(wp(run('x') + ref(1)), more(note(1, run('self') + ref(1))))).toContain('self')
    expect(await text(wp(run('x') + ref(1)), more(note(1, run('one') + ref(2)) + note(2, run('two') + ref(1))))).toContain('one')
    const long = Array.from({ length: 900 }, (_, i) => `w${i}.`).join(' ')
    const all = await text(wp(run('x') + ref(1)) + wp('after'), more(note(1, run(long))))
    for (const w of ['w0.', 'w450.', 'w899.', 'after']) expect(all.split(w)).toHaveLength(2)
  }, 30_000)
  it('tables, boxes and styles one in another', async () => {
    const nest = (n: number) => `<w:tbl><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc><w:p/>`.repeat(n) + wp('in') + '<w:p/></w:tc></w:tr></w:tbl>'.repeat(n)
    expect(await soon(text(nest(60)))).toBe('in')
    await expect(soon(word(nest(20_000)))).rejects.toThrow(/nested deeper/)
    const styles = plainStyles(undefined, '', '<w:style w:type="paragraph" w:styleId="A"><w:basedOn w:val="B"/></w:style><w:style w:type="paragraph" w:styleId="B"><w:basedOn w:val="A"/></w:style>')
    expect(await text(wp('x', '<w:pStyle w:val="A"/>') + wp('y', '<w:pStyle w:val="B"/>'), { styles })).toBe('xy')
  }, 60_000)
  it('everything kept with the next, and nothing that fits', async () => {
    expect(await soon(text(Array.from({ length: 300 }, (_, i) => wp(`k${i}.`, '<w:keepNext/><w:keepLines/>')).join('')))).toMatch(/^k0\..*k299\.$/)
    const tall = wtbl([wtr([wtc(Array.from({ length: 200 }, (_, i) => wp(`r${i}.`)).join(''), 100)], '<w:cantSplit/><w:tblHeader/>'), wtr([wtc('z', 100)])], [100])
    expect(await soon(text(tall))).toMatch(/^r0\..*r199\.z$/)
  }, 30_000)
})

describe('Word files that ask for more than there is', () => {
  it('a page of one point, margins wider than the page, and hundreds of columns', async () => {
    expect(await text(wp('hello there') + sect('', '<w:pgSz w:w="1" w:h="1"/>'))).toBe('hellothere')
    expect(await text(wp('hello there') + sect('', undefined, 'w:top="90000" w:right="90000" w:bottom="90000" w:left="90000"'))).toBe('hellothere')
    expect(await text(wp('hello there') + sect('<w:cols w:num="5000" w:space="9000"/>'))).toBe('hellothere')
  })
  it('letters of no size and of millions of points, indents of miles, lines of no height', async () => {
    const all = await text(wp(run('zero', '<w:sz w:val="0"/>') + run('huge', '<w:sz w:val="999999999"/>') + run('minus', '<w:sz w:val="-40"/>')) + wp('far', '<w:ind w:left="99999999" w:right="99999999"/><w:spacing w:before="999999999" w:line="1" w:lineRule="exact"/>') + wp('end'))
    for (const w of ['zero', 'minus', 'far', 'end']) expect(all).toContain(w)
  }, 30_000)
  it('a cell over two billion columns, and thousands of columns', async () => {
    expect(await text(wtbl([wtr([wtc('x', 50, '<w:gridSpan w:val="2000000000"/>')])], [50]))).toBe('x')
    const many = await soon(word(wp('before') + wtbl([wtr(Array.from({ length: 3000 }, () => wtc('x')))], Array.from({ length: 3000 }, () => 1)) + wp('after')))
    expect((await pdfText(many.bytes)).join(' ')).toMatch(/before[^]*after/)
  }, 30_000)
  it('a picture of 60,000 by 60,000 is never decoded: left out, and said', async () => {
    const png = new Uint8Array(64)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60, 8, 2])
    const body = wp('<w:r><w:drawing><wp:inline><wp:extent cx="900000" cy="900000"/><a:graphic><a:graphicData uri="x"><pic:pic><pic:blipFill><a:blip r:embed="i"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>' + run('x'))
    const { notes, bytes } = await word(body, { links: [['i', 'image', 'media/a.png']], parts: { 'word/media/a.png': png } })
    expect(notes.pictures).toBe(1)
    expect((await look(bytes))[0].text).toBe('x')
  })
  it('a picture larger than any page is still one page’s worth', async () => {
    const shape = `<a:graphic><a:graphicData uri="x"><wps:wsp><wps:spPr><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></wps:spPr></wps:wsp></a:graphicData></a:graphic>`
    const { bytes } = await soon(word(wp(`<w:r><w:drawing><wp:inline><wp:extent cx="99999999999" cy="99999999999"/>${shape}</wp:inline></w:drawing></w:r>`) + wp('after')))
    expect((await look(bytes)).map((p) => p.text).join('')).toBe('after')
  }, 30_000)
})

describe('Word files that reach outside themselves', () => {
  it('words declared elsewhere are never read, nor multiplied', async () => {
    const { zipSync, unzipSync, strToU8, strFromU8 } = await import('fflate')
    const plant = async (doctype: string, said: string) => {
      const parts = unzipSync(docx(wp('[HERE]')))
      parts['word/document.xml'] = strToU8(strFromU8(parts['word/document.xml']).replace('?>', `?>${doctype}`).replace('HERE', said))
      const out = await converted('word', zipSync(parts)).catch((e: Error) => e)
      return out instanceof Error ? out.message : (await pdfText(out.bytes)).join('')
    }
    expect(await plant('<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]>', '&x;')).not.toMatch(/root:/)
    const laughs = Array.from({ length: 9 }, (_, i) => `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`).join('')
    expect((await plant(`<!DOCTYPE x [<!ENTITY l0 "lol">${laughs}]>`, '&l9;')).length).toBeLessThan(1000)
  })
  it('a field that would fetch or run something is only its last words', async () => {
    const field = (code: string) => `<w:fldSimple w:instr="${code}"><w:r><w:t>as saved</w:t></w:r></w:fldSimple>`
    expect(await text(wp(field(' INCLUDETEXT &quot;https://example.com/a&quot; ') + field(' DDEAUTO cmd &quot;/c calc&quot; ') + field(' INCLUDEPICTURE &quot;https://example.com/b.png&quot; ')))).toBe('assaved'.repeat(3))
  })
})
