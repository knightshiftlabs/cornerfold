// The lines of a page as Cornerfold's own reader sees them, letter by letter.
import { resolve } from 'node:path'
import { readLines, type PageLines } from '../../src/lib/textLines'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
export const linesOf = async (bytes: Uint8Array, index = 0): Promise<PageLines> => {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true, standardFontDataUrl: resolve('node_modules/pdfjs-dist/standard_fonts') + '/' }).promise
  try {
    const page = await doc.getPage(index + 1)
    const steps = await page.getOperatorList()
    return readLines(steps, pdfjs.OPS as never, page.getViewport({ scale: 1 }).transform, (id) => (page.commonObjs.has(id) ? page.commonObjs.get(id) : null))
  } finally {
    await doc.loadingTask.destroy().catch(() => {})
  }
}
