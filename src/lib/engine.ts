import { engineWorker } from './platform'
import { TOO_SLOW, jobLimitMs, onStop, throwIfCancelled } from './cancel'
import { DAMAGED } from './fileTrouble'
import { useStore, type Page, type Source } from './store'
import type { UnlockResult } from './unlock'
import type { Block, Notes, Setup } from './blocks'
import type { OfficeKind, OfficePages, Typefaces } from './officeToPdf'
import type { PlacedWord } from './placeWords'
import type { Rebuilt } from './rebuild'
import type { OfficeNotes } from './sheetPage'
import type { Mark } from './actualText'
import type { Archived, Face } from './archive'
import type { OfficeUnlock } from './officeLock'
import type { TextChange, TextOutcome } from './textEdit'
import type { WebPage } from './webPage'

type OutFile = { name: string; bytes: Uint8Array }
export type JobResult = { /** What was asked for, when it was one question by itself. */ answer?: unknown; views?: number[]; marks?: Mark[] | null; files: OutFile[]; stats?: { original: number; size: number; met: boolean }; info?: { parts: number; oversize: number } }
import type { Stamps } from './stampText'
export type JobOptions = { preset?: 'light' | 'balanced' | 'smallest'; target?: number; groups?: number[][]; hidden?: number[]; maxBytes?: number; stamps?: Stamps; /** Turn form fields into page content. */ flatten?: boolean }
type Waiter = { resolve: (r: JobResult) => void; reject: (e: Error) => void; /** How far it has come, from 0 to 1. */ onPart?: (part: number) => void; timer?: ReturnType<typeof setTimeout> }

let worker: Worker | null = null
let seq = 0
const sent = new Set<string>() // sources the worker already holds; bytes cross the boundary once
const waiting = new Map<number, Waiter>()

/**
 * Ends the engine and every job waiting on it, giving them `why`. The memory it held goes back to the browser, and the
 * next job starts a fresh engine (which is sent its files again, hence `sent` is cleared).
 */
function reset(why: Error) {
  const ending = [...waiting.values()]
  waiting.clear()
  sent.clear()
  worker?.terminate()
  worker = null
  for (const w of ending) {
    clearTimeout(w.timer)
    w.reject(why)
  }
}

// Cancel, or closing a window whose work is no longer wanted, ends whatever the engine is doing.
onStop((why) => {
  if (waiting.size) reset(why)
})

/** Gives up on a job that runs far too long: the whole engine is ended, since it is the engine that is stuck. */
const arm = (id: number, bytes: number) => {
  const w = waiting.get(id)
  if (w) w.timer = setTimeout(() => reset(new Error(TOO_SLOW)), jobLimitMs(bytes))
}

export function getWorker() {
  if (worker) return worker
  worker = engineWorker()
  worker.onmessage = (e) => {
    const { id, part, ok, files, stats, info, views, marks, answer, error } = e.data
    const w = waiting.get(id)
    if (!w) return
    if (part !== undefined) return w.onPart?.(part)
    clearTimeout(w.timer)
    waiting.delete(id)
    if (ok) w.resolve({ files, stats, info, views, marks, answer })
    else w.reject(new Error(error))
  }
  // A crash, or a message the engine could not read, ends every job that is waiting, and the next job starts a fresh engine.
  const stop = () => reset(new Error('Cornerfold’s PDF engine stopped. Reload the page and try again.'))
  worker.onerror = stop
  worker.onmessageerror = stop
  return worker
}

/**
 * What a job needs beyond its pages: the paper for photos, the form answers for its files, and the signatures
 * its pages use. Sent with every job, so a changed answer can never meet a copy made before the change.
 */
function recipeFor(pages: Page[]) {
  const st = useStore.getState()
  const files = new Set(pages.map((p) => p.sourceId))
  const fields = Object.fromEntries(Object.entries(st.fieldValues).filter(([sid]) => files.has(sid)))
  const used = new Set(pages.flatMap((p) => p.marks ?? []).flatMap((m) => (m.kind === 'image' ? [m.imageId] : [])))
  const images = [...used].flatMap((id) => (st.markImages[id] ? [{ ...st.markImages[id], bytes: st.markImages[id].bytes.slice() }] : []))
  return { paper: st.paper, ...(Object.keys(fields).length ? { fields } : {}), ...(st.lockAnswers ? { flatten: true } : {}), ...(images.length ? { images } : {}), ...(st.details ? { details: st.details } : {}) }
}

export async function runJob(op: 'merge' | 'split' | 'compress' | 'blank' | 'stamp', pages: Page[], name: string, options?: JobOptions, onPart?: Waiter['onPart']): Promise<JobResult> {
  throwIfCancelled()
  // Redacted pages are turned into pictures first, here, so that no export can skip it (see lib/redact.ts).
  if (pages.some((p) => p.marks?.some((m) => m.kind === 'redact'))) {
    const flat = await (await import('./redact')).withRedactions(pages)
    throwIfCancelled()
    return sendOrRepair(op, flat.pages, name, () => ({ ...useStore.getState().sources, ...flat.sources }), options, onPart)
  }
  return sendOrRepair(op, pages, name, () => useStore.getState().sources, options, onPart)
}

/**
 * A damaged file can be shown (the reader is forgiving) and still fail on export (the writer is not). When that happens
 * its files are rebuilt (rebuild.ts), kept in place of the damaged ones, and the job is tried once more.
 */
async function sendOrRepair(op: 'merge' | 'split' | 'compress' | 'blank' | 'stamp' | 'views' | 'marks', pages: Page[], name: string, sources: () => Record<string, Source>, options?: JobOptions, onPart?: Waiter['onPart']): Promise<JobResult> {
  try {
    return await send(op, pages, name, sources(), options, onPart)
  } catch (e) {
    if (!(e instanceof Error) || !DAMAGED.test(e.message)) throw e
    const mended: Record<string, Source> = {}
    for (const id of new Set(pages.map((p) => p.sourceId))) {
      const source = useStore.getState().sources[id]
      if (source?.kind !== 'pdf') continue
      const fixed = await rebuildInWorker(source.bytes).catch(() => null)
      if (fixed?.pages === source.pageCount) mended[id] = { ...source, bytes: fixed.bytes } // pages are known by their number
    }
    throwIfCancelled()
    if (!Object.keys(mended).length) throw e
    forgetSources(Object.keys(mended))
    const all = { ...sources(), ...mended }
    const result = await send(op, pages, name, all, options, onPart).catch(() => {
      forgetSources(Object.keys(mended))
      throw e
    })
    useStore.setState((s) => ({ sources: { ...s.sources, ...Object.fromEntries(Object.entries(mended).filter(([id]) => s.sources[id])) } }))
    return result
  }
}

/** Pages made from pictures that aren't in the store (pages just cleaned), put together into one PDF. */
export const mergeWith = (pages: Page[], sources: Record<string, Source>, name: string) => (throwIfCancelled(), send('merge', pages, name, sources))

/** Which of these pages of one file hold a part, out of view, of what its pages `hidden` show (otherViews.ts). */
export const otherViewsOf = async (pages: Page[], hidden: number[]) => (await sendOrRepair('views', pages, '', () => useStore.getState().sources, { hidden })).views!

/** What a page of a file says its writing says (actualText.ts); null when it says nothing, or it can't be told. */
export const marksOf = (source: Source, index: number): Promise<Mark[] | null> => send('marks', [{ id: '', sourceId: source.id, index, rotation: 0 }], '', { [source.id]: source }).then((r) => r.marks ?? null, () => null)

function send(op: 'merge' | 'split' | 'compress' | 'blank' | 'stamp' | 'views' | 'marks', pages: Page[], name: string, sources: Record<string, Source>, options?: JobOptions, onPart?: Waiter['onPart']): Promise<JobResult> {
  const w = getWorker()
  const id = ++seq
  const fresh = [...new Set(pages.map((p) => p.sourceId))].filter((sid) => !sent.has(sid))
  const payload = fresh.map((sid) => {
    const s = sources[sid]
    sent.add(sid)
    return { id: s.id, kind: s.kind, pageCount: s.pageCount, name: s.name, mime: s.mime, width: s.width, height: s.height, ...(s.pointSize ? { pointSize: s.pointSize } : {}), ...(s.words ? { words: s.words } : {}), bytes: s.bytes.slice() }
  })
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, onPart })
    arm(id, [...new Set(pages.map((p) => p.sourceId))].reduce((n, sid) => n + (sources[sid]?.bytes.length ?? 0), 0)) // all the files in the job, not only the ones newly sent
    try {
      w.postMessage(
        { id, op, name, ...(onPart ? { watched: true } : {}), options: { ...options, ...recipeFor(pages) }, pages: pages.map(({ sourceId, index, rotation, marks }) => ({ sourceId, index, rotation, ...(marks?.length ? { marks } : {}) })), sources: payload },
        payload.map((s) => s.bytes.buffer),
      )
    } catch (e) {
      // The browser couldn't send it (for example, out of memory). The engine never got these files, so the next
      // job must send them again, and nothing may be left waiting for an answer that will never come.
      clearTimeout(waiting.get(id)?.timer)
      waiting.delete(id)
      for (const s of payload) sent.delete(s.id)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

/** One question for the engine by itself (ASKS in worker.ts). `give` is handed over, not copied; `size` sets how long it may take. */
export function ask<T>(op: string, what: object, give: Uint8Array[], size = give.reduce((n, b) => n + b.length, 0)): Promise<T> {
  const w = getWorker()
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.answer as T), reject })
    arm(id, size)
    try {
      w.postMessage({ id, op, ...what }, [...new Set(give.map((b) => b.buffer))])
    } catch (e) {
      // It couldn't be sent (for example, out of memory): nothing may be left waiting for an answer that will never come.
      clearTimeout(waiting.get(id)?.timer)
      waiting.delete(id)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}
/** The same, about one file. The engine gets a copy of it, so it stays usable here. */
export function askAbout<T>(op: string, file: Uint8Array, what: object = {}): Promise<T> {
  const bytes = file.slice()
  return ask(op, { ...what, bytes }, [bytes])
}

/** Opens a protected PDF with a password ('' to test whether none is needed). */
export const unlockInWorker = (bytes: Uint8Array, password: string) => askAbout<UnlockResult>('unlock', bytes, { password })

/** Lays out a document's blocks (a Word file's, or a web page's) as a PDF, in the engine, which already has the PDF library. */
export function layoutInWorker(blocks: Block[], setup: Setup) {
  const pictures = blocks.flatMap(function inner(b): Uint8Array[] {
    return b.kind === 'image' ? [b.bytes] : b.kind === 'table' ? b.rows.flatMap((r) => r.flatMap((c) => c.blocks.flatMap(inner))) : []
  })
  return ask<{ bytes: Uint8Array; notes: Notes }>('layout', { blocks, setup }, pictures)
}

/** Takes a saved web page apart (webRead.ts). The bytes are given away, not copied: nothing else needs them. */
export const readWebInWorker = (bytes: Uint8Array, archive: boolean) => ask<WebPage>('read-web', { bytes, archive }, [bytes])

/**
 * A Word, Excel or PowerPoint file's pages, as a PDF. The engine says which fonts it needs, which are fetched here, until
 * it has them all. What is packed in such a file is many times larger than it is.
 */
export async function officeInWorker(kind: OfficeKind, file: Uint8Array, name: string): Promise<{ bytes: Uint8Array; notes: OfficeNotes }> {
  const { typefaces } = await import('./typeLoad')
  const fonts: Typefaces = {}
  for (;;) {
    const bytes = file.slice()
    const made = await ask<OfficePages>('office', { kind, bytes, name, fonts }, [bytes], bytes.length * 20)
    if (!('fonts' in made)) return made
    throwIfCancelled()
    Object.assign(fonts, await typefaces(made.fonts))
  }
}

/** A damaged PDF put together again; null when no page of it can be found. */
export const rebuildInWorker = (bytes: Uint8Array) => askAbout<Rebuilt | null>('rebuild', bytes)

/** A copy of a PDF with recognized words written on its pages as invisible text (see ocrLayer.ts). */
export const textLayerInWorker = (bytes: Uint8Array, layers: PlacedWord[][]) => askAbout<Uint8Array>('text-layer', bytes, { layers })

/** Opens a locked Word, Excel or PowerPoint file (officeLock.ts). */
export const unlockOfficeInWorker = (bytes: Uint8Array, password: string) => askAbout<OfficeUnlock>('unlock-office', bytes, { password })

/** Makes a finished file fit for archiving, or says what stands in the way (archive.ts). */
export const archiveInWorker = (bytes: Uint8Array, fonts: Partial<Record<Face, Uint8Array>>) => askAbout<Archived>('archive', bytes, { fonts })

/** Changes what lines of a one-page file say, and where and how (textEdit.ts). */
export const changeTextInWorker = (bytes: Uint8Array, change: TextChange) => askAbout<TextOutcome>('edit-text', bytes, { change })

/** Tell the export engine to drop files the app no longer needs. */
export function forgetSources(ids: string[]) {
  const known = ids.filter((id) => sent.has(id))
  if (!known.length || !worker) return
  for (const id of known) sent.delete(id)
  worker.postMessage({ op: 'forget', ids: known })
}
