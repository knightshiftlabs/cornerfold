// Small files built to have no end: lists that name the next list ten times, thirty levels down, or lead back to
// themselves. Every part of a file must be read once, however often it is listed. Each of the first four kept the
// engine going until Cancel, or stopped it with "Maximum call stack size exceeded".
import { beforeAll, describe, expect, it } from 'vitest'
import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'

const N = PDFName.of
type Reply = { ok: boolean; error?: string; files?: { bytes: Uint8Array }[] }
let handler: (e: { data: unknown }) => Promise<void>
const received: Reply[] = []
beforeAll(async () => {
  installBrowserImageApis()
  const self = { postMessage: (m: Reply) => received.push(m) } as { postMessage: unknown; onmessage?: typeof handler }
  ;(globalThis as Record<string, unknown>).self = self
  await import('../src/lib/worker')
  handler = self.onmessage!
})
type C = { doc: PDFDocument; c: PDFDocument['context'] }
type Leaf = Record<string, unknown>
/** Each level lists the next one ten times: ten to the thirtieth in all, from a tiny file. */
const fan = (x: C, leaf: Leaf, key: string, depth = 30) => { let r = x.c.register(x.c.obj(leaf as never)); for (let i = 0; i < depth; i++) r = x.c.register(x.c.obj({ [key]: Array(10).fill(r) })); return r }

/** Each takes a page of two and builds something on it (or on the file) with no end, in a few kilobytes. */
const ways: Record<string, (x: C) => void> = {
  'name tree that fans out (destinations)': (x) => { const p = x.doc.getPage(0); const t = fan(x, { Names: [PDFString.of('a'), [p.ref, 'Fit']] }, 'Kids'); x.doc.catalog.set(N('Names'), x.c.obj({ Dests: t })); p.node.set(N('Annots'), x.c.obj([x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], Dest: PDFString.of('zzz') }))])) },
  'name tree that fans out (attached files)': (x) => { const t = fan(x, { Names: [PDFString.of('a'), { Type: 'Filespec' }] }, 'Kids'); x.doc.catalog.set(N('Names'), x.c.obj({ EmbeddedFiles: t })) },
  'page labels that fan out': (x) => x.doc.catalog.set(N('PageLabels'), fan(x, { Nums: [0, { S: 'D' }] }, 'Kids')),
  'form fields that fan out': (x) => { const p = x.doc.getPage(0); const w = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of('a'), Rect: [0, 0, 9, 9] })); p.node.set(N('Annots'), x.c.obj([w])); let r = w; for (let i = 0; i < 30; i++) { const parent = x.c.register(x.c.obj({ T: PDFString.of(`g${i}`), Kids: Array(10).fill(r) })); (x.c.lookup(r) as PDFDict).set(N('Parent'), parent); r = parent } x.doc.catalog.set(N('AcroForm'), x.c.obj({ Fields: [r] })) },
  'bookmarks that fan out': (x) => { const p = x.doc.getPage(0); let r = x.c.register(x.c.obj({ Title: PDFString.of('x'), Dest: [p.ref, 'Fit'] })); for (let i = 0; i < 40; i++) r = x.c.register(x.c.obj({ Title: PDFString.of('x'), First: r, Next: r, Dest: [p.ref, 'Fit'] })); x.doc.catalog.set(N('Outlines'), x.c.obj({ First: r })) },
  'tags that fan out': (x) => { const p = x.doc.getPage(0); p.node.set(N('StructParents'), x.c.obj(0)); const root = x.c.register(x.c.obj({ Type: 'StructTreeRoot', K: fan(x, { Type: 'StructElem', S: 'P', Pg: p.ref, K: 0 }, 'K') })); x.doc.catalog.set(N('StructTreeRoot'), root); x.doc.catalog.set(N('MarkInfo'), x.c.obj({ Marked: true })) },
  'drawings within drawings, 20,000 deep': (x) => { const p = x.doc.getPage(1); let r = x.c.register(x.c.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] })); for (let i = 0; i < 20000; i++) r = x.c.register(x.c.stream('/A Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: { XObject: { A: r } } })); p.node.set(N('Resources'), x.c.obj({ XObject: { A: r } })); p.node.set(N('Contents'), x.c.register(x.c.stream('/A Do'))) },
  'drawings that fan out': (x) => { const p = x.doc.getPage(1); let r = x.c.register(x.c.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] })); for (let i = 0; i < 40; i++) r = x.c.register(x.c.stream('/A Do /B Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: { XObject: { A: r, B: r } } })); p.node.set(N('Resources'), x.c.obj({ XObject: { A: r } })); p.node.set(N('Contents'), x.c.register(x.c.stream('/A Do'))) },
  'actions that go round in a circle': (x) => { const p = x.doc.getPage(1); const a = x.c.nextRef(); x.c.assign(a, x.c.obj({ S: 'URI', URI: PDFString.of('x'), Next: a })); const b = x.c.nextRef(); x.c.assign(b, x.c.obj({ S: 'Named', N: 'NextPage', Next: Array(10).fill(b) })); p.node.set(N('Annots'), x.c.obj([a, b].map((A) => x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], A }))))) },
  '300 pages sharing a list of 3,000 drawings': (x) => { const X: Record<string, unknown> = {}; for (let i = 0; i < 3000; i++) X[`X${i}`] = x.c.register(x.c.stream(`${i} 0 m`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] })); const list = x.c.register(x.c.obj({ XObject: X } as never)); for (let i = 0; i < 300; i++) { const p = x.doc.addPage(); p.node.set(N('Resources'), list); p.node.set(N('Contents'), x.c.register(x.c.stream(`/X${i} Do `.repeat(50)))) } },
}

/** Too deep to follow, by any reader: these may be refused, but in words and at once. */
const MAY_FAIL = new Set(['drawings within drawings, 20,000 deep'])

describe('files with no end', () => {
  for (const [name, way] of Object.entries(ways))
    it(name, async () => {
      const doc = await PDFDocument.create()
      const font = await doc.embedFont(StandardFonts.Helvetica)
      for (let i = 0; i < 2; i++) doc.addPage().drawText('page', { font })
      await doc.flush()
      way({ doc, c: doc.context })
      const bytes = await doc.save({ useObjectStreams: false, updateFieldAppearances: false })
      const run = async (op: string, indices: number[], options = {}) => {
        received.length = 0
        await handler({ data: { id: 1, op, name: 'x', pages: indices.map((index) => ({ sourceId: 's', index, rotation: 0 })), sources: [{ id: 's', kind: 'pdf', pageCount: doc.getPageCount(), bytes: bytes.slice() }], options } })
        return received[0]
      }
      const t = performance.now()
      for (const [op, indices, options] of [['merge', [1]], ['merge', [0, 1]], ['views', [1], { hidden: [0] }], ['compress', [0, 1], { preset: 'light' }]] as [string, number[], object?][]) {
        const r = await run(op, indices, options)
        if (MAY_FAIL.has(name) && !r.ok) expect(r.error).toMatch(/call stack/)
        else expect(r.error).toBeUndefined()
        if (r.files?.length) expect((await PDFDocument.load(r.files[0].bytes)).getPageCount()).toBe(indices.length)
      }
      expect(performance.now() - t).toBeLessThan(15_000) // about a second in all; it was minutes, or never
    }, 60_000)
})
