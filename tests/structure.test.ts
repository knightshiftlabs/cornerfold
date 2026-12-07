// Bookmarks, page labels, attachments and links, rebuilt for the pages a new file actually has, through the
// export engine exactly as the app runs it; and nothing from a page left out stays in the file.
//
// tests/fixtures/structured.pdf (made with ReportLab and pikepdf, see the audit notes in the changelog): 6 pages,
// a bookmark per chapter (chapter 2's title holds SECRET-4471), labels i, ii, then 1, 2, 3, 4; page 1 links to page
// 3, page 2 links to a website; page 3 has its own turn, page 4 a crop; a note, a form field and an attached file.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { textPdf } from './helpers/fixtures'

type Msg = { id: number; ok: boolean; files?: { name: string; bytes: Uint8Array }[]; error?: string }
const received: Msg[] = []
let handler: (e: { data: unknown }) => Promise<void>
const fakeSelf = { postMessage: (m: Msg, transfer: Transferable[] = []) => received.push(structuredClone(m, { transfer })) }
beforeAll(async () => {
  installBrowserImageApis()
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  await import('../src/lib/worker')
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage
})

let seq = 1000
type Src = { id: string; kind: 'pdf'; pageCount: number; bytes: Uint8Array; name: string }
const src = (bytes: Uint8Array, pageCount: number, name: string): Src => ({ id: `t${++seq}`, kind: 'pdf', pageCount, bytes, name })
const pick = (s: Src, indices: number[]) => indices.map((index) => ({ sourceId: s.id, index, rotation: 0 }))
async function merge(p: ReturnType<typeof pick>, sources: Src[]) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  await handler({ data: { id: ++seq, op: 'merge', name: 'out', pages: p, sources } })
  if (!received[0].ok) throw new Error(received[0].error)
  return received[0].files![0].bytes
}

const N = PDFName.of
const str = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '')
const structured = () => src(readFileSync('tests/fixtures/structured.pdf'), 6, 'Report')

/** Bookmarks as [title, page number (1-based) or null, children]. */
function outline(doc: PDFDocument) {
  const index = new Map(doc.getPages().map((p, i) => [p.ref.toString(), i + 1]))
  const walk = (first: unknown): unknown[] => {
    const out: unknown[] = []
    let ref = first
    while (ref instanceof PDFRef) {
      const item = doc.context.lookup(ref) as PDFDict
      const dest = item.lookup(N('Dest'))
      const page = dest instanceof PDFArray ? (index.get(dest.get(0).toString()) ?? 'MISSING') : null
      const kids = walk(item.get(N('First')))
      out.push(kids.length ? [str(item.get(N('Title'))), page, kids] : [str(item.get(N('Title'))), page])
      ref = item.get(N('Next'))
    }
    return out
  }
  const root = doc.catalog.lookup(N('Outlines'))
  return root instanceof PDFDict ? walk(root.get(N('First'))) : []
}

/** Page labels as readers show them. */
function labels(doc: PDFDocument) {
  const tree = doc.catalog.lookup(N('PageLabels'))
  if (!(tree instanceof PDFDict)) return null
  const nums = tree.lookup(N('Nums'), PDFArray)
  const ranges: [number, string, string, number][] = []
  for (let i = 0; i < nums.size(); i += 2) {
    const spec = nums.lookup(i + 1, PDFDict)
    ranges.push([(nums.get(i) as PDFNumber).asNumber(), spec.get(N('S'))?.toString() ?? '', str(spec.get(N('P'))), (spec.get(N('St')) as PDFNumber | undefined)?.asNumber() ?? 1])
  }
  const roman = (n: number) => ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'][n] ?? String(n)
  return doc.getPages().map((_, i) => {
    const [start, s, p, st] = [...ranges].reverse().find((r) => r[0] <= i)!
    const n = st + i - start
    return p + (s === '/r' ? roman(n) : s === '/D' ? String(n) : '')
  })
}

/** Every byte of the file, with every stream unpacked, to look for text that must not be there. */
function everything(bytes: Uint8Array, doc: PDFDocument) {
  let all = Buffer.from(bytes).toString('latin1')
  for (const [, obj] of doc.context.enumerateIndirectObjects())
    if (obj instanceof PDFRawStream)
      try {
        all += inflateSync(Buffer.from(obj.contents)).toString('latin1')
      } catch {
        /* not compressed */
      }
  return all
}

describe('bookmarks, labels, attachments and links', () => {
  it('keeps every bookmark, label and attachment of a whole file, pointing at the right pages', async () => {
    const s = structured()
    const doc = await PDFDocument.load(await merge(pick(s, [0, 1, 2, 3, 4, 5]), [s]))
    expect(outline(doc)).toEqual([1, 2, 3, 4, 5, 6].map((n) => [`Chapter ${n}${n === 2 ? ' (SECRET-4471)' : ''}`, n]))
    expect(labels(doc)).toEqual(['i', 'ii', '1', '2', '3', '4'])
    const files = doc.catalog.lookup(N('Names'), PDFDict).lookup(N('EmbeddedFiles'), PDFDict).lookup(N('Names'), PDFArray)
    expect(str(files.get(0))).toBe('notes-SECRET-4471.txt')
    // The link on page 1 still goes to page 3, and the web link stays.
    const link = doc.getPage(0).node.Annots()!.asArray().map((r) => doc.context.lookup(r) as PDFDict).find((a) => a.get(N('Subtype'))?.toString() === '/Link')!
    expect(link.lookup(N('Dest'), PDFArray).get(0).toString()).toBe(doc.getPage(2).ref.toString())
    expect(doc.getPage(1).node.Annots()!.size()).toBe(1)
  })

  it('keeps only the bookmarks of pages that are there, at their new places, with labels that still match', async () => {
    const s = structured()
    const doc = await PDFDocument.load(await merge(pick(s, [4, 0, 2]), [s]))
    expect(outline(doc)).toEqual([['Chapter 1', 2], ['Chapter 3', 3], ['Chapter 5', 1]])
    expect(labels(doc)).toEqual(['3', 'i', '1'])
  })

  it('removes a link to a page that was left out, and carries nothing of that page', async () => {
    const s = structured()
    const bytes = await merge(pick(s, [0]), [s]) // page 1 links to page 3, which is not exported
    const doc = await PDFDocument.load(bytes)
    const subtypes = (doc.getPage(0).node.Annots()?.asArray() ?? []).map((r) => (doc.context.lookup(r) as PDFDict).get(N('Subtype'))?.toString())
    expect(subtypes).not.toContain('/Link')
    expect(subtypes).toContain('/Text') // the note on the page stays
    const all = everything(bytes, doc)
    for (const n of [2, 3, 4, 5, 6]) expect(all, `page ${n}`).not.toContain(`of page ${n}`)
    expect(all).toContain('of page 1')
  })

  it('groups bookmarks under each file’s name when several files are merged, and numbers clashing attachments', async () => {
    const a = structured()
    const b = { ...structured(), name: 'Second report' }
    const doc = await PDFDocument.load(await merge([...pick(a, [0, 1]), ...pick(b, [2])], [a, b]))
    expect(outline(doc)).toEqual([
      ['Report', 1, [['Chapter 1', 1], ['Chapter 2 (SECRET-4471)', 2]]],
      ['Second report', 3, [['Chapter 3', 3]]],
    ])
    const files = doc.catalog.lookup(N('Names'), PDFDict).lookup(N('EmbeddedFiles'), PDFDict).lookup(N('Names'), PDFArray)
    expect([str(files.get(0)), str(files.get(2))]).toEqual(['notes-SECRET-4471 (2).txt', 'notes-SECRET-4471.txt'])
  })

  it('gives pages from files without labels their own page numbers, beside labelled ones', async () => {
    const s = structured()
    const plain = src(await textPdf(2), 2, 'Plain')
    const doc = await PDFDocument.load(await merge([...pick(s, [0, 1]), ...pick(plain, [0, 1])], [s, plain]))
    expect(labels(doc)).toEqual(['i', 'ii', '1', '2'])
  })

  it('adds no bookmarks, labels or attachments when the files have none', async () => {
    const plain = src(await textPdf(3), 3, 'Plain')
    const doc = await PDFDocument.load(await merge(pick(plain, [2, 0]), [plain]))
    expect(doc.catalog.has(N('Outlines'))).toBe(false)
    expect(doc.catalog.has(N('PageLabels'))).toBe(false)
    expect(doc.catalog.has(N('Names'))).toBe(false)
  })

  it('keeps no bookmarks or attachments when a page is redacted, since they could hold what was covered', async () => {
    const s = structured()
    // The engine is given redacted pages as pictures; here a real JPEG stands in for one.
    const { createCanvas } = await import('@napi-rs/canvas')
    const jpeg = new Uint8Array(await createCanvas(20, 20).encode('jpeg', 80))
    const redacted = { id: 'redacted-test', kind: 'image', mime: 'image/jpeg', pageCount: 1, width: 20, height: 20, pointSize: [595, 842] as [number, number], bytes: jpeg, name: 'Report' }
    received.length = 0
    ;(globalThis as Record<string, unknown>).self = fakeSelf
    await handler({ data: { id: ++seq, op: 'merge', name: 'out', pages: [{ sourceId: redacted.id, index: 0, rotation: 0 }, ...pick(s, [1, 2])], sources: [redacted, s] } })
    const bytes = received[0].files![0].bytes
    const doc = await PDFDocument.load(bytes)
    expect(doc.catalog.has(N('Outlines'))).toBe(false)
    expect(everything(bytes, doc)).not.toContain('notes-SECRET-4471')
    expect(labels(doc)).toEqual(['1', 'ii', '1'])
  })
})
