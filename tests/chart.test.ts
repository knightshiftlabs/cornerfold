// Charts, drawn from the numbers saved with them: the right heights, places and words, on slides and on sheets.
import { describe, expect, it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { roundScale } from '../src/lib/chart'
import { cellsOf } from '../src/lib/sheetDrawings'
import { readBook } from '../src/lib/sheetRead'
import { PLAIN_REGION } from '../src/lib/numberFormat'
import { Package } from '../src/lib/package'
import { book, deck, look, near, pptx, rels, rowsOf, shape, solid, xfrm, xlsx } from './helpers/office'

installBrowserImageApis()
const list = (kind: 'num' | 'str', v: (string | number | null)[], format = 'General') => `<${kind}Ref><f>Sheet1!$A$1</f><${kind}Cache>${kind === 'num' ? `<formatCode>${format}</formatCode>` : ''}<ptCount val="${v.length}"/>${v.map((x, i) => (x === null ? '' : `<pt idx="${i}"><v>${x}</v></pt>`)).join('')}</${kind}Cache></${kind}Ref>`
const ser = (i: number, name: string, values: (number | null)[], more: { colour?: string; cats?: string[]; extra?: string } = {}) =>
  `<ser><idx val="${i}"/><order val="${i}"/><tx>${list('str', [name])}</tx>${more.colour ? `<spPr>${solid(more.colour)}<ln w="28575">${solid(more.colour)}</ln></spPr>` : ''}${more.extra ?? ''}<cat>${list('str', more.cats ?? values.map((_, k) => `C${k + 1}`))}</cat><val>${list('num', values)}</val></ser>`
const AXES = '<catAx><axId val="1"/><axPos val="b"/></catAx><valAx><axId val="2"/><axPos val="l"/><majorGridlines/></valAx>'
const space = (plot: string, more = '') => `<c:chartSpace xmlns:c="c"><c:chart><autoTitleDeleted val="1"/><plotArea>${plot}</plotArea>${more}</c:chart></c:chartSpace>`
const bars = (inside: string, dir = 'col', grouping = 'clustered', axes = AXES, more = '') => space(`<barChart><barDir val="${dir}"/><grouping val="${grouping}"/>${inside}<gapWidth val="100"/><axId val="1"/><axId val="2"/></barChart>${axes}`, more)
/** A slide with nothing on it but the chart, 60 points in from the left and top, 600 by 400. */
const onSlide = async (xml: string) => {
  const { bytes, notes } = await deck(pptx([`<graphicFrame>${xfrm(60, 60, 600, 400)}<graphic><graphicData><chart r:id="c"/></graphicData></graphic></graphicFrame>${shape(xfrm(0, 530, 5, 5), solid('000000'))}`], { slideRels: [['c', 'chart', '../charts/chart1.xml']], parts: { 'ppt/charts/chart1.xml': xml } }))
  return { page: (await look(bytes))[0], notes }
}
/** How far up a column of colour reaches at `x`: the first and last rows of that colour. */
async function run(page: Awaited<ReturnType<typeof onSlide>>['page'], x: number, colour: string): Promise<[number, number]> {
  const ys = []
  for (let y = 0; y < 540; y++) if (near(await page.colour(x, y), colour, 30)) ys.push(y)
  return [Math.min(...ys), Math.max(...ys)]
}

describe('the numbers on an axis', () => {
  it('are round, start at nought unless every value is far from it, and leave a little room', () => {
    expect(roundScale(0, 95, 6)).toEqual({ min: 0, max: 100, step: 20 })
    expect(roundScale(12, 95, 6).min).toBe(0)
    expect(roundScale(980, 1000, 6).min).toBeGreaterThan(900)
    expect(roundScale(-30, 45, 6)).toEqual({ min: -40, max: 60, step: 20 })
    expect(roundScale(0, 1, 5, { max: 1 })).toEqual({ min: 0, max: 1, step: 0.2 })
    expect(roundScale(0, 7, 5, { min: 2, max: 12, step: 5 })).toEqual({ min: 2, max: 12, step: 5 })
  })
  it('come out for anything a file may hold', () => {
    for (const [lo, hi] of [[0, 0], [5, 5], [-5, -5], [Infinity, -Infinity], [0, 1e300], [1e-300, 2e-300], [-1e300, 1e300], [3, 1]]) {
      const s = roundScale(Number.isFinite(lo) ? lo : 0, Number.isFinite(hi) ? hi : 0, 6)
      expect(s.step, `${lo}..${hi}`).toBeGreaterThan(0)
      expect(s.max, `${lo}..${hi}`).toBeGreaterThan(s.min)
      expect((s.max - s.min) / s.step).toBeLessThan(40)
    }
  })
})

describe('charts', () => {
  it('draws columns as tall as their numbers, with names below and numbers beside', async () => {
    const { page, notes } = await onSlide(bars(ser(0, 'Sales', [50, 100, 25], { colour: 'CC0000', cats: ['Delhi', 'Mumbai', 'Pune'] })))
    expect(notes.pictures).toBe(0)
    for (const w of ['Delhi', 'Mumbai', 'Pune']) expect(page.text).toContain(w)
    const [d, m, p] = await Promise.all(['Delhi', 'Mumbai', 'Pune'].map(async (n) => { const w = page.find(n)!; const [a, b] = await run(page, w.x + w.width / 2, 'cc0000'); return b - a + 1 })) // prettier-ignore
    expect(d / m).toBeCloseTo(0.5, 1)
    expect(p / m).toBeCloseTo(0.25, 1)
    expect(page.find('100')!.y).toBeLessThan(page.find('20')!.y)
  })
  it('puts columns side by side, or on top of one another, or as shares of the whole', async () => {
    const two = ser(0, 'A', [30], { colour: 'CC0000' }) + ser(1, 'B', [10], { colour: '0000CC' })
    const stacked = (await onSlide(bars(two, 'col', 'stacked'))).page
    const x = stacked.find('C1')!.x + 5
    const [[a1, a2], [b1, b2]] = [await run(stacked, x, 'cc0000'), await run(stacked, x, '0000cc')]
    expect(b2).toBeLessThanOrEqual(a1 + 1) // B stands on A
    expect((a2 - a1) / (b2 - b1)).toBeCloseTo(3, 0)
    const shares = (await onSlide(bars(two, 'col', 'percentStacked'))).page
    expect(shares.text).toContain('100%')
    const [s1, s2] = await run(shares, x, 'cc0000')
    const [t1, t2] = await run(shares, x, '0000cc')
    expect((s2 - s1) / (s2 - s1 + t2 - t1)).toBeCloseTo(0.75, 1)
  })
  it('draws bars lying down, the first at the bottom, as Excel does', async () => {
    const { page } = await onSlide(bars(ser(0, 'A', [10, 20], { cats: ['first', 'second'] }), 'bar'))
    expect(page.find('first')!.y).toBeGreaterThan(page.find('second')!.y)
    expect(page.find('first')!.x).toBeLessThan(200)
  })
  it('hangs negative columns from nought', async () => {
    const { page } = await onSlide(bars(ser(0, 'A', [10, -10], { colour: 'CC0000' })))
    const [up] = await run(page, page.find('C1')!.x + 5, 'cc0000')
    const [down] = await run(page, page.find('C2')!.x + 5, 'cc0000')
    expect(down).toBeGreaterThan(up + 50)
    expect(page.text).toMatch(/[-−]10/)
  })
  it('draws a pie with a slice for each number, its share written on it, and a legend', async () => {
    const labels = '<dLbls><showVal val="0"/><showPercent val="1"/></dLbls>'
    const { page } = await onSlide(space(`<pieChart><varyColors val="1"/>${ser(0, 'Share', [50, 25, 25], { cats: ['one', 'two', 'three'], extra: labels })}</pieChart>`, '<legend><legendPos val="r"/></legend>'))
    expect(page.words.filter((w) => w.text === '25%')).toHaveLength(2)
    expect(page.find('50%')!.x).toBeGreaterThan(page.words.find((w) => w.text === '25%')!.x - 400)
    expect(page.find('three')!.x).toBeGreaterThan(500)
  })
  it('draws lines, broken where a number is missing, and points by where they lie', async () => {
    const line = space(`<lineChart><grouping val="standard"/>${ser(0, 'L', [10, 10, null, 10, 10], { colour: '00AA00' })}<axId val="1"/><axId val="2"/></lineChart>${AXES}`)
    const { page } = await onSlide(line)
    const at = async (x: number) => { let hit = false; for (let y = 60; y < 400; y++) hit ||= near(await page.colour(x, y), '00aa00', 60); return hit } // prettier-ignore
    const [c1, c2, c3, c4] = ['C1', 'C2', 'C3', 'C4'].map((c) => page.find(c)!.x + 6)
    expect(await at((c1 + c2) / 2)).toBe(true)
    expect(await at(c3)).toBe(false)
    expect(await at(c4 + 10)).toBe(true)
    const scatter = await onSlide(space(`<scatterChart><scatterStyle val="lineMarker"/><ser><idx val="0"/><xVal>${list('num', [0, 100])}</xVal><yVal>${list('num', [0, 8])}</yVal></ser><axId val="1"/><axId val="2"/></scatterChart><valAx><axId val="1"/><axPos val="b"/></valAx><valAx><axId val="2"/><axPos val="l"/></valAx>`))
    expect(scatter.page.text).toContain('100')
    expect(scatter.notes.pictures).toBe(0)
  })
  it('writes titles: the chart’s, the axes’, and the series’ own when it is alone', async () => {
    const title = (t: string) => `<title><tx><rich><p><r><t>${t}</t></r></p></rich></tx></title>`
    const axes = `<catAx><axId val="1"/><axPos val="b"/>${title('City')}</catAx><valAx><axId val="2"/><axPos val="l"/>${title('Crores')}</valAx>`
    const { page } = await onSlide(bars(ser(0, 'Sales', [1]), 'col', 'clustered', axes, '').replace('<autoTitleDeleted val="1"/>', title('Growth')))
    for (const t of ['Growth', 'City', 'Crores']) expect(page.text).toContain(t)
    expect(page.find('Growth')!.y).toBeLessThan(100)
    const auto = await onSlide(bars(ser(0, 'Sales', [1])).replace('<autoTitleDeleted val="1"/>', '<title/>'))
    expect(auto.page.text).toContain('Sales')
  })
  it('says so when it is a kind that can’t be drawn, or its numbers aren’t in the file', async () => {
    expect((await onSlide(space(`<surfaceChart>${ser(0, 'A', [1])}</surfaceChart>`))).notes.pictures).toBe(1)
    expect((await onSlide(bars('<ser><idx val="0"/><val><numRef><f>Sheet1!$A$1:$A$3</f></numRef></val></ser>'))).notes.pictures).toBe(1)
    expect((await onSlide(space(`<barChart/>${AXES}`))).notes.pictures).toBe(0) // an empty one has nothing to miss
  })
})

describe('on a sheet', () => {
  const drawing = (inside: string) => `<wsDr><twoCellAnchor><from><col>2</col><colOff>0</colOff><row>1</row><rowOff>0</rowOff></from><to><col>9</col><colOff>0</colOff><row>18</row><rowOff>0</rowOff></to>${inside}</twoCellAnchor></wsDr>`
  const frame = '<graphicFrame><xfrm><off x="0" y="0"/><ext cx="0" cy="0"/></xfrm><graphic><graphicData><chart r:id="c"/></graphicData></graphic></graphicFrame>'
  const file = (rows: string, d: string, chart = '', hidden = false) =>
    xlsx([{ xml: `<sheetData>${rows}</sheetData><drawing r:id="d"/>`, rels: rels(['d', 'drawing', '../drawings/drawing1.xml']) }, ...(hidden ? [{ name: 'My Data', state: 'hidden', xml: rowsOf([[4], [8]]) }] : [])], { parts: { 'xl/drawings/drawing1.xml': d, 'xl/drawings/_rels/drawing1.xml.rels': rels(['c', 'chart', '../charts/chart1.xml']), 'xl/charts/chart1.xml': chart } })

  it('is drawn where its cells are, from the cells when the chart holds no numbers itself', async () => {
    const { bytes, notes } = await book(file(rowsOf([['a', 5], ['b', 10]]), drawing(frame), bars('<ser><idx val="0"/><cat><strRef><f>Sheet1!$A$1:$A$2</f></strRef></cat><val><numRef><f>Sheet1!$B$1:$B$2</f></numRef></val></ser>')))
    const [page] = await look(bytes)
    expect(notes.pictures).toBe(0)
    expect(page.words.filter((w) => w.text === 'a')).toHaveLength(2)
    expect(page.words.find((w) => w.text === '10' && w.x > 150)).toBeDefined()
  })
  it('reads the numbers of a hidden sheet, which are otherwise left out', async () => {
    const { bytes, notes } = await book(file(rowsOf([['only this']]), drawing(frame), bars(`<ser><idx val="0"/><val><numRef><f>'My Data'!$A$1:$A$2</f></numRef></val></ser>`), true))
    expect(notes).toMatchObject({ pictures: 0, hidden: 1 })
    expect((await look(bytes))[0].text).toMatch(/only this .*8/)
  })
  it('goes whole on to the next page when it would be cut in two', async () => {
    const low = drawing(frame).replace('<row>1</row>', '<row>45</row>').replace('<row>18</row>', '<row>62</row>')
    const pages = await look((await book(file(rowsOf(Array.from({ length: 70 }, (_, i) => [`r${i + 1}`])), low, bars(ser(0, 'A', [1, 2], { cats: ['here', 'too'] }))))).bytes)
    expect(pages).toHaveLength(2)
    expect(pages[0].text).not.toContain('here')
    expect(pages[1].text).toContain('here')
    expect(pages[1].text).toContain('r46')
    expect(pages[0].text).toContain('r45')
  })
  it('draws text boxes, too', async () => {
    const box = `<sp><nvSpPr><cNvPr id="2" name=""/></nvSpPr><spPr>${xfrm(0, 0, 1, 1)}<prstGeom prst="rect"/>${solid('FFF2CC')}</spPr><txBody><bodyPr/><p><r><t>A note</t></r></p></txBody></sp>`
    const [page] = await look((await book(file(rowsOf([['x']]), drawing(box)))).bytes)
    const note = page.find('A note')!
    expect(near(await page.colour(note.x + 100, note.y + 20), 'fff2cc')).toBe(true)
  })
  it('finds the cells a chart names, in one place or several', () => {
    const b = readBook(new Package(xlsx([{ name: 'It&apos;s', xml: rowsOf([[1, 2], [3, 'x']]) }, rowsOf([[9]])])), PLAIN_REGION)
    expect(cellsOf(b, "'It''s'!$A$1:$B$2")).toEqual([1, 2, 3, 'x'])
    expect(cellsOf(b, "('It''s'!$A$1,Sheet2!$A$1:$A$1)")).toEqual([1, 9])
    expect(cellsOf(b, 'Nowhere!$A$1:$A$9')).toEqual([])
    expect(cellsOf(b, '#REF!')).toEqual([])
  })
})
