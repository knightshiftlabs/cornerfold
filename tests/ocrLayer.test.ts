// The text layer OCR adds: words land over where they are seen on the page, on turned pages and pages whose corner
// is not at 0,0 too, and they are invisible, searchable text that leaves the page looking as it did.
import { describe, expect, it } from 'vitest'
import { PDFDocument, degrees } from '@cantoo/pdf-lib'
import { addTextLayer, codesFor } from '../src/lib/ocrLayer'
import { placeWords, type SeenWord } from '../src/lib/placeWords'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const open = (bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise

/** A blank page: A4, optionally turned by its own /Rotate, optionally with its corner away from 0,0. */
async function blank(turn = 0, origin: [number, number] = [0, 0]) {
  const d = await PDFDocument.create()
  const p = d.addPage([595, 842])
  p.setMediaBox(origin[0], origin[1], 595, 842)
  p.setRotation(degrees(turn))
  return d.save()
}

/** Where each text item lands on the picture of the page at `scale`, as pdf.js shows it. */
async function seen(bytes: Uint8Array, scale: number) {
  const pdf = await open(bytes)
  const page = await pdf.getPage(1)
  const viewport = page.getViewport({ scale })
  // pdf.js adds a space between words it sees on one line; those are not words of their own.
  const items = (await page.getTextContent()).items.filter((i) => 'str' in i && i.str.trim()) as { str: string; transform: number[] }[]
  const out = items.map((i) => ({ str: i.str, at: viewport.convertToViewportPoint(i.transform[4], i.transform[5]) as [number, number] }))
  await pdf.loadingTask.destroy()
  return out
}

/** The page as the recognizer saw it: picture size and the point conversion the app uses. */
async function picture(bytes: Uint8Array, scale: number) {
  const pdf = await open(bytes)
  const viewport = (await pdf.getPage(1)).getViewport({ scale })
  const toPdf = (x: number, y: number) => viewport.convertToPdfPoint(x, y) as [number, number]
  return { width: viewport.width, height: viewport.height, toPdf, done: () => pdf.loadingTask.destroy() }
}

const words: SeenWord[] = [
  { text: 'Invoice', x0: 200, y0: 300, x1: 500, y1: 360 },
  { text: '48213', x0: 540, y0: 300, x1: 760, y1: 360 },
]

describe('the text layer from text recognition', () => {
  it.each([
    ['an upright page', 0, [0, 0]],
    ['a page turned by its own setting', 90, [0, 0]],
    ['a page turned the other way', 270, [0, 0]],
    ['an upside-down page whose corner is not at 0,0', 180, [40, 60]],
  ] as const)('puts each word where it was seen, on %s', async (_name, turn, origin) => {
    const bytes = await blank(turn, [...origin])
    const scale = 300 / 72
    const pic = await picture(bytes, scale)
    const out = await addTextLayer(bytes, [placeWords(words, pic.toPdf)])
    await pic.done()
    const found = await seen(out, scale)
    expect(found.map((f) => f.str)).toEqual(['Invoice', '48213'])
    for (const [i, w] of words.entries()) {
      // The start of the baseline sits at the word's left edge, a little above the bottom of its box.
      const [x, y] = found[i].at
      expect(x).toBeGreaterThan(w.x0 - 3)
      expect(x).toBeLessThan(w.x0 + 3)
      expect(y).toBeGreaterThan(w.y0)
      expect(y).toBeLessThan(w.y1)
    }
  })

  it.each([
    ['Hindi', 'हिंदी पाठ'],
    ['Chinese', '中文 文本'],
    ['Russian', 'Русский текст'],
    ['Japanese', '日本語 テキスト'],
    ['Korean', '한국어 텍스트'],
    ['Tamil', 'தமிழ் உரை'],
    ['French', 'Déjà vu ça'],
    ['Arabic', 'نص عربي'],
  ])('keeps %s text searchable, exactly as it was read', async (_name, line) => {
    const bytes = await blank()
    const pic = await picture(bytes, 1)
    const parts = line.split(' ')
    const seenWords = parts.map((text, i) => ({ text, x0: 50 + i * 120, y0: 100, x1: 150 + i * 120, y1: 124 }))
    const out = await addTextLayer(bytes, [placeWords(seenWords, pic.toPdf)])
    await pic.done()
    expect((await seen(out, 1)).map((f) => f.str)).toEqual(parts)
  })

  it('writes each character as its Unicode number, right-to-left words in the order they are seen', () => {
    expect(codesFor('Ab')).toBe('00410062')
    expect(codesFor('नमस्ते')).toBe('0928092e0938094d09240947')
    expect(codesFor('عربي')).toBe('064a062806310639')
    expect(codesFor('a😀')).toBe('0061fffd')
  })

  it('writes invisible text that leaves the page looking as it did', async () => {
    const bytes = await blank()
    const pic = await picture(bytes, 1)
    const out = await addTextLayer(bytes, [placeWords([{ text: 'Hidden', x0: 50, y0: 50, x1: 150, y1: 70 }], pic.toPdf)])
    await pic.done()
    const doc = await PDFDocument.load(out)
    const content = doc.getPage(0).node.Contents()
    const raw = new TextDecoder().decode((content as unknown as { getContents?: () => Uint8Array }).getContents?.() ?? new Uint8Array())
    const text = raw || (await (async () => {
      const { PDFRawStream, PDFArray, decodePDFRawStream } = await import('@cantoo/pdf-lib')
      const streams = content instanceof PDFArray ? content.asArray().map((r) => doc.context.lookup(r)) : [content]
      return streams.map((s) => new TextDecoder().decode(decodePDFRawStream(s as InstanceType<typeof PDFRawStream>).decode())).join('\n')
    })())
    expect(text).toMatch(/\b3 Tr\b/) // text rendering mode 3: neither filled nor stroked
    expect(text).toMatch(/\bq\b[\s\S]*BT[\s\S]*ET[\s\S]*\bQ\b/) // and kept inside its own saved state
  })

  it('skips empty or impossible boxes, and squeezes each word to the width of its box', () => {
    const toPdf = (x: number, y: number): [number, number] => [x, 1000 - y]
    const placed = placeWords(
      [
        { text: '  ', x0: 0, y0: 0, x1: 10, y1: 10 },
        { text: 'flat', x0: 0, y0: 5, x1: 10, y1: 5 },
        { text: 'ok', x0: 10, y0: 20, x1: 40, y1: 30 },
      ],
      toPdf,
    )
    expect(placed).toEqual([{ text: 'ok', x: 10, y: 970, angle: 0, width: 30, height: 10 }])
  })
})
