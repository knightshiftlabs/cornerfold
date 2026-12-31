// Save for archiving: what is put right in place, what sends a page back to be a picture, and that nothing moves.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, cmyk, decodePDFRawStream, rgb } from '@cantoo/pdf-lib'
import { FACE_FILES, srgbProfile, toArchive, type Face } from '../src/lib/archive'
import { addTextLayer } from '../src/lib/ocrLayer'
import { linesOf } from './helpers/lines'

const N = PDFName.of
const fonts = Object.fromEntries(Object.entries(FACE_FILES).map(([f, n]) => [f, new Uint8Array(readFileSync(`node_modules/pdfjs-dist/standard_fonts/${n}`))])) as Record<Face, Uint8Array>
const ID = '0123456789abcdef0123456789abcdef'
async function pageWith(draw: (doc: PDFDocument, page: ReturnType<PDFDocument['addPage']>) => unknown) {
  const doc = await PDFDocument.create({ updateMetadata: false })
  await draw(doc, doc.addPage([300, 200]))
  return doc.save()
}
const archive = async (bytes: Uint8Array, given: Partial<typeof fonts> = fonts) => toArchive(await PDFDocument.load(bytes, { updateMetadata: false }), given, ID)
const ok = async (bytes: Uint8Array) => {
  const r = await archive(bytes)
  if (r.status !== 'ok') throw new Error(JSON.stringify(r))
  return r.bytes
}
/** Adds a step to the page by hand, with what it needs. */
const raw = (content: string, resources: Record<string, unknown> = {}) =>
  pageWith((doc, page) => {
    page.node.set(N('Resources'), doc.context.obj(resources as never))
    page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(content)))
  })

describe('toArchive', () => {
  it('puts the standard fonts in the file, with every letter where it was', async () => {
    const bytes = await pageWith(async (doc, page) => {
      let y = 190
      for (const f of Object.values(StandardFonts).filter((n) => !/Symbol|Zapf/.test(n))) page.drawText('Rs 1,250.50 – “naïve” café & Co', { x: 10, y: (y -= 14), size: 10, font: await doc.embedFont(f), color: rgb(0.1, 0.2, 0.3) })
    })
    expect(await archive(bytes, {})).toMatchObject({ status: 'fonts' })
    const out = await ok(bytes)
    const [a, b] = [await linesOf(bytes), await linesOf(out)]
    expect(b.lines.map((l) => l.text)).toEqual(a.lines.map((l) => l.text))
    a.lines.forEach((l, i) => l.letters.forEach((g, k) => expect(b.lines[i].letters[k].x).toBeCloseTo(g.x, 1)))
    const doc = await PDFDocument.load(out, { updateMetadata: false })
    const all = doc.context.enumerateIndirectObjects().map(([, o]) => o)
    const used = all.filter((o): o is PDFDict => o instanceof PDFDict && o.get(N('Type')) === N('Font'))
    expect(used).toHaveLength(12)
    for (const f of used) expect((f.lookup(N('FontDescriptor')) as PDFDict).toString()).toMatch(/FontFile[23]/)
  })

  it('says what it is, holds its colours’ meaning, and has a name of its own', async () => {
    const out = await ok(await pageWith((doc, page) => (doc.setTitle('A <b> & c'), page.drawRectangle({ x: 1, y: 1, width: 9, height: 9, color: rgb(1, 0, 0) }))))
    const text = Buffer.from(out).toString('latin1')
    expect(text).toContain('<pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>')
    expect(text).toContain('A &lt;b&gt; &amp; c')
    const doc = await PDFDocument.load(out, { updateMetadata: false })
    expect(doc.catalog.lookup(N('OutputIntents'))!.toString()).toContain('GTS_PDFA1')
    expect(doc.context.trailerInfo.ID!.toString().toLowerCase()).toContain(ID)
    const p = srgbProfile()
    expect(new DataView(p.buffer).getUint32(0)).toBe(p.length)
  })

  it('takes out what acts, plays or is attached, and keeps links', async () => {
    const out = await ok(
      await pageWith((doc, page) => {
        const { context } = doc
        doc.addJavaScript('x', 'app.alert(1)')
        doc.catalog.set(N('AA'), context.obj({}))
        page.node.set(N('AA'), context.obj({ O: { S: 'JavaScript', JS: PDFString.of('app.alert(2)') } }))
        page.node.set(N('Annots'), context.obj([
          { Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], A: { S: 'URI', URI: PDFString.of('https://example.com'), Next: { S: 'JavaScript', JS: PDFString.of('app.alert(3)') } } },
          { Type: 'Annot', Subtype: 'Sound', Rect: [0, 0, 9, 9] },
          { Type: 'Annot', Subtype: 'Square', Rect: [0, 0, 9, 9] },
        ]))
      }),
    )
    const doc = await PDFDocument.load(out, { updateMetadata: false })
    const notes = doc.getPage(0).node.Annots()!
    expect(notes.size()).toBe(1)
    expect(notes.lookup(0)!.toString()).toMatch(/example\.com|URI/)
    expect(notes.lookup(0)!.toString()).toContain('/F 4')
    // As a reader sees it: nothing reachable runs anything.
    const clean = await PDFDocument.create()
    clean.addPage((await clean.copyPages(doc, [0]))[0])
    expect(Buffer.from(await clean.save({ useObjectStreams: false })).toString('latin1')).not.toContain('JavaScript')
    expect(doc.catalog.toString()).not.toMatch(/JavaScript|\/AA/)
  })

  it('sends back the pages that can’t be kept, and says why', async () => {
    const why = async (bytes: Uint8Array) => {
      const r = await archive(bytes)
      return r.status === 'pictures' ? r.pages.map((p) => p.why).join() : r.status
    }
    const font = (more: object) => ({ Font: { F: { Type: 'Font', Subtype: 'TrueType', BaseFont: 'Calibri', Encoding: 'WinAnsiEncoding', ...more } } })
    const write = 'BT /F 12 Tf (Hi) Tj ET'
    expect(await why(await raw(write, font({})))).toBe('font')
    expect(await why(await raw(write, font({ BaseFont: 'ArialNarrow' })))).toBe('font')
    expect(await why(await raw(write, font({ BaseFont: 'Arial,Bold' })))).toBe('ok')
    expect(await why(await raw('BT /F 12 Tf <B1> Tj ET', font({ BaseFont: 'Arial' })))).toBe('font') // a letter the stand-in has at another width
    expect(await why(await raw('0 0 0 1 k 0 0 9 9 re f'))).toBe('colour')
    expect(await why(await pageWith((_, page) => page.drawRectangle({ x: 0, y: 0, width: 9, height: 9, color: cmyk(0, 1, 0, 0) })))).toBe('colour')
    expect(await why(await raw('/S cs 1 sc 0 0 9 9 re f', { ColorSpace: { S: ['Separation', 'Spot', 'DeviceCMYK', {}] } }))).toBe('colour')
    expect(await why(await raw('0 0 9 9 re f nonsense'))).toBe('other')
    expect(await why(await raw('q '.repeat(40)))).toBe('other')
    expect(await why(await raw('/X Do'))).toBe('other')
    expect(await why(await raw('0 0 9 9 re f'))).toBe('ok')
  })

  it('takes the pictures of pages back in, with the words over them', async () => {
    const blank = await pageWith(() => {})
    const out = await ok(await addTextLayer(blank, [[{ text: 'found', x: 10, y: 10, width: 40, height: 10, angle: 0 } as never]]))
    expect(Buffer.from(out).toString('latin1')).toContain('pdfaid')
  })

  it('comes to an end on a drawing that holds itself', async () => {
    const bytes = await pageWith((doc, page) => {
      const { context } = doc
      const ref = context.nextRef()
      context.assign(ref, context.flateStream('/A Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: { XObject: { A: ref } } }))
      page.node.set(N('Resources'), context.obj({ XObject: { A: ref } }))
      page.node.set(N('Contents'), context.register(context.flateStream('/A Do')))
    })
    expect(['ok', 'pictures']).toContain((await archive(bytes)).status)
  })

  it('embeds each stand-in once, however many pages use it', async () => {
    const doc = await PDFDocument.create()
    const f = await doc.embedFont(StandardFonts.TimesRoman)
    for (let i = 0; i < 5; i++) doc.addPage().drawText(`Page ${i}`, { font: f })
    const out = await PDFDocument.load(await ok(await doc.save()))
    const programs = out.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Type1C'))
    expect(programs).toHaveLength(1)
    expect(decodePDFRawStream(programs[0][1] as PDFRawStream).decode()).toEqual(fonts.serif)
  })
})
