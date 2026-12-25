// Saving pages as Word or Excel, from the pages that are open to the file, with a stand-in only for the export engine and
// for the canvas. And what the person is told about the result.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { strFromU8, unzipSync } from 'fflate'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const runJob = vi.fn()
vi.mock('../src/lib/engine', () => ({ runJob: (...a: unknown[]) => runJob(...a), getWorker: () => {}, forgetSources: () => {}, marksOf: async () => null }))
vi.mock('../src/lib/pdf', () => ({
  loadPdfEngine: async () => pdfjs,
  withPdf: async (bytes: Uint8Array, step: (use: (one: (doc: unknown) => unknown) => unknown) => unknown) => {
    const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true }).promise
    return step((one) => one(doc))
  },
  releaseSource: () => {},
}))
;(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false })
const { toOffice, describeOffice } = await import('../src/lib/office')
const { useStore } = await import('../src/lib/store')
const { cancelWork, isCancelled } = await import('../src/lib/cancel')

const result = { name: 'a.docx', bytes: new Uint8Array(1), pages: 3, tables: 0, scans: 0, redacted: 0, drawings: 0, turned: 0, unread: 0 }

beforeEach(async () => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const rows of [[['Item', 'Price'], ['Pens', '10.50'], ['Clips', '35.25'], ['Paper', '240.00']], []]) {
    const page = doc.addPage([600, 800])
    rows.forEach((r, i) => r.forEach((t, k) => page.drawText(t, { x: 60 + k * 200, y: 700 - i * 16, size: 11, font })))
    for (let i = 0; i <= rows.length && rows.length; i++) page.drawLine({ start: { x: 56, y: 712 - i * 16 }, end: { x: 400, y: 712 - i * 16 } })
  }
  const bytes = await doc.save()
  runJob.mockReset()
  runJob.mockResolvedValue({ files: [{ name: 'report.pdf', bytes }] })
  useStore.setState({ sources: { a: { id: 'a', name: 'report', kind: 'pdf', bytes, pageCount: 2 } }, pages: [0, 1].map((index) => ({ id: `p${index}`, sourceId: 'a', index, rotation: 0 as const })), selected: new Set(), toast: null, busy: null })
})

describe('making the file', () => {
  it('reads an export with everything done to the pages, never the file as it was', async () => {
    const made = (await toOffice('excel'))!
    expect(runJob).toHaveBeenCalledWith('merge', useStore.getState().pages, 'report', { flatten: true })
    expect(made).toMatchObject({ name: 'report.xlsx', pages: 2, tables: 1, scans: 0, redacted: 0 })
    expect(strFromU8(unzipSync(made.bytes!)['xl/worksheets/sheet1.xml'])).toContain('<v>240</v>')
    expect(useStore.getState().busy).toBeNull()
  })
  it('a page with a redaction gives Excel nothing, whatever can still be read on it', async () => {
    useStore.setState((s) => ({ pages: s.pages.map((p, i) => (i ? p : { ...p, marks: [{ id: 'm', kind: 'redact', x: 0.1, y: 0.1, w: 0.1, h: 0.1 }] as never })) }))
    const made = (await toOffice('excel'))!
    expect(made).toMatchObject({ redacted: 1, tables: 0, bytes: null })
  })
  it('does nothing while something else is going on, or with no pages', async () => {
    useStore.setState({ busy: 'Exporting' })
    expect(await toOffice('word')).toBeNull()
    useStore.setState({ busy: null, pages: [] })
    expect(await toOffice('word')).toBeNull()
    expect(runJob).not.toHaveBeenCalled()
  })
  it('Cancel stops it', async () => {
    runJob.mockImplementation(async () => (cancelWork(), { files: [{ bytes: new Uint8Array(await useStore.getState().sources.a.bytes) }] }))
    await expect(toOffice('excel')).rejects.toSatisfy(isCancelled)
    expect(useStore.getState().busy).toBeNull()
  })
  it.each([['as it starts to write the file', 0], ['while the file is being written', 1]])('Cancel stops it %s', async (_when, later) => {
    let wrote = false
    const stop = useStore.subscribe((s) => {
      if (wrote || !s.busy?.startsWith('Writing')) return
      wrote = true
      setTimeout(() => (later ? setTimeout(cancelWork) : cancelWork()))
    })
    await expect(toOffice('word').finally(stop)).rejects.toSatisfy(isCancelled)
    expect([wrote, useStore.getState().busy]).toEqual([true, null])
    expect((await toOffice('word'))!.bytes).not.toBeNull() // and it can be done again
  })
})

describe('what is said about it', () => {
  it('nothing, when there is nothing to say', () => {
    expect(describeOffice('word', result)).toEqual([])
  })
  it('one of each, and several', () => {
    expect(describeOffice('word', { ...result, tables: 1, scans: 1, redacted: 1, drawings: 1, turned: 5, unread: 1 })).toEqual([
      '1 table found.',
      '1 page is a scan or a picture, so it went in as a picture. Run Read text in scans first to get words you can edit.',
      '1 page has redactions, so it went in as a picture.',
      '1 drawing or chart is in it as a picture.',
      'Words written sideways or at a slant were left out.',
      '1 sign was left out, because the PDF doesn’t say which letter it is.',
    ])
    expect(describeOffice('excel', { ...result, tables: 2, scans: 2, redacted: 2, drawings: 2, unread: 3 })).toEqual([
      '2 tables found.',
      '2 pages are scans or pictures, so they were skipped. Run Read text in scans first to get words you can edit.',
      '2 pages have redactions, so they were skipped.',
      '3 signs were left out, because the PDF doesn’t say which letters they are.',
    ])
  })
  it('no tables, and what to do about it', () => {
    expect(describeOffice('excel', { ...result, bytes: null })[0]).toContain('No tables were found')
    expect(describeOffice('excel', { ...result, bytes: null, scans: 3 })).toEqual(['These pages are scans or pictures, with no words in them to read yet. Run Read text in scans first, then try again.'])
  })
})
