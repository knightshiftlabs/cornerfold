// PowerPoint to PDF: a page for each slide, with its shapes, words, tables and pictures where they were.
import { describe, expect, it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { NOTHING_TO_PRINT } from '../src/lib/sheetPage'
import { SHAPES } from '../src/lib/shapeData'
import { presetShape } from '../src/lib/geometry'
import { deck, look, near, para, pngOf, pptx, rels, shape, solid, xfrm } from './helpers/office'

installBrowserImageApis()
const THEME = `<theme><themeElements><clrScheme><dk1><srgbClr val="111111"/></dk1><lt1><srgbClr val="FFFFFF"/></lt1><dk2><srgbClr val="222266"/></dk2><lt2><srgbClr val="EEEEEE"/></lt2><accent1><srgbClr val="CC0000"/></accent1><accent2><srgbClr val="00CC00"/></accent2></clrScheme><fontScheme><majorFont><latin typeface="Georgia"/></majorFont><minorFont><latin typeface="Arial"/></minorFont></fontScheme><fmtScheme><fillStyleLst>${'<solidFill><schemeClr val="phClr"/></solidFill>'.repeat(3)}</fillStyleLst><lnStyleLst>${'<ln w="25400"><solidFill><schemeClr val="phClr"/></solidFill></ln>'.repeat(3)}</lnStyleLst><bgFillStyleLst/></fmtScheme></themeElements></theme>`
const holder = (type: string, box = '', text = '', idx = '') => `<sp><nvSpPr><cNvPr id="3" name=""/><cNvSpPr/><nvPr><ph type="${type}"${idx}/></nvPr></nvSpPr><spPr>${box}</spPr><txBody><bodyPr/>${text}</txBody></sp>`

describe('PowerPoint to PDF', () => {
  it('makes a page of the slide’s size for each slide, and leaves hidden ones out', async () => {
    const { bytes, notes } = await deck(pptx([shape(xfrm(100, 100, 200, 50), '', para('one')), `<sld show="0"><cSld><spTree>${shape(xfrm(0, 0, 9, 9), '', para('no'))}</spTree></cSld></sld>`, shape(xfrm(100, 100, 200, 50), '', para('three'))]))
    const pages = await look(bytes)
    expect(pages.map((p) => [p.width, p.height, p.text])).toEqual([[720, 540, 'one'], [720, 540, 'three']])
    expect(notes.hidden).toBe(1)
  })

  it('draws shapes where they are, filled and outlined', async () => {
    const [p] = await look((await deck(pptx([shape(xfrm(100, 100, 200, 100), solid('3366CC') + `<ln w="50800">${solid('FF0000')}</ln>`) + shape(xfrm(400, 100, 100, 100), solid('00AA00'), '', '<prstGeom prst="ellipse"/>')]))).bytes)
    expect(near(await p.colour(200, 150), '3366cc')).toBe(true)
    expect(near(await p.colour(200, 100), 'ff0000')).toBe(true)
    expect(near(await p.colour(450, 150), '00aa00')).toBe(true)
    expect(near(await p.colour(405, 105), 'ffffff')).toBe(true) // the corner of a circle's box is outside it
  })

  it('takes a placeholder’s place, size and letters from the layout and the master', async () => {
    const master = `<sldMaster><cSld><spTree>${holder('title', xfrm(50, 40, 600, 60))}</spTree></cSld><clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/><txStyles><titleStyle><lvl1pPr algn="ctr"><defRPr sz="4000"><solidFill><schemeClr val="accent1"/></solidFill></defRPr></lvl1pPr></titleStyle><bodyStyle><lvl1pPr marL="342900" indent="-342900"><buChar char="•"/><defRPr sz="2800"/></lvl1pPr><lvl2pPr marL="742950" indent="-285750"><buChar char="–"/><defRPr sz="2000"/></lvl2pPr></bodyStyle></txStyles></sldMaster>`
    const layout = holder('title') + holder('body', xfrm(50, 150, 600, 300), para('Click to add text'), ' idx="1"')
    const slide = holder('title', '', para('The title')) + holder('body', '', para('First') + para('Second level', '<pPr lvl="1"/>'), ' idx="1"')
    const [p] = await look((await deck(pptx([slide], { master, layout, theme: THEME }))).bytes)
    expect(p.text).not.toContain('Click') // what a layout says in an empty placeholder is only for the person editing
    const title = p.find('The title')!
    expect(title.x + title.width / 2).toBeCloseTo(350, -1)
    expect(title.y).toBeLessThan(100)
    expect(near(await p.colour(...(await inkIn(p, title))), 'cc0000', 60)).toBe(true)
    const [first, second] = [p.find('First')!, p.find('Second')!]
    expect(first.x).toBeGreaterThan(75)
    expect(second.text.startsWith('–') ? second.x : second.x - 20).toBeGreaterThan(first.x + 5)
    expect(first.size).toBeGreaterThan(second.size)
    expect(p.text).toContain('•')
    expect(p.text).toContain('–')
  })

  it('numbers a list, and starts again under each point', async () => {
    const item = (t: string, lvl = 0) => para(t, `<pPr lvl="${lvl}"><buAutoNum type="${lvl ? 'alphaLcParenR' : 'arabicPeriod'}"/></pPr>`)
    const [p] = await look((await deck(pptx([shape(xfrm(50, 50, 600, 400), '', item('one') + item('a', 1) + item('b', 1) + item('two') + item('c', 1))]))).bytes)
    expect(p.text.replace(/\s+/g, ' ')).toBe('1. one a) a b) b 2. two a) c')
  })

  it('makes text smaller where PowerPoint did, to fit its box', async () => {
    const box = (fit: string) => `<sp><nvSpPr><cNvPr id="2" name=""/><cNvSpPr/><nvPr/></nvSpPr><spPr>${xfrm(50, 50, 300, 100)}</spPr><txBody><bodyPr>${fit}</bodyPr>${para('words', '', '<rPr sz="4000"/>')}</txBody></sp>`
    const sizes = await Promise.all(['', '<normAutofit fontScale="50000"/>'].map(async (f) => (await look((await deck(pptx([box(f)]))).bytes))[0].words[0].size))
    expect(sizes[1]).toBeCloseTo(sizes[0] / 2, 1)
  })

  it('trusts the size PowerPoint settled on, and shrinks text itself only where nothing says by how much', async () => {
    const box = (fit: string, rest = '') => `<sp><nvSpPr><cNvPr id="2" name=""/><cNvSpPr/><nvPr/></nvSpPr><spPr>${xfrm(50, 50, 300, 100)}</spPr><txBody><bodyPr>${fit}</bodyPr>${para('words', '', '<rPr sz="4000"/>').repeat(2)}${rest}</txBody></sp>`
    const sizes = await Promise.all([box(''), box('<normAutofit fontScale="90000"/>'), box('<normAutofit/>'), box('<normAutofit/>', '<p><endParaRPr sz="4000"/></p>'.repeat(9))].map(async (b) => (await look((await deck(pptx([b]))).bytes))[0].words[0].size))
    const [whole, told, own, trailing] = sizes.map((v) => v / sizes[0])
    expect(whole).toBe(1)
    expect(told).toBeCloseTo(0.9, 2)
    expect(own).toBeLessThan(1)
    expect(own).toBeGreaterThan(0.85)
    expect(trailing).toBeCloseTo(own, 5) // empty lines after the last words don't count (regression)
  })

  it('gives a first line that hangs out to the left all the room it has (regression)', async () => {
    const [p] = await look((await deck(pptx([shape(xfrm(100, 100, 150, 60), '', para('Group of words', '<pPr marL="1270000" indent="-1270000"/>'))]))).bytes)
    expect(p.words[0].text).toBe('Group of words')
    expect(p.words[0].x).toBeCloseTo(107.2, 0)
  })

  it('sets writing from right to left at the right, its bullet before it (regression)', async () => {
    const lists = '<pPr marL="254000" indent="-254000" rtl="1"><buChar char="•"/></pPr>'
    const [p, q] = await look((await deck(pptx([shape(xfrm(100, 100, 400, 60), '', para('abc', lists)), shape(xfrm(100, 100, 400, 60), '', para('abc', '<pPr rtl="1" algn="l"/>'))]))).bytes)
    const [mark, word] = [p.find('•')!, p.find('abc')!]
    expect(mark.x + mark.width).toBeCloseTo(492.8, 0)
    expect(word.x + word.width).toBeCloseTo(472.8, 0)
    expect(q.find('abc')!.x).toBeCloseTo(107.2, 0)
  })

  it('a shape’s own style comes before what its layout says, and hollow letters show in their outline’s colour (regression)', async () => {
    const style = '<style><lnRef idx="0"/><fillRef idx="1"><schemeClr val="accent1"/></fillRef><effectRef idx="0"/><fontRef idx="minor"/></style>'
    const layout = holder('title', `${xfrm(100, 100, 300, 100)}${solid('00FF00')}`)
    const styled = holder('title', '', para('.')).replace('<txBody>', `${style}<txBody>`)
    const gradient = shape(xfrm(100, 300, 100, 50), '<gradFill><lin ang="0"/></gradFill>').replace('</spPr>', `</spPr>${style}`)
    const hollow = shape(xfrm(300, 300, 300, 100), '', para('OOO', '', `<rPr sz="6000" b="1"><ln w="12700">${solid('FF00FF')}</ln><noFill/></rPr>`))
    const [p] = await look((await deck(pptx([styled + gradient + hollow], { layout, theme: THEME }))).bytes)
    expect(await p.colour(250, 150)).toBe('cc0000')
    expect(await p.colour(150, 325)).toBe('cc0000') // a gradient without colours goes by the style, too
    expect(near(await p.colour(...(await inkIn(p, p.find('OOO')!))), 'ff00ff', 60)).toBe(true)
  })

  it('shows what another program made, and a player’s last picture, from a drawing of the old kind (regression)', async () => {
    const at = (id: string, more: string) => `<v:shape id="Object_x0020_2" ${id} style='position:absolute;${more}'><v:imagedata o:relid="p"/></v:shape>`
    const vml = `<xml>${at('o:spid="_x0000_s1026"', 'left:45pt;top:99pt;width:1pt;height:1pt')}${at('o:spid="_x0000_s2053"', 'left:300pt;top:100pt;width:100pt;height:50pt')}</xml>`
    const made = `<graphicFrame><nvGraphicFramePr/>${xfrm(50, 50, 100, 100)}<graphic><graphicData uri="ole"><oleObj spid="_x0000_s1026" name="Chart"/></graphicData></graphic></graphicFrame>`
    const slide = `<sld><cSld><spTree>${made}</spTree><controls><control spid="2053" name="Player"/><control spid="9" name="Lost"/></controls></cSld></sld>`
    const { bytes, notes } = await deck(pptx([slide], { slideRels: [['old', 'vmlDrawing', '../drawings/d.vml']], parts: { 'ppt/drawings/d.vml': vml, 'ppt/drawings/_rels/d.vml.rels': rels(['p', 'image', '../media/a.png']), 'ppt/media/a.png': pngOf(4, 4, () => [0, 0, 255]) } }))
    const [p] = await look(bytes)
    expect([await p.colour(100, 100), await p.colour(350, 125), await p.colour(350, 175)]).toEqual(['0000ff', '0000ff', 'ffffff'])
    expect(notes.pictures).toBe(1)
  })

  it('draws a group turned, scaled and moved as one', async () => {
    const group = `<grpSp><nvGrpSpPr><cNvPr id="9" name=""/></nvGrpSpPr><grpSpPr><xfrm><off x="1270000" y="1270000"/><ext cx="2540000" cy="1270000"/><chOff x="0" y="0"/><chExt cx="1270000" cy="635000"/></xfrm></grpSpPr>${shape(xfrm(0, 0, 50, 50), solid('0000FF'))}</grpSp>`
    const [p] = await look((await deck(pptx([group]))).bytes)
    expect(near(await p.colour(190, 190), '0000ff')).toBe(true) // twice as large, 100 points in
    expect(near(await p.colour(210, 150), 'ffffff')).toBe(true)
  })

  it('a group’s own measure changes places and sizes, never how thick a line or how large a letter is (regression)', async () => {
    // Four inner units to a point across, one down: the way older decks write their groups.
    const inner = `<sp><nvSpPr><cNvPr id="2" name=""/></nvSpPr><spPr><xfrm><off x="100" y="100"/><ext cx="400" cy="100"/></xfrm><prstGeom prst="rect"/><ln w="12700">${solid('000000')}</ln></spPr><txBody><bodyPr/>${para('label', '', '<rPr sz="1200"><latin typeface="Arial"/></rPr>')}</txBody></sp>`
    const turned = `<sp><nvSpPr><cNvPr id="3" name=""/></nvSpPr><spPr><xfrm rot="5400000"><off x="600" y="100"/><ext cx="100" cy="100"/></xfrm><prstGeom prst="rect"/>${solid('00AA00')}</spPr></sp>`
    const group = `<grpSp><grpSpPr><xfrm><off x="1270000" y="1270000"/><ext cx="2540000" cy="2540000"/><chOff x="100" y="100"/><chExt cx="800" cy="200"/></xfrm></grpSpPr>${inner}${turned}</grpSp>`
    const [p] = await look((await deck(pptx([group]))).bytes)
    expect(p.find('label')!.size).toBeCloseTo(12, 0)
    expect(near(await p.colour(150, 170), 'ffffff')).toBe(true)
    expect(near(await p.colour(100, 150), 'ffffff')).toBe(false) // the outline, a point thick, on the group's left edge
    expect(near(await p.colour(104, 150), 'ffffff')).toBe(true)
    // The turned one: a quarter as wide as the group's 200 points is 25, half as tall is 100.
    expect(near(await p.colour(237, 110), '00aa00')).toBe(true)
    expect(near(await p.colour(255, 150), 'ffffff')).toBe(true)
  })

  it('draws a table with its own fills, and rows as tall as their words need', async () => {
    const cell = (t: string, pr = '') => `<tc><txBody><bodyPr/>${para(t)}</txBody><tcPr>${pr}</tcPr></tc>`
    const table = `<graphicFrame><nvGraphicFramePr><cNvPr id="4" name=""/></nvGraphicFramePr>${xfrm(60, 60, 300, 60)}<graphic><graphicData uri="t"><tbl><tblPr/><tblGrid><gridCol w="1905000"/><gridCol w="1905000"/></tblGrid><tr h="381000">${cell('Head', solid('112233'))}${cell('Two')}</tr><tr h="381000">${cell('a long text that has to break on to several lines in here')}${cell('x')}</tr></tbl></graphicData></graphic></graphicFrame>`
    const [p] = await look((await deck(pptx([table]))).bytes)
    expect(near(await p.colour(200, 65), '112233')).toBe(true)
    expect(p.find('Two')!.x).toBeGreaterThan(210)
    expect(p.words.filter((w) => w.x < 200).length).toBeGreaterThan(3)
  })

  it('puts pictures in, cropped and turned, each kept once', async () => {
    const pic = (x: number, crop = '', turn = '') => `<pic><nvPicPr><cNvPr id="5" name=""/></nvPicPr><blipFill><blip r:embed="img"/>${crop}</blipFill><spPr>${xfrm(x, 100, 100, 100, turn)}<prstGeom prst="rect"/></spPr></pic>`
    // Left half red, right half blue.
    const { bytes, notes } = await deck(pptx([pic(50) + pic(200, '<srcRect l="50000"/>') + pic(350, '', ' rot="10800000"')], { slideRels: [['img', 'image', '../media/a.png']], parts: { 'ppt/media/a.png': pngOf(20, 20, (x) => (x < 10 ? [255, 0, 0] : [0, 0, 255])) } }))
    const [p] = await look(bytes)
    expect([await p.colour(75, 150), await p.colour(125, 150)]).toEqual(['ff0000', '0000ff'])
    expect(await p.colour(210, 150)).toBe('0000ff') // only the right half shows
    expect([await p.colour(375, 150), await p.colour(425, 150)]).toEqual(['0000ff', 'ff0000'])
    expect(notes.pictures).toBe(0)
    expect(new TextDecoder('latin1').decode(bytes).match(/\/Subtype \/Image/g)).toHaveLength(1)
  })

  it('never fetches a picture kept elsewhere, and says it is missing', async () => {
    const { notes } = await deck(pptx([`<pic><nvPicPr/><blipFill><blip r:link="img"/></blipFill><spPr>${xfrm(0, 0, 10, 10)}</spPr></pic>${shape(xfrm(0, 0, 50, 50), solid('000000'))}`], { slideRels: [['img', 'image', 'https://example.com/track.png', true]] }))
    expect(notes.pictures).toBe(1)
  })

  it('paints the background: the slide’s, or else its layout’s or master’s', async () => {
    const back = (hex: string) => `<bg><bgPr>${solid(hex)}</bgPr></bg>`
    const slide = (bg: string) => `<sld><cSld>${bg}<spTree/></cSld></sld>`
    const pages = await look((await deck(pptx([slide(back('ABCDEF')), slide('')], { master: `<sldMaster><cSld>${back('102030')}<spTree/></cSld></sldMaster>` }))).bytes)
    expect([await pages[0].colour(5, 5), await pages[1].colour(5, 5)]).toEqual(['abcdef', '102030'])
  })

  it('keeps web links in text', async () => {
    const [p] = await look((await deck(pptx([shape(xfrm(100, 100, 300, 50), '', para('our site', '', '<rPr><hlinkClick r:id="web"/></rPr>'))], { slideRels: [['web', 'hyperlink', 'https://example.com/', true]] }))).bytes)
    expect(p.links[0].url).toBe('https://example.com/')
    expect(p.links[0].rect[0]).toBeGreaterThan(100)
  })

  it('keeps Hindi, Arabic and Greek, and signs such as arrows and ticks, as searchable text', async () => {
    const [p] = await look((await deck(pptx([shape(xfrm(20, 20, 600, 400), '', para('नमस्ते दुनिया') + para('مرحبا') + para('Ελληνικά') + para('α → β ≤ γ ✓'))]))).bytes)
    const bare = p.text.replace(/\s+/g, '')
    for (const t of ['नमस्तेदुनिया', 'مرحبا', 'Ελληνικά', 'α→β≤γ✓']) expect(bare).toContain(t)
  })

  it('says when a deck has no slides to show', async () => {
    await expect(deck(pptx([]))).rejects.toThrow(NOTHING_TO_PRINT)
  })
})

/** A point where a word's ink is: the darkest near its first letters. */
async function inkIn(p: Awaited<ReturnType<typeof look>>[number], w: { x: number; y: number; size: number }): Promise<[number, number]> {
  let best: [number, number, number] = [0, 0, 999]
  for (let x = w.x; x < w.x + w.size; x++)
    for (let y = w.y - w.size * 0.7; y < w.y; y++) {
      const c = await p.colour(x, y)
      const light = parseInt(c.slice(2, 4), 16) + parseInt(c.slice(4, 6), 16)
      if (light < best[2]) best = [x, y, light]
    }
  return [best[0], best[1]]
}

describe('the ready-made shapes', () => {
  it('every one can be drawn at any size, with sensible numbers', () => {
    const names = SHAPES.trim().split('\n').map((l) => l.split(/[|\s]/)[0])
    expect(names.length).toBeGreaterThan(180)
    for (const name of names)
      for (const [w, h] of [[100, 60], [1, 400], [0, 0], [500, 0]]) {
        const s = presetShape(name, { x: 10, y: 20, w, h })
        for (const p of s.paths) for (const seg of p.segs) for (const v of seg.slice(1) as number[]) expect(Math.abs(v), `${name} ${w}x${h}`).toBeLessThan(20_000)
      }
  })
  it('stays inside its box for the plain ones', () => {
    for (const name of ['rect', 'ellipse', 'triangle', 'diamond', 'hexagon', 'star5', 'rightArrow', 'heart', 'roundRect']) {
      const box = { x: 10, y: 20, w: 100, h: 60 }
      const at = presetShape(name, box).paths.flatMap((p) => p.segs).flatMap((s) => (s.length > 2 ? [[s.at(-2) as number, s.at(-1) as number]] : []))
      expect(at.length, name).toBeGreaterThan(2)
      for (const [x, y] of at) expect(x > 9.9 && x < 110.1 && y > 19.9 && y < 80.1, `${name} ${x},${y}`).toBe(true)
    }
  })
})
