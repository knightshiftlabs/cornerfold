// Layers a PDF's author switched off must still be off in everything Cornerfold exports, through the engine as it runs.
import { beforeAll, describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'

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
/** Two pages: the first with a hidden black square and a shown blue one, the second with a layer of its own. */
async function layered(how: 'off' | 'baseOff' = 'off') {
  const d = await PDFDocument.create()
  const c = d.context
  const layer = (name: string) => c.register(c.obj({ Type: 'OCG', Name: PDFString.of(name) }))
  const [notes, plan, prices] = [layer('Notes'), layer('Plan'), layer('Prices')]
  const print = { Event: 'Print', Category: ['Print'], OCGs: [plan] }
  d.catalog.set(N('OCProperties'), c.obj({ OCGs: [notes, plan, prices], D: how === 'off' ? { OFF: [notes, prices], AS: [print] } : { BaseState: 'OFF', ON: [plan] } }))
  const page = (used: Record<string, PDFRef>, content: string) => {
    const p = d.addPage([300, 300])
    p.node.set(N('Resources'), c.obj({ Properties: used }))
    p.node.set(N('Contents'), c.register(c.stream(content)))
  }
  page({ A: notes, B: plan }, '/OC /A BDC 0 0 0 rg 20 20 100 100 re f EMC /OC /B BDC 0 0 1 rg 160 160 100 100 re f EMC')
  page({ C: prices }, '/OC /C BDC 0 0 0 rg 20 20 100 100 re f EMC')
  return d.save()
}
let seq = 9000
async function run(op: string, bytes: Uint8Array, indices: number[], options = {}) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  const id = `l${++seq}`
  await handler({ data: { id: seq, op, name: 'out', options, pages: indices.map((index) => ({ sourceId: id, index, rotation: 0 })), sources: [{ id, kind: 'pdf', pageCount: 2, bytes, name: 'Plan' }] } })
  if (!received[0].ok) throw new Error(received[0].error)
  return received[0].files!.map((f) => f.bytes)
}
async function read(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  const props = doc.catalog.lookup(N('OCProperties'), PDFDict)
  const config = props.lookup(N('D'), PDFDict)
  const names = (a: PDFArray) => a.asArray().map((r) => doc.context.lookup(r, PDFDict).lookup(N('Name'), PDFString).decodeText()).sort()
  return { doc, config, all: names(props.lookup(N('OCGs'), PDFArray)), off: names(config.lookup(N('OFF'), PDFArray)) }
}
/** Whether the black square of page 1 can be seen, drawn by pdf.js. */
async function squareShows(bytes: Uint8Array) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const page = await doc.getPage(1)
  const canvas = createCanvas(300, 300)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 300, 300)
  await page.render({ canvasContext: ctx as never, viewport: page.getViewport({ scale: 1 }) }).promise
  await doc.loadingTask.destroy()
  return ctx.getImageData(70, 230, 1, 1).data[0] < 128
}

describe('layers', () => {
  for (const how of ['off', 'baseOff'] as const)
    for (const op of ['merge', 'compress'])
      it(`${op}: a hidden layer stays hidden (${how})`, async () => {
        const [out] = await run(op, await layered(how), [0, 1], { preset: 'light' })
        expect(await squareShows(out)).toBe(false)
        if (op === 'compress') return // it may give the file back as it was, when that is the smallest
        const { all, off } = await read(out)
        expect(all).toEqual(['Notes', 'Plan', 'Prices'])
        expect(off).toEqual(['Notes', 'Prices'])
      })
  it('names no layer of a page that was left out, and leaves no marks behind', async () => {
    const [out] = await run('merge', await layered(), [0])
    const { doc, all, off } = await read(out)
    expect(all).toEqual(['Notes', 'Plan'])
    expect(off).toEqual(['Notes'])
    for (const [, o] of doc.context.enumerateIndirectObjects()) expect(String(o)).not.toMatch(/Prices|CornerfoldLayer/)
  })
  it('keeps the rule for what a layer does when printed', async () => {
    const [out] = await run('merge', await layered(), [0])
    const { config } = await read(out)
    expect(String(config.lookup(N('AS'), PDFArray).lookup(0, PDFDict).get(N('Event')))).toBe('/Print')
  })
  it('adds nothing to a file without layers', async () => {
    const d = await PDFDocument.create()
    d.addPage([200, 200])
    const [out] = await run('merge', await d.save(), [0])
    expect((await PDFDocument.load(out)).catalog.has(N('OCProperties'))).toBe(false)
  })
})
