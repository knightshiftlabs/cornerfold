// What a file asks its reader to do (run a script, start a program) never reaches a file made here: see src/lib/disarm.ts.
import { beforeAll, describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, type PDFObject } from '@cantoo/pdf-lib'
import { disarm } from '../src/lib/disarm'
import { installBrowserImageApis } from './helpers/canvas'

const N = PDFName.of
const T = (s: string) => PDFHexString.fromText(s)
const script = (name: string) => ({ S: 'JavaScript', JS: T(name) })

/** Every text the file still holds that starts with BAD or GOOD, wherever it is. */
function holds(doc: PDFDocument) {
  const seen = new Set<string>()
  const walk = (o: PDFObject | undefined) => {
    if (o instanceof PDFHexString) for (const m of o.decodeText().matchAll(/(BAD|GOOD)-[\w-]+/g)) seen.add(m[0])
    else if (o instanceof PDFDict) for (const [, v] of o.entries()) walk(v)
    else if (o instanceof PDFArray) o.asArray().forEach(walk)
    else if (o instanceof PDFRawStream) walk(o.dict)
  }
  for (const [, o] of doc.context.enumerateIndirectObjects()) walk(o)
  return [...seen].sort()
}

async function hostile() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([400, 400])
  const c = doc.context
  const link = (A: object, extra: object = {}) => c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], A, ...extra } as never))
  const uri = (to: string, extra: object = {}) => ({ S: 'URI', URI: T(to), ...extra })
  const other = (F: unknown, S = 'GoToR') => ({ S, F, D: [0, 'Fit'] })
  page.node.set(N('Annots'), c.obj([
    link(script('BAD-script')),
    link({ S: 'Launch', F: T('BAD-program.exe') }),
    link({ S: 'ImportData', F: T('BAD-data.fdf') }),
    link({ S: 'Rendition', JS: T('BAD-rendition') }),
    link(uri('javascript:BAD-javascript')),
    link(uri('\t\u0001Java\nScript:BAD-hidden-javascript')),
    link(uri('file:///BAD-file')),
    link(uri('data:text/html,BAD-data-address')),
    link(uri('ms-msdt:/id BAD-app')),
    link(other(T('\\\\evil.example\\BAD-share.pdf'))),
    link(other(T('//evil.example/BAD-share2.pdf'))),
    link(other({ Type: 'Filespec', F: T('fine.pdf'), UF: T('\\\\evil.example\\BAD-share3.pdf') })),
    link(other(T('https://evil.example/BAD-remote.pdf'), 'GoToE')),
    // One harmless step with a harmful one after it, and a list of steps.
    link(uri('https://ok.example/GOOD-first-step', { Next: script('BAD-next') })),
    link(uri('https://ok.example/GOOD-list', { Next: [script('BAD-in-list'), uri('https://ok.example/GOOD-in-list')] })),
    link(uri('https://ok.example/GOOD-web')),
    link(uri('mailto:GOOD-mail@ok.example')),
    link(uri('page-two.html?GOOD-relative')),
    link(other(T('GOOD-neighbour.pdf'))),
    link({ S: 'SubmitForm', F: T('https://ok.example/GOOD-submit') }),
    c.register(c.obj({ Type: 'Annot', Subtype: 'Screen', Rect: [0, 0, 9, 9], AA: { PV: script('BAD-seen') } } as never)),
  ] as never))
  page.node.set(N('AA'), c.obj({ O: script('BAD-page-open'), F: script('BAD-page-F') } as never))
  doc.catalog.set(N('OpenAction'), c.obj(script('BAD-open') as never))
  doc.catalog.set(N('AA'), c.obj({ WC: script('BAD-close') } as never))
  doc.catalog.set(N('Names'), c.obj({ JavaScript: { Names: [T('x'), c.register(c.obj(script('BAD-document') as never))] } } as never))
  const field = doc.getForm().createTextField('total')
  field.addToPage(page, { x: 100, y: 100 })
  field.acroField.dict.set(N('AA'), c.obj({ K: script('GOOD-type'), F: script('GOOD-show'), V: script('GOOD-check'), C: script('GOOD-sum'), E: script('BAD-enter') } as never))
  return doc
}
const GOOD = ['GOOD-check', 'GOOD-first-step', 'GOOD-in-list', 'GOOD-list', 'GOOD-mail', 'GOOD-neighbour', 'GOOD-relative', 'GOOD-show', 'GOOD-submit', 'GOOD-sum', 'GOOD-type', 'GOOD-web']

describe('disarm', () => {
  it('takes out scripts, programs and addresses that are not web pages, and nothing else', async () => {
    const doc = await hostile()
    expect(disarm(doc)).toBeGreaterThan(15)
    expect(holds(doc).filter((x) => x.startsWith('GOOD'))).toEqual(GOOD)
    // The document's own scripts are unhooked; the object itself goes when the file is saved (dropUnreachable).
    expect(holds(doc).filter((x) => x.startsWith('BAD'))).toEqual(['BAD-document'])
    expect(disarm(doc)).toBe(0)
  })

  it('unhooks the scripts a document runs as it opens, and keeps the other names', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    doc.catalog.set(N('Names'), doc.context.obj({ JavaScript: { Names: [T('x'), script('BAD-direct')] }, Dests: { Names: [T('here'), 1] } } as never))
    expect(disarm(doc)).toBe(1)
    const names = doc.catalog.lookup(N('Names'), PDFDict)
    expect(names.has(N('JavaScript'))).toBe(false)
    expect(names.has(N('Dests'))).toBe(true)
  })

  it('finds them however the file is written: notes held in the page itself, and every way to name a file elsewhere', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const elsewhere = ['F', 'UF', 'DOS', 'Unix', 'Mac'].map((k) => ({ Subtype: 'Link', A: { S: 'GoToR', F: { [k]: T(`\\\\evil\\BAD-${k}`) } } }))
    const web = ['http', 'https', 'ftp', 'ftps', 'tel', 'sms', 'geo'].map((k) => ({ Subtype: 'Link', A: { S: 'URI', URI: T(`${k}:GOOD-${k}`) } }))
    const inside = { S: 'GoToR', F: T('folder//GOOD-inside.pdf') }
    page.node.set(N('Annots'), doc.context.obj([...elsewhere, ...web, { Subtype: 'Link', A: inside }, { Subtype: 'Link', A: script('BAD-held') }] as never))
    expect(disarm(doc)).toBe(6)
    expect(holds(doc)).toEqual(['GOOD-ftp', 'GOOD-ftps', 'GOOD-geo', 'GOOD-http', 'GOOD-https', 'GOOD-inside', 'GOOD-sms', 'GOOD-tel'])
  })

  it('lets a field keep its sums, whether it says it is a field or only looks like one, but not a program', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const widget = { Subtype: 'Widget', AA: { C: script('GOOD-widget'), F: { S: 'Launch', F: T('BAD-from-a-field.exe') } } }
    const field = { FT: 'Tx', AA: { K: script('GOOD-field') } }
    page.node.set(N('Annots'), doc.context.obj([widget, field] as never))
    expect(disarm(doc)).toBe(1)
    expect(holds(doc)).toEqual(['GOOD-field', 'GOOD-widget'])
  })

  it('finds nothing in an ordinary file, and leaves it alone', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    doc.getForm().createTextField('name').addToPage(doc.getPage(0))
    expect(disarm(doc)).toBe(0)
  })

  it('does not trust a list of scripts that a field shares with a page', async () => {
    const doc = await hostile()
    const shared = doc.context.register(doc.context.obj({ F: script('BAD-shared') } as never))
    doc.getPage(0).node.set(N('AA'), shared)
    doc.getForm().getTextField('total').acroField.dict.set(N('AA'), shared)
    disarm(doc)
    expect(holds(doc)).not.toContain('BAD-shared')
  })

  it('is not thrown by actions that go round in circles or are not what they say', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const c = doc.context
    const ring = c.obj({ S: 'URI', URI: 7 } as never) as PDFDict
    const ref = c.register(ring)
    ring.set(N('Next'), ref)
    page.node.set(N('Annots'), c.obj([{ A: ref }, { A: 5 }, { A: { S: 'GoToR' } }, { A: { S: 'GoToR', F: 9 } }, { A: { S: 3 } }] as never))
    expect(disarm(doc)).toBe(0)
  })
})

describe('files made here', () => {
  type Reply = { ok: boolean; error?: string; files: { bytes: Uint8Array }[] }
  let send: (m: unknown) => Promise<Reply>
  beforeAll(async () => {
    installBrowserImageApis()
    const got: Reply[] = []
    const scope = { postMessage: (m: Reply) => void got.push(m) } as { postMessage: (m: Reply) => void; onmessage?: (e: { data: unknown }) => Promise<void> }
    ;(globalThis as { self?: unknown }).self = scope
    await import('../src/lib/worker')
    send = async (data) => (await scope.onmessage!({ data }), got.pop()!)
  })

  for (const op of ['merge', 'compress'])
    it(`${op}: carry none of it`, async () => {
      const bytes = await (await hostile()).save()
      const reply = await send({ id: 1, op, name: 'out', pages: [{ sourceId: op, index: 0, rotation: 0 }], sources: [{ id: op, kind: 'pdf', pageCount: 1, bytes }], options: { preset: 'balanced' } })
      expect(reply.error).toBeUndefined()
      const out = holds(await PDFDocument.load(reply.files[0].bytes))
      expect(out.filter((x) => x.startsWith('BAD'))).toEqual([])
      expect(out).toContain('GOOD-web')
      expect(out).toContain('GOOD-sum')
    })
})
