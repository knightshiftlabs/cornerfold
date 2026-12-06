// Text recognition (OCR): reading the words on scanned pages and photos, so they can be selected, searched, copied
// and redacted. Tesseract does the reading, in its own worker, from files this site serves (see vite.config.ts);
// nothing leaves the device. The pages are then swapped for a copy with the words written on them as invisible text,
// so every other tool sees the text at once. Loaded only when someone uses it.

import { createWorker, OEM, type Worker as Recognizer } from 'tesseract.js'
import { targets } from './actions'
import { onStop, throwIfCancelled } from './cancel'
import { runJob, textLayerInWorker } from './engine'
import { placeWords, type PlacedWord, type SeenWord } from './ocrLayer'
import { openPdf, pageText, releaseSource, renderForOcr } from './pdf'
import { newId, useStore, type Page } from './store'

/** Pages drawn at 300 dots to the inch, the resolution Tesseract reads best, but no bigger than this on a side. */
const OCR_DPI = 300
const maxSide = () => ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4 ? 2600 : 3600
/** Words Tesseract is less sure of than this (out of 100) are left out: they are almost always specks, not words. */
const MIN_CONFIDENCE = 30

let engine: Promise<Recognizer> | null = null

/** The recognizer, started once and kept for later pages and later runs. */
function recognizer() {
  engine ??= createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: `${__OCR_DIR__}/worker.min.js`,
    corePath: __OCR_DIR__,
    langPath: __OCR_DIR__,
    // A worker started from this site's own file, not from a blob: address, which the security policy forbids.
    workerBlobURL: false,
    // The service worker keeps these files; Tesseract keeping a second copy in IndexedDB would only take space.
    cacheMethod: 'none',
    gzip: true,
  })
  engine.catch(() => (engine = null))
  return engine
}

/** Stops the recognizer and gives its memory back. The next run starts a fresh one. */
async function stopRecognizer() {
  const running = engine
  engine = null
  await (await running?.catch(() => null))?.terminate()
}

/** The words on one picture of a page, with their boxes, in reading order. */
async function readWords(picture: Blob, dpi: number): Promise<SeenWord[]> {
  const r = await recognizer()
  await r.setParameters({ user_defined_dpi: String(Math.round(dpi)) })
  const { data } = await r.recognize(picture, {}, { blocks: true, text: false })
  const words: SeenWord[] = []
  for (const block of data.blocks ?? [])
    for (const para of block.paragraphs)
      for (const line of para.lines)
        for (const w of line.words) if (w.confidence >= MIN_CONFIDENCE && w.text.trim()) words.push({ text: w.text, ...w.bbox })
  return words
}

export interface OcrResult {
  /** Pages that got text. */
  read: number
  /** Pages that already had text, and were left as they were. */
  hadText: number
  /** Pages where no words could be made out. */
  empty: number
}

/** Which of these pages are pictures with no text of their own: scans and photos. */
async function withoutText(pages: Page[]) {
  const st = useStore.getState()
  const out: Page[] = []
  for (const p of pages) {
    throwIfCancelled()
    const s = st.sources[p.sourceId]
    if (s.kind === 'image' || !(await pageText(s, p.index)).trim()) out.push(p)
  }
  return out
}

/**
 * Reads the words on the chosen pages (the selection, or all) that have no text, and swaps those pages for copies
 * that carry the words as invisible text. Their turns and marks stay as they were, and it can be undone.
 */
export async function recognizePages(onStep: (label: string) => void): Promise<OcrResult> {
  const st = useStore.getState()
  const chosen = targets()
  onStep('Checking which pages need it')
  const todo = await withoutText(chosen)
  const result: OcrResult = { read: 0, hadText: chosen.length - todo.length, empty: 0 }
  if (!todo.length) return result

  const stopping = onStop(() => void stopRecognizer())
  const tempId = newId()
  try {
    // One PDF of just these pages, as they come out of an export (a photo on its paper), but without their marks or
    // added turns, which stay on the pages themselves.
    onStep(todo.length === 1 ? 'Preparing the page' : `Preparing ${todo.length} pages`)
    const plain = todo.map((p) => ({ ...p, rotation: 0, marks: undefined }))
    const made = (await runJob('merge', plain, 'ocr')).files[0].bytes
    const temp = await openPdf(tempId, made)
    onStep('Starting text recognition')
    await recognizer()

    const layers: PlacedWord[][] = []
    for (let i = 0; i < todo.length; i++) {
      throwIfCancelled()
      onStep(todo.length === 1 ? 'Reading the page' : `Reading page ${i + 1} of ${todo.length}`)
      const view = (await temp.getPage(i + 1)).getViewport({ scale: 1 })
      const longPx = Math.min(maxSide(), Math.round((Math.max(view.width, view.height) * OCR_DPI) / 72))
      const { picture, toPdf } = await renderForOcr(tempId, i, longPx)
      const dpi = (longPx * 72) / Math.max(view.width, view.height)
      const words = placeWords(await readWords(picture, dpi), toPdf)
      layers.push(words)
      if (words.length) result.read++
      else result.empty++
    }
    throwIfCancelled()
    onStep('Adding the text to the pages')
    const bytes = await textLayerInWorker(made, layers)
    const id = newId()
    const doc = await openPdf(id, bytes)
    const names = [...new Set(todo.filter((_, i) => layers[i].length).map((p) => st.sources[p.sourceId].name))]
    const source = { id, name: names.length === 1 ? names[0] : 'recognized pages', kind: 'pdf' as const, bytes, pageCount: doc.numPages }
    // Only pages where words were found change; the others stay exactly as they were.
    const to = Object.fromEntries(todo.flatMap((p, i) => (layers[i].length ? [[p.id, { sourceId: id, index: i }]] : [])))
    if (!Object.keys(to).length) {
      releaseSource(id)
      return result
    }
    useStore.getState().swapPages([source], to)
    return result
  } finally {
    stopping()
    releaseSource(tempId)
  }
}

/** What happened, in a sentence or two. */
export function describeOcr(r: OcrResult): string {
  const pages = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
  if (!r.read && !r.empty) return r.hadText === 1 ? 'This page already has text you can select, so there was nothing to read.' : `These ${pages(r.hadText)} already have text you can select, so there was nothing to read.`
  const parts: string[] = []
  if (r.read) parts.push(`Read the text on ${pages(r.read)}. You can now select, search and copy it, and Find and redact works on it.`)
  if (r.empty) parts.push(`No words could be made out on ${pages(r.empty)}.`)
  if (r.hadText) parts.push(`${pages(r.hadText)} already had text and ${r.hadText === 1 ? 'was' : 'were'} left as ${r.hadText === 1 ? 'it was' : 'they were'}.`)
  return parts.join(' ')
}
