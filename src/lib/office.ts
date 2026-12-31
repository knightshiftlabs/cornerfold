// Saves pages as a Word document, an Excel workbook or a PowerPoint presentation, on this device. First everything done to the pages is applied, as
// for any export, so that what was redacted is gone before anything is read; then each page is read and put together
// again. Loaded when used.
import type { PDFPageProxy } from 'pdfjs-dist'
import { baseName, targets } from './actions'
import { throwIfCancelled } from './cancel'
import { forgetSources, marksOf, runJob } from './engine'
import { hasRedactions } from './marks'
import { buildDoc } from './officeDoc'
import { modelPage } from './pageModel'
import { readParts, type ReadPage } from './pageParts'
import { regionsOf, wordsLeft, type Region } from './pageRegions'
import { loadPdfEngine, withPdf } from './pdf'
import { useStore, type Source } from './store'
import { writeDocx, type Image } from './docxWrite'
import { writePptx } from './pptxWrite'
import { sheetsOf, writeXlsx } from './xlsxWrite'

export type Kind = 'word' | 'excel' | 'powerpoint'
const PROGRAM = { word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint' }
export interface OfficeResult {
  name: string
  bytes: Uint8Array | null
  pages: number
  tables: number
  /** Pages with no words to be read, which go in as pictures: scans, mostly. */
  scans: number
  /** Pages that go in as pictures because something on them was redacted. */
  redacted: number
  /** Drawings such as charts, kept as pictures. */
  drawings: number
  /** Letters written sideways or at a slant, which are left out. */
  turned: number
  /** Signs left out because their font doesn't say what they are. */
  unread: number
}
export const TYPES = {
  word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  excel: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  powerpoint: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** Points to pixels for a drawing, and the most for a photo (300 to the inch). */
const DRAWING = 3
const FINEST = 300 / 72
const MOST_PIXELS = 24_000_000

/** Part of a page as it is seen, as a picture; without its words when those are kept as words. */
async function snap(page: PDFPageProxy, OPS: Record<string, number>, r: Region, perPoint: number, rotation: number): Promise<Image | null> {
  const scale = Math.min(perPoint, Math.sqrt(MOST_PIXELS / Math.max(1, r.w * r.h)), 8000 / Math.max(r.w, r.h))
  const canvas = document.createElement('canvas')
  try {
    canvas.width = Math.max(1, Math.round(r.w * scale))
    canvas.height = Math.max(1, Math.round(r.h * scale))
    const viewport = page.getViewport({ scale, rotation, offsetX: -r.x * scale, offsetY: -r.y * scale })
    const words = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText])
    const steps = r.drawing ? null : (await page.getOperatorList()).fnArray
    await page.render({ canvas, viewport, ...(steps ? { operationsFilter: (i: number) => !words.has(steps[i]) } : {}) }).promise
    const as = async (type: string, quality?: number) => {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality))
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    }
    const png = await as('image/png')
    // A photo is many times smaller as a JPEG; flat colours and lines are smaller, and cleaner, as a PNG.
    const jpeg = !r.drawing || (png && png.length > 300_000) ? await as('image/jpeg', 0.9) : null
    if (png && (!jpeg || png.length < jpeg.length * 1.5)) return { bytes: png, type: 'png' }
    return jpeg && { bytes: jpeg, type: 'jpeg' }
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** What is read of one page: its parts, with the pictures that stand in it. */
async function readPage(page: PDFPageProxy, OPS: Record<string, number>, asPicture: boolean, kind: Kind, marks: () => ReturnType<typeof marksOf>) {
  const pictures = kind !== 'excel'
  const parts: ReadPage = await readParts(page, OPS, marks)
  const found: { key: string; image: Image }[] = []
  let drawings = 0
  const whole: Region = { x: 0, y: 0, w: parts.width, h: parts.height, drawing: true, at: [] }
  const empty = !parts.words.length
  if (asPicture || empty) {
    const inked = parts.walked.pictures.length || parts.walked.shapes.length || parts.fills.length || parts.rules.length
    const image = pictures && inked ? await snap(page, OPS, whole, FINEST * 0.72, parts.rotation) : null
    if (image) found.push({ key: '', image })
    return { page: { ...parts, words: [], rules: [], fills: [], pictures: image ? [{ ...whole, key: '' }] : [] }, found, drawings, scan: !asPicture && !!inked, turned: 0, unread: 0 }
  }
  const tables = modelPage({ ...parts, pictures: [] }).bands.flatMap((b) => b.columns.flatMap((c) => c.blocks.filter((x) => x.kind === 'table' && x.ruled)))
  const regions = regionsOf(parts, tables, kind === 'powerpoint')
  parts.words = wordsLeft(parts, regions)
  parts.pictures = []
  if (pictures)
    for (const r of regions) {
      throwIfCancelled()
      const steps = await page.getOperatorList()
      const fine = r.at.map((i) => (steps.argsArray[i] as [unknown, number?] | undefined)?.[1]).filter((w): w is number => typeof w === 'number')
      const image = await snap(page, OPS, r, r.drawing ? DRAWING : Math.min(FINEST, Math.max(1.5, fine.length ? Math.max(...fine) / r.w : 2)), parts.rotation)
      if (!image) continue
      if (r.drawing && r.w > 18) drawings++
      found.push({ key: String(found.length), image })
      parts.pictures.push({ x: r.x, y: r.y, w: r.w, h: r.h, key: String(found.length - 1) })
    }
  // Lines that belong to a drawing are in its picture.
  parts.rules = parts.rules.filter((l) => !regions.some((r) => r.drawing && l.x1 >= r.x - 1 && l.x2 <= r.x + r.w + 1 && l.y1 >= r.y - 1 && l.y2 <= r.y + r.h + 1))
  const lost = parts.signs.filter((s) => !regions.some((r) => r.drawing && s.x + s.w / 2 > r.x && s.x + s.w / 2 < r.x + r.w && s.y + s.h / 2 > r.y - 4 && s.y + s.h / 2 < r.y + r.h + 4)).length
  return { page: parts, found, drawings, scan: false, turned: parts.turned.join('').length, unread: parts.unread + lost }
}

/** Boxes too small to stand behind writing, that no picture shows already. */
const small = (p: ReadPage) => p.fills.filter((f) => Math.min(f.w, f.h) > 1 && Math.max(f.w, f.h) < 24 && !/^#f{6}$/i.test(f.color) && !p.pictures.some((x) => f.x >= x.x - 1 && f.y >= x.y - 1 && f.x + f.w <= x.x + x.w + 1 && f.y + f.h <= x.y + x.h + 1)).slice(0, 400)

/** Lets the screen catch up with what is going on, and Cancel be pressed. */
async function pause() {
  await new Promise((done) => setTimeout(done))
  throwIfCancelled()
}

function write(kind: Kind, name: string, doc: ReturnType<typeof buildDoc>, images: Record<string, Image>, title?: string): Pick<OfficeResult, 'name' | 'tables' | 'bytes'> {
  if (kind === 'excel') {
    const { sheets, tables } = sheetsOf(doc)
    return { name: `${name}.xlsx`, tables, bytes: tables ? writeXlsx(sheets) : null }
  }
  const tables = doc.pages.reduce((n, p) => n + p.bands.reduce((m, b) => m + b.columns.reduce((k, c) => k + c.blocks.filter((x) => x.kind === 'table').length, 0), 0), 0)
  if (kind === 'powerpoint') return { name: `${name}.pptx`, tables, bytes: writePptx({ pages: doc.pages, images, title }) }
  return { name: `${name}.docx`, tables, bytes: writeDocx({ ...doc, images, title }) }
}

let madeUp = 0
/** Makes the file; null when it was called off, or there is nothing to do it on. */
export async function toOffice(kind: Kind): Promise<OfficeResult | null> {
  const st = useStore.getState()
  const list = targets()
  if (st.busy || !list.length) return null
  st.setBusy('Getting the pages ready')
  try {
    const { OPS } = await loadPdfEngine()
    const name = baseName(list)
    const [file] = (await runJob('merge', list, name, { flatten: true })).files
    const made: Source = { id: `made-${++madeUp}`, name, kind: 'pdf', bytes: file.bytes, pageCount: list.length }
    const images: Record<string, Image> = {}
    /** The same picture on many pages, such as a logo, goes in once. */
    const known = new Map<string, string>()
    const pages: ReadPage[] = []
    const tally = { scans: 0, redacted: 0, drawings: 0, turned: 0, unread: 0 }
    await withPdf(file.bytes, async (use) => {
      for (const [i, from] of list.entries()) {
        throwIfCancelled()
        st.setBusy(`Reading page ${i + 1} of ${list.length}`)
        const covered = hasRedactions(from.marks)
        const read = await use(async (doc) => {
          const page = await doc.getPage(i + 1)
          try {
            return await readPage(page, OPS as unknown as Record<string, number>, covered, kind, () => marksOf(made, i))
          } finally {
            page.cleanup()
          }
        })
        const keys = new Map<string, string>()
        for (const { key, image } of read.found) {
          const print = [...new Uint8Array(await crypto.subtle.digest('SHA-256', image.bytes as Uint8Array<ArrayBuffer>))].join()
          if (!known.has(print)) known.set(print, `p${i}-${key}`), (images[`p${i}-${key}`] = image)
          keys.set(key, known.get(print)!)
        }
        read.page.pictures = read.page.pictures.map((p) => ({ ...p, key: keys.get(p.key)! }))
        pages.push(read.page)
        tally.scans += read.scan ? 1 : 0
        tally.redacted += covered ? 1 : 0
        tally.drawings += read.drawings
        tally.turned += read.turned
        tally.unread += read.unread
      }
    }).finally(() => forgetSources([made.id]))
    throwIfCancelled()
    st.setBusy(`Writing the ${PROGRAM[kind]} file`)
    await pause() // so that the words above are seen
    const doc = buildDoc(pages, kind === 'powerpoint' ? { edges: false, plain: false } : {})
    // A slide can hold the small coloured boxes that text has no place for, such as the key of a chart.
    if (kind === 'powerpoint') doc.pages.forEach((p, i) => (p.backs = [...(p.backs ?? []), ...small(pages[i])]))
    const out = { pages: list.length, ...tally, ...write(kind, name, doc, images, st.details?.title) }
    await pause() // Cancel pressed while it was being written is only heard now
    return out
  } finally {
    useStore.getState().setBusy(null)
  }
}

const some = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)
/** What to know about the file that was made: what was found, and what didn't come along as it was. */
export function describeOffice(kind: Kind, r: OfficeResult): string[] {
  const out: string[] = []
  if (kind === 'excel' && !r.tables) out.push(r.scans === r.pages ? 'These pages are scans or pictures, with no words in them to read yet. Run Read text in scans first, then try again.' : 'No tables were found in these pages, so there is nothing to put in a workbook. PDF to Word keeps the text.')
  else if (r.tables) out.push(`${some(r.tables, 'table', 'tables')} found.`)
  if (r.scans && !(kind === 'excel' && !r.tables)) out.push(`${some(r.scans, 'page is a scan or a picture', 'pages are scans or pictures')}, so ${r.scans === 1 ? 'it' : 'they'} ${kind !== 'excel' ? `went in as ${r.scans === 1 ? 'a picture' : 'pictures'}` : `${r.scans === 1 ? 'was' : 'were'} skipped`}. Run Read text in scans first to get words you can edit.`)
  if (r.redacted) out.push(`${some(r.redacted, 'page has', 'pages have')} redactions, so ${r.redacted === 1 ? 'it' : 'they'} ${kind !== 'excel' ? `went in as ${r.redacted === 1 ? 'a picture' : 'pictures'}` : `${r.redacted === 1 ? 'was' : 'were'} skipped`}.`)
  if (r.drawings && kind !== 'excel') out.push(`${some(r.drawings, 'drawing or chart is', 'drawings or charts are')} in it as ${r.drawings === 1 ? 'a picture' : 'pictures'}.`)
  if (r.turned) out.push('Words written sideways or at a slant were left out.')
  if (r.unread) out.push(`${some(r.unread, 'sign was', 'signs were')} left out, because the PDF doesn’t say which ${r.unread === 1 ? 'letter it is' : 'letters they are'}.`)
  return out
}
