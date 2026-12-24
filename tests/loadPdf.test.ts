// Loading a PDF the way readers see it: objects that a later update in the file deleted stay deleted.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { PDFDocument, PDFRawStream, PDFRef } from '@cantoo/pdf-lib'
import { scanPdf } from './helpers/fixtures'
import { zlibSync } from 'fflate'
import { deletedObjectNumbers, loadPdf } from '../src/lib/loadPdf'

const real = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/real/${name}`))
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))

/** A one-page PDF whose page shows "Potato" from object 4, ending at its first %%EOF, with where its index starts. */
function base() {
  const whole = new TextDecoder('latin1').decode(real('incremental-3.pdf'))
  const end = whole.indexOf('%%EOF') + '%%EOF\n'.length
  return { text: whole.slice(0, end), startxref: 556 }
}

/** The base file plus one update, written as an index stream that marks object 4 free (optionally PNG-predicted). */
function deletedByIndexStream(predicted: boolean) {
  const { text, startxref } = base()
  const rows = [[0, 0, 1]] // type 0 (free), next free object 0, generation 1
  let data: Uint8Array
  let parms = ''
  if (predicted) {
    // PNG "Up" predictor: each row starts with filter byte 2 and stores the difference from the row above.
    data = zlibSync(Uint8Array.from(rows.flatMap((r) => [2, ...r])))
    parms = ' /DecodeParms << /Columns 3 /Predictor 12 >>'
  } else data = zlibSync(Uint8Array.from(rows.flat()))
  const offset = text.length
  const head = `8 0 obj\n<< /Type /XRef /W [1 1 1] /Index [4 1] /Size 9 /Root 1 0 R /Prev ${startxref} /Filter /FlateDecode${parms} /Length ${data.length} >>\nstream\n`
  const tail = `\nendstream\nendobj\nstartxref\n${offset}\n%%EOF\n`
  return new Uint8Array([...latin1(text + head), ...data, ...latin1(tail)])
}

const pageText = async (bytes: Uint8Array) => {
  const doc = await loadPdf(bytes)
  const out = await PDFDocument.create()
  out.addPage((await out.copyPages(doc, [0]))[0])
  return new TextDecoder('latin1').decode(await out.save({ useObjectStreams: false }))
}

describe('objects a later update deleted', () => {
  it('are found in a classic index table, and stay out of anything made from the file', async () => {
    const bytes = real('incremental-3.pdf')
    expect([...deletedObjectNumbers(await PDFDocument.load(bytes), bytes)]).toEqual([4])
    const doc = await loadPdf(bytes)
    expect(doc.context.lookup(PDFRef.of(4))).toBeUndefined()
    expect(await pageText(bytes)).not.toContain('Potato')
  })

  it('are found in an index stream, with or without the PNG predictor index streams are usually stored with', async () => {
    for (const predicted of [false, true]) {
      const bytes = deletedByIndexStream(predicted)
      expect([...deletedObjectNumbers(await PDFDocument.load(bytes), bytes)], `predicted: ${predicted}`).toEqual([4])
      expect(await pageText(bytes)).not.toContain('Potato')
    }
  })

  it('without the deletion, the same page keeps its text (the check above is a real one)', async () => {
    const { text } = base()
    expect(await pageText(latin1(text))).toContain('Potato')
  })

  it('an object deleted and then written again in a later update is kept', async () => {
    const { text, startxref } = base()
    const freed = `xref\n0 1\n0000000004 65535 f \n4 1\n0000000000 00001 f \ntrailer << /Size 7 /Root 1 0 R /Prev ${startxref} >>\nstartxref\n${text.length}\n%%EOF\n`
    const first = text + freed
    const again = `4 1 obj\n<< /Length 41 >>\nstream\nBT /F1 24 Tf 72 720 Td (Tomato) Tj ET\nendstream\nendobj\n`
    const index = `xref\n0 1\n0000000000 65535 f \n4 1\n${String(first.length).padStart(10, '0')} 00001 n \ntrailer << /Size 7 /Root 1 0 R /Prev ${text.length} >>\nstartxref\n${first.length + again.length}\n%%EOF\n`
    const bytes = latin1(first + again + index)
    expect(deletedObjectNumbers(await PDFDocument.load(bytes), bytes).size).toBe(0)
  })

  it('leaves alone every real-world file that deletes nothing, including linearized and hybrid-index ones', async () => {
    const deleting = new Set(['incremental-3.pdf', 'append-xref-loop.pdf'])
    for (const name of readdirSync('tests/fixtures/real').filter((f) => f.endsWith('.pdf') && !deleting.has(f))) {
      const bytes = real(name)
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
      expect(deletedObjectNumbers(doc, bytes).size, name).toBe(0)
    }
  })
})

describe('memory: pictures are not copied while a file is read and its pages copied', () => {
  it('a stream read from the file is a view of the file’s own bytes, not a copy', async () => {
    const bytes = await scanPdf(2)
    const doc = await loadPdf(bytes)
    const streams = [...doc.context.enumerateIndirectObjects()].map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream)
    expect(streams.length).toBeGreaterThan(0)
    for (const s of streams) expect(s.getContents().buffer).toBe(bytes.buffer)
  })

  it('pages copied into an export share the pictures’ bytes, and exporting leaves the file’s bytes unchanged', async () => {
    const bytes = await scanPdf(2)
    const before = Buffer.from(bytes).toString('base64')
    const src = await loadPdf(bytes)
    const out = await PDFDocument.create()
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p)
    const copied = [...out.context.enumerateIndirectObjects()].map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream)
    expect(copied.some((s) => s.getContents().buffer === bytes.buffer)).toBe(true)
    const saved = await out.save()
    expect(Buffer.from(bytes).toString('base64')).toBe(before)
    // The export reads back with the same pages and the same picture bytes.
    const again = await PDFDocument.load(saved)
    expect(again.getPageCount()).toBe(src.getPageCount())
    const size = (d: PDFDocument) => [...d.context.enumerateIndirectObjects()].map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream).reduce((n, s) => n + s.getContents().length, 0)
    expect(size(again)).toBeGreaterThanOrEqual(copied.reduce((n, s) => n + s.getContents().length, 0) * 0.99)
  })

  it('finds deletions in a file full of bytes above 127 (pictures), as before', async () => {
    const bytes = await scanPdf(1)
    const doc = await PDFDocument.load(bytes)
    expect(deletedObjectNumbers(doc, bytes).size).toBe(0)
  })
})

describe('an index that claims far more than it holds', () => {
  // A file with its index in a stream, with one number in that index changed. Before the fix each of these counted for minutes.
  const claims = async (from: RegExp, to: string) => {
    const d = await PDFDocument.create()
    d.addPage([200, 300])
    const text = Buffer.from(await d.save()).toString('latin1')
    expect(text).toMatch(from)
    return new Uint8Array(Buffer.from(text.replace(from, to), 'latin1'))
  }
  for (const [what, from, to] of [
    ['entries of a hundred billion bytes', /\/W \[ 1/, '/W [ 99999999999'],
    ['a hundred billion entries', /\/Index \[ 0 \d+ \]/, '/Index [ 0 99999999999 ]'],
    ['a hundred billion entries of no size', /\/W \[ \d+ \d+ \d+ \]\n\/Index \[ 0 \d+ \]/, '/W [ 0 0 0 ]\n/Index [ 0 99999999999 ]'],
  ] as const)
    it(`${what}: opens at once`, async () => {
      const t = performance.now()
      expect((await loadPdf(await claims(from, to))).getPageCount()).toBe(1)
      expect(performance.now() - t).toBeLessThan(3000)
    }, 10_000)
})
