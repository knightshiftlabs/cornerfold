// Pages that show another part of something a redacted page shows: a spread split in two, by its edges or by its placing.
import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, type PDFRef } from '@cantoo/pdf-lib'
import { otherViews } from '../src/lib/otherViews'

const N = PDFName.of
type Maker = (doc: PDFDocument, things: { image: PDFRef; form: PDFRef }) => { content: string | PDFRef; box?: [number, number, number, number]; crop?: [number, number, number, number]; name?: 'Im' | 'Fm' }[]
async function file(make: Maker) {
  const doc = await PDFDocument.create()
  const c = doc.context
  const image = c.register(c.stream('', { Type: 'XObject', Subtype: 'Image', Width: 2000, Height: 1000 }))
  const form = c.register(c.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1200, 800] }))
  for (const p of make(doc, { image, form })) {
    const page = doc.addPage([600, 800])
    page.node.set(N('Resources'), c.obj({ XObject: { Im: image, Fm: form } }))
    page.node.set(N('Contents'), typeof p.content === 'string' ? c.register(c.stream(p.content)) : p.content)
    if (p.box) page.setMediaBox(p.box[0], p.box[1], p.box[2] - p.box[0], p.box[3] - p.box[1])
    if (p.crop) page.setCropBox(p.crop[0], p.crop[1], p.crop[2] - p.crop[0], p.crop[3] - p.crop[1])
  }
  return doc
}
const spread = (doc: PDFDocument) => doc.context.register(doc.context.stream('q 1200 0 0 800 0 0 cm /Im Do Q'))

describe('a page that is another view of a redacted one', () => {
  const cases: [string, Maker, number[]][] = [
    ['one drawing, two halves by their edges', (d) => ((s) => [{ content: s, box: [0, 0, 600, 800] }, { content: s, box: [600, 0, 1200, 800] }])(spread(d)), [1]],
    ['one drawing, cropped', (d) => ((s) => [{ content: s, box: [0, 0, 1200, 800], crop: [0, 0, 600, 800] }, { content: s, box: [0, 0, 1200, 800], crop: [600, 0, 1200, 800] }])(spread(d)), [1]],
    ['one picture, in drawings of their own, cropped', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q', box: [0, 0, 600, 800] }, { content: 'q 1200 0 0 800 0 0 cm /Im Do Q', box: [600, 0, 1200, 800] }], [1]],
    ['one picture, moved half off the page', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 1 0 0 1 -600 0 cm q 1200 0 0 800 0 0 cm /Im Do Q Q' }], [1]],
    ['one form, moved half off the page', () => [{ content: 'q /Fm Do Q' }, { content: 'q 1 0 0 1 -600 0 cm /Fm Do Q' }], [1]],
    ['one picture, turned', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 0 800 -1200 0 600 0 cm /Im Do Q' }], [1]],
    ['a logo on every page', () => [{ content: 'q 60 0 0 30 20 740 cm /Im Do Q' }, { content: 'q 60 0 0 30 20 740 cm /Im Do Q' }, { content: 'q 90 0 0 45 400 20 cm /Im Do Q' }], []],
    ['a background that runs over the edge the same way on every page', () => [{ content: 'q 660 0 0 860 -30 -30 cm /Im Do Q' }, { content: 'q 660 0 0 860 -30 -30 cm /Im Do Q' }], []],
    ['the redacted page shows a part, the other the whole', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 600 0 0 300 0 0 cm /Im Do Q' }], []],
    ['nothing in common but the list', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: '0 0 9 9 re f' }], []],
    ['a word in brackets that looks like a drawing', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q' }, { content: '(q 1 0 0 1 -600 0 cm /Im Do) Tj' }], []],
    ['numbers that make no sense', () => [{ content: '/Im Do' }, { content: 'q 0 0 0 0 0 0 cm /Im Do Q Q Q Q . - + cm Do' }], []],
  ]
  for (const [name, make, expected] of cases)
    it(`${name}: ${expected.length ? 'found' : 'left alone'}`, async () => {
      const doc = await file(make)
      const rest = doc.getPageIndices().slice(1)
      expect(otherViews(doc, [0], rest)).toEqual(expected)
    })
})
