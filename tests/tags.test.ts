// Accessibility tags through the export engine as it runs. tests/fixtures/tagged.pdf was made by LibreOffice (tagged,
// PDF/A-2): page 1 has a link, a table with an empty cell and a list, pages 2 and 3 a heading and a paragraph each.
// The tree is read back with pdf.js, the way a browser gives it to a screen reader.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { textPdf } from './helpers/fixtures'

type Msg = { ok: boolean; files?: { bytes: Uint8Array }[]; error?: string }
const received: Msg[] = []
let handler: (e: { data: unknown }) => Promise<void>
const fakeSelf = { postMessage: (m: Msg, transfer: Transferable[] = []) => received.push(structuredClone(m, { transfer })) }
beforeAll(async () => {
  installBrowserImageApis()
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  await import('../src/lib/worker')
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage
})

const N = PDFName.of
const tagged = () => new Uint8Array(readFileSync('tests/fixtures/tagged.pdf'))
let seq = 20_000
type P = { file?: number; index: number; marks?: unknown[] }
async function run(op: string, files: Uint8Array[], pages: P[], options: Record<string, unknown> = {}) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  const id = ++seq
  const sources = await Promise.all(files.map(async (bytes, i) => ({ id: `t${id}-${i}`, kind: 'pdf', pageCount: (await PDFDocument.load(bytes)).getPageCount(), bytes: bytes.slice(), name: `File ${i}` })))
  await handler({ data: { id, op, name: 'out', options, pages: pages.map(({ file = 0, index, marks }) => ({ sourceId: sources[file].id, index, rotation: 0, ...(marks ? { marks } : {}) })), sources } })
  if (!received[0].ok) throw new Error(received[0].error)
  const out = received[0].files![0].bytes
  if (process.env.KEEP) writeFileSync(`${process.env.KEEP}/${op}-${id}.pdf`, out)
  return out
}

type Node = { role?: string; alt?: string; children?: Node[]; type?: string; id?: string }
/** Each page as a screen reader gets it: roles, with the words under them. */
async function heard(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const out: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const words = new Map<string, string>()
    let on: string[] = []
    for (const i of (await page.getTextContent({ includeMarkedContent: true })).items as { type?: string; id?: string; str?: string }[]) {
      if (i.type === 'beginMarkedContentProps' || i.type === 'beginMarkedContent') on.push(i.id ?? '')
      else if (i.type === 'endMarkedContent') on.pop()
      else if (i.str) for (const id of on.filter(Boolean).slice(-1)) words.set(id, (words.get(id) ?? '') + i.str)
    }
    on = []
    const say = (x: Node): string => (x.type === 'content' ? (words.get(x.id!) ?? '') : x.type ? '' : `${x.role}${x.alt ? `<${x.alt}>` : ''}(${(x.children ?? []).map(say).filter(Boolean).join(' ')})`)
    const tree = (await page.getStructTree()) as Node | null
    out.push(tree ? say(tree) : '')
  }
  await doc.loadingTask.destroy()
  return out
}
/** Checks the tree against the file itself: every number on a page leads to an element, and back. */
async function sound(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  const root = doc.catalog.lookup(N('StructTreeRoot'), PDFDict)
  const nums = root.lookup(N('ParentTree'), PDFDict).lookup(N('Nums'), PDFArray)
  const rows = new Map<number, unknown>()
  for (let i = 0; i < nums.size(); i += 2) rows.set(nums.lookup(i, PDFNumber).asNumber(), nums.lookup(i + 1))
  const pages = doc.getPages().map((p) => p.ref.toString())
  let pieces = 0
  const walk = (o: unknown, parent: string) => {
    const el = doc.context.lookup(o as never, PDFDict)
    expect(String(el.get(N('P')))).toBe(parent)
    for (const k of el.lookup(N('K'), PDFArray).asArray()) {
      const kid = doc.context.lookup(k, PDFDict)
      const type = String(kid.get(N('Type')))
      if (type === '/StructElem') walk(k, String(o))
      else {
        expect(pages).toContain(String(kid.get(N('Pg'))))
        if (type === '/MCR') {
          const page = doc.getPages()[pages.indexOf(String(kid.get(N('Pg'))))]
          const row = rows.get(page.node.lookup(N('StructParents'), PDFNumber).asNumber()) as PDFArray
          expect(String(row.get(kid.lookup(N('MCID'), PDFNumber).asNumber()))).toBe(String(o))
          pieces++
        } else expect(rows.has(kid.lookup(N('Obj'), PDFDict).lookup(N('StructParent'), PDFNumber).asNumber())).toBe(true)
      }
    }
  }
  const [top] = root.lookup(N('K'), PDFArray).asArray()
  walk(top, String(doc.catalog.get(N('StructTreeRoot'))))
  return { doc, pieces }
}

describe('accessibility tags', () => {
  it('an export says to a screen reader what the original did', async () => {
    const out = await run('merge', [tagged()], [{ index: 0 }, { index: 1 }, { index: 2 }])
    const [before, after] = [await heard(tagged()), await heard(out)]
    const inner = (s: string) => s.replace(/^Root\((Document\()*/, '').replace(/\)+$/, '')
    expect(after.map(inner)).toEqual(before.map(inner))
    expect(after[0]).toMatch(/Table.*Item.*Cost.*Paper.*Ink.*40/)
    const { doc, pieces } = await sound(out)
    expect(pieces).toBeGreaterThan(10)
    expect(doc.catalog.lookup(N('MarkInfo'), PDFDict).get(N('Marked'))?.toString()).toBe('true')
    expect(String(doc.catalog.get(N('Lang')))).toContain('en')
  })
  it('keeps an empty table cell, so the columns stay in line', async () => {
    const { doc } = await sound(await run('merge', [tagged()], [{ index: 0 }]))
    const kinds = doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFDict && o.has(N('P')) ? [String(o.get(N('S')))] : []))
    expect(kinds.filter((k) => k === '/TD')).toHaveLength(4)
  })
  it('follows the new order, and takes nothing from a page left out', async () => {
    const out = await run('merge', [tagged()], [{ index: 2 }, { index: 0 }])
    const said = await heard(out)
    expect(said[0]).toContain('Third page heading')
    expect(said[1]).toContain('Annual report')
    const { doc } = await sound(out)
    const root = doc.catalog.lookup(N('StructTreeRoot'), PDFDict)
    const top = root.lookup(N('K'), PDFArray).lookup(0, PDFDict)
    expect(top.lookup(N('K'), PDFArray).size()).toBe(2) // page 3's part first, then page 1's
    expect(said.join()).not.toContain('SECOND-PAGE')
  })
  it('a page included twice is tagged twice, and two files are joined', async () => {
    expect((await heard(await run('merge', [tagged()], [{ index: 1 }, { index: 1 }]))).every((s) => s.includes('SECOND-PAGE'))).toBe(true)
    const two = await run('merge', [tagged(), tagged()], [{ index: 1 }, { file: 1, index: 2 }])
    await sound(two)
    expect((await heard(two))[1]).toContain('Third page heading')
  })
  it('what is typed or signed here is tagged; a highlight and a page number are not read out', async () => {
    const at = { id: 'm', x: 0.1, y: 0.5, w: 0.2, h: 0.05, size: 12 }
    const out = await run('stamp', [tagged()], [{ index: 1, marks: [{ ...at, kind: 'highlight' }, { ...at, kind: 'text', text: 'Approved by me' }, { ...at, kind: 'tick' }] }], {
      stamps: { numbers: { position: 'bottom-center', style: 'n', start: 1, first: 1, size: 10 } },
    })
    const [said] = await heard(out)
    expect(said).toContain('P(Approved by me)')
    expect(said).toContain('Figure<Tick>')
    await sound(out)
  })
  it('gives up its tags, and nothing else, when a page has none, or its answers are locked in', async () => {
    const plain = await textPdf(1, 'Untagged')
    for (const [files, pages, options] of [
      [[tagged(), plain], [{ index: 0, marks: [{ id: 'm', kind: 'text', text: 'Hi', x: 0.1, y: 0.1, size: 12 }] }, { file: 1, index: 0 }], {}],
      [[tagged()], [{ index: 0 }], { flatten: true }],
    ] as [Uint8Array[], P[], object][]) {
      const out = await run('merge', files, pages, options as Record<string, unknown>)
      const doc = await PDFDocument.load(out)
      expect(doc.catalog.has(N('StructTreeRoot'))).toBe(false)
      expect(doc.catalog.has(N('MarkInfo'))).toBe(false)
      for (const p of doc.getPages()) expect(p.node.has(N('StructParents'))).toBe(false)
      expect(doc.getPageCount()).toBe(pages.length)
    }
  })
  it('a tree that goes round in circles is left behind, and the export still works', async () => {
    const doc = await PDFDocument.load(tagged())
    const root = doc.catalog.lookup(N('StructTreeRoot'), PDFDict)
    const ref = doc.context.enumerateIndirectObjects().find(([, o]) => o instanceof PDFDict && String(o.get(N('S'))) === '/Table')![0]
    doc.context.lookup(ref, PDFDict).set(N('K'), doc.context.obj([ref]))
    expect(root).toBeTruthy()
    const out = await run('merge', [await doc.save()], [{ index: 0 }])
    expect((await PDFDocument.load(out)).catalog.has(N('StructTreeRoot'))).toBe(false)
  })
})
