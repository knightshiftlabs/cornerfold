// Redaction: pages with boxes are replaced by flattened pictures before anything is exported.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from '@cantoo/pdf-lib'
import { markContext, drawMarks } from '../src/lib/markDraw'
import type { Mark } from '../src/lib/marks'

const rendered = vi.fn(async (_source: unknown, _index: number, _boxes: unknown[]) => ({ bytes: new Uint8Array([1, 2, 3]), width: 1654, height: 2339 }))
const cleared = vi.fn(async (..._a: unknown[]) => [{ text: 'kept', x: 10, y: 700, angle: 0, width: 20, height: 12 }])
const forgotten: string[][] = []
vi.mock('../src/lib/pdf', () => ({
  pdfPageSize: async () => [595, 842],
  openPdf: async (id: string) => void opened.push(id),
  releaseSource: (id: string) => void released.push(id),
  renderRedacted: (...a: Parameters<typeof rendered>) => rendered(...a),
  clearWords: (...a: unknown[]) => cleared(...a),
  pageText: vi.fn(async () => 'SECRET'),
  EngineError: class extends Error {},
}))
const jobs = vi.fn(async (..._a: unknown[]) => ({ files: [{ name: 'page', bytes: new Uint8Array([9]) }] }))
const opened: string[] = []
const released: string[] = []
const others = vi.fn(async (_kept: { index: number }[], _hidden: number[]): Promise<number[]> => [])
vi.mock('../src/lib/engine', () => ({ forgetSources: (ids: string[]) => forgotten.push(ids), otherViewsOf: (...a: Parameters<typeof others>) => others(...a), runJob: (...a: unknown[]) => jobs(...a) }))

let useStore: typeof import('../src/lib/store').useStore
let withRedactions: typeof import('../src/lib/redact').withRedactions
const box = (id = 'b', x = 0.1): Mark => ({ id, kind: 'redact', x, y: 0.1, w: 0.3, h: 0.05 })
const pdfSource = { id: 's', name: 'file', kind: 'pdf' as const, bytes: new Uint8Array(1), pageCount: 3 }
const page = (id: string, index: number, marks?: Mark[], rotation = 0) => ({ id, sourceId: 's', index, rotation, ...(marks ? { marks } : {}) })

beforeEach(async () => {
  vi.resetModules()
  rendered.mockClear()
  cleared.mockClear()
  jobs.mockClear()
  opened.length = released.length = 0
  forgotten.length = 0
  ;(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false })
  ;({ useStore } = await import('../src/lib/store'))
  ;({ withRedactions } = await import('../src/lib/redact'))
  useStore.setState({ sources: { s: pdfSource } })
})
afterEach(() => vi.restoreAllMocks())

describe('flattening redacted pages before export', () => {
  it('leaves pages with no redactions exactly as they are, and draws nothing', async () => {
    const pages = [page('a', 0), page('b', 1, [{ id: 't', kind: 'text', x: 0, y: 0, text: 'hi', size: 12 }])]
    const out = await withRedactions(pages)
    expect(out.pages).toBe(pages)
    expect(rendered).not.toHaveBeenCalled()
  })

  it('a page that is another view of what a redacted page shows goes out as a picture too, with no boxes on it', async () => {
    others.mockResolvedValueOnce([1])
    const { pages } = await withRedactions([page('a', 0, [box()]), page('b', 1), page('c', 2)])
    expect(others.mock.lastCall![0].map((p) => p.index)).toEqual([1, 2])
    expect(others.mock.lastCall![1]).toEqual([0])
    expect(pages.map((p) => p.sourceId === 's')).toEqual([false, false, true])
    expect(rendered.mock.calls.map((c) => [c[1], c[2].length])).toEqual([[0, 1], [1, 0]])
  })

  it('if that can’t be told, nothing is exported', async () => {
    others.mockRejectedValueOnce(new Error('damaged'))
    await expect(withRedactions([page('a', 0, [box()]), page('b', 1)])).rejects.toThrow('damaged')
  })

  it('replaces a redacted page with its picture, the same size in points, and keeps its turn', async () => {
    const pages = [page('a', 0), page('b', 1, [box()], 90), page('c', 2)]
    const out = await withRedactions(pages)
    expect(out.pages[0]).toBe(pages[0])
    expect(out.pages[2]).toBe(pages[2])
    const flat = out.pages[1]
    expect(flat.index).toBe(0)
    expect(flat.rotation).toBe(90)
    expect(flat.marks).toBeUndefined() // the redaction is gone from the marks: it is in the pixels
    expect(jobs).not.toHaveBeenCalled()
    const source = out.sources[flat.sourceId]
    expect(source).toMatchObject({ kind: 'image', mime: 'image/jpeg', pageCount: 1, width: 1654, height: 2339, pointSize: [595, 842] })
    expect(rendered).toHaveBeenCalledTimes(1)
    expect(rendered.mock.calls[0][1]).toBe(1) // the page asked for, from the original file
    expect(rendered.mock.calls[0][2]).toEqual([{ x: 0.1, y: 0.1, w: 0.3, h: 0.05 }])
  })

  it('puts everything added to the page into the picture, under the boxes, and never on top of it', async () => {
    const text: Mark = { id: 't', kind: 'text', x: 0.1, y: 0.1, text: 'typed, then covered', size: 12 }
    const out = await withRedactions([page('b', 1, [text, box()], 90)])
    // The page is made whole first: its own content with the text drawn on it, no box, and no turn.
    expect(jobs).toHaveBeenCalledTimes(1)
    expect(jobs.mock.calls[0][0]).toBe('merge')
    expect(jobs.mock.calls[0][1]).toEqual([{ id: 'b', sourceId: 's', index: 1, rotation: 0, marks: [text] }])
    // That whole page is what gets drawn and searched for words to keep, and it is let go afterwards.
    expect(opened).toHaveLength(1)
    expect((rendered.mock.calls[0][0] as { id: string }).id).toBe(opened[0])
    expect((cleared.mock.calls[0][0] as { id: string }).id).toBe(opened[0])
    expect(released).toEqual(opened)
    expect(out.pages[0].marks).toBeUndefined()
    expect(out.pages[0].rotation).toBe(90)
  })
  it('does the same for form answers, and draws the page again when an answer changes', async () => {
    const pages = [page('b', 1, [box()])]
    useStore.setState({ fieldValues: { s: { Phone: '98765 43210' } } })
    const first = await withRedactions(pages)
    expect(jobs).toHaveBeenCalledTimes(1)
    await withRedactions(pages)
    expect(jobs).toHaveBeenCalledTimes(1)
    useStore.setState({ fieldValues: { s: { Phone: '98765 00000' } } })
    const second = await withRedactions(pages)
    expect(jobs).toHaveBeenCalledTimes(2)
    expect(second.pages[0].sourceId).not.toBe(first.pages[0].sourceId)
  })
  it('lets the whole page go even when drawing it fails', async () => {
    rendered.mockRejectedValueOnce(new Error('out of memory'))
    await expect(withRedactions([page('b', 1, [{ id: 'k', kind: 'tick', x: 0, y: 0, size: 9 }, box()])])).rejects.toThrow('out of memory')
    expect(released).toEqual(opened)
  })

  it('does not change the files in the store: the original pages stay as they were', async () => {
    const out = await withRedactions([page('b', 1, [box()])])
    expect(useStore.getState().sources.s).toBe(pdfSource)
    expect(Object.keys(useStore.getState().sources)).toEqual(['s'])
    expect(Object.keys(out.sources)).toHaveLength(2)
  })

  it('draws each redacted page once for the same boxes, and again when a box changes', async () => {
    await withRedactions([page('b', 1, [box()])])
    await withRedactions([page('b', 1, [box()])])
    expect(rendered).toHaveBeenCalledTimes(1)
    await withRedactions([page('b', 1, [box('b', 0.2)])])
    expect(rendered).toHaveBeenCalledTimes(2)
  })

  it('on a photo, maps the boxes through the paper chosen for photos', async () => {
    useStore.setState({
      sources: { p: { id: 'p', name: 'photo', kind: 'image', mime: 'image/jpeg', bytes: new Uint8Array(1), pageCount: 1, width: 800, height: 600 } },
      paper: { size: 'a4', margin: 'none', orientation: 'auto' },
    })
    const out = await withRedactions([{ id: 'x', sourceId: 'p', index: 0, rotation: 0, marks: [{ id: 'r', kind: 'redact', x: 0, y: 0, w: 1, h: 1 }] }])
    const asked = rendered.mock.calls[0][2] as { x: number; y: number; w: number; h: number }[]
    // A whole-page box covers the whole photo, however the photo sits on the paper.
    expect(asked).toEqual([{ x: 0, y: 0, w: 1, h: 1 }])
    expect(out.sources[out.pages[0].sourceId].pointSize).toBeUndefined() // a photo page follows the paper setting
  })

  it('on a landscape photo with room either side, a box over the left half of the page covers the left half of the photo', async () => {
    // 800 x 600 pixels is 600 x 450 points; on A4 turned to suit it (842 x 595) it is drawn 793.3 x 595, 24.3 in from the left.
    useStore.setState({
      sources: { p: { id: 'p', name: 'photo', kind: 'image', mime: 'image/jpeg', bytes: new Uint8Array(1), pageCount: 1, width: 800, height: 600 } },
      paper: { size: 'a4', margin: 'none', orientation: 'auto' },
    })
    await withRedactions([{ id: 'x', sourceId: 'p', index: 0, rotation: 0, marks: [{ id: 'r', kind: 'redact', x: 0, y: 0.25, w: 0.5, h: 0.5 }] }])
    const [b] = rendered.mock.calls[0][2] as { x: number; y: number; w: number; h: number }[]
    ;[b.x, b.y, b.w, b.h].forEach((v, i) => expect(v).toBeCloseTo([0, 0.25, 0.5, 0.5][i], 5))
  })

  it('draws the picture again when the paper for photos changes, since the boxes then land elsewhere on the photo', async () => {
    const photoPage = { id: 'x', sourceId: 'p', index: 0, rotation: 0, marks: [{ id: 'r', kind: 'redact' as const, x: 0, y: 0, w: 0.5, h: 0.5 }] }
    useStore.setState({
      sources: { p: { id: 'p', name: 'photo', kind: 'image', mime: 'image/jpeg', bytes: new Uint8Array(1), pageCount: 1, width: 800, height: 600 } },
      paper: { size: 'a4', margin: 'none', orientation: 'auto' },
    })
    const first = await withRedactions([photoPage])
    useStore.setState({ paper: { size: 'a4', margin: 'wide', orientation: 'portrait' } })
    const second = await withRedactions([photoPage])
    expect(rendered).toHaveBeenCalledTimes(2)
    expect(second.pages[0].sourceId).not.toBe(first.pages[0].sourceId)
    expect(rendered.mock.calls[1][2]).not.toEqual(rendered.mock.calls[0][2])
  })

  it('draws a PDF page once however often it is exported, and again for different boxes', async () => {
    await withRedactions([page('a', 0, [box()])])
    await withRedactions([page('a', 0, [box()])])
    expect(rendered).toHaveBeenCalledTimes(1)
    await withRedactions([page('a', 0, [box('b', 0.2)])])
    expect(rendered).toHaveBeenCalledTimes(2)
  })

  it('forgets the oldest pictures in the export engine once there are too many kept', async () => {
    for (let i = 0; i < 18; i++) await withRedactions([page(`p${i}`, 0, [box(`b${i}`, i / 40)])])
    expect(forgotten.flat()).toHaveLength(2)
  })
})

describe('the last line of defence in the export engine', () => {
  it('refuses a redaction that reaches it, rather than drawing a black box over text that is still there', async () => {
    const doc = await PDFDocument.create()
    const p = doc.addPage([200, 200])
    const ctx = markContext(doc, new Map())
    await ctx.ready
    await expect(drawMarks(p, [box()], ctx)).rejects.toThrow(/redaction was not applied/)
  })
})

describe('text extraction', () => {
  it('never reads the text of a redacted page', async () => {
    useStore.setState({ pages: [page('a', 0), page('b', 1, [box()])], selected: new Set() })
    const { collectText } = await import('../src/lib/exporters')
    const { pageText } = await import('../src/lib/pdf')
    const out = await collectText()
    expect(pageText).toHaveBeenCalledTimes(1)
    expect(out.text).toContain('SECRET')
    expect(out.text.match(/SECRET/g)).toHaveLength(1)
  })
})

describe('the words a redacted page keeps', () => {
  it('asks for the words clear of the boxes, and carries them with the picture to the export engine', async () => {
    const boxes = [box('b1'), box('b2', 0.5)]
    const out = await withRedactions([page('a', 0, boxes)])
    expect(cleared).toHaveBeenCalledTimes(1)
    const [source, index, given] = cleared.mock.calls[0] as [unknown, number, { x: number }[]]
    expect([source, index, given.map((b) => b.x)]).toEqual([pdfSource, 0, [0.1, 0.5]])
    expect(out.sources[out.pages[0].sourceId].words).toEqual([{ text: 'kept', x: 10, y: 700, angle: 0, width: 20, height: 12 }])
  })
})

describe('Cancel while redacted pages are being flattened', () => {
  it('stops between pages: no further page is drawn once Cancel was pressed, and no half-done result is returned', async () => {
    const { cancelWork, clearCancel } = await import('../src/lib/cancel')
    rendered.mockImplementationOnce(async () => {
      cancelWork() // pressed while the first page is being drawn
      return { bytes: new Uint8Array([1]), width: 10, height: 10 }
    })
    await expect(withRedactions([page('a', 0, [box()]), page('b', 1, [box()]), page('c', 2, [box()])])).rejects.toMatchObject({ name: 'CancelledError' })
    expect(rendered).toHaveBeenCalledTimes(1)
    clearCancel()
  })
})
