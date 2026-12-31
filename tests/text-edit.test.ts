// Edit text: the words of a line changed in the page's own drawing steps, with everything around them left where it was.
import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream, degrees } from '@cantoo/pdf-lib'
import { changeText } from '../src/lib/textEdit'
import { readLines, type PageLines } from '../src/lib/textLines'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
export const linesOf = async (bytes: Uint8Array, index = 0): Promise<PageLines> => {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true, standardFontDataUrl: resolve('node_modules/pdfjs-dist/standard_fonts') + '/' }).promise
  const page = await doc.getPage(index + 1)
  const steps = await page.getOperatorList()
  return readLines(steps, pdfjs.OPS as never, page.getViewport({ scale: 1 }).transform, (id) => (page.commonObjs.has(id) ? page.commonObjs.get(id) : null))
}
/** Changes the line that says `from` and reads the page again. */
export async function edit(bytes: Uint8Array, from: string, to: string) {
  const before = await linesOf(bytes)
  const line = before.lines.find((l) => l.text === from)
  if (!line) throw new Error(`No line says ${from}: ${before.lines.map((l) => l.text).join(' | ')}`)
  const doc = await PDFDocument.load(bytes)
  const outcome = await changeText(doc, 0, { line, fonts: before.fonts, shows: before.shows, to })
  const out = await doc.save()
  return { outcome, before, line, after: await linesOf(out), out }
}
const N = PDFName.of
/** A page drawn by hand, in Helvetica as F1 and Times as F2. */
async function drawn(content: string, more?: (doc: PDFDocument, resources: PDFDict) => void) {
  const doc = await PDFDocument.create()
  const page = doc.addPage([400, 300])
  const [a, b] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.TimesRoman)]
  const resources = doc.context.obj({ Font: { F1: a.ref, F2: b.ref } }) as PDFDict
  page.node.set(N('Resources'), resources)
  page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(content)))
  more?.(doc, resources)
  return doc.save({ useObjectStreams: false })
}
/** Everything in the file, unpacked, as text. */
async function inside(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.context.enumerateIndirectObjects().map(([, o]) => (o instanceof PDFRawStream ? `${o.dict} ${Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')}` : o.toString())).join('\n')
}
const said = (p: PageLines) => p.lines.map((l) => l.text)
/** Where each letter stands, for the lines other than one. */
const places = (p: PageLines, but: string) => p.lines.filter((l) => l.text !== but).map((l) => [l.text, l.y.toFixed(2), ...l.letters.map((g) => g.x.toFixed(2))].join(' '))

describe('editing a line', () => {
  it('changes a word in the middle, moves the rest along, and leaves every other line where it was', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (The meeting is on Monday at nine) Tj 0 -20 Td (Bring a pen) Tj ET')
    const { outcome, after, before, line, out } = await edit(bytes, 'The meeting is on Monday at nine', 'The meeting is on Friday at nine')
    expect(outcome).toMatchObject({ status: 'ok', missing: [] })
    expect(said(after)).toEqual(['The meeting is on Friday at nine', 'Bring a pen'])
    expect(places(after, 'The meeting is on Friday at nine')).toEqual(places(before, line.text))
    const now = after.lines[0]
    expect(now.letters.slice(0, 18).map((g) => g.x)).toEqual(line.letters.slice(0, 18).map((g) => g.x))
    expect(now.w - line.w).toBeCloseTo((outcome as { longer: number }).longer, 1)
    // Gone from the file, not covered.
    expect(await inside(out)).not.toMatch(/Monday|4D6F6E646179/i)
  })

  it('keeps the spacing of a line set to both edges, letter for letter', async () => {
    const bytes = await drawn('BT /F1 12 Tf 3 Tw 0.4 Tc 50 250 Td [(Rates of 12) -30 (.5 per) 80 (cent)] TJ ET')
    const { after, line } = await edit(bytes, 'Rates of 12.5 percent', 'Rates of 13.5 percent')
    expect(said(after)).toEqual(['Rates of 13.5 percent'])
    for (const [i, g] of after.lines[0].letters.entries()) expect(g.x).toBeCloseTo(line.letters[i].x, 1)
  })

  it('sets new letters as far apart as the old ones, whichever way the page spaces them', async () => {
    for (const content of ['BT /F1 12 Tf 3 Tc 50 250 Td (Spaced word) Tj ET', `BT /F1 12 Tf 50 250 Td [${[...'Spaced word'].map((c) => `(${c}) -250`).join(' ')}] TJ ET`]) {
      const { after, line } = await edit(await drawn(content), 'Spaced word', 'Spaced sword')
      expect(said(after)).toEqual(['Spaced sword'])
      expect(after.lines[0].w - line.w, content).toBeCloseTo(12 * 0.5 + 3, 1)
    }
  })

  it('writes with every way there is of showing text', async () => {
    const bytes = await drawn(`BT /F1 12 Tf 14 TL 50 250 Td (One) Tj (Two) ' 2 1 (Three a) " <466F7572> ' T* [<46697665>] TJ ET`)
    let now = bytes
    for (const [from, to] of [['One', 'Uno'], ['Two', 'Dos'], ['Three a', 'Tres b'], ['Four', 'Cuatro'], ['Five', 'Cinco']]) {
      const r = await edit(now, from, to)
      expect(r.outcome).toMatchObject({ status: 'ok' })
      expect(places(r.after, to)).toEqual(places(r.before, from))
      now = r.out
    }
    expect(said(await linesOf(now))).toEqual(['Uno', 'Dos', 'Tres b', 'Cuatro', 'Cinco'])
  })

  it('goes on across a line made of several pieces, and what follows without a move of its own stays put', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (Dear ) Tj /F2 12 Tf (Mr Shah) Tj /F1 12 Tf (, hello) Tj ET')
    const r = await edit(bytes, 'Dear Mr Shah, hello', 'Dear Mrs Shah, hello')
    expect(said(r.after)).toEqual(['Dear Mrs Shah, hello'])
    const by = 12 * 0.389
    expect(r.after.lines[0].letters.at(-1)!.x - r.line.letters.at(-1)!.x).toBeCloseTo(by, 1)
  })

  it('takes a line away, adds to its end, and says when nothing changed', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (First) Tj 0 -20 Td (Second) Tj ET')
    const gone = await edit(bytes, 'First', '')
    expect(said(gone.after)).toEqual(['Second'])
    expect(await inside(gone.out)).not.toMatch(/\(First\)|4669727374/i)
    expect(said((await edit(bytes, 'First', 'First of all')).after)).toEqual(['First of all', 'Second'])
    expect((await edit(bytes, 'First', 'First')).outcome).toEqual({ status: 'same' })
  })

  it('leaves another page that uses the same drawing as it was', async () => {
    const doc = await PDFDocument.load(await drawn('BT /F1 12 Tf 50 250 Td (Shared words) Tj ET'))
    const second = doc.addPage([400, 300])
    const first = doc.getPage(0).node
    second.node.set(N('Contents'), first.get(N('Contents'))!)
    second.node.set(N('Resources'), first.get(N('Resources'))!)
    const r = await edit(await doc.save(), 'Shared words', 'Other words')
    expect(said(r.after)).toEqual(['Other words'])
    expect(said(await linesOf(r.out, 1))).toEqual(['Shared words'])
  })

  it('takes away what the file says the old writing said', async () => {
    const bytes = await drawn('/Span <</MCID 3 /ActualText (Secret one)>> BDC BT /F1 12 Tf 50 250 Td (Secret one) Tj ET EMC /Span /P1 BDC BT /F1 12 Tf 50 200 Td (Secret two) Tj ET EMC', (doc, res) => {
      res.set(N('Properties'), doc.context.obj({ P1: doc.context.register(doc.context.obj({ ActualText: PDFString.of('Secret two'), MCID: 4 })) }))
      doc.context.register(doc.context.obj({ S: 'P', K: 3, ActualText: PDFString.of('Secret one') }))
    })
    const one = await edit(bytes, 'Secret one', 'Public one')
    const two = await edit(one.out, 'Secret two', 'Public two')
    expect(said(two.after)).toEqual(['Public one', 'Public two'])
    // As it leaves Cornerfold: only what the page uses.
    const clean = await PDFDocument.create()
    clean.addPage((await clean.copyPages(await PDFDocument.load(two.out), [0]))[0])
    const file = await inside(await clean.save())
    expect(file).not.toContain('Secret')
    expect(file).toContain('/MCID 3')
    expect(file).toContain('/MCID 4')
  })

  it('works on a page that is turned, and not on writing that is itself at a slant', async () => {
    const doc = await PDFDocument.load(await drawn('BT /F1 12 Tf 0 1 -1 0 100 50 Tm (Sideways page) Tj ET BT /F1 12 Tf 0.9 0.4 -0.4 0.9 200 50 Tm (Slanted) Tj ET'))
    expect((await linesOf(await doc.save())).lines.map((l) => l.fixed)).toEqual(['turned', 'turned'])
    doc.getPage(0).setRotation(degrees(90))
    const r = await edit(await doc.save(), 'Sideways page', 'Upright page')
    expect(r.after.lines.map((l) => [l.text, l.fixed])).toEqual([['Upright page', undefined], ['Slanted', 'turned']])
  })
})

describe('when the font lacks a letter', () => {
  it('writes the whole word in a standard font like it, says which letters, and goes back to the page’s own', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (Paid by Asha today) Tj ET BT /F1 12 Tf 50 200 Td (After) Tj ET')
    const before = await linesOf(bytes)
    // As in a font cut down to the letters in use.
    for (const f of Object.values(before.fonts)) f.letters = Object.fromEntries(Object.entries(f.letters).filter(([c]) => 'Paid by Asha today'.includes(c)))
    const doc = await PDFDocument.load(bytes)
    const outcome = await changeText(doc, 0, { line: before.lines[0], fonts: before.fonts, shows: before.shows, to: 'Paid by Ravi today' })
    expect(outcome).toMatchObject({ status: 'ok', missing: ['R', 'v'] })
    const after = await linesOf(await doc.save())
    expect(said(after)).toEqual(['Paid by Ravi today', 'After'])
    expect(after.lines[0].shows.map((s) => after.fonts[s.font].name)).toEqual(['Helvetica', 'Helvetica', 'Helvetica'])
    expect(places(after, 'Paid by Ravi today')).toEqual(places(before, 'Paid by Asha today'))
  })

  it('puts only the new letters in the other font when that can’t write the rest of the word', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (x500 only) Tj ET')
    const before = await linesOf(bytes)
    const [line] = before.lines
    // As in an invoice whose font has the rupee sign, which the standard fonts have not.
    line.letters[0].char = '₹'
    for (const f of Object.values(before.fonts)) f.letters = {}
    const doc = await PDFDocument.load(bytes)
    expect(await changeText(doc, 0, { line, fonts: before.fonts, shows: before.shows, to: '₹700 only' })).toMatchObject({ status: 'ok', missing: ['7'] })
    expect(said(await linesOf(await doc.save()))).toEqual(['x700 only'])
  })

  it('changes nothing, and names the letters, when no font at hand has them', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (Rs 500) Tj ET')
    const r = await edit(bytes, 'Rs 500', '₹ 500')
    expect(r.outcome).toEqual({ status: 'letters', missing: ['₹'] })
    expect(said(r.after)).toEqual(['Rs 500'])
  })
})

describe('when in doubt', () => {
  it('changes nothing if the page’s steps are not the ones that were read', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (Right) Tj ET')
    const read = await linesOf(bytes)
    for (const content of ['BT /F1 12 Tf (Wrong) Tj ET', 'BT /F1 12 Tf (Right) Tj (More) Tj ET', 'BT (Right', '', 'Tj']) {
      const doc = await PDFDocument.load(await drawn(content))
      expect(await changeText(doc, 0, { line: read.lines[0], fonts: read.fonts, shows: read.shows, to: 'Left' }), content).toEqual({ status: 'cannot' })
    }
  })
})
