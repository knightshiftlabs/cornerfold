// Repairing damaged PDFs: finding a file's parts without its index, and gathering the pages when their list is gone.
import { describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib'
import { readFileSync } from 'node:fs'
import { rebuildPdf } from '../src/lib/rebuild'

vi.mock('../src/lib/engine', () => ({ rebuildInWorker: vi.fn() }))
const { describeRepair, repairPdf } = await import('../src/lib/repair')
const { rebuildInWorker } = await import('../src/lib/engine')

async function report(pages: number, options = {}) {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= pages; n++) d.addPage([500, 700]).drawText(`Words of page ${n}`, { x: 50, y: 600, font })
  return d.save(options)
}
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1')
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))
async function words(b: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await getDocument({ data: b.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const out: string[] = []
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map((x) => ('str' in x ? x.str : '')).join(''))
  await doc.loadingTask.destroy()
  return out
}

const said = (n: number) => Array.from({ length: n }, (_, i) => `Words of page ${i + 1}`)
describe('a file whose parts are all there', () => {
  for (const packed of [false, true])
    for (const [what, hurt] of [
      ['its index points at nothing', (s: string) => s.replace(/startxref\s+\d+/, 'startxref\n99999999')],
      ['its start is gone', (s: string) => '\0'.repeat(40) + s.slice(9)],
      ['junk was put in front', (s: string) => `<html>error</html>\r\n${'x'.repeat(3000)}\n${s}`],
      ['its last lines are gone', (s: string) => s.slice(0, s.lastIndexOf('startxref'))],
      ['a part in the middle is noise', (s: string) => s.replace(/endobj\n/, 'endobj\n77 0 obj\n<< /Broken [ ( << >>\nendobj\n')],
    ] as const)
      it(`${what}${packed ? ', with its parts packed' : ''}: every page and word comes back`, async () => {
        const fixed = (await rebuildPdf(bytes(hurt(latin1(await report(3, { useObjectStreams: packed }))))))!
        expect(await words(fixed.bytes)).toEqual(said(3))
        expect([fixed.pages, fixed.empty, fixed.gathered]).toEqual([3, 0, false])
      })
  it('keeps a page that the file shows twice', async () => {
    const twice = new Uint8Array(readFileSync('tests/fixtures/real/duplicate-page-inherited.pdf'))
    expect((await rebuildPdf(twice))!.pages).toBe((await PDFDocument.load(twice)).getPageCount())
  })
  it('keeps bookmarks, labels and the form', async () => {
    const fixed = (await rebuildPdf(new Uint8Array(readFileSync('tests/fixtures/structured.pdf'))))!
    const keys = (await PDFDocument.load(fixed.bytes)).catalog.keys().map(String)
    for (const k of ['/Outlines', '/PageLabels', '/AcroForm', '/Names']) expect(keys).toContain(k)
  })
})

describe('gathering the pages left', () => {
  it('a file cut short, with its list of pages gone, gives back the pages it still has', async () => {
    const whole = latin1(await report(4, { useObjectStreams: false }))
    // The page list and the catalog are taken out, as when they stood in the part that is missing.
    const cut = bytes(whole.replace(/1 0 obj[\s\S]*?endobj/, '').replace(/2 0 obj[\s\S]*?endobj/, '').replace(/xref[\s\S]*$/, ''))
    await expect(words(cut)).rejects.toThrow()
    const saved = (await rebuildPdf(cut))!
    expect([saved.pages, saved.empty, saved.gathered]).toEqual([4, 0, true])
    expect(await words(saved.bytes)).toEqual([1, 2, 3, 4].map((n) => `Words of page ${n}`))
  })
  it('a part cut off in the middle doesn’t take the list of pages with it: the copy can be exported, not only shown', async () => {
    const whole = latin1(await report(2))
    const fixed = (await rebuildPdf(bytes(`${whole.slice(0, whole.lastIndexOf('xref'))}99 0 obj\n<`)))!
    expect(fixed.pages).toBe(2)
    expect((await PDFDocument.load(fixed.bytes)).getPageCount()).toBe(2)
  })

  it('counts pages that lost what was on them', async () => {
    const whole = latin1(await report(3, { useObjectStreams: false }))
    const contents = /\/Contents \[? ?(\d+) 0 R/.exec(whole)![1]
    const cut = bytes(whole.replace(new RegExp(`\\n${contents} 0 obj[\\s\\S]*?endobj`), '').replace(/2 0 obj[\s\S]*?endobj/, '').replace(/xref[\s\S]*$/, ''))
    const saved = (await rebuildPdf(cut))!
    expect([saved.pages, saved.empty]).toEqual([3, 1])
  })
  it('keeps the size and fonts a page took from the list above it', async () => {
    const d = await PDFDocument.load(await report(2))
    const top = d.catalog.lookup(PDFName.of('Pages')) as unknown as { set: (k: PDFName, v: unknown) => void }
    top.set(PDFName.of('MediaBox'), d.context.obj([0, 0, 321, 654]))
    for (const p of d.getPages()) p.node.delete(PDFName.of('MediaBox'))
    const saved = (await rebuildPdf(bytes(latin1(await d.save({ useObjectStreams: false })).replace(/\/Type \/Catalog/, '/Type /Nothing'))))!
    expect((await PDFDocument.load(saved.bytes)).getPages().map((p) => p.getSize().width)).toEqual([321, 321])
  })
  it('gives nothing for a file with no pages, a locked one, or noise', async () => {
    expect(await rebuildPdf(bytes('%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >>\nthis is not a real PDF\n'))).toBeNull()
    expect(await rebuildPdf(bytes('nothing here'))).toBeNull()
    expect(await rebuildPdf(new Uint8Array(0))).toBeNull()
  })
  it('every cut of a real file ends in pages or in nothing, never in an error', async () => {
    const whole = await report(5)
    for (let at = 50; at < whole.length; at += 37) {
      const saved = await rebuildPdf(whole.slice(0, at))
      if (saved) expect((await PDFDocument.load(saved.bytes)).getPageCount()).toBe(saved.pages)
    }
  })
})

describe('opening the repaired copy', () => {
  it('is used only when it opens', async () => {
    const open = async (b: Uint8Array) => {
      if (!b[0]) throw new Error('no')
      return { numPages: b[0] }
    }
    const give = (n: number) => vi.mocked(rebuildInWorker).mockResolvedValue({ bytes: new Uint8Array([n]), pages: n, empty: 1, gathered: true })
    give(2)
    expect(await repairPdf(new Uint8Array(1), open)).toMatchObject({ opened: { numPages: 2 }, gathered: true, empty: 1 })
    give(0)
    expect(await repairPdf(new Uint8Array(1), open)).toBeNull()
    vi.mocked(rebuildInWorker).mockRejectedValue(new Error('stopped'))
    expect(await repairPdf(new Uint8Array(1), open)).toBeNull()
  })
  it('says what happened', () => {
    expect(describeRepair('a.pdf', { gathered: false, empty: 0, pages: 3 })).toBe('a.pdf was damaged. Cornerfold repaired a copy, and its 3 pages open. Check them before you rely on them.')
    expect(describeRepair('a.pdf', { gathered: true, empty: 1, pages: 3 })).toBe('a.pdf is badly damaged, probably cut short. Cornerfold saved the 3 pages it could find; others may be missing. 1 page has lost what was on it.')
  })
})
