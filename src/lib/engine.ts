import { engineWorker } from './platform'
import { TOO_SLOW, jobLimitMs, onStop, throwIfCancelled } from './cancel'
import { DAMAGED } from './fileTrouble'
import { useStore, type Page, type Source } from './store'
import type { UnlockResult } from './unlock'
import type { Block, Notes, Setup } from './wordRead'
import type { OfficeKind } from './officeToPdf'
import type { PlacedWord } from './placeWords'
import type { Rebuilt } from './rebuild'
import type { OfficeNotes } from './sheetPage'
import type { Mark } from './actualText'
import type { Archived, Face } from './archive'
import type { OfficeUnlock } from './officeLock'
import type { TextChange, TextOutcome } from './textEdit'

type OutFile = { name: string; bytes: Uint8Array }
export type JobResult = { office?: { bytes: Uint8Array; notes: OfficeNotes }; word?: { bytes: Uint8Array; notes: Notes }; layered?: Uint8Array; rebuilt?: Rebuilt | null; edited?: TextOutcome; opened?: OfficeUnlock; archived?: Archived; views?: number[]; marks?: Mark[] | null; files: OutFile[]; stats?: { original: number; size: number; met: boolean }; unlock?: UnlockResult; info?: { parts: number; oversize: number } }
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
    const { id, part, ok, files, stats, info, views, marks, unlock, office, word, layered, rebuilt, edited, opened, archived, error } = e.data
    const w = waiting.get(id)
    if (!w) return
    if (part !== undefined) return w.onPart?.(part)
    clearTimeout(w.timer)
    waiting.delete(id)
    if (ok) w.resolve({ files, stats, info, views, marks, unlock, office, word, layered, rebuilt, edited, opened, archived })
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
  const images = [...used].flatMap((id) => (st.markImages[id] ? [{ ...st.markImages[id], png: st.markImages[id].png.slice() }] : []))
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

/** Opens a protected PDF with a password ('' to test whether none is needed). The bytes are copied, not moved. */
export function unlockInWorker(bytes: Uint8Array, password: string): Promise<UnlockResult> {
  const w = getWorker()
  const id = ++seq
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.unlock!), reject })
    arm(id, copy.length)
    try {
      w.postMessage({ id, op: 'unlock', password, bytes: copy }, [copy.buffer])
    } catch (e) {
      clearTimeout(waiting.get(id)?.timer)
      waiting.delete(id)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

/** Lays out a Word document's blocks as a PDF, in the engine, which already has the PDF library. */
export function layoutInWorker(blocks: Block[], setup: Setup): Promise<{ bytes: Uint8Array; notes: Notes }> {
  const w = getWorker()
  const id = ++seq
  const pictures = blocks.flatMap(function inner(b): Uint8Array[] {
    return b.kind === 'image' ? [b.bytes] : b.kind === 'table' ? b.rows.flatMap((r) => r.flatMap((c) => c.blocks.flatMap(inner))) : []
  })
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.word!), reject })
    arm(id, pictures.reduce((n, p) => n + p.length, 0))
    try {
      w.postMessage({ id, op: 'layout', blocks, setup }, pictures.map((p) => p.buffer))
    } catch (e) {
      clearTimeout(waiting.get(id)?.timer)
      waiting.delete(id)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

/** An Excel or PowerPoint file's pages, as a PDF. The bytes are given away, not copied: nothing else needs them. */
export function officeInWorker(kind: OfficeKind, bytes: Uint8Array, name: string): Promise<{ bytes: Uint8Array; notes: OfficeNotes }> {
  const w = getWorker()
  const id = ++seq
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.office!), reject })
    arm(id, bytes.length * 20) // it is packed: what is inside is many times larger
    try {
      w.postMessage({ id, op: 'office', kind, bytes, name }, [bytes.buffer])
    } catch (e) {
      clearTimeout(waiting.get(id)?.timer)
      waiting.delete(id)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

/** A damaged PDF put together again; null when no page of it can be found. */
export function rebuildInWorker(bytes: Uint8Array): Promise<Rebuilt | null> {
  const w = getWorker()
  const id = ++seq
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.rebuilt ?? null), reject })
    arm(id, copy.length)
    w.postMessage({ id, op: 'rebuild', bytes: copy }, [copy.buffer])
  })
}

/** A copy of a PDF with recognized words written on its pages as invisible text (see ocrLayer.ts). */
export function textLayerInWorker(bytes: Uint8Array, layers: PlacedWord[][]): Promise<Uint8Array> {
  const w = getWorker()
  const id = ++seq
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.layered!), reject })
    arm(id, copy.length)
    try {
      w.postMessage({ id, op: 'text-layer', bytes: copy, layers }, [copy.buffer])
    } catch (e) {
      clearTimeout(waiting.get(id)?.timer)
      waiting.delete(id)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

/** Opens a locked Word, Excel or PowerPoint file (officeLock.ts). */
export function unlockOfficeInWorker(bytes: Uint8Array, password: string): Promise<OfficeUnlock> {
  const w = getWorker()
  const id = ++seq
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.opened!), reject })
    arm(id, copy.length)
    w.postMessage({ id, op: 'unlock-office', bytes: copy, password }, [copy.buffer])
  })
}

/** Makes a finished file fit for archiving, or says what stands in the way (archive.ts). */
export function archiveInWorker(bytes: Uint8Array, fonts: Partial<Record<Face, Uint8Array>>): Promise<Archived> {
  const w = getWorker()
  const id = ++seq
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.archived!), reject })
    arm(id, copy.length)
    w.postMessage({ id, op: 'archive', bytes: copy, fonts }, [copy.buffer])
  })
}

/** Changes what one line of a one-page file says (textEdit.ts). */
export function changeTextInWorker(bytes: Uint8Array, change: TextChange): Promise<TextOutcome> {
  const w = getWorker()
  const id = ++seq
  const copy = bytes.slice()
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: (r) => resolve(r.edited!), reject })
    arm(id, copy.length)
    w.postMessage({ id, op: 'edit-text', bytes: copy, change }, [copy.buffer])
  })
}

/** Tell the export engine to drop files the app no longer needs. */
export function forgetSources(ids: string[]) {
  const known = ids.filter((id) => sent.has(id))
  if (!known.length || !worker) return
  for (const id of known) sent.delete(id)
  worker.postMessage({ op: 'forget', ids: known })
}
