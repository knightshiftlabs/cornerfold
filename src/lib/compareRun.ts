// Runs a comparison of two PDFs: reads every page's text with the same engine the rest of the app uses, lines the
// pages up, compares changed pages word by word, and compares pages with no text (scans) by how they look.
import { alignPages, diffWords, pixelsDiffer, wordsOf, type PageResult } from './compare'
import { pageText, renderPageImage } from './pdf'
import type { Source } from './store'

export class CompareCancelled extends Error {}

const SIDE = 96 // pages with no text are compared as 96 x 96 pictures: enough to see a changed scan, cheap to draw

async function smallPicture(source: Source, index: number) {
  const png = await renderPageImage(source, index, 0, 24, 'image/png')
  const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }))
  const canvas = document.createElement('canvas')
  canvas.width = SIDE
  canvas.height = SIDE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('No drawing surface')
  ctx.drawImage(bitmap, 0, 0, SIDE, SIDE)
  bitmap.close()
  return ctx.getImageData(0, 0, SIDE, SIDE).data
}

export async function comparePdfs(a: Source, b: Source, progress: (done: number, total: number) => void, cancelled: () => boolean): Promise<PageResult[]> {
  const total = a.pageCount + b.pageCount
  let done = 0
  const read = async (s: Source) => {
    const texts: string[] = []
    for (let i = 0; i < s.pageCount; i++) {
      if (cancelled()) throw new CompareCancelled()
      texts.push(await pageText(s, i))
      progress(++done, total)
    }
    return texts
  }
  const ta = await read(a)
  const tb = await read(b)
  const results: PageResult[] = []
  for (const pair of alignPages(ta, tb)) {
    if (cancelled()) throw new CompareCancelled()
    if (pair.kind === 'changed') results.push({ pair, ops: diffWords(wordsOf(ta[pair.a]), wordsOf(tb[pair.b])) })
    else if (pair.kind === 'same' && !wordsOf(ta[pair.a]).length) {
      results.push({ pair, noText: true, looksDifferent: pixelsDiffer(await smallPicture(a, pair.a), await smallPicture(b, pair.b)) })
    } else results.push({ pair })
  }
  return results
}
