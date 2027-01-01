// Edit text: the words of a line changed in the page's own drawing steps, with everything around them left where it was.
import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream, degrees } from '@cantoo/pdf-lib'
import { asAsked } from '../src/lib/textCheck'
import { changeText } from '../src/lib/textEdit'
import type { PageLines } from '../src/lib/textLines'
import type { Restyle } from '../src/lib/textPlan'
import { linesOf } from './helpers/lines'

/** Changes the line that says `from` and reads the page again. */
async function edit(bytes: Uint8Array, from: string, to: string) {
  const before = await linesOf(bytes)
  const line = before.lines.find((l) => l.text === from)
  if (!line) throw new Error(`No line says ${from}: ${before.lines.map((l) => l.text).join(' | ')}`)
  const doc = await PDFDocument.load(bytes)
  const outcome = await changeText(doc, 0, { lines: [line], fonts: before.fonts, shows: before.shows, view: before.view, to })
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

  it('isn’t put off by form fields and notes on the page', async () => {
    const doc = await PDFDocument.load(await drawn('BT /F1 12 Tf 50 250 Td (Full name) Tj ET'))
    const field = doc.getForm().createTextField('name')
    field.setText('Asha')
    field.addToPage(doc.getPage(0), { x: 50, y: 200, width: 100, height: 20 })
    const r = await edit(await doc.save(), 'Full name', 'Your name')
    expect(said(r.after)).toEqual(['Your name'])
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
    const outcome = await changeText(doc, 0, { lines: [before.lines[0]], fonts: before.fonts, shows: before.shows, view: before.view, to: 'Paid by Ravi today' })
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
    expect(await changeText(doc, 0, { lines: [line], fonts: before.fonts, shows: before.shows, view: before.view, to: '₹700 only' })).toMatchObject({ status: 'ok', missing: ['7'] })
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
      expect(await changeText(doc, 0, { lines: [read.lines[0]], fonts: read.fonts, shows: read.shows, view: read.view, to: 'Left' }), content).toEqual({ status: 'cannot' })
    }
  })
})

/** Moves or restyles the lines that say these things, and checks that nothing else on the page is any different. */
async function restyle(bytes: Uint8Array, texts: string[], style: Restyle, to?: string) {
  const before = await linesOf(bytes)
  const lines = texts.map((t) => before.lines.find((l) => l.text === t) ?? expect.fail(`No line says ${t}: ${said(before).join(' | ')}`))
  const doc = await PDFDocument.load(bytes)
  const outcome = await changeText(doc, 0, { lines, fonts: before.fonts, shows: before.shows, view: before.view, to, style })
  const out = await doc.save({ useObjectStreams: false })
  const after = await linesOf(out)
  if (outcome.status === 'ok') expect(asAsked(before, after, lines, { to, style }), 'as the app itself checks it').toBe(true)
  const now = (text: string) => after.lines.find((l) => l.text === text) ?? expect.fail(`No line says ${text} now: ${said(after).join(' | ')}`)
  return { outcome, before, after, lines, out, now }
}
const PAGE = 'BT /F1 12 Tf 50 250 Td (First line) Tj 0 -20 Td (Second line) Tj 0 -20 Td (Third line) Tj ET'

describe('moving a line', () => {
  it('goes as far as asked, at the same size and spacing, and everything else stays', async () => {
    const { outcome, now, lines, after } = await restyle(await drawn(PAGE), ['Second line'], { dx: 120.5, dy: -33 })
    expect(outcome).toMatchObject({ status: 'ok', missing: [], longer: 0 })
    const line = now('Second line')
    expect([line.x - lines[0].x, line.y - lines[0].y]).toEqual([expect.closeTo(120.5, 2), expect.closeTo(-33, 2)])
    expect([line.size, line.w]).toEqual([expect.closeTo(lines[0].size, 3), expect.closeTo(lines[0].w, 2)])
    expect(said(after)).toEqual(['First line', 'Third line', 'Second line'])
  })

  it('takes several along at once, and off the page’s own turn, size and frame', async () => {
    // As Word writes: each line in a frame of its own, which would cut it off anywhere else.
    const framed = (y: number, text: string) => `q 40 ${y - 4} 120 16 re W* n 0.5 0 0 0.5 10 20 cm BT /F1 24 Tf 1 0 0 1 80 ${(y - 20) * 2} Tm (${text}) Tj ET Q`
    const { now, lines, out } = await restyle(await drawn(`${framed(250, 'Dear Asha')} ${framed(230, 'Thank you')} ${framed(210, 'Regards')}`), ['Dear Asha', 'Regards'], { dx: 150, dy: 20 })
    for (const l of lines) expect([now(l.text).x - l.x, now(l.text).y - l.y, now(l.text).size]).toEqual([expect.closeTo(150, 2), expect.closeTo(20, 2), expect.closeTo(12, 3)])
    // Seen there, and no longer where they were.
    const { inkAt } = await import('./e2e/pdf')
    const spot = (l: { x: number; y: number }) => [(l.x + 3) / 400, (l.y - 4) / 300] as [number, number]
    expect(await inkAt(out, [spot(now('Dear Asha')), spot(now('Regards')), spot(lines[0]), spot(lines[1])])).toEqual([true, true, false, false])
  })

  it('works on a turned page, on writing at a slant, and on one that goes on from another', async () => {
    const doc = await PDFDocument.load(await drawn('BT /F1 12 Tf 0 1 -1 0 100 50 Tm (Sideways page) Tj ET BT /F1 12 Tf 0.9 0.4 -0.4 0.9 200 50 Tm (Slanted) Tj ET'))
    doc.getPage(0).setRotation(degrees(90))
    const turned = await restyle(await doc.save(), ['Sideways page'], { dx: 10, dy: 40, size: 24 })
    expect(turned.now('Sideways page').size).toBeCloseTo(24, 2)
    const slanted = await restyle(await drawn('BT /F1 12 Tf 50 250 Td (Level) Tj 0.9 0.4 -0.4 0.9 200 50 Tm (Slanted) Tj ET'), ['Slanted'], { dx: -60, dy: -30 })
    expect(slanted.now('Slanted')).toMatchObject({ x: expect.closeTo(slanted.lines[0].x - 60, 2), y: expect.closeTo(slanted.lines[0].y - 30, 2), fixed: 'turned' })
    // Nothing puts the second one in its place but the first.
    const followed = await restyle(await drawn('BT /F1 12 Tf 50 250 Td (Total) Tj [-4000 (450)] TJ ET'), ['Total'], { dy: 60 })
    expect(followed.after.lines[0]).toMatchObject({ text: '450', x: expect.closeTo(followed.before.lines[1].x, 2) })
  })

  it('leaves nothing behind when the same line is moved over and over', async () => {
    let bytes = await drawn(PAGE)
    const sizes: number[] = []
    for (let i = 0; i < 6; i++) {
      const r = await restyle(bytes, ['Second line'], { dx: 7, dy: 3 })
      bytes = r.out
      const content = await inside(bytes)
      sizes.push(content.match(/%Cf\{/g)!.length)
      expect(content.match(/%Cf\nq/g)).toHaveLength(1)
    }
    expect(sizes).toEqual([1, 1, 1, 1, 1, 1])
    const moved = (await linesOf(bytes)).lines.at(-1)!
    expect([moved.text, moved.x, moved.y]).toEqual(['Second line', expect.closeTo(50 + 42, 1), expect.closeTo(70 + 18, 1)])
  })

  it('keeps its frame whatever the page leaves open or ends too often', async () => {
    for (const content of [`Q Q 0.5 0 0 0.5 0 0 cm q 2 0 0 2 0 0 cm ${PAGE} q q`, `q 1 0 0 rg ${PAGE.replace(/ET$/, '')}`, `/P BMC ${PAGE} Q EMC EMC`]) {
      const { outcome, now, lines } = await restyle(await drawn(content), ['Third line'], { dx: 30 })
      expect(outcome.status, content).toBe('ok')
      expect(now('Third line').x - lines[0].x, content).toBeCloseTo(30, 2)
      expect(now('Third line').color, content).toBe(lines[0].color)
    }
  })
})

describe('giving a line another look', () => {
  it('changes its size from where it starts, and its colour', async () => {
    const { outcome, now, lines } = await restyle(await drawn(`0 0 1 rg ${PAGE}`), ['First line'], { size: 18, color: '#c81e1e' })
    expect(lines[0].color).toBe('#0000ff')
    expect(outcome).toMatchObject({ status: 'ok', longer: expect.closeTo(lines[0].w / 2, 2) })
    expect(now('First line')).toMatchObject({ x: expect.closeTo(lines[0].x, 2), y: expect.closeTo(lines[0].y, 2), size: expect.closeTo(18, 2), color: '#c81e1e' })
    expect(now('Second line').color).toBe('#0000ff')
  })

  it('keeps colours made for print, and settings asked for by name, as they were', async () => {
    const bytes = await drawn(`/CS0 cs 0.25 scn /GS0 gs 90 Tz 0.5 Tc ${PAGE}`, (doc, res) => {
      res.set(N('ColorSpace'), doc.context.obj({ CS0: ['Separation', 'Orange', 'DeviceCMYK', { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0.5, 1, 0], N: 1 }] }))
      res.set(N('ExtGState'), doc.context.obj({ GS0: { ca: 0.5 } }))
    })
    const { now, lines, out } = await restyle(bytes, ['Second line'], { dy: 9 })
    expect(now('Second line')).toMatchObject({ w: expect.closeTo(lines[0].w, 2), color: lines[0].color })
    const block = /%Cf\{[^]*%Cf\}/.exec(await inside(out))![0]
    for (const kept of ['/CS0 cs', '0.25 scn', '/GS0 gs', '90 Tz', '0.5 Tc']) expect(block).toContain(kept)
  })

  it('takes the bold of the same family when the page has it, with all the letters', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (Total due) Tj 0 -20 Td (plain) Tj /F3 12 Tf 0 -20 Td (Total due now) Tj ET', (doc, res) => {
      const font = (BaseFont: string) => doc.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont, Encoding: 'WinAnsiEncoding' })
      ;(res.lookup(N('Font')) as PDFDict).set(N('F3'), font('Helvetica-Bold'))
    })
    const { now, outcome, after } = await restyle(bytes, ['Total due'], { bold: true })
    expect(outcome).toMatchObject({ status: 'ok' })
    expect('standard' in outcome).toBe(false)
    expect(now('Total due').bold).toBe(true)
    expect(after.fonts[now('Total due').shows[0].font].name).toBe('Helvetica-Bold')
    const back = await restyle(await drawn('BT /F1 12 Tf 50 250 Td (Total due) Tj ET'), ['Total due'], { italic: true, bold: true })
    expect(back.now('Total due')).toMatchObject({ bold: true, italic: true })
  })

  it('thickens and slants the page’s own letters when there is no such font, and puts them right again', async () => {
    const one = await restyle(await drawn(`0 0.5 0 rg ${PAGE}`), ['First line'], { bold: true, italic: true })
    const made = one.now('First line')
    expect(made).toMatchObject({ bold: true, italic: true, size: expect.closeTo(12, 2), w: expect.closeTo(one.lines[0].w, 2), color: one.lines[0].color })
    expect(one.after.fonts[made.shows[0].font].name).toBe('Helvetica')
    const two = await restyle(one.out, ['First line'], { bold: false })
    expect(two.now('First line')).toMatchObject({ bold: false, italic: true })
    const three = await restyle(two.out, ['First line'], { italic: false })
    expect(three.now('First line')).toMatchObject({ bold: false, italic: false, x: expect.closeTo(50, 2), w: expect.closeTo(one.lines[0].w, 2) })
  })

  it('uses a standard font when one is chosen, or when bold letters are to be plain and the page has no others', async () => {
    const serif = await restyle(await drawn(PAGE), ['First line'], { family: 'serif', bold: true })
    expect(serif.outcome).toMatchObject({ status: 'ok', standard: true })
    expect(serif.after.fonts[serif.now('First line').shows[0].font].name).toBe('Times-Bold')
    const plain = await restyle(serif.out, ['First line'], { bold: false })
    expect(plain.outcome).toMatchObject({ status: 'ok', standard: true })
    expect(plain.after.fonts[plain.now('First line').shows[0].font].name).toBe('Times-Roman')
  })

  it('keeps a letter only the page’s font has in that font, and refuses when none has it', async () => {
    const bytes = await drawn('BT /F1 12 Tf 50 250 Td (x500 only) Tj ET')
    const before = await linesOf(bytes)
    const [line] = before.lines
    line.letters[0].char = '₹'
    line.text = '₹500 only'
    const ask = async (to?: string) => {
      const doc = await PDFDocument.load(bytes)
      return [await changeText(doc, 0, { lines: [line], fonts: before.fonts, shows: before.shows, view: before.view, to, style: { family: 'serif' } }), doc] as const
    }
    before.fonts[line.shows[0].font].letters['₹'] = [120, 500]
    const [outcome, doc] = await ask()
    expect(outcome).toMatchObject({ status: 'ok', standard: true })
    const after = await linesOf(await doc.save())
    expect(after.lines[0].shows.map((s) => after.fonts[s.font].name)).toEqual(['Helvetica', 'Times-Roman'])
    expect((await ask('€ or 字'))[0]).toEqual({ status: 'letters', missing: ['字'] })
  })

  it('changes the words and the look together', async () => {
    const r = await restyle(await drawn(PAGE), ['Second line'], { color: '#1d4ed8', dx: 5 }, 'Second and longer line')
    expect(r.outcome).toMatchObject({ status: 'ok', longer: expect.any(Number) })
    expect(r.now('Second and longer line')).toMatchObject({ color: '#1d4ed8', x: expect.closeTo(55, 2) })
    expect(said(r.after)).toEqual(['First line', 'Third line', 'Second and longer line'])
  })

  it('does nothing when it looks so already, and says no under a mask', async () => {
    expect((await restyle(await drawn(PAGE), ['First line'], { dx: 0, size: 12, bold: false })).outcome).toEqual({ status: 'same' })
    const masked = await drawn(`/GS1 gs ${PAGE}`, (doc, res) => res.set(N('ExtGState'), doc.context.obj({ GS1: { SMask: { S: 'Luminosity' } } })))
    expect((await restyle(masked, ['First line'], { dx: 5 })).outcome).toEqual({ status: 'cannot' })
  })
})

describe('what goes along with a line', () => {
  /** A tagged page with one paragraph of three lines. */
  const tagged = async () => {
    const doc = await PDFDocument.load(await drawn(`/P <</MCID 0>> BDC ${PAGE} EMC /Artifact BMC BT /F1 8 Tf 50 20 Td (Page 1) Tj ET EMC`))
    const { context } = doc
    const page = doc.getPage(0)
    const p = context.nextRef()
    const root = context.nextRef()
    const tree = context.register(context.obj({ Type: 'StructTreeRoot', K: [root], ParentTree: { Nums: [0, [p]] }, ParentTreeNextKey: 1 }))
    context.assign(root, context.obj({ Type: 'StructElem', S: 'Document', P: tree, K: [p] }))
    context.assign(p, context.obj({ Type: 'StructElem', S: 'P', P: root, K: [{ Type: 'MCR', Pg: page.ref, MCID: 0 }] }))
    page.node.set(N('StructParents'), context.obj(0))
    doc.catalog.set(N('StructTreeRoot'), tree)
    doc.catalog.set(N('MarkInfo'), context.obj({ Marked: true }))
    return doc.save()
  }
  const tree = async (bytes: Uint8Array) => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
    const page = await doc.getPage(1)
    const items = (await page.getTextContent({ includeMarkedContent: true })).items as { type?: string; id?: string; str?: string }[]
    const says: Record<string, string> = {}
    const open: string[] = []
    for (const i of items) {
      if (i.type?.startsWith('begin')) open.push(i.id ?? '')
      else if (i.type === 'endMarkedContent') open.pop()
      else if (i.str?.trim()) for (const id of open) if (id) says[id] = `${says[id] ?? ''}${i.str} `
    }
    const read = (n: { role?: string; id?: string; children?: unknown[] }): string => (n.id ? (says[n.id] ?? '') : (n.children ?? []).map((c) => read(c as never)).join(''))
    const text = read((await page.getStructTree()) as never)
    await doc.loadingTask.destroy()
    return text
  }

  it('stays in its paragraph for a screen reader, however often it is moved', async () => {
    const one = await restyle(await tagged(), ['Second line'], { dx: 100 })
    expect(await tree(one.out)).toBe('First line Third line Second line ')
    const two = await restyle(one.out, ['Second line'], { dy: 10 })
    expect(await tree(two.out)).toBe('First line Third line Second line ')
    expect((await inside(two.out)).match(/\/MCID \d/g)?.sort()).toEqual(['/MCID 0', '/MCID 0', '/MCID 1', '/MCID 1'])
    // Something that is no part of the text stays none.
    const three = await restyle(two.out, ['Page 1'], { dx: 9 })
    expect(await inside(three.out)).toMatch(/%Cf\{\n\/Artifact BMC q [^]*Page 1|%Cf\{\n\/Artifact BMC q/)
  })

  it('takes along what the file says the writing says, and leaves none of it behind', async () => {
    const bytes = await drawn(`/Span <</ActualText (Asha) /MCID 4>> BDC BT /F1 12 Tf 50 250 Td (Xyza) Tj ET EMC /OC /L1 BDC ${PAGE.replace('250', '200')} EMC`, (doc, res) => {
      res.set(N('Properties'), doc.context.obj({ L1: { Type: 'OCG', Name: PDFString.of('Notes') } }))
    })
    const { out } = await restyle(bytes, ['Xyza'], { dx: 40 })
    const file = await inside(out)
    expect(file.match(/ActualText/g)).toHaveLength(1)
    expect(file).toMatch(/%Cf\{[^]*\/Span <<\/ActualText \(Asha\) *>> BDC/)
    // What stood on a layer still does.
    const layer = await restyle(bytes, ['First line'], { dx: 40 })
    expect(await inside(layer.out)).toMatch(/%Cf\{\n\/OC \/L1 BDC q/)
    // Taken out, it says nothing any more.
    const gone = await restyle(bytes, ['Xyza'], {}, '')
    expect(await inside(gone.out)).not.toContain('Asha')
  })
})

describe('lines and boxes drawn with the words', () => {
  /** What is drawn on the page besides letters: every line and box, as left, top, right, bottom, with its colour. */
  const drawings = async (bytes: Uint8Array) => {
    const { walkPage } = await import('../src/lib/pageWalk')
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
    const page = await doc.getPage(1)
    const w = walkPage((await page.getOperatorList()) as never, pdfjs.OPS as never, page.getViewport({ scale: 1 }).transform)
    await doc.loadingTask.destroy()
    return [...w.rules.map((r) => [r.x1, r.y1, r.x2, r.y2, r.color] as const), ...w.fills.map((f) => [f.x, f.y, f.x + f.w, f.y + f.h, f.color] as const)].map(([a, b, c, d, color]) => `${[a, b, c, d].map((n) => n.toFixed(1)).join(' ')} ${color}`)
  }
  // "Read the terms today", with "the terms" underlined as Word does, struck through as a line, and marked behind. Helvetica at 10: widths known.
  const before = 'Read '
  const words = 'the terms'
  const wide = async (text: string) => {
    const doc = await PDFDocument.create()
    return (await doc.embedFont(StandardFonts.Helvetica)).widthOfTextAtSize(text, 10)
  }
  const page = async (more?: (doc: PDFDocument, res: PDFDict) => void) => {
    const [x, w] = [50 + (await wide(before)), await wide(words)]
    return drawn(`1 1 0 rg ${x} 197 ${w} 12 re f 0 0 1 rg BT /F1 10 Tf 50 200 Td (Read the terms today) Tj ET ${x} 198.5 ${w} 0.5 re f 1 0 0 RG 0.4 w ${x} 203 m ${x + w} 203 l S 0 G 20 100 m 380 100 l S`, more)
  }

  it('go where the words go, in size and colour too, and leave with them', async () => {
    const bytes = await page()
    const [x, w] = [50 + (await wide(before)), await wide(words)]
    const at = (l: number, t: number, r: number, b: number, color: string) => `${[l, t, r, b].map((n) => n.toFixed(1)).join(' ')} ${color}`
    const border = at(20, 200, 380, 200, '#000000')
    expect(await drawings(bytes)).toEqual([at(x, 101.25, x + w, 101.25, '#0000ff'), at(x, 97, x + w, 97, '#ff0000'), border, at(x, 91, x + w, 103, '#ffff00')])
    const moved = await restyle(bytes, ['Read the terms today'], { dx: 20, dy: 30 })
    expect(await drawings(moved.out)).toEqual([border, at(x + 20, 131.25, x + w + 20, 131.25, '#0000ff'), at(x + 20, 127, x + w + 20, 127, '#ff0000'), at(x + 20, 121, x + w + 20, 133, '#ffff00')])
    // Twice as large from where the line starts; the underline had the colour of the words and the other line its own.
    const large = await restyle(moved.out, ['Read the terms today'], { size: 20, color: '#15803d' })
    const far = (n: number) => 70 + (n - 50) * 2
    expect(await drawings(large.out)).toEqual([border, at(far(x), 132.5, far(x + w), 132.5, '#15803d'), at(far(x), 124, far(x + w), 124, '#ff0000'), at(far(x), 112, far(x + w), 136, '#ffff00')])
    const gone = await restyle(large.out, ['Read the terms today'], {}, '')
    expect(await drawings(gone.out)).toEqual([border])
  })

  it('grow and move along when the words change', async () => {
    const bytes = await page()
    const [x, w] = [50 + (await wide(before)), await wide(words)]
    const more = async (from: string, to: string) => (await wide(to)) - (await wide(from))
    const spans = async (to: string) => (await drawings((await edit(bytes, 'Read the terms today', to)).out)).slice(0, 2).map((d) => d.split(' ').filter((_, i) => i === 0 || i === 2).map(Number))
    const near = (l: number, r: number) => [expect.closeTo(l, 0), expect.closeTo(r, 0)]
    // In the words underlined, in those before them, and in those after.
    expect((await spans('Read the new terms today'))[0]).toEqual(near(x, x + w + (await more('', 'new '))))
    const earlier = await more('Read', 'Please read')
    expect((await spans('Please read the terms today'))[0]).toEqual(near(x + earlier, x + w + earlier))
    expect((await spans('Read the terms tomorrow'))[0]).toEqual(near(x, x + w))
    // In another font the whole line is as wide as it is there.
    const serif = await restyle(bytes, ['Read the terms today'], { family: 'serif' })
    const line = serif.now('Read the terms today')
    const [rule] = await drawings(serif.out).then((d) => d.filter((r) => r.endsWith('#0000ff')))
    const [l, , r] = rule.split(' ').map(Number)
    expect([l, r]).toEqual([expect.closeTo(line.letters[5].x, -1), expect.closeTo(line.letters[13].x + line.letters[13].w, -1)])
  })

  it('a link on the words goes along, and is gone from the file with them', async () => {
    const [x, w] = [50 + (await wide(before)), await wide(words)]
    const bytes = await page((doc) => {
      const link = (Rect: number[], URI: string) => doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect, QuadPoints: [Rect[0], Rect[3], Rect[2], Rect[3], Rect[0], Rect[1], Rect[2], Rect[1]], A: { S: 'URI', URI: PDFString.of(URI) } }))
      doc.getPage(0).node.set(N('Annots'), doc.context.obj([link([x, 198, x + w, 210], 'https://example.org/terms'), link([20, 20, 60, 30], 'https://example.org/other')]))
    })
    const read = async (b: Uint8Array) => {
      const list = (await PDFDocument.load(b)).getPage(0).node.Annots()!
      return Array.from({ length: list.size() }, (_, i) => list.lookup(i, PDFDict).lookup(N('Rect'), PDFArray).asArray().map((n) => Math.round(Number(String(n)))))
    }
    const moved = await restyle(bytes, ['Read the terms today'], { dx: 20, dy: 30 })
    expect(await read(moved.out)).toEqual([[x + 20, 168, x + w + 20, 180].map(Math.round), [20, 20, 60, 30]])
    const gone = await restyle(bytes, ['Read the terms today'], {}, '')
    expect(await read(gone.out)).toEqual([[20, 20, 60, 30]])
    expect(await inside(gone.out)).not.toContain('example.org/terms')
  })
})
