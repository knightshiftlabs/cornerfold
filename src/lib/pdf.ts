import { isJoined } from './joined'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { keepDrawing } from './frames'
// Bundled and served from our own origin: no CDN, no third-party request.
import { PDFJS_DATA, pdfjsWorker } from './platform'
import type { Source } from './store'
import { pixelBoxes, type Box } from './redactGeometry'
import { wordsClear, type Piece } from './findText'
import type { PlacedWord } from './placeWords'
import { plain } from './bytes'
import { restartable } from './restartable'

/** The app's code couldn't be loaded, usually because a new version was deployed while this tab was open. */
export class EngineError extends Error {}

// pdf.js is ~400 KB, so it stays out of the first paint and loads on idle (or on first drop).
// Its worker starts at the same time, so both are in memory before any later deploy can replace them.
let engine: Promise<typeof import('pdfjs-dist')> | null = null
let engineFailed: Promise<never> = new Promise(() => {})
/**
 * A second pdf.js worker, with the full-detail copies of files it has open (see `docs` below). pdf.js sets its limit on
 * picture size once for a whole worker, so the copies that read pictures smaller and the ones that must not need a
 * worker each. It can be replaced, should it ever stop answering (restartable.ts).
 */
interface FullCopies {
  port: Worker
  worker: import('pdfjs-dist').PDFWorker | null
  failed: Promise<never>
  docs: Map<string, Promise<PDFDocumentProxy>>
}
/** Rejects if a worker's code can't be loaded. */
const failure = (...workers: Worker[]) => {
  const failed = new Promise<never>((_, reject) => {
    for (const w of workers) w.addEventListener('error', () => reject(new EngineError()), { once: true })
  })
  failed.catch(() => {}) // handled where documents are opened
  return failed
}
const full = restartable<FullCopies>(
  () => {
    const port = pdfjsWorker()
    return { port, worker: null, failed: failure(port), docs: new Map() }
  },
  (f) => f.port.terminate(),
)
export function loadPdfEngine() {
  engine ??= import('pdfjs-dist').then(
    (m) => {
      keepDrawing()
      const worker = pdfjsWorker()
      engineFailed = failure(worker, full.engine().port)
      m.GlobalWorkerOptions.workerPort = worker
      return m
    },
    (e) => {
      engine = null // allow a retry
      throw new EngineError(String(e))
    },
  )
  return engine
}

export { PDFJS_DATA }

/**
 * Each file is open twice in pdf.js, for two purposes. The everyday copy (`docs`), used for page cards, text, fields and
 * sizes, reads photos at a reduced size: a card is a few hundred pixels across, and a phone photo of a page is millions,
 * so decoding photos whole only to shrink them cost seconds and hundreds of megabytes. The full copy (`onFull`) keeps
 * every picture at its own size, in a pdf.js worker of its own, for anything whose pixels people keep or read: the large preview, pages saved as
 * pictures, redaction, pictures taken out of a page, and reading text in scans. It is opened the first time one of
 * those is needed.
 */
const docs = new Map<string, Promise<PDFDocumentProxy>>()
/** A file already open for showing. */
export async function loadedDoc(id: string): Promise<PDFDocumentProxy> {
  const doc = await docs.get(id)
  if (!doc) throw new Error('Document not loaded')
  return doc
}
const bytesOf = new Map<string, Uint8Array>()

/** Pictures in the everyday copy are decoded to at most this many bytes (one million pixels): ample for a page card. */
const CARD_PICTURE_BYTES = 4 * 1024 * 1024

function open(bytes: Uint8Array, copies?: FullCopies) {
  // pdf.js transfers the buffer to its worker, so hand it a copy and keep ours for export.
  return loadPdfEngine().then((m) => {
    if (copies) copies.worker ??= new m.PDFWorker({ port: copies.port as never }) // pdf.js's type says null, its docs say a Worker
    // Font names say what is bold, and what the font is called in Word; pdf.js leaves them out unless asked.
    const how = copies ? { worker: copies.worker!, fontExtraProperties: true } : { canvasMaxAreaInBytes: CARD_PICTURE_BYTES }
    return Promise.race([m.getDocument({ data: bytes.slice(), ...how, ...PDFJS_DATA }).promise, engineFailed, ...(copies ? [copies.failed] : [])])
  })
}

export function openPdf(id: string, bytes: Uint8Array) {
  const p = open(bytes)
  docs.set(id, p)
  bytesOf.set(id, bytes)
  p.catch(() => {
    docs.delete(id)
    bytesOf.delete(id)
  })
  return p
}

/**
 * One step on the copy of a file with every picture at its own size, opened on first use. pdf.js never gives up on a
 * worker that doesn't answer, so this does (see restartable.ts); the step may then be run again, from its start.
 */
function onFull<T>(id: string, step: (doc: PDFDocumentProxy) => Promise<T>): Promise<T> {
  return full.use(async (copies) => {
    let p = copies.docs.get(id)
    if (!p) {
      const bytes = bytesOf.get(id)
      if (!bytes) throw new Error('Document not loaded')
      p = open(bytes, copies)
      copies.docs.set(id, p)
      p.catch(() => copies.docs.delete(id))
    }
    return step(await p)
  })
}

let readings = 0
/**
 * Opens a PDF just made here (an export, say) to read its pages, out of sight, and lets go of it after. `step` is given
 * what does one thing with the open file; that may be run again from its start (see onFull).
 */
export async function withPdf<T>(bytes: Uint8Array, step: (use: <U>(one: (doc: PDFDocumentProxy) => Promise<U>) => Promise<U>) => Promise<T>): Promise<T> {
  const id = `reading-${++readings}`
  bytesOf.set(id, bytes)
  try {
    return await step((one) => onFull(id, one))
  } finally {
    releaseSource(id)
  }
}

/** Free everything held for a file that no page, and no undo step, refers to any more. */
export function releaseSource(id: string) {
  for (const map of [docs, full.peek()?.docs]) {
    map?.get(id)?.then((d) => d.loadingTask.destroy(), () => {})
    map?.delete(id)
  }
  bytesOf.delete(id)
  for (const map of [ready, pending] as Map<string, unknown>[]) {
    for (const k of [...map.keys()]) {
      if (!k.startsWith(`${id}:`)) continue
      const url = ready.get(k)
      if (url && map === ready) URL.revokeObjectURL(url)
      map.delete(k)
    }
  }
}

// ---- Thumbnails: rendered lazily, a few at a time, cached for the session ----

const THUMB_PX = Math.round(240 * Math.min(window.devicePixelRatio || 1, 2))
const pending = new Map<string, Promise<string>>()
const ready = new Map<string, string>()
const key = (sourceId: string, index: number) => `${sourceId}:${index}`

export const peekThumb = (sourceId: string, index: number) => ready.get(key(sourceId, index)) ?? null

export function getThumb(source: Source, index: number) {
  const k = key(source.id, index)
  let p = pending.get(k)
  if (!p) {
    p = limit(() => (source.kind === 'pdf' ? renderPdfPage(source.id, index) : renderImage(source))).then((url) => {
      ready.set(k, url)
      return url
    })
    p.catch(() => pending.delete(k))
    pending.set(k, p)
  }
  return p
}

async function renderPdfPage(id: string, index: number) {
  const doc = await loadedDoc(id)
  const page = await doc.getPage(index + 1)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: THUMB_PX / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({ canvas, viewport }).promise
  page.cleanup()
  return toObjectUrl(canvas)
}

async function renderImage(source: Source) {
  const blob = new Blob([plain(source.bytes)], { type: source.mime })
  const landscape = (source.width ?? 1) > (source.height ?? 1)
  const bmp = await createImageBitmap(blob, landscape ? { resizeWidth: THUMB_PX } : { resizeHeight: THUMB_PX })
  const canvas = document.createElement('canvas')
  canvas.width = bmp.width
  canvas.height = bmp.height
  const ctx = canvas.getContext('2d')!
  // Thumbnails are JPEG, which has no transparency: without paper behind it, a see-through area turns black.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return toObjectUrl(canvas)
}

const toBlob = (canvas: HTMLCanvasElement, quality = 0.85, type: 'image/jpeg' | 'image/png' = 'image/jpeg') =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encode failed'))), type, quality))
const toObjectUrl = async (canvas: HTMLCanvasElement, quality = 0.85, type: 'image/jpeg' | 'image/png' = 'image/jpeg') => URL.createObjectURL(await toBlob(canvas, quality, type))

/**
 * A large, sharp picture of one page for the preview, already turned by `rotation` degrees, with its longest
 * side `longPx` pixels. The caller revokes the URL when done with it.
 */
export async function renderLarge(source: Source, index: number, rotation: number, longPx: number) {
  return URL.createObjectURL(await drawPage(source, index, rotation, longPx, 'image/jpeg'))
}

/** One page drawn as an image file, already turned by `rotation` degrees, with its longest side `longPx` pixels. */
export async function drawPage(source: Source, index: number, rotation: number, longPx: number, type: 'image/jpeg' | 'image/png', paint?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void) {
  const turn = ((rotation % 360) + 360) % 360
  let canvas = document.createElement('canvas')
  try {
    if (source.kind === 'pdf') {
      await onFull(source.id, async (doc) => {
        canvas = document.createElement('canvas') // a fresh one each try: pdf.js won't draw twice on the same one
        const page = await doc.getPage(index + 1)
        const angle = (page.rotate + turn) % 360
        const base = page.getViewport({ scale: 1, rotation: angle })
        const viewport = page.getViewport({ scale: longPx / Math.max(base.width, base.height), rotation: angle })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        await page.render({ canvas, viewport }).promise
        page.cleanup()
      })
    } else {
      const landscape = (source.width ?? 1) >= (source.height ?? 1)
      const bmp = await createImageBitmap(new Blob([plain(source.bytes)], { type: source.mime }), landscape ? { resizeWidth: longPx } : { resizeHeight: longPx })
      const quarter = turn % 180 !== 0
      canvas.width = quarter ? bmp.height : bmp.width
      canvas.height = quarter ? bmp.width : bmp.height
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff' // the paper behind any see-through part, as in the exported PDF
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.translate(canvas.width / 2, canvas.height / 2)
      ctx.rotate((turn * Math.PI) / 180)
      ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
      bmp.close()
    }
    paint?.(canvas.getContext('2d')!, canvas.width, canvas.height)
    return await toBlob(canvas, 0.92, type)
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** Part of a PDF page as pixels, drawn as if the whole page were `longPx` pixels on its longest side. */
export async function drawPart(source: Source, index: number, part: Box, longPx: number): Promise<ImageData> {
  return onFull(source.id, async (doc) => {
    const page = await doc.getPage(index + 1)
    const base = page.getViewport({ scale: 1 })
    const scale = longPx / Math.max(base.width, base.height)
    const [w, h] = [base.width * scale, base.height * scale]
    const [x, y] = [Math.floor(part.x * w), Math.floor(part.y * h)]
    const canvas = document.createElement('canvas')
    try {
      canvas.width = Math.max(1, Math.ceil((part.x + part.w) * w) - x)
      canvas.height = Math.max(1, Math.ceil((part.y + part.h) * h) - y)
      await page.render({ canvas, viewport: page.getViewport({ scale, offsetX: -x, offsetY: -y }) }).promise
      page.cleanup()
      return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    } finally {
      canvas.width = canvas.height = 0
    }
  })
}

let active = 0
const queue: (() => void)[] = []
/**
 * How many pages are drawn at once. Drawing a page decodes its pictures at full size first (a phone scan is about
 * 33 MB once decoded), so on a device that reports 4 GB of memory or less, pages are drawn one at a time.
 */
const AT_ONCE = ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4 ? 1 : 3
function limit<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      active++
      fn()
        .then(resolve, reject)
        .finally(() => {
          active--
          queue.shift()?.()
        })
    }
    if (active < AT_ONCE) run()
    else queue.push(run)
  })
}

/** The longest side, in pixels, of a page saved as an image: 300 dpi on A1 paper. Bigger uses too much memory. */
const MAX_IMAGE_PX = 10_000

/**
 * One page as an image file, already turned by `rotation` degrees. PDF pages are drawn at `dpi`; photos are
 * saved at their own pixels, since drawing them bigger adds no detail.
 */
export async function renderPageImage(source: Source, index: number, rotation: number, dpi: number, type: 'image/jpeg' | 'image/png') {
  const turn = ((rotation % 360) + 360) % 360
  let longPx: number
  if (source.kind === 'pdf') {
    const base = await onFull(source.id, async (doc) => (await doc.getPage(index + 1)).getViewport({ scale: 1 }))
    longPx = Math.min(MAX_IMAGE_PX, Math.round((Math.max(base.width, base.height) * dpi) / 72))
  } else longPx = Math.max(source.width ?? 1, source.height ?? 1)
  // The bytes come straight from the drawing. (Reading them back with fetch() is blocked by the site's
  // security policy, which allows no fetching at all: that was a bug in 1.3.0.)
  return new Uint8Array(await (await drawPage(source, index, turn, longPx, type)).arrayBuffer())
}

/** The longest side of a redacted page's picture: 200 dpi on A4, and never more than this, so memory stays in check. */
const REDACT_DPI = 200
const REDACT_MAX_PX = 5000

/**
 * One page drawn as a picture with black boxes burned into its pixels, so what they cover exists nowhere in the
 * result. `boxes` are fractions of the picture. A PDF page is drawn at 200 dpi (as it is seen, with its own built-in
 * turn); a photo at its own pixels. Returns the JPEG and its size in pixels.
 */
export async function renderRedacted(source: Source, index: number, boxes: Box[]) {
  let longPx: number
  if (source.kind === 'pdf') {
    const base = await onFull(source.id, async (doc) => (await doc.getPage(index + 1)).getViewport({ scale: 1 }))
    longPx = Math.min(REDACT_MAX_PX, Math.round((Math.max(base.width, base.height) * REDACT_DPI) / 72))
  } else longPx = Math.max(source.width ?? 1, source.height ?? 1)
  let size: [number, number] = [0, 0]
  const blob = await drawPage(source, index, 0, longPx, 'image/jpeg', (ctx, w, h) => {
    size = [w, h]
    ctx.fillStyle = '#000'
    for (const [x, y, bw, bh] of pixelBoxes(boxes, w, h)) ctx.fillRect(x, y, bw, bh)
  })
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: size[0], height: size[1] }
}

/**
 * The pictures stored in one page of a PDF, each as a PNG of exactly its own pixels (not as it is drawn on the page:
 * not scaled, cropped or turned). pdf.js decodes them, so every kind a PDF can hold comes out, with its transparency.
 * Masks that only shape other drawing are not pictures and are left out, as are tiny ones (see pictures.ts).
 * `seen` holds pictures already taken from this file, so one used on many pages comes out once.
 */
export async function pagePictures(source: Source, index: number, seen: Set<string>) {
  if (source.kind !== 'pdf') return []
  const { OPS } = await loadPdfEngine()
  const { toRgba, worthKeeping } = await import('./pictures')
  const { out, taken } = await onFull(source.id, async (doc) => {
    const page = await doc.getPage(index + 1)
    const out: { png: Uint8Array; width: number; height: number }[] = []
    const taken = new Set<string>() // told to `seen` only once the page is done, in case it has to be started again
    try {
      const list = await page.getOperatorList()
      type Img = { width: number; height: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray; kind?: number }
      const get = (id: string) =>
        new Promise<Img | null>((resolve) => {
          const store = id.startsWith('g_') ? page.commonObjs : page.objs
          try {
            store.get(id, (img: Img) => resolve(img ?? null))
          } catch {
            resolve(null)
          }
        })
      for (let i = 0; i < list.fnArray.length; i++) {
        const op = list.fnArray[i]
        let img: Img | null = null
        let key: string | null = null
        if (op === OPS.paintImageXObject || op === OPS.paintImageXObjectRepeat) {
          key = list.argsArray[i][0] as string
          if (seen.has(key) || taken.has(key)) continue
          img = await get(key)
        } else if (op === OPS.paintInlineImageXObject) img = list.argsArray[i][0] as Img
        if (!img || !worthKeeping(img.width, img.height)) continue
        if (key) taken.add(key)
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d')!
        if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0)
        else if (img.data) ctx.putImageData(new ImageData(plain(toRgba(img.kind ?? 3, img.data, img.width, img.height)), img.width, img.height), 0, 0)
        else continue
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
        canvas.width = canvas.height = 0
        if (blob) out.push({ png: new Uint8Array(await blob.arrayBuffer()), width: img.width, height: img.height })
      }
    } finally {
      page.cleanup()
    }
    return { out, taken }
  })
  for (const key of taken) seen.add(key)
  return out
}

/**
 * One PDF page drawn large for text recognition, as it is seen (with its own built-in turn, none added), with a
 * way to turn a point on the picture into a point on the PDF page. `longPx` is the picture's longest side.
 */
export async function renderForOcr(sourceId: string, index: number, longPx: number) {
  return onFull(sourceId, async (doc) => {
    const page = await doc.getPage(index + 1)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: longPx / Math.max(base.width, base.height) })
    const canvas = document.createElement('canvas')
    try {
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      page.cleanup()
      const picture = await toBlob(canvas, 1, 'image/png')
      return { picture, toPdf: (x: number, y: number) => viewport.convertToPdfPoint(x, y) as [number, number] }
    } finally {
      canvas.width = canvas.height = 0
    }
  })
}

/** True for a page that is nothing but a picture: at least one image, and no text, links, form fields or drawing to speak of. */
export async function isPlainScan(source: Source, index: number) {
  if ((await pageText(source, index)).trim()) return false
  const doc = await loadedDoc(source.id)
  const { OPS } = await loadPdfEngine()
  const page = await doc.getPage(index + 1)
  try {
    if ((await page.getAnnotations()).length) return false
    const pictures = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat])
    const { fnArray } = await page.getOperatorList()
    // A scan has a frame or two around its picture at most. More than that is a drawing, which would lose its sharp lines.
    return fnArray.some((op) => pictures.has(op)) && fnArray.filter((op) => op === OPS.constructPath).length <= 10
  } finally {
    page.cleanup()
  }
}

/** The longest side of a page being cleaned: 300 dpi on A4, or less where memory is short. */
export const cleanMaxPx = () => (((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4 ? 2600 : 3600)

/** One page as pixels ready to be cleaned: a PDF page at up to 300 dpi, or a photo at its own size, within the limit. The caller empties the canvas. */
export async function drawForCleaning(source: Source, index: number, longPx = cleanMaxPx()) {
  let canvas = document.createElement('canvas')
  try {
    const paper = (w: number, h: number) => {
      canvas = document.createElement('canvas') // a fresh one each try, as in drawPage
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      return ctx
    }
    if (source.kind === 'pdf') {
      await onFull(source.id, async (doc) => {
        const page = await doc.getPage(index + 1)
        const base = page.getViewport({ scale: 1 })
        const long = Math.max(base.width, base.height)
        const viewport = page.getViewport({ scale: Math.min(300 / 72, longPx / long) })
        const canvasContext = paper(Math.ceil(viewport.width), Math.ceil(viewport.height))
        await page.render({ canvas, canvasContext, viewport }).promise
        page.cleanup()
      })
    } else {
      const [w, h] = [source.width ?? 1, source.height ?? 1]
      const k = Math.min(1, longPx / Math.max(w, h))
      const size = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]
      const bmp = await createImageBitmap(new Blob([plain(source.bytes)], { type: source.mime }), { resizeWidth: size[0], resizeHeight: size[1], resizeQuality: 'high' })
      paper(size[0], size[1]).drawImage(bmp, 0, 0, size[0], size[1])
      bmp.close()
    }
    return canvas
  } catch (e) {
    canvas.width = canvas.height = 0
    throw e
  }
}

/**
 * A page's words as pdf.js reads them off its shapes and, for Hindi and other joined scripts, as the file itself says
 * they read (null when it doesn't say).
 */
export async function wordsOn(page: PDFPageProxy, source: Source, index: number) {
  const content = await page.getTextContent()
  type Words = Extract<(typeof content.items)[number], { str: string }>
  const drawn = content.items.filter((i): i is Words => 'str' in i)
  if (!isJoined(drawn)) return { styles: content.styles, drawn, said: null }
  const [{ say }, { marksOf }] = await Promise.all([import('./said'), import('./engine')])
  const marks = await marksOf(source, index)
  const said = marks && say((await page.getTextContent({ includeMarkedContent: true })).items, marks)
  return { styles: content.styles, drawn, said: said ? said.filter((i): i is Words => 'str' in i) : null }
}

/** The text on one page, as plain lines. Pages that are pictures (scans, photos) have none. */
export async function pageText(source: Source, index: number) {
  if (source.kind !== 'pdf') return ''
  const doc = await loadedDoc(source.id)
  const page = await doc.getPage(index + 1)
  const { drawn, said } = await wordsOn(page, source, index)
  page.cleanup()
  const { textFromItems } = await import('./text')
  return textFromItems(said ? (await import('./said')).spaced(said) : drawn)
}

/** One step on a page of an open file, with its pictures and the names of its fonts whole. */
export async function onPage<T>(source: Source, index: number, step: (page: PDFPageProxy, OPS: Record<string, number>) => Promise<T>): Promise<T> {
  const { OPS } = await loadPdfEngine()
  return onFull(source.id, async (doc) => {
    const page = await doc.getPage(index + 1)
    try {
      return await step(page, OPS as unknown as Record<string, number>)
    } finally {
      page.cleanup()
    }
  })
}

let measuring: CanvasRenderingContext2D | null | undefined
/** How wide text is in the font family pdf.js names for it (or a plain one), in any one unit. */
export const measureText = (str: string, piece: { family?: string }) => {
  if (measuring === undefined) measuring = document.createElement('canvas').getContext('2d')
  if (!measuring) return str.length
  measuring.font = `100px ${piece.family || 'sans-serif'}`
  return measuring.measureText(str).width
}

/** Whether a file has a layer that is switched off. */
async function hidesLayers(doc: PDFDocumentProxy) {
  for (const [, layer] of await doc.getOptionalContentConfig()) if (!layer.visible) return true
  return false
}

/**
 * The words a redacted page keeps: those no box comes near, placed on the page as it is seen (the picture a redacted
 * page becomes), in points from its bottom left, to be written over the picture as invisible, searchable text.
 */
export async function clearWords(source: Source, index: number, boxes: readonly Box[]): Promise<PlacedWord[]> {
  if (source.kind !== 'pdf') return []
  const doc = await loadedDoc(source.id)
  // Words on a layer the author hid are not in the picture, and would come back here as if they had been on the page.
  if (await hidesLayers(doc)) return []
  const page = await doc.getPage(index + 1)
  try {
    const vp = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    const pieces: Piece[] = content.items
      .filter((i): i is typeof i & { str: string; transform: number[]; width: number; height: number; fontName: string } => 'str' in i)
      .map((i) => ({ str: i.str, transform: i.transform, width: i.width, height: i.height, family: content.styles[i.fontName]?.fontFamily }))
    const toFraction = (x: number, y: number): [number, number] => {
      const [vx, vy] = vp.convertToViewportPoint(x, y)
      return [vx / vp.width, vy / vp.height]
    }
    const pt = ([fx, fy]: [number, number]) => [fx * vp.width, (1 - fy) * vp.height]
    return wordsClear(pieces, boxes, measureText, toFraction).map((w) => {
      const [x0, y0] = pt(w.from)
      const [x1, y1] = pt(w.to)
      const angle = Math.atan2(y1 - y0, x1 - x0)
      // From the baseline to the bottom of the word's box, where descenders end (as ocrLayer places words).
      const drop = w.height * 0.2
      return { text: w.text, x: x0 + Math.sin(angle) * drop, y: y0 - Math.cos(angle) * drop, angle, width: Math.max(Math.hypot(x1 - x0, y1 - y0), 0.5), height: w.height }
    })
  } finally {
    page.cleanup()
  }
}

/** A form field on a page, placed as fractions of the page as it appears (before any turn added in Cornerfold). */
export interface FormField {
  name: string
  /** What the field is for, in words: the form's own description of it, or its name tidied up. */
  label: string
  kind: 'text' | 'checkbox' | 'radio' | 'choice' | 'sign'
  x: number
  y: number
  w: number
  h: number
  /** Text, the chosen option, or whether a box is ticked. */
  value: string | boolean
  /** For a radio button, the option it stands for. */
  option?: string
  options?: { value: string; label: string }[]
  multiline?: boolean
  readOnly?: boolean
  required?: boolean
}

/** Which pages of a file have form fields on them, without reading every page. */
export async function pagesWithFields(source: Source): Promise<Set<number>> {
  const doc = source.kind === 'pdf' ? await docs.get(source.id) : undefined
  const found: unknown = await doc?.getFieldObjects()
  const lists = found instanceof Map ? [...found.values()] : Object.values(found ?? {})
  return new Set(lists.flat().map((f) => (f as { page?: unknown }).page).filter((n): n is number => Number.isInteger(n)))
}

/** The form fields on one page, read by pdf.js. Pages without a form have none. */
export async function pageFields(source: Source, index: number): Promise<FormField[]> {
  if (source.kind !== 'pdf') return []
  const doc = await docs.get(source.id)
  if (!doc) return []
  const page = await doc.getPage(index + 1)
  const vp = page.getViewport({ scale: 1 }) // includes the page's own built-in turn, as marks do
  const annotations = await page.getAnnotations({ intent: 'display' })
  const found = annotations.flatMap((a): FormField[] => {
    if (a.subtype !== 'Widget' || !a.fieldName || a.pushButton || a.hidden) return []
    const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1])
    const [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3])
    const tidy = String(a.fieldName).split('.').pop()!.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
    const label = String(a.alternativeText || tidy || a.fieldName)
    const box = { name: a.fieldName as string, label, x: Math.min(x1, x2) / vp.width, y: Math.min(y1, y2) / vp.height, w: Math.abs(x2 - x1) / vp.width, h: Math.abs(y2 - y1) / vp.height, readOnly: !!a.readOnly, required: !!a.required }
    if (a.fieldType === 'Sig') return a.readOnly || a.fieldValue ? [] : [{ ...box, kind: 'sign', value: '' }]
    if (a.fieldType === 'Tx') return [{ ...box, kind: 'text', value: String(a.fieldValue ?? ''), multiline: !!a.multiLine }]
    if (a.fieldType === 'Btn' && a.checkBox) return [{ ...box, kind: 'checkbox', value: !!a.fieldValue && a.fieldValue !== 'Off' }]
    if (a.fieldType === 'Btn' && a.radioButton) return [{ ...box, kind: 'radio', value: String(a.fieldValue ?? ''), option: String(a.buttonValue ?? '') }]
    if (a.fieldType === 'Ch')
      return [{ ...box, kind: 'choice', value: String((Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue) ?? ''), options: (a.options ?? []).map((o: { exportValue: string; displayValue: string }) => ({ value: o.exportValue, label: o.displayValue })) }]
    return []
  })
  // Radio buttons say which of their group they are: "option 2 of 3".
  for (const f of found.filter((f) => f.kind === 'radio')) {
    const group = found.filter((g) => g.kind === 'radio' && g.name === f.name)
    f.label = `${f.label}, option ${group.indexOf(f) + 1} of ${group.length}`
  }
  return found
}

/** A PDF page's size in points, as it appears before any turn added in Cornerfold. */
export async function pdfPageSize(source: Source, index: number): Promise<[number, number]> {
  const doc = await loadedDoc(source.id)
  const vp = (await doc.getPage(index + 1)).getViewport({ scale: 1 })
  return [vp.width, vp.height]
}
