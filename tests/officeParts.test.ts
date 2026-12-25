// The smaller parts behind Excel and PowerPoint files: colours, letters and their widths, old symbol fonts, old drawings,
// and what the person is told.
import { describe, expect, it } from 'vitest'
import { PDFDocument } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { Pen, change } from '../src/lib/paint'
import { devicePicture } from '../src/lib/scriptText'
import { darker, hex, paler, readColour, readTheme, sheetColour, tinted, type Colour } from '../src/lib/officeColour'
import { describeOffice, whyNot } from '../src/lib/officeNotes'
import { Package } from '../src/lib/package'
import { unsymbolled } from '../src/lib/symbols'
import { Type, breakLines, faceOf, type Style } from '../src/lib/textSet'
import { oldPictures } from '../src/lib/vml'
import { parseXml } from '../src/lib/xml'
import { rels, zip } from './helpers/office'

installBrowserImageApis()
const show = (c: Colour | undefined) => c && c.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')

describe('colours', () => {
  const theme = readTheme(parseXml('<theme><themeElements><clrScheme><dk1><sysClr val="windowText" lastClr="000000"/></dk1><lt1><sysClr val="window"/></lt1><accent1><srgbClr val="4472C4"/></accent1></clrScheme></themeElements></theme>'))
  const read = (xml: string, own?: Colour) => readColour(parseXml(xml), theme, own)
  it('are read by number, name, share and theme', () => {
    expect(['<srgbClr val="FF8000"/>', '<prstClr val="red"/>', '<schemeClr val="accent1"/>', '<schemeClr val="tx1"/>', '<schemeClr val="bg1"/>', '<sysClr val="window"/>'].map((x) => show(read(x)))).toEqual(['ff8000', 'ff0000', '4472c4', '000000', 'ffffff', 'ffffff'])
    expect(show(read('<schemeClr val="phClr"/>', [0, 1, 0, 1]))).toBe('00ff00')
    expect(read('<schemeClr val="phClr"/>')).toBeUndefined()
    expect(hex('nonsense')).toBeUndefined()
    expect(show(hex('FF102030'))).toBe('102030')
  })
  it('are made lighter, darker and clearer as PowerPoint makes them', () => {
    // PowerPoint's own "Accent 1, lighter 40%" and "darker 25%" for its blue.
    expect(show(read('<schemeClr val="accent1"><lumMod val="60000"/><lumOff val="40000"/></schemeClr>'))).toBe('8faadc')
    expect(show(read('<schemeClr val="accent1"><lumMod val="75000"/></schemeClr>'))).toBe('2f5597')
    expect(read('<srgbClr val="000000"><alpha val="25000"/></srgbClr>')?.[3]).toBe(0.25)
    expect(show(paler([1, 0, 0, 1], 1))).toBe('ff0000')
    expect(show(paler([1, 0, 0, 1], 0))).toBe('ffffff')
    expect(show(darker([1, 0, 0, 1], 0))).toBe('000000')
  })
  it('are tinted as Excel tints them, and found by its old numbers', () => {
    expect(show(tinted(hex('4472C4')!, 0.3999))).toBe('8faadc')
    expect(show(tinted(hex('4472C4')!, -0.25))).toBe('2f5597')
    expect(show(sheetColour(parseXml('<color indexed="10"/>'), theme))).toBe('ff0000')
    expect(show(sheetColour(parseXml('<color theme="1"/>'), theme))).toBe('000000') // the second of the first pair is dark
    expect(sheetColour(parseXml('<color auto="1"/>'), theme)).toBeUndefined()
  })
  it('of a picture are changed as the file asks', () => {
    const dots = () => new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 100, 150, 200, 255])
    const after = (c: Parameters<typeof change>[1]) => { const d = dots(); change(d, c); return [...d] } // prettier-ignore
    expect(after({ two: [[1, 0, 0, 1], [0, 0, 1, 1]] }).slice(0, 8)).toEqual([0, 0, 255, 255, 255, 0, 0, 255])
    const grey = after({ grey: true }).slice(8, 11)
    expect(new Set(grey).size).toBe(1)
    expect(after({ level: 0.5 }).slice(8, 11)).toEqual([255, 255, 255])
    expect(after({ swap: [[1, 1, 1, 1], [1, 1, 1, 0]] })[3]).toBe(0)
    expect(after({ light: [0.2, 0] })[4]).toBe(51)
  })
})

describe('letters', () => {
  const type = async () => new Type(await PDFDocument.create())
  const style = (font: string, more: Partial<Style> = {}): Style => ({ font, size: 10, colour: [0, 0, 0, 1], ...more })
  it('stand in for a font by the nearest of the ones every program has', () => {
    expect(['Calibri', 'Times New Roman', 'Consolas', 'Lucida Sans Unicode', 'Arial Unicode MS', 'Source Code Pro', 'Playfair Display', 'MS Sans Serif', 'Some Font', ''].map((n) => faceOf(n).kind)).toEqual(['sans', 'serif', 'mono', 'sans', 'sans', 'mono', 'serif', 'sans', 'sans', 'sans'])
  })
  it('are as wide as the font the file names, so lines break where they did', async () => {
    const t = await type()
    // Calibri's own widths: "Hello" is 2.106 times its size.
    expect(t.width('Hello', style('Calibri'))).toBeCloseTo(21.06, 1)
    expect(t.width('Hello', style('Calibri', { spacing: 1 }))).toBeCloseTo(26.06, 1)
    expect(t.width('Hello', style('Arial'))).toBeCloseTo(22.78, 1)
    expect(t.width('', style('Arial'))).toBe(0)
  })
  it('break into lines between words, after hyphens, and inside a word only when it must', async () => {
    const t = await type()
    const lines = (text: string, width: number, wrap = true) => breakLines(t, [{ text, style: style('Arial') }], width, wrap).map((l) => l.spans.map((s) => s.text).join(''))
    expect(lines('one two three', 40)).toEqual(['one two', 'three'])
    expect(lines('one two three', 40, false)).toEqual(['one two three'])
    expect(lines('well-known', 30)).toEqual(['well-', 'known'])
    expect(lines('a\n\nb', 100)).toEqual(['a', '', 'b'])
    expect(lines('abcdefghijklmnop', 30).join('')).toBe('abcdefghijklmnop')
    expect(lines('abcdefghijklmnop', 30).length).toBeGreaterThan(1)
    expect(lines('总计总计总计', 25).length).toBeGreaterThan(1)
    expect(lines('', 10)).toEqual([''])
  })
  it('signs are set in the fonts every program has for them; a word in Greek is not a formula', async () => {
    const t = await type()
    const kinds = (text: string) => t.set(text, style('Arial')).map((s) => (s.device ? 'device' : s.codes ? 'font' : ''))
    expect(kinds('a → b')).toEqual(['font', 'font', 'font'])
    expect(t.set('✓', style('Arial'))[0].codes).toBe('33')
    expect(t.set('π r²', style('Arial')).every((s) => !s.device)).toBe(true)
    expect(kinds('Ελληνικά')).toEqual(['device'])
    expect(t.notes.replaced).toBe(0)
  })
})

describe('the old symbol fonts', () => {
  it('say what they show, whichever way their letters are written', () => {
    expect(unsymbolled('abG\u00b3', 'Symbol')).toBe('αβΓ≥')
    expect(unsymbolled('\uf061\uf0ae', 'Symbol')).toBe('α→')
    expect(unsymbolled('\u00fc\u00a7\uf0d8', 'Wingdings')).toBe('✓▪➢')
    expect(unsymbolled('n', 'Webdings')).toBe('●')
    expect(unsymbolled('P', 'Wingdings 2')).toBe('✓')
    expect(unsymbolled('\u0001', 'Wingdings')).toBe('\u0001')
    expect(unsymbolled('abc', 'Arial')).toBe('abc')
    expect(unsymbolled('\uf0b7', 'Arial')).toBe('•')
  })
})

describe('pictures placed the old way', () => {
  const vml = (inside: string) => new Package(zip({ 'xl/d.vml': `<xml>${inside}<br></xml>`, 'xl/_rels/d.vml.rels': rels(['r1', 'image', 'media/a.png'], ['r2', 'image', 'https://example.com/a.png', true]), 'xl/media/a.png': 'x' }))
  it('are found with their size and where they are pinned, though the file isn’t proper XML', () => {
    const [p, ...more] = oldPictures(vml(`<v:shape id="LH" o:spid="_x0000_s7" style='position:absolute;left:10pt;width:96px;height:1in'><v:imagedata o:relid="r1" o:title="a"/><x:ClientData ObjectType="Pict"><x:Anchor>1, 5, 2, 0, 4, 10, 9, 3</x:Anchor></x:ClientData></v:shape>`), 'xl/d.vml')
    expect(p).toEqual({ ids: ['LH', '_x0000_s7'], part: 'xl/media/a.png', left: 10, top: 0, width: 72, height: 72, anchor: [1, 5, 2, 0, 4, 10, 9, 3] })
    expect(more).toEqual([])
  })
  it('leaves out hidden ones, ones kept elsewhere, and shapes with no picture', () => {
    expect(oldPictures(vml('<v:shape style="visibility:hidden"><v:imagedata o:relid="r1"/></v:shape><v:shape><v:imagedata o:relid="r2"/></v:shape><v:shape id="note"/>'), 'xl/d.vml')).toEqual([])
    expect(oldPictures(vml(''), 'xl/none.vml')).toEqual([])
    expect(oldPictures(vml(''), undefined)).toEqual([])
  })
})

describe('what the person is told', () => {
  const none = { replaced: 0, pictures: 0, hidden: 0, unsaved: 0, rules: 0 }
  it('nothing, when nothing was lost; otherwise exactly what', () => {
    expect(describeOffice('a.xlsx', 'excel', none)).toBeNull()
    expect(describeOffice('a.xlsx', 'excel', { ...none, hidden: 1 })).toBe('a.xlsx: 1 hidden sheet was left out.')
    expect(describeOffice('a.pptx', 'powerpoint', { ...none, hidden: 2, pictures: 1 })).toBe('a.pptx: 1 picture or chart couldn’t be shown and was left out; and 2 hidden slides were left out.')
    expect(describeOffice('a.xlsx', 'excel', { replaced: 1, pictures: 2, hidden: 0, unsaved: 3, rules: 1 })).toBe('a.xlsx: 2 pictures or charts couldn’t be shown and were left out; 3 formulas have no saved result, so their cells are blank (open the file in Excel and save it to fix that); 1 colour rule that Excel works out as it goes was not applied; and 1 character became “?”.')
  })
  it('why a file can’t be opened, and what to do about it', () => {
    expect(whyNot('a.xls', 'excel', 'old')).toBe('a.xls is in Excel’s older .xls format, which Cornerfold can’t read. Open it in Excel and save it as .xlsx, then add it again.')
    expect(whyNot('a.xlsx', 'excel', 'old')).toContain('Excel’s older format')
    expect(whyNot('a.ppt', 'powerpoint', 'old')).toContain('save it as .pptx')
    expect(whyNot('a.xlsx', 'excel', 'locked')).toContain('Protect Workbook')
    for (const why of ['bomb', 'empty', 'cells', 'long', 'bad'] as const) for (const kind of ['word', 'excel', 'powerpoint'] as const) expect(whyNot('a.b', kind, why)).toMatch(/^(Couldn’t read )?a\.b .*\.$/)
  })
})

describe('what a page may hold', () => {
  it('never a number no PDF can say, whatever sizes a file gives (found by fuzzing)', async () => {
    const doc = await PDFDocument.create()
    const type = new Type(doc)
    let said = ''
    const pen = new Pen(doc, { height: 100, resources: () => doc.context.obj({}) as never, put: (s) => void (said = s) }, type)
    pen.matrix(1e30, NaN, 0, 1e-30, -Infinity, 1e22)
    pen.fill([['M', 1e22, -1e300], ['L', NaN, 5], ['Z']], [1, 0, 0, 1], { x: 0, y: 0, w: 1, h: 1 })
    pen.finish()
    expect(said).not.toMatch(/NaN|Infinity|\de[+-]?\d/)
    expect(said).toContain('10000000 -10000000 m')
  })
  it('text in the device’s letters at an impossible size is a picture no larger than can be held (found by fuzzing)', async () => {
    const doc = await PDFDocument.create()
    for (const size of [40_000, 3000, 0.01]) {
      const { image, p } = devicePicture(doc, 'नमस्ते दुनिया', { size })
      expect(image.width * image.height).toBeLessThan(20_000_000)
      expect(p.width).toBeGreaterThan(0)
    }
  })
})
