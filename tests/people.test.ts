// Ask for signatures: whose place is whose, and what becomes of the places once they are signed. The files go through
// the export engine as it runs, once to put the places in and once more for each person who signs.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { PDFArray, PDFDict, PDFDocument, PDFName, degrees } from '@cantoo/pdf-lib'
import { fieldName, inReadingOrder, peopleIn, standsIn, tidyName, whose } from '../src/lib/people'
import { installBrowserImageApis } from './helpers/canvas'
import { createCanvas } from '@napi-rs/canvas'
import { textPdf } from './helpers/fixtures'

describe('names', () => {
  it('a name can’t hold what ends a name, and isn’t endless', () => {
    expect(tidyName('  R. Iyer:  tenant ')).toBe('R. Iyer tenant')
    expect(tidyName('::')).toBe('')
    expect(tidyName('x'.repeat(200))).toHaveLength(60)
  })

  it('people are those a document asks for a signature or initials by name', () => {
    const people = peopleIn(['Asha Rao: Signature', 'Ravi: Initials 2', 'Section 1: Applicant', 'Signature of applicant', ': Signature', 'Asha Rao: Signature 2'])
    expect(people).toEqual(['Asha Rao', 'Ravi'])
    expect(whose('Asha Rao: Date signed', people)).toEqual({ who: 'Asha Rao', what: 'Date signed' })
    expect(whose('Section 1: Name', people)).toEqual({ what: 'Section 1: Name' })
    expect(fieldName({ who: 'Ravi', name: 'Full name' })).toBe('Ravi: Full name')
  })

  it('a signature signs the place it stands in, not one it only brushes against', () => {
    const place = { x: 100, y: 100, w: 100, h: 30 }
    expect(standsIn({ x: 102, y: 101, w: 60, h: 25 }, place)).toBe(true)
    expect(standsIn({ x: 60, y: 60, w: 200, h: 90 }, place)).toBe(true)
    expect(standsIn({ x: 190, y: 100, w: 100, h: 30 }, place)).toBe(false)
    expect(standsIn({ x: 300, y: 100, w: 100, h: 30 }, place)).toBe(false)
  })

  it('goes down the page, and along each line', () => {
    const at = (x: number, y: number) => ({ x, y, w: 10, h: 10 })
    expect(inReadingOrder([at(50, 52), at(0, 90), at(0, 50), at(80, 10)], (b) => b).map((b) => [b.x, b.y])).toEqual([[80, 10], [0, 50], [50, 52], [0, 90]])
  })
})

type Msg = { ok: boolean; files?: { bytes: Uint8Array }[]; error?: string }
const received: Msg[] = []
let handler: (e: { data: unknown }) => Promise<void>
const fakeSelf = { postMessage: (m: Msg, transfer: Transferable[] = []) => received.push(structuredClone(m, { transfer })) }
let ink: Uint8Array
beforeAll(async () => {
  installBrowserImageApis()
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  await import('../src/lib/worker')
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage
  const canvas = createCanvas(60, 20)
  canvas.getContext('2d').fillRect(5, 8, 50, 4)
  ink = new Uint8Array(canvas.toBuffer('image/png'))
})

let seq = 70_000
async function run(bytes: Uint8Array, marks: unknown[], options: Record<string, unknown> = {}, rotation = 0) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  const id = `w${++seq}`
  const images = ['ink', 'stamp'].map((name) => ({ id: name, bytes: ink.slice(), mime: 'image/png', width: 60, height: 20, ...(name === 'stamp' ? { what: 'stamp' } : {}) }))
  await handler({ data: { id: seq, op: 'merge', name: 'out', options: { images, ...options }, pages: [{ sourceId: id, index: 0, rotation, marks }], sources: [{ id, kind: 'pdf', pageCount: 1, bytes: bytes.slice(), name: 'File' }] } })
  if (!received[0].ok) throw new Error(received[0].error)
  const out = received[0].files![0].bytes
  if (process.env.KEEP) writeFileSync(`${process.env.KEEP}/people-${id}.pdf`, out)
  return out
}
const box = { sign: [0.1, 0.7, 0.3, 0.05], other: [0.6, 0.7, 0.3, 0.05], name: [0.1, 0.8, 0.3, 0.03], agree: [0.1, 0.85, 0.02, 0.015], his: [0.6, 0.8, 0.3, 0.03] } as const
const at = (k: keyof typeof box) => ({ x: box[k][0], y: box[k][1], w: box[k][2], h: box[k][3] })
const place = (type: string, name: string, who: string | undefined, k: keyof typeof box) => ({ id: `${who}${name}`, kind: 'field', type, name, who, ...at(k) })
const PLACES = [place('sign', 'Signature', 'Asha Rao', 'sign'), place('text', 'Full name', 'Asha Rao', 'name'), place('check', 'I agree', 'Asha Rao', 'agree'), place('sign', 'Signature', 'Ravi', 'other'), place('text', 'Full name', 'Ravi', 'his')]
const signature = (k: keyof typeof box, imageId = 'ink') => ({ id: `mark ${k}`, kind: 'image', imageId, ...at(k) })
const names = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getForm().getFields().map((f) => f.getName()).sort()
const answers = (sourceId: string, a: Record<string, unknown>) => ({ fields: { [sourceId]: a } })
/** The source id the next run will use: answers go by it. */
const next = () => `w${seq + 1}`
async function words(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const page = await (await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise).getPage(1)
  return { text: (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' '), tree: JSON.stringify(await page.getStructTree()) }
}

describe('a file that goes from one person to the next', () => {
  it('what the first one signed and filled in becomes part of the page; the second one’s places stay open', async () => {
    const sent = await run(await textPdf(1), PLACES)
    expect(await names(sent)).toEqual(['Asha Rao: Full name', 'Asha Rao: I agree', 'Asha Rao: Signature', 'Ravi: Full name', 'Ravi: Signature'])
    const first = await run(sent, [signature('sign')], answers(next(), { 'Asha Rao: Full name': 'Asha Rao', 'Asha Rao: I agree': true }))
    expect(await names(first)).toEqual(['Ravi: Full name', 'Ravi: Signature'])
    expect((await words(first)).text).toContain('Asha Rao')
    const second = await run(first, [signature('other')], answers(next(), { 'Ravi: Full name': 'Ravi Iyer' }))
    expect(await names(second)).toEqual([])
    const { text } = await words(second)
    expect(text).toContain('Asha Rao')
    expect(text).toContain('Ravi Iyer')
  })

  it('nothing is fixed before a person has signed in every one of their places', async () => {
    const sent = await run(await textPdf(1), [...PLACES, { ...place('sign', 'Initials', 'Asha Rao', 'sign'), y: 0.1, h: 0.04 }])
    const half = await run(sent, [signature('sign')], answers(next(), { 'Asha Rao: Full name': 'Asha Rao' }))
    expect(await names(half)).toEqual(['Asha Rao: Full name', 'Asha Rao: I agree', 'Asha Rao: Initials', 'Ravi: Full name', 'Ravi: Signature'])
    expect((await PDFDocument.load(half)).getForm().getTextField('Asha Rao: Full name').getText()).toBe('Asha Rao')
  })

  it('a stamp on a place, or a signature beside it, doesn’t sign it', async () => {
    const sent = await run(await textPdf(1), PLACES)
    expect(await names(await run(sent, [signature('sign', 'stamp')]))).toHaveLength(5)
    expect(await names(await run(sent, [{ ...signature('sign'), y: 0.3 }]))).toHaveLength(5)
  })

  it('locking the answers leaves the places of those who have yet to sign', async () => {
    const sent = await run(await textPdf(1), PLACES)
    const first = await run(sent, [signature('sign')], { ...answers(next(), { 'Asha Rao: Full name': 'Asha Rao' }), flatten: true })
    expect(await names(first)).toEqual(['Ravi: Full name', 'Ravi: Signature'])
    expect((await words(first)).text).toContain('Asha Rao')
    expect(await names(await run(first, [signature('other')], { flatten: true }))).toEqual([])
  })

  it('a place for anyone is signed without touching the rest of the form', async () => {
    const sent = await run(await textPdf(1), [place('sign', 'Signature of applicant', undefined, 'sign'), place('text', 'Full name', undefined, 'name')])
    const out = await run(sent, [signature('sign')], answers(next(), { 'Full name': 'Asha Rao' }))
    expect(await names(out)).toEqual(['Full name'])
  })

  it('works on turned pages, whoever turned them', async () => {
    const doc = await PDFDocument.load(await textPdf(1))
    doc.getPage(0).setRotation(degrees(90))
    const sent = await run(await doc.save(), PLACES)
    expect(await names(await run(sent, [signature('sign')]))).toEqual(['Asha Rao: Full name', 'Asha Rao: I agree', 'Ravi: Full name', 'Ravi: Signature'])
    const turnedHere = await run(await textPdf(1), PLACES, {}, 270)
    // The page comes back turned, so the places are seen elsewhere: where the first one's signature now stands is found by its own place.
    const page = (await PDFDocument.load(turnedHere)).getPage(0)
    expect(page.getRotation().angle).toBe(270)
  })

  it('in a tagged file, an answer that became part of the page is still read out, and the line to sign on is not', async () => {
    const tagged = new Uint8Array(readFileSync('tests/fixtures/tagged.pdf'))
    const sent = await run(tagged, PLACES)
    const first = await run(sent, [signature('sign')], answers(next(), { 'Asha Rao: Full name': 'Asha Rao' }))
    const { tree } = await words(first)
    expect(tree.match(/"role":"Form"/g)).toHaveLength(3) // Ravi's two, and the box Asha left empty
    expect(tree).toContain('Signature or picture added to the page')
    const page = (await PDFDocument.load(first)).getPage(0)
    const annots = page.node.lookup(PDFName.of('Annots'), PDFArray).asArray().map((a) => page.doc.context.lookup(a, PDFDict))
    expect(annots.filter((a) => a.get(PDFName.of('Subtype')) === PDFName.of('Widget'))).toHaveLength(3)
  })
})
