// Text recognition (OCR): reading the words on scanned pages and photos, so they can be selected, searched, copied
// and redacted. Tesseract does the reading, in its own worker, from files this site serves (see vite.config.ts);
// nothing leaves the device. The pages are then swapped for a copy with the words written on them as invisible text,
// so every other tool sees the text at once. Loaded only when someone uses it.

import { createWorker, OEM, type InitOptions } from 'tesseract.js'
import { targets } from './actions'
import { CancelledError, onStop, throwIfCancelled } from './cancel'
import { runJob, textLayerInWorker } from './engine'
import { placeWords, type PlacedWord, type SeenWord } from './placeWords'
import { ocrLanguages, ocrOptions } from './platform'
import { languageByCode, languagesForScript, type OcrChoice } from './ocrLanguages'
import { openPdf, pageText, releaseSource, renderForOcr } from './pdf'
import { newId, useStore, type Page } from './store'

/** Pages drawn at 300 dots to the inch, the resolution Tesseract reads best, but no bigger than this on a side. */
const OCR_DPI = 300
const maxSide = () => ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4 ? 2600 : 3600
/** The longest side of the smaller copy used to try languages when detection can't tell. */
const PROBE_PX = 1400
/** Words Tesseract is less sure of than this (out of 100) are left out: they are almost always specks, not words. */
const MIN_CONFIDENCE = 30

/**
 * Tesseract writes its notes (settings a model doesn't use, a page with too little text to judge) to the browser
 * console as errors. They are not errors for Cornerfold, which reports what happened itself, so they go nowhere.
 */
const QUIET = { debug_file: '/dev/null' } as unknown as Partial<InitOptions>

/**
 * How ink is told from paper: by Sauvola's method, which judges each spot against what is around it. Left to itself
 * Tesseract picks one darkness for the whole page, so a grey box, a shaded table row or a tinted card on white paper
 * turned solid black, and every word on it was lost (docs/ACCURACY.md).
 */
const INK = { thresholding_method: '2' } as object

type Recognizer = ReturnType<typeof stoppable>
/**
 * The readers, each a Tesseract worker with the languages it has loaded. The first is started once and kept for later
 * runs; the others are started only to read several pages at once, and are stopped when that run ends.
 */
let readers: { worker: Promise<Recognizer>; langs: string }[] = []
/** Automatic detection: Tesseract's script-detection model, which needs the engine's older (non-LSTM) half. */
let detector: Promise<Recognizer> | null = null
/** The detector is shared by every reader; this makes them take turns, so one page's settings never apply to another's. */
let detectorTurn: Promise<unknown> = Promise.resolve()

/**
 * How many pages to read at once. Each reader keeps one processor core busy and holds roughly 150 MB, so it is
 * limited by both: one on a device that reports 2 GB or less, at most two at 4 GB, and never more than four.
 */
export function readerCount(cores = navigator.hardwareConcurrency || 1, memoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) {
  const byMemory = memoryGb <= 2 ? 1 : memoryGb <= 4 ? 2 : 4
  return Math.max(1, Math.min(4, cores, byMemory))
}

/**
 * Tesseract's worker, made safe to stop at any moment. On its own, a call that is waiting when the worker is shut down is
 * never answered, and one that arrives just after fails where nothing can catch it. Here both end as cancelled.
 */
function stoppable(worker: Awaited<ReturnType<typeof createWorker>>) {
  let gone = false
  let leave = (_: Error) => {}
  const left = new Promise<never>((_, reject) => (leave = reject))
  left.catch(() => {}) // it is fine if nobody was waiting
  const call = <T>(ask: () => Promise<T>): Promise<T> => (gone ? Promise.reject(new CancelledError()) : Promise.race([ask(), left]))
  // Given the picture itself Tesseract would first read it from a file, leaving a gap in which it can be shut down.
  const bytes = async (picture: Blob) => new Uint8Array(await picture.arrayBuffer()) as unknown as Blob
  return {
    setParameters: (p: Parameters<typeof worker.setParameters>[0]) => call(() => worker.setParameters(p)),
    reinitialize: (...a: Parameters<typeof worker.reinitialize>) => call(() => worker.reinitialize(...a)),
    recognize: async (picture: Blob) => {
      const b = await bytes(picture)
      return call(() => worker.recognize(b, {}, { blocks: true, text: false }))
    },
    detect: async (picture: Blob) => {
      const b = await bytes(picture)
      return call(() => worker.detect(b))
    },
    terminate: async () => {
      gone = true
      leave(new CancelledError())
      await new Promise((done) => setTimeout(done)) // a call made this very moment still gets handed over first
      await worker.terminate()
    },
  }
}

/** Reader `lane`, set to these languages. Switching languages keeps the worker and loads only the new data. */
async function recognizer(languages: readonly string[], lane = 0) {
  const langs = languages.join('+')
  const current = readers[lane]
  if (!current) {
    const worker = ocrOptions(false).then(async (o) => stoppable(await createWorker(await ocrLanguages(languages), OEM.LSTM_ONLY, o, QUIET)))
    const reader = { worker, langs }
    readers[lane] = reader
    worker.catch(() => {
      if (readers[lane] === reader) delete readers[lane]
    })
    return worker
  }
  if (current.langs !== langs) {
    const r = await current.worker
    current.langs = langs
    await r.reinitialize(await ocrLanguages(languages), OEM.LSTM_ONLY, QUIET)
  }
  return current.worker
}

/** Stops every reader but the first, which is kept for the next run. */
async function stopExtraReaders() {
  const extra = readers.slice(1)
  readers = readers.slice(0, 1)
  for (const r of extra) await (await r?.worker.catch(() => null))?.terminate()
}

function scriptDetector() {
  detector ??= ocrOptions(true).then(async (o) => stoppable(await createWorker(await ocrLanguages(['osd']), OEM.TESSERACT_ONLY, { ...o, legacyCore: true, legacyLang: true }, QUIET)))
  detector.catch(() => (detector = null))
  return detector
}

/** Stops the reader and the detector and gives their memory back. The next run starts fresh ones. */
async function stopRecognizer() {
  const running = [...readers.map((r) => r?.worker), detector]
  readers = []
  detector = null
  for (const r of running) await (await r?.catch(() => null))?.terminate()
}

/** The script on a page, as automatic detection names it, or null when it can't tell (a blank or nearly blank page). */
async function detectScript(picture: Blob, dpi: number): Promise<string | null> {
  const turn = detectorTurn.then(async () => {
    const d = await scriptDetector()
    // Its usual minimum, 50 separate shapes, skips short pages; joined scripts like Devanagari make few shapes.
    await d.setParameters({ user_defined_dpi: String(Math.round(dpi)), min_characters_to_try: '15', ...INK })
    const { data } = await d.detect(picture)
    // "Common" means only digits and punctuation were judged: no script at all.
    return data.script && data.script !== 'Common' && (data.script_confidence ?? 0) > 0 ? data.script : null
  })
  detectorTurn = turn.catch(() => undefined)
  return turn.catch(() => null)
}

/**
 * When detection can't name a page's script (short pages, and Indian scripts, which its model knows poorly), each
 * candidate language reads a smaller copy of the page, and the one most sure of what it read wins. Wrong scripts
 * read as low-confidence nonsense, so the difference is large. Null when nothing reads at all.
 */
async function bestLanguage(small: Blob, dpi: number, candidates: readonly string[], lane: number, goOn: () => void): Promise<string | null> {
  let best: { code: string; score: number } | null = null
  for (const code of candidates) {
    goOn()
    const r = await recognizer([code], lane)
    await r.setParameters({ user_defined_dpi: String(Math.round(dpi)), ...INK })
    const { data } = await r.recognize(small)
    const words = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).filter((w) => w.text.trim())
    const letters = words.reduce((n, w) => n + [...w.text].length, 0)
    if (words.length < 2 || !letters) continue
    // Confidence weighted by length, so a few sure specks don't beat a page of real words.
    const score = words.reduce((n, w) => n + w.confidence * [...w.text].length, 0) / letters
    if (!best || score > best.score) best = { code, score }
  }
  return best && best.score >= 50 ? best.code : null
}

/** The words on one picture of a page, with their boxes, in reading order. */
async function readWords(picture: Blob, dpi: number, languages: readonly string[], lane: number): Promise<SeenWord[]> {
  const r = await recognizer(languages, lane)
  await r.setParameters({ user_defined_dpi: String(Math.round(dpi)), ...INK })
  const { data } = await r.recognize(picture)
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
  /** With automatic detection, the languages each script was read in, by language name, for the summary. */
  detected: string[]
  /** With automatic detection, scripts found that no language here reads (read as English instead). */
  unknownScripts: string[]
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
 * Reads the words on the chosen pages (the selection or all, unless told which) that have no text, and swaps those pages for copies
 * that carry the words as invisible text. Their turns and marks stay as they were, and it can be undone.
 */
export async function recognizePages(choice: OcrChoice, onStep: (label: string) => void, chosen = targets()): Promise<OcrResult> {
  // A reader that is shut down in the middle of a page never answers: Tesseract leaves whoever is waiting for it to wait
  // for good. So stopping ends the wait here, whatever the readers do, and `run` is told that nobody wants its pages.
  const run: Run = { over: false }
  let forget = () => {}
  const stopped = new Promise<never>((_, reject) => {
    forget = onStop((e) => {
      run.over = true
      void stopRecognizer()
      reject(e)
    })
  })
  try {
    return await Promise.race([readPages(choice, onStep, chosen, run), stopped])
  } finally {
    run.over = true
    forget()
    // Here and not in `readPages`, which may be left waiting for good.
    if (run.temp) releaseSource(run.temp)
  }
}

interface Run {
  /** Stopped, or finished: nothing more may be started, and no page changed. */
  over: boolean
  /** The temporary copy of the pages being read. */
  temp?: string
}

async function readPages(choice: OcrChoice, onStep: (label: string) => void, chosen: Page[], run: Run): Promise<OcrResult> {
  const goOn = () => {
    throwIfCancelled()
    if (run.over) throw new CancelledError()
  }
  /** Opens a file for this run, and shuts it again if the run ended while it was opening. */
  const open = async (id: string, bytes: Uint8Array) => {
    const doc = await openPdf(id, bytes)
    if (run.over) releaseSource(id)
    goOn()
    return doc
  }
  const st = useStore.getState()
  onStep('Checking which pages need it')
  const todo = await withoutText(chosen)
  const result: OcrResult = { read: 0, hadText: chosen.length - todo.length, empty: 0, detected: [], unknownScripts: [] }
  if (!todo.length) return result

  const tempId = (run.temp = newId())
  // One PDF of just these pages, as they come out of an export (a photo on its paper), but without their marks or
  // added turns, which stay on the pages themselves.
  onStep(todo.length === 1 ? 'Preparing the page' : `Preparing ${todo.length} pages`)
  const plain = todo.map((p) => ({ ...p, rotation: 0, marks: undefined }))
  const made = (await runJob('merge', plain, 'ocr')).files[0].bytes
  const temp = await open(tempId, made)
  onStep(choice.auto ? 'Starting text recognition and script detection' : 'Starting text recognition')
  if (choice.auto) await scriptDetector()
  else await recognizer(choice.languages)

  // Pages are read several at a time, one per reader, and their results kept in page order.
  const lanes = todo.length < 3 ? 1 : Math.min(readerCount(), todo.length)
  const layers: PlacedWord[][] = new Array(todo.length)
  const found: { languages: string[]; detected: boolean }[] = new Array(todo.length)
  let next = 0
  let done = 0
  const label = (extra = '') =>
    todo.length === 1 ? `Reading the page${extra}` : lanes === 1 ? `Reading page ${Math.min(done + 1, todo.length)} of ${todo.length}${extra}` : `Reading pages: ${done} of ${todo.length} done`
  const lane = async (n: number) => {
    while (next < todo.length) {
      const i = next++
      goOn()
      onStep(label())
      const view = (await temp.getPage(i + 1)).getViewport({ scale: 1 })
      const longPx = Math.min(maxSide(), Math.round((Math.max(view.width, view.height) * OCR_DPI) / 72))
      const { picture, toPdf } = await renderForOcr(tempId, i, longPx)
      const dpi = (longPx * 72) / Math.max(view.width, view.height)
      let languages = choice.languages
      let detected = false
      if (choice.auto) {
        const script = await detectScript(picture, dpi)
        let match = script ? languagesForScript(script, choice.languages) : null
        if (script && !match && !result.unknownScripts.includes(script)) result.unknownScripts.push(script)
        if (!script) {
          // Detection couldn't tell: try the ticked languages and English on a smaller copy, and keep the best reader.
          if (lanes === 1) onStep(todo.length === 1 ? 'Working out the language' : `Working out the language of page ${i + 1}`)
          const small = await renderForOcr(tempId, i, PROBE_PX)
          const smallDpi = (PROBE_PX * 72) / Math.max(view.width, view.height)
          const winner = await bestLanguage(small.picture, smallDpi, [...new Set([...choice.languages, 'eng'])], n, goOn)
          if (winner) match = languagesForScript(languageByCode(winner)!.script, choice.languages)
        }
        languages = match ?? ['eng']
        detected = !!match
        goOn()
        if (lanes === 1) onStep(label(` (${languages.map((c) => languageByCode(c)?.name ?? c).join(', ')})`))
      }
      goOn()
      layers[i] = placeWords(await readWords(picture, dpi, languages, n), toPdf)
      found[i] = { languages, detected }
      done++
      if (lanes > 1) onStep(label())
    }
  }
  // If any reader fails (or the run is stopped), the others stop at their next page; all are waited for, so no
  // reader is still working when the extra ones are shut down.
  const outcomes = await Promise.allSettled(
    Array.from({ length: lanes }, (_, n) =>
      lane(n).catch((err) => {
        next = todo.length
        throw err
      }),
    ),
  )
  void stopExtraReaders()
  const failed = outcomes.find((o) => o.status === 'rejected')
  if (failed) throw failed.reason
  for (let i = 0; i < todo.length; i++) {
    if (layers[i].length) result.read++
    else result.empty++
    if (found[i].detected)
      for (const c of found[i].languages) {
        const name = languageByCode(c)?.name ?? c
        if (!result.detected.includes(name)) result.detected.push(name)
      }
  }
  goOn()
  onStep('Adding the text to the pages')
  const bytes = await textLayerInWorker(made, layers)
  const id = newId()
  const doc = await open(id, bytes)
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
}

const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/** What happened, in a sentence or two. */
export function describeOcr(r: OcrResult): string {
  const pages = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
  if (!r.read && !r.empty) return r.hadText === 1 ? 'This page already has text you can select, so there was nothing to read.' : `These ${pages(r.hadText)} already have text you can select, so there was nothing to read.`
  const parts: string[] = []
  if (r.read) parts.push(`Read the text on ${pages(r.read)}${r.detected.length ? ` (found ${list(r.detected)})` : ''}. You can now select, search and copy it, and Find and redact works on it.`)
  if (r.unknownScripts.length) parts.push(`Some text is in ${list(r.unknownScripts)} script, which Cornerfold can’t read yet, so it was read as English.`)
  if (r.empty) parts.push(`No words could be made out on ${pages(r.empty)}.`)
  if (r.hadText) parts.push(`${pages(r.hadText)} already had text and ${r.hadText === 1 ? 'was' : 'were'} left as ${r.hadText === 1 ? 'it was' : 'they were'}.`)
  return parts.join(' ')
}
