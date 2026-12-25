// What the parts of a page that stays may bring with them: its notes' own looks, drawn letters, masks, patterns, and what
// the program that made the file wrote beside its pictures. (leftOut.test.ts is about pages that point at one another.)
import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream, type PDFObject } from '@cantoo/pdf-lib'
import { deflateSync } from 'node:zlib'
import { contentText, copyOnly } from '../src/lib/leftOut'

const N = PDFName.of
const SECRET = 'Zebedee'
type Ctx = PDFDocument['context']
/** Everything written in what a page leads to. */
function reach(doc: PDFDocument, from: PDFObject): string {
  const seen = new Set<PDFObject>()
  const stack: (PDFObject | undefined)[] = [from]
  let text = ''
  while (stack.length) {
    const o = doc.context.lookup(stack.pop())
    if (!o || seen.has(o)) continue
    seen.add(o)
    if (o instanceof PDFRawStream)
      try {
        text += Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')
      } catch {
        // cut short on purpose
      }
    else if (o instanceof PDFStream) text += Buffer.from(o.getContents()).toString('latin1')
    if (o instanceof PDFStream || o instanceof PDFDict) {
      const d = o instanceof PDFStream ? o.dict : o
      text += d.toString()
      stack.push(...d.values())
    } else if (o instanceof PDFArray) stack.push(...o.asArray()), (text += o.toString())
    else text += o.toString()
  }
  return text
}
/** Page 2 of a file, copied alone; `make` builds it, given a drawing that says the secret and one that doesn't. */
async function alone(make: (x: { c: Ctx; page: PDFDict; first: PDFRef; secret: PDFRef; plain: PDFRef; form: (t: string, o?: object) => PDFRef }) => void) {
  const doc = await PDFDocument.create()
  const c = doc.context
  const [a, b] = [doc.addPage(), doc.addPage()]
  const form = (t: string, o: object = {}) => c.register(c.stream(t, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], ...o } as never))
  b.node.set(N('Resources'), c.obj({}))
  make({ c, page: b.node, first: a.ref, secret: form(`(${SECRET}) Tj`), plain: form('(nothing) Tj'), form })
  const out = await PDFDocument.create()
  const [copy] = await copyOnly(out, doc, [1])
  return { out, node: copy.node, text: reach(out, copy.node), annots: (copy.node.lookup(N('Annots')) as PDFArray | undefined)?.asArray().map((r) => out.context.lookup(r) as PDFDict) ?? [] }
}

describe('a list of drawings shared with a page left out', () => {
  // The list holds one drawing for each page. Whatever it hangs on, only the one that is used may come along.
  const kinds: [string, (x: Parameters<Parameters<typeof alone>[0]>[0], list: object) => void][] = [
    ['a stamp', ({ c, page, form }, list) => page.set(N('Annots'), c.obj([c.register(c.obj({ Type: 'Annot', Subtype: 'Stamp', AP: { N: form('/Mine Do', { Resources: list }) } } as never))]))],
    ['a tick box, whose look depends on its state', ({ c, page, form }, list) => page.set(N('Annots'), c.obj([c.register(c.obj({ Type: 'Annot', Subtype: 'Widget', AP: { N: { Yes: form('/Mine Do', { Resources: list }), Off: form('') } } } as never))]))],
    ['a drawn font', ({ c, page }, list) => (page.set(N('Contents'), c.register(c.stream('/T3 9 Tf (a) Tj'))), page.set(N('Resources'), c.obj({ Font: { T3: { Type: 'Font', Subtype: 'Type3', Resources: list, CharProcs: { a: c.register(c.stream('/Mine Do')) } } } } as never)))],
    ['a mask', ({ c, page, form }, list) => (page.set(N('Contents'), c.register(c.stream('/G gs'))), page.set(N('Resources'), c.obj({ ExtGState: { G: { SMask: { S: 'Alpha', G: form('/Mine Do', { Resources: list }) } } } } as never)))],
    ['a pattern', ({ c, page }, list) => (page.set(N('Contents'), c.register(c.stream('/P scn'))), page.set(N('Resources'), c.obj({ Pattern: { P: c.register(c.stream('/Mine Do', { Type: 'Pattern', PatternType: 1, Resources: list } as never)) } } as never)))],
    ['a drawing', ({ c, page, form }, list) => (page.set(N('Contents'), c.register(c.stream('/F Do'))), page.set(N('Resources'), c.obj({ XObject: { F: form('/Mine Do', { Resources: list }) } } as never)))],
  ]
  for (const [name, use] of kinds)
    it(name, async () => {
      const { text } = await alone((x) => use(x, { XObject: { Mine: x.plain, Theirs: x.secret } }))
      expect(text).toContain('nothing')
      expect(text).not.toContain(SECRET)
    })

  it('a page whose own content is cut short, as a reader still shows it', async () => {
    const { text } = await alone(({ c, page, secret, plain }) => {
      const whole = deflateSync(`${'0 0 m 1 1 l S '.repeat(40)}/Mine Do ${'0 0 m 1 1 l S '.repeat(40)}`)
      page.set(N('Contents'), c.register(PDFRawStream.of(c.obj({ Filter: 'FlateDecode' }) as PDFDict, new Uint8Array(whole.subarray(0, -6)))))
      page.set(N('Resources'), c.obj({ XObject: { Mine: plain, Theirs: secret } } as never))
    })
    expect(text).toContain('nothing')
    expect(text).not.toContain(SECRET)
  })

  it('a form field keeps all its fonts, which a new answer may be written in; a stamp only what it uses', async () => {
    const fonts = async (Subtype: string) => {
      const { out, annots } = await alone(({ c, page, form }) => page.set(N('Annots'), c.obj([c.register(c.obj({ Type: 'Annot', Subtype, AP: { N: form('/F1 9 Tf', { Resources: { Font: { F1: {}, F2: {} }, XObject: { Theirs: form(SECRET) } } }) } } as never))])))
      const look = out.context.lookup((annots[0].lookup(N('AP')) as PDFDict).get(N('N'))) as PDFStream
      const r = look.dict.lookup(N('Resources')) as PDFDict
      expect(r.has(N('XObject'))).toBe(false)
      return (r.lookup(N('Font')) as PDFDict).keys().map(String)
    }
    expect(await fonts('Widget')).toEqual(['/F1', '/F2'])
  })
})

describe('what programs write beside their pictures', () => {
  for (const key of ['PieceInfo', 'Metadata', 'AF', 'OPI'])
    it(`${key} goes, wherever it is: on a picture, a drawing, a font or a note`, async () => {
      const { text } = await alone(({ c, page, form }) => {
        const note = { [key]: { All: PDFString.of(SECRET) } }
        page.set(N('Contents'), c.register(c.stream('/Im Do /F Do /T 9 Tf')))
        page.set(N('Resources'), c.obj({ XObject: { Im: c.register(c.stream('px', { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ...note } as never)), F: form('', { Resources: {}, Group: note }) }, Font: { T: { Type: 'Font', DescendantFonts: [note] } } } as never))
        page.set(N('Annots'), c.obj([c.register(c.obj({ Type: 'Annot', Subtype: 'Square', Contents: PDFString.of('stays'), ...note } as never))]))
      })
      expect(text).toContain('stays')
      expect(text).not.toContain(SECRET)
    })
})

describe('notes and buttons without the page they were tied to', () => {
  const annot = (c: Ctx, o: object) => c.register(c.obj({ Type: 'Annot', Rect: [0, 0, 9, 9], ...o } as never))
  const goto = (to: PDFRef) => ({ S: 'GoTo', D: [to, 'Fit'] })
  const uri = (u: string, next?: unknown) => ({ S: 'URI', URI: PDFString.of(u), ...(next ? { Next: next } : {}) })

  it('a jump to the page goes, from wherever it hangs, and the rest of the chain stays', async () => {
    const { annots, text } = await alone(({ c, page, first }) => {
      page.set(N('Annots'), c.obj([
        annot(c, { Subtype: 'Screen', A: goto(first), AA: { E: goto(first), X: uri('kept-1') } }),
        annot(c, { Subtype: 'Link', A: uri('kept-2', [goto(first), uri('kept-3', goto(first)), uri('kept-4')]) }),
        annot(c, { Subtype: 'Link', PA: goto(first), A: uri('kept-5', [goto(first)]) }),
        annot(c, { Subtype: 'Link', A: { S: 'GoTo', D: PDFString.of('a name') } }),
      ] as never))
    })
    expect(annots[0].has(N('A'))).toBe(false)
    expect((annots[0].lookup(N('AA')) as PDFDict).keys().map(String)).toEqual(['/X'])
    const chain = (annots[1].lookup(N('A')) as PDFDict).lookup(N('Next')) as PDFArray
    expect(chain.size()).toBe(2)
    expect((chain.lookup(0) as PDFDict).has(N('Next'))).toBe(false)
    expect(annots[2].has(N('PA'))).toBe(false)
    expect((annots[2].lookup(N('A')) as PDFDict).has(N('Next'))).toBe(false)
    expect(annots[3].has(N('A'))).toBe(true) // a place by name may be anywhere
    for (const n of [1, 2, 3, 4, 5]) expect(text).toContain(`kept-${n}`)
  })

  it('a jump within the page stays, and so do two buttons that share one chain', async () => {
    const { annots } = await alone(({ c, page, first }) => {
      const self = c.getObjectRef(page as never)!
      const shared = c.register(c.obj(uri('kept', goto(first)) as never))
      page.set(N('Annots'), c.obj([annot(c, { Subtype: 'Link', A: { S: 'GoTo', D: [self, 'Fit'] } }), annot(c, { Subtype: 'Link', A: shared }), annot(c, { Subtype: 'Link', A: shared })] as never))
    })
    expect(annots.map((a) => a.has(N('A')))).toEqual([true, true, true])
    expect((annots[2].lookup(N('A')) as PDFDict).has(N('Next'))).toBe(false)
  })

  it('a note and its window stay together; a window whose note is gone goes, and so does what isn’t a note at all', async () => {
    const { annots, out } = await alone(({ c, page }) => {
      const [note, popup, gone] = [c.nextRef(), c.nextRef(), c.nextRef()]
      c.assign(note, c.obj({ Type: 'Annot', Subtype: 'Text', Contents: PDFString.of('mine'), Popup: popup } as never))
      c.assign(popup, c.obj({ Type: 'Annot', Subtype: 'Popup', Parent: note } as never))
      page.set(N('Annots'), c.obj([note, popup, annot(c, { Subtype: 'Popup', Parent: gone }), annot(c, { Subtype: 'Text', Popup: gone, IRT: gone, RT: 'R' }), annot(c, { Subtype: 'Popup' }), 7] as never))
    })
    expect(annots.map((a) => String(a.get(N('Subtype'))))).toEqual(['/Text', '/Popup', '/Text', '/Popup'])
    expect(out.context.lookup(annots[0].get(N('Popup')))).toBe(annots[1])
    expect(annots[2].keys().map(String).sort()).toEqual(['/Rect', '/Subtype', '/Type'])
  })
})

describe('content as text', () => {
  it('is put together from its parts, packed in any way, and is null past the limit or when it can’t be read', async () => {
    const doc = await PDFDocument.create()
    const c = doc.context
    const packed = (bytes: Uint8Array, o: object) => c.register(PDFRawStream.of(c.obj(o as never) as PDFDict, bytes))
    const zip = (t: string) => new Uint8Array(deflateSync(t))
    const hex = new TextEncoder().encode(`${Buffer.from('from hex').toString('hex')}>`)
    const parts = c.obj([packed(zip('one'), { Filter: 'FlateDecode' }), packed(zip('two'), { Filter: ['FlateDecode'] }), packed(hex, { Filter: 'ASCIIHexDecode' }), packed(zip('three'), { Filter: 'FlateDecode', DecodeParms: { Predictor: 1 } }), packed(new TextEncoder().encode('plain'), {}), c.register(c.stream('made here'))] as never)
    expect(contentText(doc, parts, 1000)).toBe('one\ntwo\nfrom hex\nthree\nplain\nmade here\n')
    const five = packed(new TextEncoder().encode('12345'), {})
    expect(contentText(doc, five, 6)).toBe('12345\n')
    expect(contentText(doc, five, 5)).toBeNull() // the end of a line counts too
    expect(contentText(doc, packed(zip('12345'), { Filter: 'FlateDecode' }), 4)).toBeNull()
    expect(contentText(doc, c.obj([five, five]) as never, 12)).toBe('12345\n12345\n')
    expect(contentText(doc, c.obj([five, five]) as never, 9)).toBeNull()
    // Packed twice over, or big and packed some other way: it could come to anything.
    const twice = new Uint8Array(deflateSync(deflateSync('x')))
    expect(contentText(doc, packed(twice, { Filter: ['FlateDecode', 'FlateDecode'] }), 99)).toBeNull()
    expect(contentText(doc, packed(new TextEncoder().encode(Buffer.from(deflateSync('in letters')).toString('hex') + '>'), { Filter: ['ASCIIHexDecode', 'FlateDecode'] }), 99)).toBe('in letters\n')
    expect(contentText(doc, packed(new Uint8Array(600_000).fill(48), { Filter: 'ASCIIHexDecode' }), 1e9)).toBeNull()
    expect(contentText(doc, packed(new Uint8Array([1, 2]), { Filter: 'Unheard' }), 99)).toBeNull()
    expect(contentText(doc, undefined, 99)).toBe('')
    expect(contentText(doc, c.obj({}) as never, 99)).toBeNull()
    // Each row of a file packed with a "predictor" starts with the way it was foretold: 2, the row above added. The PDF
    // library doesn't undo it, and read as it is, the names in it would be garbled and what they name left out.
    const rows = (o: object) => packed(zip('\x02abcd\x02\x01\x01\x01\x01'), o)
    expect(contentText(doc, rows({ Filter: 'FlateDecode', DecodeParms: { Predictor: 12, Columns: 4 } }), 99)).toBeNull()
    expect(contentText(doc, rows({ Filter: ['FlateDecode'], DecodeParms: [{ Predictor: 12, Columns: 4 }] }), 99)).toBeNull()
    // Cut off in the middle, it still gives what is there, as readers do.
    const long = 'word '.repeat(5000)
    for (const [whole, least] of [[zip(long), 0.6], [zip(Array.from({ length: 20_000 }, (_, i) => `/N${(i * 7919) % 99991} Do`).join(' ')), 0.95]] as const) {
      const cut = contentText(doc, packed(whole.slice(0, -9), { Filter: 'FlateDecode' }), 1e6)!
      const full = contentText(doc, packed(whole, { Filter: 'FlateDecode' }), 1e6)!
      expect(full.startsWith(cut.trimEnd())).toBe(true)
      expect(cut.length).toBeGreaterThan(full.length * least)
    }
  })
})
