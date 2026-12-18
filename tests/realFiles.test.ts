// Real files from the wild, not ones made by the tests: PDFs with the structures that break PDF tools (cross-reference
// streams, hybrid and looping cross-references, incremental updates, linearization, inherited page attributes, the same
// page used twice, broken streams, every kind of encryption, forms made by Acrobat, signatures). Where they come from,
// and their licence, is in tests/fixtures/real/README.md.
//
// Each file goes through what the app does to it: opened the way adding a file opens it (unlocked first if it is
// encrypted), then merged, turned, reordered, split, compressed and numbered by the real engine. Every result must
// open, have the right pages, keep every word that was on them, render, and carry no metadata.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { unzipSync } from 'fflate'
import { createCanvas } from '@napi-rs/canvas'
import { contains } from '../src/lib/bytes'
import { unlockPdf } from '../src/lib/unlock'
import { installBrowserImageApis } from './helpers/canvas'

/** Every file, with what a reader is known to find in it. `password` is the open password, for the one that has one. */
const FILES: { file: string; pages: number; what: string; password?: string }[] = [
  { file: 'compress-objstm-xref.pdf', pages: 1, what: 'objects packed into object streams, with a cross-reference stream' },
  { file: 'hybrid-xref.pdf', pages: 30, what: 'a hybrid cross-reference (a table and a stream, for old and new readers)' },
  { file: 'append-xref-loop.pdf', pages: 30, what: 'an update whose cross-reference points back at itself' },
  { file: 'bad-xref.pdf', pages: 1, what: 'a broken cross-reference table, which a reader has to rebuild' },
  { file: 'incremental-3.pdf', pages: 1, what: 'three incremental updates on top of the original' },
  { file: 'minimal-linearized.pdf', pages: 1, what: 'linearized ("fast web view")' },
  { file: 'inherited-rotate.pdf', pages: 1, what: 'a page that inherits its rotation from the page tree' },
  { file: 'duplicate-page-inherited.pdf', pages: 2, what: 'the same page object used twice, with inherited attributes' },
  { file: 'minimal-nulls.pdf', pages: 1, what: 'null entries where objects are expected' },
  { file: 'damaged-stream.pdf', pages: 1, what: 'a content stream that does not decompress cleanly' },
  { file: 'nested-form-xobjects-inline-images.pdf', pages: 1, what: 'form XObjects inside form XObjects, with inline images' },
  { file: 'form-xobjects-some-resources1.pdf', pages: 1, what: 'form XObjects that carry only some of their resources' },
  { file: 'fxo-red-rotate.pdf', pages: 16, what: 'form XObjects on pages with every rotation' },
  { file: 'annotations-rotated-90.pdf', pages: 1, what: 'annotations on a page turned 90 degrees' },
  { file: 'link-annots.pdf', pages: 4, what: 'links between pages' },
  { file: 'direct-outlines.pdf', pages: 30, what: 'bookmarks stored as direct objects' },
  { file: 'form-filled-by-acrobat.pdf', pages: 3, what: 'a form filled in with Adobe Acrobat' },
  { file: 'digitally-signed.pdf', pages: 1, what: 'a digital signature' },
  { file: 'V4-aes.pdf', pages: 30, what: '128-bit AES encryption, opens without a password' },
  { file: 'enc-R6-owner-only.pdf', pages: 30, what: '256-bit AES encryption (revision 6), owner password only' },
  { file: 'encrypted-with-images.pdf', pages: 2, what: 'encrypted, with images' },
  { file: 'encrypted-40-bit-R3.pdf', pages: 1, what: '40-bit RC4 encryption with an open password', password: '623' },
]

const DIR = resolve('tests/fixtures/real')
const FONTS = resolve('node_modules/pdfjs-dist/standard_fonts') + '/'
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')

// The export engine, exactly as the app runs it (as in worker.test.ts).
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

let seq = 0
type Page = { sourceId: string; index: number; rotation: number }
async function job(op: 'merge' | 'split' | 'compress' | 'stamp', pages: Page[], bytes: Uint8Array, options?: object) {
  received.length = 0
  ;(globalThis as Record<string, unknown>).self = fakeSelf // pdf.js, when it reads a result, replaces the global `self`
  const source = { id: pages[0].sourceId, kind: 'pdf', pageCount: pages.length, bytes: bytes.slice() }
  await handler({ data: { id: ++seq, op, name: 'out', pages, sources: [source], options } })
  const m = received[0]
  if (!m.ok) throw new Error(m.error)
  return m.files![0].bytes
}
const allPages = (n: number, rotation = 0, order = [...Array(n).keys()]): Page[] => {
  const id = `s${++seq}`
  return order.map((index) => ({ sourceId: id, index, rotation }))
}

/** What a reader sees: each page's words, in order, and its rotation. Also draws the first pages, which must not fail. */
async function read(bytes: Uint8Array, draw = 2) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0, standardFontDataUrl: FONTS }).promise
  const pages: { words: string; rotate: number }[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const words = (await page.getTextContent()).items.map((t) => ('str' in t ? t.str : '')).join(' ').replace(/\s+/g, ' ').trim()
    if (i <= draw) {
      const vp = page.getViewport({ scale: 0.5 })
      const canvas = createCanvas(Math.max(1, Math.ceil(vp.width)), Math.max(1, Math.ceil(vp.height)))
      await page.render({ canvasContext: canvas.getContext('2d') as never, viewport: vp }).promise
    }
    pages.push({ words, rotate: page.rotate })
  }
  await doc.loadingTask.destroy()
  return pages
}

/** No title, author, creator or producer: exports say nothing about where they came from. */
async function noMetadata(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  expect([doc.getTitle(), doc.getAuthor(), doc.getProducer(), doc.getCreator()]).toEqual([undefined, undefined, undefined, undefined])
}

/** The file as the app holds it after adding it: unlocked if it was encrypted, otherwise exactly as it was. */
async function opened({ file, password }: (typeof FILES)[number]) {
  const original = new Uint8Array(readFileSync(join(DIR, file)))
  if (!contains(original, '/Encrypt')) return original
  if (password) {
    expect(await unlockPdf(original, '')).toEqual({ status: 'password-needed' })
    expect(await unlockPdf(original, 'wrong')).toEqual({ status: 'wrong-password' })
  }
  const result = await unlockPdf(original, password ?? '')
  if (result.status !== 'ok') throw new Error(`${file} did not open: ${result.status}`)
  expect(contains(result.bytes, '/Encrypt')).toBe(false)
  return result.bytes
}

describe.each(FILES)('$file: $what', (entry) => {
  const n = entry.pages
  let bytes: Uint8Array
  let before: Awaited<ReturnType<typeof read>>

  beforeAll(async () => {
    bytes = await opened(entry)
    before = await read(bytes, 0)
  })

  it('opens with the pages a reader finds', () => {
    expect(before).toHaveLength(n)
  })

  it('exports every page with every word on it, drawable, and with no metadata', async () => {
    const out = await job('merge', allPages(n), bytes)
    const after = await read(out)
    expect(after.map((p) => p.words)).toEqual(before.map((p) => p.words))
    expect(after.map((p) => p.rotate)).toEqual(before.map((p) => p.rotate))
    expect(contains(out, '/Encrypt')).toBe(false)
    await noMetadata(out)
  })

  it('turns every page a quarter turn on top of the turn it already had', async () => {
    const after = await read(await job('merge', allPages(n, 90), bytes), 1)
    expect(after.map((p) => p.rotate)).toEqual(before.map((p) => (p.rotate + 90) % 360))
  })

  it('puts the pages in reverse order', async () => {
    const reversed = [...Array(n).keys()].reverse()
    const after = await read(await job('merge', allPages(n, 0, reversed), bytes), 0)
    expect(after.map((p) => p.words)).toEqual(reversed.map((i) => before[i].words))
  })

  it('splits into one file per page, each with its own page', async () => {
    const zip = unzipSync(await job('split', allPages(n), bytes))
    const parts = Object.keys(zip).sort()
    expect(parts).toHaveLength(n)
    for (const [i, name] of parts.slice(0, 3).entries()) {
      const [page] = await read(zip[name], 0)
      expect(page.words, name).toBe(before[i].words)
    }
  })

  it('compresses into a file that keeps every page and word', async () => {
    const out = await job('compress', allPages(n), bytes, { preset: 'balanced' })
    const after = await read(out, 1)
    expect(after.map((p) => p.words)).toEqual(before.map((p) => p.words))
    await noMetadata(out)
  })

  it('numbers every page, keeping what was there', async () => {
    const numbers = { position: 'bottom-center', format: 'page-n-of-total', start: 1, size: 11, skipFirst: false }
    const after = await read(await job('stamp', allPages(n), bytes, { stamps: { numbers } }), 1)
    after.forEach((p, i) => {
      expect(p.words, `page ${i + 1}`).toContain(`Page ${i + 1} of ${n}`)
      expect(p.words.replace(`Page ${i + 1} of ${n}`, '').replace(/\s+/g, ' ').trim(), `page ${i + 1}`).toBe(before[i].words)
    })
  })
})
