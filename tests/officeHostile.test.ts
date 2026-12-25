// Excel and PowerPoint files built to keep the engine busy without end, to claim more than can be held, or to reach
// outside themselves.
import { describe, expect, it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { TOO_LONG } from '../src/lib/fileTrouble'
import { ZipTooLargeError } from '../src/lib/safeZip'
import { NOTHING_TO_PRINT } from '../src/lib/sheetPage'
import { book, deck, look, para, pptx, rels, rowsOf, shape, solid, xfrm, xlsx, zip } from './helpers/office'

installBrowserImageApis()
/** Done, or refused, within a few seconds. */
async function soon<T>(work: Promise<T>, most = 8000): Promise<T | Error> {
  const t = performance.now()
  const got = await work.catch((e: Error) => e)
  expect(performance.now() - t).toBeLessThan(most)
  if (got instanceof RangeError) expect(got.message).not.toMatch(/memory|array length|call stack/i)
  return got
}
const text = (v: string) => `<c r="A1" t="inlineStr"><is><t>${v}</t></is></c>`

describe('workbooks made to have no end', () => {
  it('cells at the far corner of the sheet, and merges and widths over all of it', async () => {
const corner = (more = '') => soon(book(xlsx([`<cols><col min="1" max="16384" width="1000"/></cols><sheetData><row r="1">${text('a')}</row><row r="1048576"><c r="XFD1048576"><v>1</v></c></row></sheetData>${more}`])), 4000)
    // Only the two pages with something on them (regression: this took 15 seconds, and the merge ran out of room).
    expect((await look(((await corner()) as Awaited<ReturnType<typeof book>>).bytes)).map((p) => p.text)).toEqual(['a', '1'])
    expect(((await corner('<mergeCells><mergeCell ref="A1:XFD1048576"/><mergeCell ref="A1:XFD1048576"/></mergeCells>')) as Error).message).toBe(TOO_LONG)
    await soon(book(xlsx([`<sheetData><row r="99999999">${text('a')}</row><row r="-5"><c r="ZZZZ99"><v>1</v></c></row><row r="NaN"><c r="A"/></row></sheetData>`])))
  })
  it('sizes that can’t be: nought, less than nothing, and numbers past counting', async () => {
    for (const v of ['0', '-1', '1e308', 'NaN', '999999999'])
      await soon(book(xlsx([`<sheetFormatPr defaultRowHeight="${v}" defaultColWidth="${v}"/><cols><col min="1" max="3" width="${v}"/></cols><sheetData><row r="1" ht="${v}">${text('a')}</row></sheetData><pageMargins left="${v}" right="${v}" top="${v}" bottom="${v}" header="${v}" footer="${v}"/><pageSetup scale="${v}" fitToWidth="${v}" fitToHeight="${v}" paperSize="${v}" firstPageNumber="${v}"/>`])))
  })
  it('a workbook of more pages than can be open is given up on', async () => {
    const breaks = Array.from({ length: 10_050 }, (_, i) => `<brk id="${i + 1}" man="1"/>`).join('')
    const got = await soon(book(xlsx([`<sheetData>${rowsOf(Array.from({ length: 10_060 }, (_, i) => [i]))}</sheetData><rowBreaks>${breaks}</rowBreaks>`])), 25_000)
    expect((got as Error).message).toBe(TOO_LONG)
  }, 40_000)
  it('a text of a million letters in every cell is only set as far as it could be seen', async () => {
    const strings = `<sst><si><t>${'f'.repeat(1_000_000)}</t></si></sst>`
    const rows = Array.from({ length: 300 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c><c r="B${i + 1}" t="s"><v>0</v></c></row>`).join('')
    await soon(book(xlsx([rows], { strings })), 15_000)
  }, 30_000)
  it('thousands of rules and merges over the same cells', async () => {
    const rule = '<conditionalFormatting sqref="A1:Z500"><cfRule type="top10" rank="3" dxfId="0" priority="1"/></conditionalFormatting>'.repeat(300)
    const merge = Array.from({ length: 20_000 }, (_, i) => `<mergeCell ref="A${i + 1}:B${i + 1}"/>`).join('')
    await soon(book(xlsx([`<sheetData>${rowsOf(Array.from({ length: 500 }, (_, i) => [i, i]))}</sheetData><mergeCells>${merge}</mergeCells>${rule}`])), 15_000)
  }, 30_000)
  it('number formats that make no sense', async () => {
    for (const code of ['[', '"', '#'.repeat(5000), '0.' + '0'.repeat(400), '[>1e999]0;[<', 'yyyy'.repeat(500), '?/'.repeat(300), '[$', '_', '*', '@@@', '# ?/0', '\\'])
      await soon(book(xlsx([`<row r="1"><c r="A1" s="1"><v>1234.5678</v></c></row>`], { styles: `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${code.replace(/"/g, '&quot;').replace(/</g, '&lt;')}"/></numFmts><cellXfs><xf/><xf numFmtId="200"/></cellXfs></styleSheet>` })))
  })
  it('one that unpacks to far more than it should is refused before it is unpacked', async () => {
    // What it says of itself is enough: a small file whose list of contents promises 100 MB of text.
    const bytes = zip({ 'xl/workbook.xml': Uint8Array.from({ length: 200_000 }, (_, i) => Math.abs(Math.sin(i * 12.9898) * 43_758.5453) & 255) })
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let i = 0; i + 28 < bytes.length; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 100_000_000, true)
    await expect(book(bytes)).rejects.toThrow(ZipTooLargeError)
  })
  it('drawings and charts that name themselves, nothing, or everything', async () => {
    const chart = '<chartSpace><chart><plotArea><barChart><ser><idx val="99999999"/><val><numRef><f>Sheet1!$A$1:$XFD$1048576</f></numRef></val></ser><axId val="1"/><axId val="1"/></barChart><valAx><axId val="1"/><scaling><max val="1e308"/><min val="-1e308"/></scaling><majorUnit val="1e-300"/></valAx></plotArea></chart></chartSpace>'
    const anchor = '<twoCellAnchor><from><col>99999</col><row>99999999</row></from><to><col>-1</col><row>-1</row></to><graphicFrame><graphic><graphicData><chart r:id="c"/></graphicData></graphic></graphicFrame></twoCellAnchor><absoluteAnchor><pos x="1e300" y="-5"/><ext cx="99999999999999" cy="99999999999999"/><graphicFrame><graphic><graphicData><chart r:id="c"/></graphicData></graphic></graphicFrame></absoluteAnchor>'
    await soon(book(xlsx([{ xml: `<sheetData>${rowsOf([[1]])}</sheetData><drawing r:id="d"/>`, rels: rels(['d', 'drawing', '../drawings/d.xml']) }], { parts: { 'xl/drawings/d.xml': `<wsDr>${anchor}</wsDr>`, 'xl/drawings/_rels/d.xml.rels': rels(['c', 'chart', '../charts/c.xml']), 'xl/charts/c.xml': chart } })), 15_000)
  }, 30_000)
  it('script in names, text and links comes out as words, or not at all', async () => {
    const attack = '&lt;img src=x onerror=alert(1)&gt;'
    const [page] = await look((await book(xlsx([{ name: attack, xml: `<sheetData>${rowsOf([[attack]])}</sheetData><hyperlinks><hyperlink ref="A1" r:id="h"/></hyperlinks><headerFooter><oddHeader>&amp;A</oddHeader></headerFooter>`, rels: rels(['h', 'hyperlink', 'data:text/html,x', true]) }]))).bytes)
    expect(page.text).toContain('<img src=x onerror=alert(1)>')
    expect(page.links).toEqual([])
  })
})

describe('presentations made to have no end', () => {
  it('groups in groups, deeper than can be followed', async () => {
    const deep = (n: number) => '<grpSp><grpSpPr/>'.repeat(n) + shape(xfrm(0, 0, 10, 10), solid('000000')) + '</grpSp>'.repeat(n)
    await soon(deck(pptx([deep(150)])))
    expect(await soon(deck(pptx([deep(5000)])))).toBeInstanceOf(Error)
  })
  it('sizes, turns and scales that can’t be', async () => {
    for (const v of ['0', '-99999999', '1e308', 'NaN', '9223372036854775807'])
      await soon(deck(pptx([`<sp><spPr><xfrm rot="${v}"><off x="${v}" y="${v}"/><ext cx="${v}" cy="${v}"/></xfrm><prstGeom prst="gear9"><avLst><gd name="adj1" fmla="val ${v}"/></avLst></prstGeom>${solid('FF0000')}<ln w="${v}"/></spPr><txBody><bodyPr lIns="${v}" numCol="${v}"><normAutofit fontScale="${v}"/></bodyPr>${para('x', `<pPr marL="${v}" indent="${v}" lvl="${v}"><lnSpc><spcPct val="${v}"/></lnSpc></pPr>`, `<rPr sz="${v}" spc="${v}"/>`)}</txBody></sp><grpSp><grpSpPr><xfrm><off x="0" y="0"/><ext cx="${v}" cy="${v}"/><chOff x="0" y="0"/><chExt cx="${v}" cy="0"/></xfrm></grpSpPr></grpSp>`], { deck: '' })))
  })
  it('a slide of 20,000 shapes, and a paragraph of 50,000 words', async () => {
    await soon(deck(pptx([shape(xfrm(0, 0, 10, 10), solid('000000')).repeat(20_000)])), 15_000)
    await soon(deck(pptx([shape(xfrm(0, 0, 500, 10), '', para('word '.repeat(50_000)))])), 15_000)
  }, 40_000)
  it('a table of a hundred thousand columns', async () => {
    await soon(deck(pptx([`<graphicFrame>${xfrm(0, 0, 100, 100)}<graphic><graphicData><tbl><tblGrid>${'<gridCol w="1"/>'.repeat(100_000)}</tblGrid><tr h="1"><tc gridSpan="999999999" rowSpan="999999999"><txBody>${para('x')}</txBody></tc></tr></tbl></graphicData></graphic></graphicFrame>`])), 15_000)
  }, 30_000)
  it('outlines with formulas that go round in circles, divide by nought, or draw a million points', async () => {
    const own = (gd: string, path: string) => `<sp><spPr>${xfrm(0, 0, 100, 100)}<custGeom><gdLst>${gd}</gdLst><pathLst><path w="100" h="100">${path}</path></pathLst></custGeom>${solid('000000')}</spPr></sp>`
    await soon(deck(pptx([own('<gd name="a" fmla="+- b 0 1"/><gd name="b" fmla="*/ a 1 0"/><gd name="c" fmla="sqrt -5"/><gd name="d" fmla="val"/>', '<moveTo><pt x="a" y="b"/></moveTo><lnTo><pt x="c" y="d"/></lnTo><arcTo wR="1e300" hR="0" stAng="b" swAng="99999999999"/><close/>')])))
    await soon(deck(pptx([own('', '<moveTo><pt x="0" y="0"/></moveTo>' + '<lnTo><pt x="5" y="5"/></lnTo>'.repeat(200_000))])), 15_000)
  }, 30_000)
  it('layouts and masters that point to themselves, to each other, or to nothing', async () => {
    await soon(deck(pptx([para('x')], { parts: { 'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels(['m', 'slideMaster', 'slideLayout1.xml']), 'ppt/slideMasters/slideMaster1.xml': '<sldMaster/>' } })))
    expect(await soon(deck(zip({ '_rels/.rels': rels(['r', 'officeDocument', 'ppt/presentation.xml']), 'ppt/presentation.xml': '<presentation><sldIdLst><sldId r:id="a"/></sldIdLst></presentation>' })))).toMatchObject({ message: NOTHING_TO_PRINT })
  })
  it('a picture that claims 60,000 × 60,000 dots is left out, and counted', async () => {
    const png = new Uint8Array(64)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60, 8, 2])
    const { notes } = await deck(pptx([`<pic><blipFill><blip r:embed="i"/></blipFill><spPr>${xfrm(0, 0, 10, 10)}</spPr></pic>`], { slideRels: [['i', 'image', '../media/a.png']], parts: { 'ppt/media/a.png': png } }))
    expect(notes.pictures).toBe(1)
  })
})
