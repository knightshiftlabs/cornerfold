// Several pages to a sheet, and booklets: the arithmetic, and the finished PDF through the engine as it runs.
import { beforeAll, describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { bookletSides, describeSheets, placeInCell, planSheets, type SheetOptions } from '../src/lib/sheets'
import { formPdf } from './helpers/fixtures'

const four: SheetOptions = { kind: 'pages', per: 4, paper: 'a4', frame: false }
const A4: [number, number] = [595.28, 841.89]

describe('planning', () => {
  it('two upright pages lie side by side on turned paper; two wide ones stand on upright paper', () => {
    const up = planSheets(3, A4, { ...four, per: 2 })
    expect(up.size).toEqual([841.89, 595.28])
    expect(up.cells[0].x).toBeLessThan(up.cells[1].x)
    expect(up.sides).toEqual([[0, 1], [2, null]])
    const wide = planSheets(2, [842, 595], { ...four, per: 2 })
    expect(wide.size).toEqual(A4)
    expect(wide.cells[0].y).toBeGreaterThan(wide.cells[1].y) // the first is on top
  })
  it('every cell is on the paper, and none overlaps another', () => {
    for (const per of [2, 4, 6, 9] as const)
      for (const page of [A4, [842, 595], [300, 300]] as [number, number][]) {
        const { size, cells } = planSheets(20, page, { ...four, per })
        expect(cells).toHaveLength(per)
        cells.forEach((c, i) => {
          expect(Math.min(c.x, c.y, size[0] - c.x - c.width, size[1] - c.y - c.height)).toBeGreaterThan(14)
          for (const d of cells.slice(i + 1)) expect(c.x + c.width <= d.x || d.x + d.width <= c.x || c.y + c.height <= d.y || d.y + d.height <= c.y).toBe(true)
        })
      }
  })
  it('a booklet, folded, reads in order', () => {
    expect(bookletSides(8)).toEqual([[7, 0], [1, 6], [5, 2], [3, 4]])
    expect(bookletSides(5)).toEqual([[null, 0], [1, null], [null, 2], [3, 4]])
    for (const n of [1, 4, 6, 13, 40]) {
      const sides = bookletSides(n)
      // Turning the leaves: each right-hand page, then the left-hand page on its back.
      const read: (number | null)[] = []
      for (let s = 0; s < sides.length; s += 2) read.push(sides[s][1], sides[s + 1][0])
      for (let s = sides.length - 2; s >= 0; s -= 2) read.push(sides[s + 1][1], sides[s][0])
      expect(read.filter((p) => p !== null)).toEqual(Array.from({ length: n }, (_, i) => i))
    }
  })
  it('puts a page of any turn squarely in its cell', () => {
    const cell = { x: 100, y: 50, width: 200, height: 400 }
    const box = { x: 10, y: 20, width: 300, height: 500 }
    for (const turn of [0, 90, 180, 270] as const) {
      const { matrix: [a, b, c, d, e, f], seen } = placeInCell(box, turn, cell)
      const to = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f]
      const [p, q] = [to(10, 20), to(310, 520)]
      expect(Math.min(p[0], q[0])).toBeCloseTo(seen.x)
      expect(Math.max(p[1], q[1])).toBeCloseTo(seen.y + seen.height)
      // The top left of the page as seen: its top left, or the corner that a clockwise turn brings there.
      const top = { 0: to(10, 520), 90: to(10, 20), 180: to(310, 20), 270: to(310, 520) }[turn]
      expect(top[0]).toBeCloseTo(seen.x)
      expect(top[1]).toBeCloseTo(seen.y + seen.height)
    }
  })
  it('says what will be printed', () => {
    expect(describeSheets(9, four)).toBe('9 pages on 3 sides of A4')
    expect(describeSheets(10, { ...four, kind: 'booklet' })).toBe('10 pages on 3 sheets of A4, printed on both sides')
  })
})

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
let seq = 40_000
async function sheets(bytes: Uint8Array, pages: { index: number; rotation?: number }[], o: SheetOptions, extra = {}) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf
  const id = `s${++seq}`
  await handler({ data: { id: seq, op: 'stamp', name: 'out', options: { stamps: { sheets: o }, ...extra }, pages: pages.map((p) => ({ rotation: 0, ...p, sourceId: id })), sources: [{ id, kind: 'pdf', pageCount: 9, bytes, name: 'x' }] } })
  if (!received[0].ok) throw new Error(received[0].error)
  return received[0].files![0].bytes
}
/** Words with where they are on each page, from the top left, as fractions; and a look at the colour of a spot. */
async function look(bytes: Uint8Array) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const out = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const vp = page.getViewport({ scale: 1 })
    const words = (await page.getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim() ? [{ str: i.str, at: vp.convertToViewportPoint(i.transform[4], i.transform[5]) }] : []))
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx as never, viewport: vp }).promise
    out.push({ width: vp.width, height: vp.height, words: words.map((w) => ({ str: w.str, x: w.at[0] / vp.width, y: w.at[1] / vp.height })), ink: (x: number, y: number) => [...ctx.getImageData(x * vp.width, y * vp.height, 1, 1).data].slice(0, 3) })
  }
  await doc.loadingTask.destroy()
  return out
}
async function numbered(n: number) {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= n; i++) {
    const p = d.addPage([400, 600])
    p.drawText(`Page ${i}`, { x: 40, y: 540, size: 30, font })
    p.drawRectangle({ x: 0, y: 0, width: 400, height: 60, color: rgb(1, 0, 0) }) // red along the bottom edge
  }
  return d.save()
}

describe('the finished file', () => {
  it('has the pages in reading order, each whole, with words still words', async () => {
    const [one, two] = await look(await sheets(await numbered(5), [0, 1, 2, 3, 4].map((index) => ({ index })), four))
    expect(one.words.map((w) => w.str)).toEqual(['Page 1', 'Page 2', 'Page 3', 'Page 4'])
    const [a, b, c, d] = one.words
    expect(a.x < 0.5 && b.x > 0.5 && a.y < 0.5 && b.y < 0.5 && c.x < 0.5 && c.y > 0.5 && d.x > 0.5 && d.y > 0.5).toBe(true)
    expect(one.ink(0.25, 0.47)).toEqual([255, 0, 0]) // the foot of page 1
    expect(two.words.map((w) => w.str)).toEqual(['Page 5'])
  })
  it('a page turned here, or in its file, is seen turned', async () => {
    const d = await PDFDocument.load(await numbered(2))
    d.getPage(1).setRotation(degrees(180))
    const [one] = await look(await sheets(await d.save(), [{ index: 0, rotation: 180 }, { index: 1 }], { ...four, per: 2 }))
    // Both upside down: the red foot is at the top.
    expect(one.ink(0.25, 0.08)).toEqual([255, 0, 0])
    expect(one.ink(0.75, 0.08)).toEqual([255, 0, 0])
  })
  it('a booklet has its first page on the right of the first side', async () => {
    const all = await look(await sheets(await numbered(4), [0, 1, 2, 3].map((index) => ({ index })), { ...four, kind: 'booklet' }))
    expect(all).toHaveLength(2)
    expect(all[0].words.map((w) => [w.str, w.x > 0.5]).sort()).toEqual([['Page 1', true], ['Page 4', false]])
    expect(all[1].words.map((w) => [w.str, w.x > 0.5]).sort()).toEqual([['Page 2', false], ['Page 3', true]])
  })
  it('keeps what was filled in, and leaves nothing behind that speaks of the old pages', async () => {
    const form = await formPdf()
    const name = (await PDFDocument.load(form)).getForm().getFields().find((f) => f.constructor.name.includes('TextField'))!.getName()
    const d = await PDFDocument.load(form)
    d.getForm().getTextField(name).setText('Filled by hand')
    const out = await sheets(await d.save(), [{ index: 0 }], { ...four, per: 2 })
    expect((await look(out))[0].words.map((w) => w.str).join(' ')).toContain('Filled by hand')
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(1)
    expect(doc.catalog.has(PDFName.of('AcroForm'))).toBe(false)
    expect(doc.context.enumerateIndirectObjects().filter(([, o]) => String(o).includes('/Type /Page\n'))).toHaveLength(1)
  })
  it('an empty page is an empty space', async () => {
    const d = await PDFDocument.load(await numbered(1))
    d.addPage([400, 600])
    const out = await look(await sheets(await d.save(), [{ index: 1 }, { index: 0 }], { ...four, per: 2, frame: true }))
    expect(out[0].words.map((w) => w.x > 0.5)).toEqual([true])
  })
})
