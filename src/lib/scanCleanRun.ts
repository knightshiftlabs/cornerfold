// Cleaning up scans: which pages it is safe to clean, drawing them, and putting the clean ones in their place.
import { targets } from './actions'
import { throwIfCancelled } from './cancel'
import { forgetSources, mergeWith } from './engine'
import { drawForCleaning, isPlainScan, openPdf, pdfPageSize } from './pdf'
import { cleanPixels, type CleanOptions } from './scanClean'
import { newId, useStore, type Page, type Source } from './store'

export interface CleanResult {
  cleaned: number
  straightened: number
  /** Left alone, and why. */
  marked: number
  notScans: number
  notPaper: number
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encode failed'))), 'image/jpeg', quality))

/**
 * Whether a page can be cleaned without losing anything. Marks were placed where things are now: straightening would
 * slide words out from under a redaction box, so a page with marks is never touched. A page with text, links or form
 * fields of its own is not a plain scan, and would lose them.
 */
async function canClean(page: Page, source: Source): Promise<'yes' | 'marked' | 'notScan'> {
  if (page.marks?.length) return 'marked'
  return source.kind === 'image' || (await isPlainScan(source, page.index)) ? 'yes' : 'notScan'
}

/** One page, cleaned, on a canvas of its own (the caller empties it), or null when it doesn't look like paper. */
async function cleanCanvas(source: Source, index: number, o: CleanOptions, longPx?: number) {
  const canvas = await drawForCleaning(source, index, longPx)
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const plan = cleanPixels(px, o)
    if (!plan) {
      canvas.width = canvas.height = 0
      return null
    }
    ctx.putImageData(px, 0, 0)
    if (!plan.angle) return { canvas, angle: 0 }
    const turned = document.createElement('canvas')
    turned.width = canvas.width
    turned.height = canvas.height
    const t = turned.getContext('2d')!
    // The corners that turning uncovers are filled with paper: white once evened, or else the colour at the page's edge.
    const corner = px.data
    t.fillStyle = o.whiten ? '#fff' : `rgb(${corner[0]} ${corner[1]} ${corner[2]})`
    t.fillRect(0, 0, turned.width, turned.height)
    t.imageSmoothingQuality = 'high'
    t.translate(turned.width / 2, turned.height / 2)
    t.rotate((plan.angle * Math.PI) / 180)
    t.scale(plan.scale, plan.scale)
    t.drawImage(canvas, -turned.width / 2, -turned.height / 2)
    canvas.width = canvas.height = 0
    return { canvas: turned, angle: plan.angle }
  } catch (e) {
    canvas.width = canvas.height = 0
    throw e
  }
}

/** A small picture of a page as it is seen here, with the turn it was given, and the canvas emptied. */
async function shownAs(canvas: HTMLCanvasElement, rotation: number) {
  const turn = ((rotation % 360) + 360) % 360
  const out = document.createElement('canvas')
  try {
    ;[out.width, out.height] = turn % 180 ? [canvas.height, canvas.width] : [canvas.width, canvas.height]
    const ctx = out.getContext('2d')!
    ctx.translate(out.width / 2, out.height / 2)
    ctx.rotate((turn * Math.PI) / 180)
    ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2)
    return await toJpeg(out, 0.85)
  } finally {
    canvas.width = canvas.height = out.width = out.height = 0
  }
}

/** The first page that can be cleaned, before and after, small. Null when there is none among the chosen pages. */
export async function previewClean(o: CleanOptions, wanted: () => boolean): Promise<{ before: Blob; after: Blob | null; number: number; angle: number } | null> {
  const st = useStore.getState()
  for (const p of targets()) {
    if (!wanted()) return null
    const source = st.sources[p.sourceId]
    if ((await canClean(p, source)) !== 'yes') continue
    const before = await shownAs(await drawForCleaning(source, p.index, 1000), p.rotation)
    const made = await cleanCanvas(source, p.index, o, 1000)
    const after = made && (await shownAs(made.canvas, p.rotation))
    return { before, after, number: st.pages.indexOf(p) + 1, angle: made?.angle ?? 0 }
  }
  return null
}

/** Cleans the chosen pages (the selection, or all) that are scans, and puts the clean copies in their place. Undoable. */
export async function cleanPages(o: CleanOptions, onStep: (label: string) => void): Promise<CleanResult> {
  const st = useStore.getState()
  const list = targets()
  const result: CleanResult = { cleaned: 0, straightened: 0, marked: 0, notScans: 0, notPaper: 0 }
  const made: { page: Page; source: Source }[] = []
  // The same page of a file, included twice, is cleaned once.
  const done = new Map<string, { source: Source; angle: number } | null>()
  try {
    for (let i = 0; i < list.length; i++) {
      throwIfCancelled()
      onStep(list.length === 1 ? 'Cleaning the page' : `Cleaning page ${i + 1} of ${list.length}`)
      const page = list[i]
      const source = st.sources[page.sourceId]
      const can = await canClean(page, source)
      if (can !== 'yes') {
        result[can === 'marked' ? 'marked' : 'notScans']++
        continue
      }
      const key = `${source.id}:${page.index}`
      let clean = done.get(key)
      if (clean === undefined) {
        const out = await cleanCanvas(source, page.index, o)
        clean = null
        if (out) {
          const [width, height] = [out.canvas.width, out.canvas.height]
          const bytes = new Uint8Array(await (await toJpeg(out.canvas, 0.88)).arrayBuffer())
          out.canvas.width = out.canvas.height = 0
          clean = { angle: out.angle, source: { id: newId(), name: source.name, kind: 'image', mime: 'image/jpeg', bytes, pageCount: 1, width, height, ...(source.kind === 'pdf' ? { pointSize: await pdfPageSize(source, page.index) } : {}) } }
        }
        done.set(key, clean)
      }
      if (!clean) {
        result.notPaper++
        continue
      }
      made.push({ page, source: clean.source })
      if (clean.angle) result.straightened++
      result.cleaned++
    }
    if (!made.length) return result
    throwIfCancelled()
    onStep('Putting the clean pages in place')
    const to: Record<string, { sourceId: string; index: number }> = {}
    // A photo stays a photo, on whatever paper is chosen for photos. Pages of a PDF become one PDF, at their own sizes.
    const photos = new Map<string, Source>()
    const sheets = made.filter((m) => m.source.pointSize)
    for (const m of made)
      if (!m.source.pointSize) {
        photos.set(m.source.id, m.source)
        to[m.page.id] = { sourceId: m.source.id, index: 0 }
      }
    const sources = [...photos.values()]
    if (sheets.length) {
      const parts = Object.fromEntries(sheets.map((m) => [m.source.id, m.source]))
      const pages = sheets.map((m) => ({ id: m.page.id, sourceId: m.source.id, index: 0, rotation: 0 }))
      const bytes = (await mergeWith(pages, parts, 'clean')).files[0].bytes
      forgetSources(Object.keys(parts))
      const id = newId()
      const doc = await openPdf(id, bytes)
      const names = [...new Set(sheets.map((m) => m.source.name))]
      sources.push({ id, name: names.length === 1 ? names[0] : 'cleaned pages', kind: 'pdf', bytes, pageCount: doc.numPages })
      sheets.forEach((m, index) => (to[m.page.id] = { sourceId: id, index }))
    }
    useStore.getState().swapPages(sources, to)
    return result
  } finally {
    done.clear()
  }
}

/** What happened, in a sentence or two. */
export function describeClean(r: CleanResult): string {
  const pages = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
  const parts: string[] = []
  if (r.cleaned) parts.push(`Cleaned ${pages(r.cleaned)}${r.straightened ? `, ${r.straightened === r.cleaned ? (r.cleaned === 1 ? 'and straightened it' : 'and straightened them') : `${r.straightened} of them straightened`}` : ''}.`)
  if (r.marked) parts.push(`${pages(r.marked)} with signatures, redactions or other marks ${r.marked === 1 ? 'was' : 'were'} left as ${r.marked === 1 ? 'it was' : 'they were'}: clean pages first, then mark them.`)
  if (r.notScans) parts.push(`${pages(r.notScans)} with text, links or form fields ${r.notScans === 1 ? 'isn’t a plain scan and was' : 'aren’t plain scans and were'} left alone.`)
  if (r.notPaper) parts.push(`${pages(r.notPaper)} ${r.notPaper === 1 ? 'looks like a picture' : 'look like pictures'}, not paper, and ${r.notPaper === 1 ? 'was' : 'were'} left alone.`)
  return parts.join(' ')
}
