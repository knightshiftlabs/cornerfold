// Text recognition (OCR): reading the words on scanned pages and photos, so they can be selected, searched, copied
// and redacted. Tesseract does the reading, in its own worker, from files this site serves (see vite.config.ts);
// nothing leaves the device. The pages are then swapped for a copy with the words written on them as invisible text,
// so every other tool sees the text at once. Loaded only when someone uses it.

import { createWorker, OEM, type InitOptions, type Worker as Recognizer } from 'tesseract.js'
import { targets } from './actions'
import { onStop, throwIfCancelled } from './cancel'
import { runJob, textLayerInWorker } from './engine'
import { placeWords, type PlacedWord, type SeenWord } from './ocrLayer'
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

const files = {
  workerPath: `${__OCR_DIR__}/worker.min.js`,
  corePath: __OCR_DIR__,
  langPath: __OCR_DIR__,
  // A worker started from this site's own file, not from a blob: address, which the security policy forbids.
  workerBlobURL: false,
  // The service worker keeps these files; Tesseract keeping a second copy in IndexedDB would only take space.
  cacheMethod: 'none',
  gzip: true,
}

/**
 * Tesseract writes its notes (settings a model doesn't use, a page with too little text to judge) to the browser
 * console as errors. They are not errors for Cornerfold, which reports what happened itself, so they go nowhere.
 */
const QUIET = { debug_file: '/dev/null' } as unknown as Partial<InitOptions>

/** The reader, started once and kept for later pages and later runs, with the languages it has loaded. */
let engine: { worker: Promise<Recognizer>; langs: string } | null = null
/** Automatic detection: Tesseract's script-detection model, which needs the engine's older (non-LSTM) half. */
let detector: Promise<Recognizer> | null = null

/** The reader, set to these languages. Switching languages keeps the worker and loads only the new data. */
async function recognizer(languages: readonly string[]) {
  const langs = languages.join('+')
  if (!engine) {
    const worker = createWorker(langs, OEM.LSTM_ONLY, files, QUIET)
    engine = { worker, langs }
    worker.catch(() => (engine = null))
  } else if (engine.langs !== langs) {
    const r = await engine.worker
    engine.langs = langs
    await r.reinitialize(langs, OEM.LSTM_ONLY, QUIET)
  }
  return engine.worker
}

function scriptDetector() {
  detector ??= createWorker('osd', OEM.TESSERACT_ONLY, { ...files, legacyCore: true, legacyLang: true }, QUIET)
  detector.catch(() => (detector = null))
  return detector
}

/** Stops the reader and the detector and gives their memory back. The next run starts fresh ones. */
async function stopRecognizer() {
  const running = [engine?.worker, detector]
  engine = null
  detector = null
  for (const r of running) await (await r?.catch(() => null))?.terminate()
}

/** The script on a page, as automatic detection names it, or null when it can't tell (a blank or nearly blank page). */
async function detectScript(picture: Blob, dpi: number): Promise<string | null> {
  try {
    const d = await scriptDetector()
    // Its usual minimum, 50 separate shapes, skips short pages; joined scripts like Devanagari make few shapes.
    await d.setParameters({ user_defined_dpi: String(Math.round(dpi)), min_characters_to_try: '15' })
    const { data } = await d.detect(picture)
    // "Common" means only digits and punctuation were judged: no script at all.
    return data.script && data.script !== 'Common' && (data.script_confidence ?? 0) > 0 ? data.script : null
  } catch {
    return null
  }
}

/**
 * When detection can't name a page's script (short pages, and Indian scripts, which its model knows poorly), each
 * candidate language reads a smaller copy of the page, and the one most sure of what it read wins. Wrong scripts
 * read as low-confidence nonsense, so the difference is large. Null when nothing reads at all.
 */
async function bestLanguage(small: Blob, dpi: number, candidates: readonly string[]): Promise<string | null> {
  let best: { code: string; score: number } | null = null
  for (const code of candidates) {
    throwIfCancelled()
    const r = await recognizer([code])
    await r.setParameters({ user_defined_dpi: String(Math.round(dpi)) })
    const { data } = await r.recognize(small, {}, { blocks: true, text: false })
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
async function readWords(picture: Blob, dpi: number, languages: readonly string[]): Promise<SeenWord[]> {
  const r = await recognizer(languages)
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
 * Reads the words on the chosen pages (the selection, or all) that have no text, and swaps those pages for copies
 * that carry the words as invisible text. Their turns and marks stay as they were, and it can be undone.
 */
export async function recognizePages(choice: OcrChoice, onStep: (label: string) => void): Promise<OcrResult> {
  const st = useStore.getState()
  const chosen = targets()
  onStep('Checking which pages need it')
  const todo = await withoutText(chosen)
  const result: OcrResult = { read: 0, hadText: chosen.length - todo.length, empty: 0, detected: [], unknownScripts: [] }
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
    onStep(choice.auto ? 'Starting text recognition and script detection' : 'Starting text recognition')
    if (choice.auto) await scriptDetector()
    else await recognizer(choice.languages)

    const layers: PlacedWord[][] = []
    for (let i = 0; i < todo.length; i++) {
      throwIfCancelled()
      onStep(todo.length === 1 ? 'Reading the page' : `Reading page ${i + 1} of ${todo.length}`)
      const view = (await temp.getPage(i + 1)).getViewport({ scale: 1 })
      const longPx = Math.min(maxSide(), Math.round((Math.max(view.width, view.height) * OCR_DPI) / 72))
      const { picture, toPdf } = await renderForOcr(tempId, i, longPx)
      const dpi = (longPx * 72) / Math.max(view.width, view.height)
      let languages = choice.languages
      if (choice.auto) {
        const script = await detectScript(picture, dpi)
        let found = script ? languagesForScript(script, choice.languages) : null
        if (script && !found && !result.unknownScripts.includes(script)) result.unknownScripts.push(script)
        if (!script) {
          // Detection couldn't tell: try the ticked languages and English on a smaller copy, and keep the best reader.
          onStep(todo.length === 1 ? 'Working out the language' : `Working out the language of page ${i + 1}`)
          const small = await renderForOcr(tempId, i, PROBE_PX)
          const smallDpi = (PROBE_PX * 72) / Math.max(view.width, view.height)
          const winner = await bestLanguage(small.picture, smallDpi, [...new Set([...choice.languages, 'eng'])])
          if (winner) found = languagesForScript(languageByCode(winner)!.script, choice.languages)
        }
        languages = found ?? ['eng']
        for (const c of languages) {
          const name = languageByCode(c)?.name ?? c
          if (found && !result.detected.includes(name)) result.detected.push(name)
        }
        throwIfCancelled()
        onStep(todo.length === 1 ? `Reading the page (${languages.map((c) => languageByCode(c)?.name ?? c).join(', ')})` : `Reading page ${i + 1} of ${todo.length} (${languages.map((c) => languageByCode(c)?.name ?? c).join(', ')})`)
      }
      const words = placeWords(await readWords(picture, dpi, languages), toPdf)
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
