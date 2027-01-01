// Text in any script: what the standard PDF fonts can't write is drawn with the device's own fonts, as a picture,
// with the same words over it as invisible text, so it can still be found, selected and copied.
import { describe, expect, it } from 'vitest'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, StandardFonts } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { pdfText } from './helpers/word'
import { drawDeviceText, measure, needsDevice } from '../src/lib/scriptText'
import { applyStamps } from '../src/lib/stamp'
import { drawMarks, markContext } from '../src/lib/markDraw'
import { setDeviceText } from '../src/lib/fieldText'

installBrowserImageApis()

/** How many pictures a page draws, once the document is saved (pictures are written out then). */
async function picturesOn(doc: PDFDocument, pageIndex = 0) {
  const saved = await PDFDocument.load(await doc.save())
  const xo = saved.getPage(pageIndex).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
  return (xo?.keys() ?? []).filter((k) => saved.context.lookup(xo!.get(k), PDFRawStream)?.dict.get(PDFName.of('Subtype'))?.toString() === '/Image').length
}

async function blank(pages = 1) {
  const doc = await PDFDocument.create({ updateMetadata: false })
  for (let i = 0; i < pages; i++) doc.addPage([400, 500])
  return doc
}

describe('text in any script', () => {
  it('knows which text the standard font can write', async () => {
    const font = await (await blank()).embedFont(StandardFonts.Helvetica)
    expect(needsDevice('Café – “déjà vu” €5', font)).toBe(false)
    expect(needsDevice('गोपनीय', font)).toBe(true)
    expect(needsDevice('Total: 机密', font)).toBe(true)
    expect(needsDevice('سري', font)).toBe(true)
    expect(needsDevice('Ω', font)).toBe(true)
  })

  it('measures text with the device’s fonts, in points', () => {
    const one = measure('मुद्रा', { size: 10 })
    expect(one).toBeGreaterThan(5)
    expect(measure('मुद्रा', { size: 20 })).toBeCloseTo(one * 2, 1)
  })

  it('draws a picture and writes the words over it, searchable', async () => {
    const doc = await blank()
    await drawDeviceText(doc, doc.getPage(0), 'नमस्ते दुनिया', { size: 18 }, { x: 40, y: 400 })
    await drawDeviceText(doc, doc.getPage(0), '你好，世界', { size: 18 }, { x: 40, y: 300 })
    expect(await picturesOn(doc)).toBe(2)
    const text = (await pdfText(await doc.save()))[0]
    expect(text).toContain('नमस्ते')
    expect(text).toContain('दुनिया')
    expect(text).toContain('你好，世界')
  })

  it('stores the same text once, however many pages show it', async () => {
    const doc = await blank(3)
    for (const page of doc.getPages()) await drawDeviceText(doc, page, 'गोपनीय', { size: 30 }, { x: 40, y: 200, rotate: 45, opacity: 0.2 })
    const saved = await PDFDocument.load(await doc.save())
    // One picture (with its see-through mask, which every picture of text has).
    const images = saved.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of('SMask')))
    expect(images).toHaveLength(1)
  })
})

describe('watermarks, page numbers and marks in any script', () => {
  const GREY = { family: 'sans', color: '#737880' } as const
  /** How many different watermarks the pages show, and how many pictures those hold. */
  async function drawnOnce(doc: PDFDocument) {
    await doc.flush()
    const marks = new Set(doc.getPages().map((p) => p.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).entries().find(([k]) => k.toString().startsWith('/Watermark'))![1]))
    const pictures = [...marks].flatMap((m) => ((doc.context.lookup(m) as PDFRawStream).dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('XObject')) as PDFDict | undefined)?.keys() ?? [])
    return [marks.size, pictures.length]
  }
  it('a watermark in Hindi and English is drawn on every page, and found by searching', async () => {
    const doc = await blank(2)
    await applyStamps(doc, { watermark: { text: 'CONFIDENTIAL गोपनीय', look: GREY, angle: 45, opacity: 0.2, spot: 'middle-center', size: 1 } })
    // Drawn once in the file, and shown from there on each page.
    expect(await drawnOnce(doc)).toEqual([1, 1])
    const pages = await pdfText(await doc.save())
    for (const p of pages) expect(p).toMatch(/CONFIDENTIAL\s*गोपनीय/)
  })

  it('a Latin watermark stays plain text, with no picture', async () => {
    const doc = await blank()
    await applyStamps(doc, { watermark: { text: 'DRAFT', look: GREY, angle: 0, opacity: 0.2, spot: 'middle-center', size: 1 } })
    expect(await drawnOnce(doc)).toEqual([1, 0])
    expect((await pdfText(await doc.save()))[0]).toContain('DRAFT')
  })

  it('Bates numbers with a prefix in another script', async () => {
    const doc = await blank(2)
    await applyStamps(doc, { numbers: { position: 'bottom-right', format: 'bates', start: 7, size: 10, skipFirst: false, prefix: '文件-', digits: 4 } })
    const pages = await pdfText(await doc.save())
    expect(pages[0]).toContain('文件-0007')
    expect(pages[1]).toContain('文件-0008')
  })

  it('text placed on a page in Chinese, Arabic and Latin', async () => {
    const doc = await blank()
    const ctx = markContext(doc, new Map())
    await ctx.ready
    await drawMarks(doc.getPage(0), [{ id: 'a', kind: 'text', x: 0.1, y: 0.1, text: '张伟\nمرحبا\nAsha', size: 14 }], ctx)
    expect(await picturesOn(doc)).toBe(2) // the two lines the standard font can't write
    const text = (await pdfText(await doc.save()))[0]
    for (const w of ['张伟', 'مرحبا', 'Asha']) expect(text).toContain(w)
  })
})

describe('form answers in any script', () => {
  async function formWith(multiline = false) {
    const doc = await blank()
    const field = doc.getForm().createTextField('name')
    if (multiline) field.enableMultiline()
    field.addToPage(doc.getPage(0), { x: 40, y: 400, width: 220, height: multiline ? 60 : 24 })
    return { doc, field }
  }

  it('keeps the answer as the field’s value, and draws what the field shows', async () => {
    const { doc, field } = await formWith()
    await setDeviceText(doc, field, 'प्रिया शर्मा')
    doc.getForm().updateFieldAppearances() // as the export does: this field already shows its answer
    const saved = await PDFDocument.load(await doc.save())
    const again = saved.getForm().getTextField('name')
    expect(again.getText()).toBe('प्रिया शर्मा')
    const look = again.acroField.getWidgets()[0].getAppearances()?.normal
    const stream = look instanceof PDFRef ? saved.context.lookup(look) : look
    const xo = (stream as PDFRawStream).dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('XObject'), PDFDict)
    expect(xo.keys()).toHaveLength(1) // the answer, as a picture
  })

  it('locked answers become part of the page and stay searchable', async () => {
    const { doc, field } = await formWith(true)
    await setDeviceText(doc, field, '北京市\nशहर')
    doc.getForm().flatten()
    const saved = await doc.save()
    expect((await PDFDocument.load(saved)).getForm().getFields()).toHaveLength(0)
    const text = (await pdfText(saved))[0]
    expect(text).toContain('北京市')
    expect(text).toContain('शहर')
  })
})
