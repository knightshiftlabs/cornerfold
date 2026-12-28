// Pages left out of an export (deleted, split off or redacted) leave nothing behind in it, in whatever way the pages that
// stay point at them; and the pages that stay still have everything they draw with.
import { beforeAll, describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, StandardFonts, decodePDFRawStream, type PDFPage } from '@cantoo/pdf-lib'
import { deflateSync } from 'node:zlib'
import { installBrowserImageApis } from './helpers/canvas'
import { photoJpeg } from './helpers/fixtures'
import { copyOnly } from '../src/lib/leftOut'

type File = { bytes: Uint8Array }
const received: { ok: boolean; error?: string; files: File[] }[] = []
let handler: (e: { data: unknown }) => Promise<void>
const fakeSelf = { postMessage: (m: (typeof received)[number], transfer: Transferable[] = []) => received.push(structuredClone(m, { transfer })) }
beforeAll(async () => {
  installBrowserImageApis()
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  await import('../src/lib/worker')
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage
})
const N = PDFName.of
const SECRET = 'SECRETONE'
type Ctx = { doc: PDFDocument; p1: PDFPage; p2: PDFPage; c: PDFDocument['context']; body: PDFRef }
const goto1 = (x: Ctx) => x.c.obj({ S: 'GoTo', D: [x.p1.ref, 'Fit'] })
const annot = (x: Ctx, o: object) => { const r = x.c.register(x.c.obj({ Type: 'Annot', Rect: [10, 10, 60, 60], P: x.p2.ref, ...o })); const a = x.p2.node.lookup(N('Annots')) as PDFArray | undefined; if (a) a.push(r); else x.p2.node.set(N('Annots'), x.c.obj([r])); return r }
const secretForm = (x: Ctx) => x.c.register(x.c.stream(`BT /F1 20 Tf (${SECRET}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800] }))
/** Ways a second page can point at the first, or hold something of it. */
const WAYS: Record<string, (x: Ctx) => void> = {
  'nothing at all': () => {},
  'article thread beads': (x) => { const b1 = x.c.nextRef(), b2 = x.c.nextRef(), t = x.c.register(x.c.obj({ Type: 'Thread', F: b1, I: { Title: PDFString.of(SECRET) } })); x.c.assign(b1, x.c.obj({ Type: 'Bead', T: t, N: b2, V: b2, P: x.p1.ref, R: [0, 0, 9, 9] })); x.c.assign(b2, x.c.obj({ Type: 'Bead', T: t, N: b1, V: b1, P: x.p2.ref, R: [0, 0, 9, 9] })); x.p2.node.set(N('B'), x.c.obj([b2])) },
  'page action (AA)': (x) => x.p2.node.set(N('AA'), x.c.obj({ O: goto1(x) })),
  'printing plates (SeparationInfo)': (x) => x.p2.node.set(N('SeparationInfo'), x.c.obj({ Pages: [x.p1.ref, x.p2.ref], DeviceColorant: 'Cyan' })),
  'presentation steps': (x) => x.p2.node.set(N('PresSteps'), x.c.obj({ Type: 'NavNode', NA: goto1(x) })),
  'page private data (PieceInfo)': (x) => x.p2.node.set(N('PieceInfo'), x.c.obj({ Illustrator: { Private: { All: x.body }, LastModified: PDFString.of('D:2026') } })),
  'viewport': (x) => x.p2.node.set(N('VP'), x.c.obj([{ Type: 'Viewport', BBox: [0, 0, 1, 1], PtData: { Of: x.p1.ref } }])),
  'an unknown key': (x) => x.p2.node.set(N('ZZ_Custom'), x.c.obj([x.p1.ref])),
  'shared resources: form not used here': (x) => { const r = x.c.register(x.c.obj({ XObject: { P1: secretForm(x) }, Font: (x.p2.node.Resources() as any)?.get(N('Font')) ?? {} })); x.p1.node.set(N('Resources'), r); x.p2.node.set(N('Resources'), r) },
  'shared resources: font procs': (x) => { const res = x.p2.node.Resources()!; res.set(N('Pattern'), x.c.obj({ Pt: x.c.register(x.c.stream(`(${SECRET})`, { PatternType: 1, BBox: [0, 0, 1, 1] })) })) },
  'shared resources: marked-content properties': (x) => { const res = x.p2.node.Resources()!; res.set(N('Properties'), x.c.obj({ MC0: { ActualText: PDFString.of(SECRET), MCID: 0 } })) },
  'web link with a next step to page 1': (x) => void annot(x, { Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.com'), Next: goto1(x) } }),
  'web link with several next steps': (x) => void annot(x, { Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.com'), Next: [{ S: 'Named', N: 'NextPage', Next: goto1(x) }] } }),
  'button that jumps (widget A)': (x) => { const r = annot(x, { Subtype: 'Widget', FT: 'Btn', Ff: 65536, T: PDFString.of('go'), A: goto1(x) }); x.doc.catalog.set(N('AcroForm'), x.c.obj({ Fields: [r] })) },
  'screen annotation action': (x) => void annot(x, { Subtype: 'Screen', A: goto1(x) }),
  'annotation action (AA)': (x) => void annot(x, { Subtype: 'Square', AA: { E: goto1(x) } }),
  'reply to a note on page 1': (x) => { const n = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Text', Rect: [1, 1, 9, 9], Contents: PDFString.of(SECRET), P: x.p1.ref })); x.p1.node.set(N('Annots'), x.c.obj([n])); annot(x, { Subtype: 'Text', Contents: PDFString.of('ok'), IRT: n }) },
  'popup of a note on page 1': (x) => { const n = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Text', Rect: [1, 1, 9, 9], Contents: PDFString.of(SECRET), P: x.p1.ref })); x.p1.node.set(N('Annots'), x.c.obj([n])); annot(x, { Subtype: 'Popup', Parent: n }) },
  'link by structure (SD)': (x) => { const e = x.c.register(x.c.obj({ Type: 'StructElem', S: 'P', Pg: x.p1.ref, ActualText: PDFString.of(SECRET) })); annot(x, { Subtype: 'Link', Dest: [x.p2.ref, 'Fit'], A: undefined, PA: { S: 'GoTo', D: [x.p1.ref, 'Fit'], SD: [e] } }) },
  'link with a leftover PA to page 1': (x) => void annot(x, { Subtype: 'Link', Dest: [x.p2.ref, 'Fit'], PA: goto1(x) }),
  'field shared by both pages, hidden value': (x) => { const parent = x.c.nextRef(); const w1 = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [1, 1, 50, 20], Parent: parent, P: x.p1.ref, T: PDFString.of('a'), V: PDFString.of(SECRET), FT: 'Tx' })); const w2 = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [1, 1, 50, 20], Parent: parent, P: x.p2.ref, T: PDFString.of('b'), FT: 'Tx' })); x.c.assign(parent, x.c.obj({ T: PDFString.of('grp'), Kids: [w1, w2] })); x.p1.node.set(N('Annots'), x.c.obj([w1])); x.p2.node.set(N('Annots'), x.c.obj([w2])); x.doc.catalog.set(N('AcroForm'), x.c.obj({ Fields: [parent] })) },
  'form resources hold page 1': (x) => { const w2 = annot(x, { Subtype: 'Widget', FT: 'Tx', T: PDFString.of('b') }); x.doc.catalog.set(N('AcroForm'), x.c.obj({ Fields: [w2], DR: { XObject: { P1: secretForm(x) } } })) },
  'calculation order points at page 1’s field': (x) => { const w1 = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of('a'), V: PDFString.of(SECRET), P: x.p1.ref, Rect: [0, 0, 9, 9] })); x.p1.node.set(N('Annots'), x.c.obj([w1])); const w2 = annot(x, { Subtype: 'Widget', FT: 'Tx', T: PDFString.of('b') }); x.doc.catalog.set(N('AcroForm'), x.c.obj({ Fields: [w1, w2], CO: [w1] })) },
  'button hides page 1’s field (Hide action)': (x) => { const w1 = x.c.register(x.c.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of('a'), V: PDFString.of(SECRET), P: x.p1.ref, Rect: [0, 0, 9, 9] })); x.p1.node.set(N('Annots'), x.c.obj([w1])); const w2 = annot(x, { Subtype: 'Widget', FT: 'Btn', Ff: 65536, T: PDFString.of('b'), A: { S: 'Hide', T: [w1] } }); x.doc.catalog.set(N('AcroForm'), x.c.obj({ Fields: [w1, w2] })) },
  'layer named after page 1': (x) => { const o = x.c.register(x.c.obj({ Type: 'OCG', Name: PDFString.of(SECRET) })); x.doc.catalog.set(N('OCProperties'), x.c.obj({ OCGs: [o], D: { Order: [o] } })) },
  'unused layer in shared resources': (x) => { const o = x.c.register(x.c.obj({ Type: 'OCG', Name: PDFString.of(SECRET) })); x.p2.node.Resources()!.set(N('Properties'), x.c.obj({ L1: o })); x.doc.catalog.set(N('OCProperties'), x.c.obj({ OCGs: [o], D: { Order: [o] } })) },
  'tags of page 1': (x) => { const root = x.c.nextRef(); const e1 = x.c.register(x.c.obj({ Type: 'StructElem', S: 'P', P: root, Pg: x.p1.ref, K: 0, ActualText: PDFString.of(SECRET) })); const e2 = x.c.register(x.c.obj({ Type: 'StructElem', S: 'P', P: root, Pg: x.p2.ref, K: 0, T: PDFString.of('fine') })); x.c.assign(root, x.c.obj({ Type: 'StructTreeRoot', K: [e1, e2], ParentTree: { Nums: [0, [e1], 1, [e2]] }, IDTree: { Names: [PDFString.of(SECRET), e1] } })); x.p1.node.set(N('StructParents'), x.c.obj(0)); x.p2.node.set(N('StructParents'), x.c.obj(1)); x.doc.catalog.set(N('StructTreeRoot'), root); x.doc.catalog.set(N('MarkInfo'), x.c.obj({ Marked: true })) },
  'a tag that spans both pages with the full wording': (x) => { const root = x.c.nextRef(); const e = x.c.register(x.c.obj({ Type: 'StructElem', S: 'P', P: root, Pg: x.p2.ref, K: [0, { Type: 'MCR', Pg: x.p1.ref, MCID: 0 }], ActualText: PDFString.of(SECRET + ' and more') })); x.c.assign(root, x.c.obj({ Type: 'StructTreeRoot', K: [e], ParentTree: { Nums: [0, [e], 1, [e]] } })); x.p1.node.set(N('StructParents'), x.c.obj(0)); x.p2.node.set(N('StructParents'), x.c.obj(1)); x.doc.catalog.set(N('StructTreeRoot'), root); x.doc.catalog.set(N('MarkInfo'), x.c.obj({ Marked: true })) },
  'document details, scripts, names': (x) => { x.doc.setTitle(SECRET); x.doc.catalog.set(N('OpenAction'), goto1(x)); x.doc.catalog.set(N('Names'), x.c.obj({ JavaScript: { Names: [PDFString.of('a'), { S: 'JavaScript', JS: PDFString.of(SECRET) }] }, Dests: { Names: [PDFString.of(SECRET), [x.p1.ref, 'Fit']] } })); x.doc.catalog.set(N('PieceInfo'), x.c.obj({ A: { Private: PDFString.of(SECRET) } })); x.doc.catalog.set(N('Metadata'), x.c.register(x.c.stream(SECRET, { Type: 'Metadata', Subtype: 'XML' }))) },
}
async function build(v: (x: Ctx) => void) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const p1 = doc.addPage([600, 800]), p2 = doc.addPage([600, 800])
  p1.drawText(SECRET, { x: 50, y: 700, size: 20, font }); p2.drawText('page two is fine', { x: 50, y: 700, size: 20, font })
  await doc.flush()
  const body = (p1.node.get(N('Contents')) as PDFArray).get(0) as PDFRef
  v({ doc, p1, p2, c: doc.context, body })
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false })
}
async function found(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const hits: string[] = []
  const hex = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
  const wide = [...SECRET].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  const needles = [SECRET.toLowerCase(), hex(SECRET), wide]
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    let text = o.toString()
    if (o instanceof PDFRawStream) { try { text += Buffer.from(decodePDFRawStream(o).decode()).toString('latin1') } catch { text += Buffer.from(o.contents).toString('latin1') } }
    if (needles.some((n) => text.toLowerCase().includes(n))) hits.push(`${ref} ${text.slice(0, 110)}`)
  }
  return hits
}
let seq = 0
async function run(op: string, pages: object[], sources: object[], options?: object) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  await handler({ data: { id: ++seq, op, name: 'out', pages, sources, options } })
  const m = received[0]
  if (!m.ok) throw new Error(m.error)
  return m.files
}

const EXPORTS = [
  ['page 1 deleted', 'merge', false, {}],
  ['page 1 redacted', 'merge', true, {}],
  ['compressed', 'compress', true, { preset: 'light' }],
  ['numbered', 'stamp', true, { stamps: { numbers: { position: 'bottom-center', format: 'n', start: 1, size: 11, skipFirst: false } } }],
  ['two to a sheet', 'stamp', true, { stamps: { sheets: { kind: 'pages', per: 2, paper: 'a4', frame: false } } }],
] as const

describe('nothing of page 1 is in a file without it, however page 2 is tied to it', () => {
  it('the check below is real: with both pages exported, it finds page 1', async () => {
    const id = `s${++seq}`
    const [f] = await run('merge', [0, 1].map((index) => ({ sourceId: id, index, rotation: 0 })), [{ id, kind: 'pdf', pageCount: 2, bytes: await build(() => {}) }])
    expect((await found(f.bytes)).length).toBeGreaterThan(0)
  })
  for (const [name, way] of Object.entries(WAYS))
    it(name, async () => {
      const bytes = await build(way)
      const jpeg = await photoJpeg()
      const left: string[] = []
      for (const [how, op, redacted, options] of EXPORTS) {
        const id = `s${++seq}`
        const sources: object[] = [{ id, kind: 'pdf', pageCount: 2, bytes: bytes.slice() }]
        const pages: object[] = [{ sourceId: id, index: 1, rotation: 0 }]
        if (redacted) {
          sources.push({ id: `redacted-${id}`, kind: 'image', mime: 'image/jpeg', pageCount: 1, bytes: jpeg.slice(), width: 300, height: 200, pointSize: [600, 800] })
          pages.unshift({ sourceId: `redacted-${id}`, index: 0, rotation: 0 })
        }
        for (const f of await run(op, pages, sources, options)) for (const h of await found(f.bytes)) left.push(`${how}: ${h}`)
      }
      expect(left).toEqual([])
    })
})

describe('the pages that stay', () => {
  /** A two-page file whose pages share one list of everything, and the list page 2 has once it is copied alone. */
  async function shared(content: string | Uint8Array, make: (c: PDFDocument['context'], form: (t: string, o?: object) => PDFRef) => Record<string, object>, dict: object = {}) {
    const doc = await PDFDocument.create()
    const c = doc.context
    const form = (t: string, o: object = {}) => c.register(c.stream(t, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], ...o }))
    const [a, b] = [doc.addPage(), doc.addPage()]
    const list = c.register(c.obj(make(c, form) as never))
    for (const p of [a, b]) p.node.set(N('Resources'), list)
    b.node.set(N('Contents'), c.register(typeof content === 'string' ? c.stream(content) : PDFRawStream.of(c.obj(dict as never) as PDFDict, content)))
    const out = await PDFDocument.create()
    const [copy] = await copyOnly(out, doc, [1])
    const names = (r: PDFDict | undefined) => Object.fromEntries((r?.entries() ?? []).map(([k, v]) => [k.decodeText(), v instanceof PDFDict ? v.keys().map((n) => n.decodeText()).sort() : 'kept']))
    return { names: names(copy.node.Resources()) }
  }

  it('keep everything they draw with, and no more', async () => {
    const { names } = await shared('/G1 gs /C1 cs /P1 scn /S1 sh /X1 Do /F1 12 Tf /T /M1 BDC EMC', (c, form) => ({
      ExtGState: { G1: {}, G2: {} }, ColorSpace: { C1: 'DeviceRGB', C2: 'DeviceRGB', DefaultRGB: 'DeviceRGB' }, Pattern: { P1: form(''), P2: form('') }, Shading: { S1: {}, S2: {} },
      XObject: { X1: form(''), X2: form('') }, Font: { F1: {}, F2: {} }, Properties: { M1: {}, M2: {} }, ProcSet: ['PDF'], Private: { P: {} },
    }))
    expect(names).toEqual({ ExtGState: ['G1'], ColorSpace: ['C1', 'DefaultRGB'], Pattern: ['P1'], Shading: ['S1'], XObject: ['X1'], Font: ['F1'], Properties: ['M1'], ProcSet: 'kept' })
  })
  it('names written with # codes, and stuck to what follows, are understood', async () => {
    const { names } = await shared('/A#42C Do/X.2 Do q/F-1 9 Tf[(x)]TJ', (_c, form) => ({ XObject: { ABC: form(''), 'X.2': form(''), No: form('') }, Font: { 'F-1': {} } }))
    expect(names).toEqual({ XObject: ['ABC', 'X.2'], Font: ['F-1'] })
  })
  it('a drawing with no list of its own uses the page’s, and so does what it draws in turn, and a drawn font', async () => {
    const { names } = await shared('/Outer Do /T3 9 Tf (a) Tj', (c, form) => ({ XObject: { Outer: form('/Inner Do'), Inner: form('/F1 9 Tf'), Dot: form(''), No: form('/F2 9 Tf') }, Font: { F1: {}, F2: {}, T3: { Type: 'Font', Subtype: 'Type3', CharProcs: { a: c.register(c.stream('/Dot Do')) } } } }))
    expect(names).toEqual({ XObject: ['Dot', 'Inner', 'Outer'], Font: ['F1', 'T3'] })
  })
  it('a drawing with a list of its own is trimmed as well, even when the list is the page’s and holds the drawing itself', async () => {
    const doc = await PDFDocument.create()
    const c = doc.context
    const [, b] = [doc.addPage(), doc.addPage()]
    const list = c.nextRef()
    const form = (t: string) => c.register(c.stream(t, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: list }))
    c.assign(list, c.obj({ XObject: { A: form('/B Do'), B: form(''), C: form(SECRET) } }))
    b.node.set(N('Resources'), list)
    b.node.set(N('Contents'), c.register(c.stream('/A Do')))
    const out = await PDFDocument.create()
    const [copy] = await copyOnly(out, doc, [1])
    const top = copy.node.Resources()!.lookup(N('XObject')) as PDFDict
    expect(top.keys().map(String)).toEqual(['/A'])
    const inner = ((top.lookup(N('A')) as PDFStream).dict.lookup(N('Resources')) as PDFDict).lookup(N('XObject')) as PDFDict
    expect(inner.keys().map(String)).toEqual(['/B'])
  })
  it('content is read packed or not, in several parts, and across the joins of what is unpacked', async () => {
    const make = (_c: unknown, form: (t: string) => PDFRef) => ({ XObject: { LongNameInTheMiddle: form(''), Last: form(''), No: form('') } })
    // Wherever the unpacker cuts its output, the name is somewhere near it in one of these.
    for (const pad of [0, 32_700, 32_750, 32_767, 65_530, 200_000]) {
      const { names } = await shared(new Uint8Array(deflateSync(`${' '.repeat(pad)}/LongNameInTheMiddle Do ${' '.repeat(pad)}/Last Do`)), make, { Filter: 'FlateDecode' })
      expect(names, `${pad}`).toEqual({ XObject: ['Last', 'LongNameInTheMiddle'] })
    }
  })
  it('content that can’t be read keeps everything, so that nothing goes missing from the page', async () => {
    const { names } = await shared(new Uint8Array([1, 2, 3]), (_c, form) => ({ XObject: { A: form(''), B: form('') } }), { Filter: 'Unheard' })
    expect(names).toEqual({ XObject: ['A', 'B'] })
  })
  it('the file they came from is as it was, so an export with page 1 still has it', async () => {
    const bytes = await build(WAYS['reply to a note on page 1'])
    const id = `s${++seq}`
    await run('merge', [{ sourceId: id, index: 1, rotation: 0 }], [{ id, kind: 'pdf', pageCount: 2, bytes }])
    const [both] = await run('merge', [0, 1].map((index) => ({ sourceId: id, index, rotation: 0 })), [])
    expect((await found(both.bytes)).length).toBeGreaterThan(1) // the words, and the note
  })
  it('a reply and a button keep working without the page they were tied to', async () => {
    const id = `s${++seq}`
    const [f] = await run('merge', [{ sourceId: id, index: 1, rotation: 0 }], [{ id, kind: 'pdf', pageCount: 2, bytes: await build((x) => (WAYS['reply to a note on page 1'](x), WAYS['web link with a next step to page 1'](x))) }])
    const annots = (await PDFDocument.load(f.bytes)).getPage(0).node.Annots()!
    expect(annots.size()).toBe(2)
    const [reply, link] = [annots.lookup(0, PDFDict), annots.lookup(1, PDFDict)]
    expect(reply.has(N('IRT'))).toBe(false)
    expect(String(reply.get(N('Contents')))).toBe('(ok)')
    const action = link.lookup(N('A'), PDFDict)
    expect(String(action.get(N('URI')))).toBe('(https://example.com)')
    expect(action.has(N('Next'))).toBe(false)
  })
  it('a stream made to unpack to gigabytes is not unpacked', async () => {
    // Packing it takes this machine a while too, so the limit is as many times that: a slow, busy one gets longer.
    const before = performance.now()
    const bomb = deflateSync(Buffer.alloc(300 * 1024 * 1024), { level: 9 })
    const start = performance.now()
    const packing = start - before
    const { names } = await shared(new Uint8Array(bomb), (_c, form) => ({ XObject: { A: form('') } }), { Filter: 'FlateDecode' })
    expect(names).toEqual({ XObject: ['A'] })
    expect(performance.now() - start).toBeLessThan(Math.max(20_000, 30 * packing))
  }, 180_000)
})
