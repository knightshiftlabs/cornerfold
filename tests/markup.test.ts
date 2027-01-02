// Highlights, outlines and freehand lines, and headers and footers: the geometry, and what reaches the PDF.
import { describe, expect, it } from 'vitest'
import { PDFDocument, decodePDFRawStream, degrees, type PDFRawStream } from '@cantoo/pdf-lib'
import { areaBetween, penStroke, type Mark } from '../src/lib/marks'
import { drawMarks, markContext } from '../src/lib/markDraw'
import { planRepeat, sameMark } from '../src/lib/repeat'
import { applyStamps } from '../src/lib/stamp'
import { bandText, bandsEmpty, fillBand, type Band, type BandOptions } from '../src/lib/stampText'
import { pdfText } from './helpers/word'

describe('drawing on the page', () => {
  it('an area is the same whichever corner it was dragged from, and stays on the page', () => {
    const a = areaBetween([0.2, 0.3], [0.5, 0.4])
    const b = areaBetween([0.5, 0.4], [0.2, 0.3])
    expect(a).toEqual(b)
    expect(a.w).toBeCloseTo(0.3)
    expect(areaBetween([-1, 0.5], [2, 3])).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 })
  })

  it('a freehand line keeps every point, as fractions of its own box', () => {
    const path: [number, number][] = [[0.2, 0.2], [0.4, 0.3], [0.3, 0.6]]
    const s = penStroke(path)
    expect(s.points.map(([x, y]) => [s.x + x * s.w, s.y + y * s.h]).flat().map((n) => +n.toFixed(6))).toEqual(path.flat())
    // A dot and a dead straight line have no width or height, and must still be usable numbers.
    for (const p of [penStroke([[0.5, 0.5]]), penStroke([[0.1, 0.5], [0.9, 0.5]])]) expect(p.points.flat().every(Number.isFinite)).toBe(true)
  })

  it('tells marks of the new kinds apart, so a copy is only skipped where the same one is', () => {
    const hl: Mark = { id: 'a', kind: 'highlight', x: 0.1, y: 0.1, w: 0.3, h: 0.02 }
    expect(sameMark(hl, { ...hl, id: 'b' })).toBe(true)
    expect(sameMark(hl, { ...hl, id: 'b', w: 0.5 })).toBe(false)
    expect(sameMark(hl, { ...hl, id: 'b', kind: 'outline' })).toBe(false)
    expect(sameMark({ ...hl, kind: 'outline' }, { ...hl, kind: 'outline', round: true })).toBe(false)
    expect(['Check this', 'Done'].map((text) => sameMark({ id: 'a', kind: 'note', x: 0.1, y: 0.1, text: 'Done' }, { id: 'b', kind: 'note', x: 0.1, y: 0.1, text }))).toEqual([false, true])
    expect(planRepeat(hl, [600, 800], [{ id: 'p', number: 2, size: [600, 800], marks: [{ ...hl, w: 0.6 }] }], () => 'n').added.p).toHaveLength(1)
  })

  it('a highlight is multiplied into the page, so the words under it stay readable; lines and outlines are drawn in red', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([600, 800])
    const ctx = markContext(doc, new Map())
    await drawMarks(page, [
      { id: '1', kind: 'highlight', x: 0.1, y: 0.1, w: 0.5, h: 0.05 },
      { id: '2', kind: 'outline', x: 0.1, y: 0.3, w: 0.5, h: 0.1 },
      { id: '3', kind: 'pen', ...penStroke([[0.1, 0.5], [0.5, 0.6], [0.7, 0.5]]) },
    ], ctx)
    const back = await PDFDocument.load(await doc.save({ useObjectStreams: false }))
    const raw = back.context.enumerateIndirectObjects().map(([, o]) => String(o)).join('\n')
    expect(raw).toContain('/BM /Multiply')
    const content = back.context.enumerateIndirectObjects().flatMap(([, o]) => ('contents' in (o as object) ? [new TextDecoder('latin1').decode(decodePDFRawStream(o as PDFRawStream).decode())] : [])).join('\n')
    expect(content.match(/0\.8196\d* 0\.1607\d* 0\.1411\d* RG/g)).toHaveLength(2)
  })
})

describe('headers and footers', () => {
  const none: Band = { left: '', center: '', right: '' }
  const o = (part: Partial<BandOptions>): BandOptions => ({ header: none, footer: none, size: 10, skipFirst: false, ...part })
  async function stamped(bands: BandOptions, pages = 2, rotate = 0) {
    const doc = await PDFDocument.create()
    for (let i = 0; i < pages; i++) doc.addPage([400, 600]).setRotation(degrees(rotate))
    await applyStamps(doc, { bands })
    return pdfText(await doc.save())
  }

  it('fills in the date and file name first, and the page numbers on each page', () => {
    const b = fillBand({ left: '{File}', center: ' {date} ', right: 'Page {page} of {pages}' }, { date: '24 December 2026', file: 'Lease' })
    expect(b).toEqual({ left: 'Lease', center: '24 December 2026', right: 'Page {page} of {pages}' })
    expect(bandText(b.right, 3, 9)).toBe('Page 3 of 9')
    expect(bandText('{other} {page}', 1, 1)).toBe('{other} 1')
  })

  it('a file name with a token or a "$&" in it is written as it is, not filled in again', () => {
    expect(fillBand({ ...none, left: '{file}' }, { date: 'D', file: '$& {date}' }).left).toBe('$& {date}')
  })

  it('knows when there is nothing to write', () => {
    expect(bandsEmpty(o({}))).toBe(true)
    expect(bandsEmpty(o({ footer: { ...none, left: '  ' } }))).toBe(true)
    expect(bandsEmpty(o({ footer: { ...none, left: 'x' } }))).toBe(false)
  })

  it('writes them on every page, turned pages too, and can leave a cover alone', async () => {
    const text = JSON.stringify(await stamped(o({ header: { ...none, left: 'Private' }, footer: { ...none, right: 'Page {page} of {pages}' } })))
    expect(text).toContain('Private')
    expect(text).toContain('Page 1 of 2')
    expect(text).toContain('Page 2 of 2')
    expect(JSON.stringify(await stamped(o({ header: { ...none, center: 'Turned' } }), 1, 90))).toContain('Turned')
    const covered = JSON.stringify(await stamped(o({ footer: { ...none, right: 'Page {page} of {pages}' }, skipFirst: true })))
    expect(covered).not.toContain('Page 1 of 2')
    expect(covered).toContain('Page 2 of 2')
  })
})
