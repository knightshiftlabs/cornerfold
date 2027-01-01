import { create } from 'zustand'
import { cancelRequested, clearCancel } from './cancel'
import type { DocDetails } from './details'
import { arrayMove } from '@dnd-kit/sortable'
import { DEFAULT_PAPER, type Paper } from './paper'
import type { FieldValue, Mark, MarkImage } from './marks'
import type { PlacedWord } from './placeWords'

/** One page on the desk. `rotation` is cumulative degrees so animations never spin backwards. */
export interface Page {
  id: string
  sourceId: string
  index: number
  rotation: number
  /** Fill and sign: text, signatures, ticks and crosses added to this page. */
  marks?: Mark[]
}

/** A file the user added. Bytes live only in memory, in this tab. */export interface Source {
  id: string
  name: string
  kind: 'pdf' | 'image'
  bytes: Uint8Array
  pageCount: number
  mime?: 'image/png' | 'image/jpeg'
  width?: number
  height?: number
  /** Why these bytes aren't the file as it came: it was locked, or damaged. */
  copy?: 'unlocked' | 'repaired'
  /** A picture that stands for a whole page (a redacted page): the page is exactly this size in points, whatever the paper setting. */
  pointSize?: [number, number]
  /** Words written over such a picture as invisible text, so a redacted page stays searchable where nothing was covered. */
  words?: PlacedWord[]
}

/** The tools that open a panel of their own. */
export type Tool = 'select' | 'split' | 'paper' | 'preview' | 'images' | 'text' | 'numbers' | 'bands' | 'watermark' | 'sign' | 'protect' | 'details' | 'layout' | 'pictures' | 'compare' | 'ocr' | 'clean' | 'flatten' | 'sheets' | 'word' | 'excel' | 'powerpoint' | 'scan' | 'form' | 'ask' | 'edit' | 'archive' | 'certify' | 'signatures'

export const newId = () => crypto.randomUUID()

export interface Toast {
  id: number
  text: string
  tone: 'ok' | 'error'
  action?: { label: string; run: () => void }
}

interface State {
  sources: Record<string, Source>
  pages: Page[]
  selected: Set<string>
  anchor: string | null
  past: Page[][]
  future: Page[][]
  busy: string | null
  /** The Export button's own state: how far the file has come (0 to 1), or 'saved' for a moment once it is there. */
  exporting: number | 'saved' | null
  toast: Toast | null
  compressOpen: boolean
  setCompressOpen: (open: boolean) => void
  tool: Tool | null
  openTool: (tool: Tool) => void
  closeTool: () => void
  /** The page shown large, while the preview is open. */
  previewPage: string | null
  openPreview: (pageId: string) => void
  /** How photos become pages when exporting. */
  paper: Paper
  setPaper: (paper: Paper) => void
  /** Fill and sign: form answers, by file and then by the field's full name. Kept only in this tab. */
  fieldValues: Record<string, Record<string, FieldValue>>
  setField: (sourceId: string, name: string, value: FieldValue) => void
  /** Fill and sign: signatures and other pictures used by marks. Kept only in this tab. */
  markImages: Record<string, MarkImage>
  addMarkImage: (image: MarkImage) => void
  /** Fill and sign: turn form answers into plain page content when exporting. */
  lockAnswers: boolean
  setLockAnswers: (lock: boolean) => void
  /** Document details to write into every exported PDF, or null for none (the default). Kept only in this tab. */
  details: DocDetails | null
  setDetails: (details: DocDetails | null) => void
  /** Replaces one page's marks, as one undoable step. */
  setMarks: (pageId: string, marks: Mark[]) => void
  /** Adds marks to several pages as one undoable step. */
  addMarks: (added: Record<string, Mark[]>) => void
  /** Puts other marks in place of those on several pages as one undoable step. */
  replaceMarks: (marks: Record<string, Mark[]>) => void

  addPages: (sources: Source[], pages: Page[]) => void
  /** Adds pages right after the given page, or at the end. */
  insertAfter: (afterId: string | null, sources: Source[], pages: Page[]) => void
  /** Points pages at new copies of themselves (text recognition's searchable copy), keeping their turns and marks. Undoable. */
  swapPages: (sources: Source[], to: Record<string, { sourceId: string; index: number; rotation?: number }>) => void
  /** Puts a copy of each of these pages straight after it. */
  duplicate: (ids: Set<string>) => void
  /** Reverses these pages among themselves, or the whole document when fewer than two are given. */
  reverse: (ids: Set<string>) => void
  reorder: (activeId: string, overId: string) => void
  rotate: (ids: Set<string>, delta: number) => void
  remove: (ids: Set<string>) => void
  select: (id: string, mode: 'toggle' | 'range') => void
  selectAll: () => void
  selectOnly: (ids: string[]) => void
  invertSelection: () => void
  deselect: () => void
  undo: () => void
  redo: () => void
  setBusy: (label: string | null) => void
  notify: (text: string, opts?: { tone?: Toast['tone']; action?: Toast['action'] }) => void
  /** Takes a notice down: the one given, if it is still the one showing. */
  dismissToast: (id: number) => void
}

const HISTORY_LIMIT = 100
/**
 * How much the files may come to that only undo and redo still need. Editing text, reading scans and cleaning them each put
 * a changed copy of a page in place of the old one, and a hundred copies of a page full of photos would fill a phone.
 */
export const MOST_HELD = 200 * 1024 * 1024
let toastSeq = 0

// Set by the app so the store can free memory without importing the PDF engine.
let releaseHandler: (ids: string[]) => void = () => {}
export const onRelease = (fn: (ids: string[]) => void) => (releaseHandler = fn)

const keepExisting = (selected: Set<string>, pages: Page[]) => {
  const ids = new Set(pages.map((p) => p.id))
  return new Set([...selected].filter((id) => ids.has(id)))
}

export const useStore = create<State>((set, get) => {
  /** Every edit to the page list goes through here, so every edit is undoable. */
  const commit = (pages: Page[]) => {
    set((s) => ({
      pages,
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), s.pages],
      future: [],
      selected: keepExisting(s.selected, pages),
    }))
    collect()
  }

  /** Lets go of the oldest undo steps once the files only they need come to too much. The last step is always kept. */
  const forget = () => {
    const { pages, past, future, sources } = get()
    const seen = new Set(pages.map((p) => p.sourceId))
    let held = 0
    const weigh = (list: readonly Page[]) => {
      for (const { sourceId } of list) {
        if (seen.has(sourceId)) continue
        seen.add(sourceId)
        held += sources[sourceId]?.bytes.length ?? 0
      }
      return held <= MOST_HELD
    }
    future.forEach(weigh)
    for (let i = past.length - 1; i >= 0; i--) {
      if (weigh(past[i]) || i === past.length - 1) continue
      return set({ past: past.slice(i + 1) })
    }
  }

  /** Drop files that neither the page list nor any undo or redo step uses, and free their memory. */
  const collect = () => {
    forget()
    const s = get()
    const used = new Set<string>()
    for (const list of [s.pages, ...s.past, ...s.future]) for (const p of list) used.add(p.sourceId)
    const unused = Object.keys(s.sources).filter((id) => !used.has(id))
    if (unused.length) {
      const sources = { ...s.sources }
      const fieldValues = { ...s.fieldValues }
      for (const id of unused) {
        delete sources[id]
        delete fieldValues[id]
      }
      set({ sources, fieldValues })
      releaseHandler(unused)
    }
    // A signature stays while a page (or an undo or redo step) uses it, or while it is one of the two shown for reuse.
    const marked = new Set<string>()
    for (const list of [s.pages, ...s.past, ...s.future]) for (const p of list) for (const m of p.marks ?? []) if (m.kind === 'image') marked.add(m.imageId)
    const recent = new Set(Object.keys(s.markImages).slice(-2))
    const drop = Object.keys(s.markImages).filter((id) => !marked.has(id) && !recent.has(id))
    if (drop.length) set({ markImages: Object.fromEntries(Object.entries(s.markImages).filter(([id]) => !drop.includes(id))) })
  }

  return {
    sources: {},
    pages: [],
    selected: new Set(),
    anchor: null,
    past: [],
    future: [],
    busy: null,
    exporting: null,
    toast: null,
    compressOpen: false,
    setCompressOpen: (compressOpen) => set({ compressOpen }),
    tool: null,
    openTool: (tool) => set({ tool }),
    closeTool: () => set({ tool: null, previewPage: null }),
    previewPage: null,
    openPreview: (pageId) => set({ tool: 'preview', previewPage: pageId }),
    paper: DEFAULT_PAPER,
    setPaper: (paper) => set({ paper }),
    fieldValues: {},
    setField: (sourceId, name, value) => set((s) => ({ fieldValues: { ...s.fieldValues, [sourceId]: { ...s.fieldValues[sourceId], [name]: value } } })),
    markImages: {},
    addMarkImage: (image) => set((s) => ({ markImages: { ...s.markImages, [image.id]: image } })),
    lockAnswers: false,
    setLockAnswers: (lockAnswers) => set({ lockAnswers }),
    details: null,
    setDetails: (details) => set({ details }),
    setMarks: (pageId, marks) => commit(get().pages.map((p) => (p.id === pageId ? { ...p, marks } : p))),
    addMarks: (added) => commit(get().pages.map((p) => (added[p.id]?.length ? { ...p, marks: [...(p.marks ?? []), ...added[p.id]] } : p))),
    replaceMarks: (marks) => commit(get().pages.map((p) => (marks[p.id] ? { ...p, marks: marks[p.id] } : p))),

    addPages: (sources, pages) => {
      set((s) => ({ sources: { ...s.sources, ...Object.fromEntries(sources.map((x) => [x.id, x])) } }))
      commit([...get().pages, ...pages])
    },

    insertAfter: (afterId, sources, pages) => {
      set((s) => ({ sources: { ...s.sources, ...Object.fromEntries(sources.map((x) => [x.id, x])) } }))
      const list = get().pages
      const at = afterId ? list.findIndex((p) => p.id === afterId) + 1 : list.length
      commit([...list.slice(0, at || list.length), ...pages, ...list.slice(at || list.length)])
    },

    swapPages: (sources, to) => {
      set((s) => ({ sources: { ...s.sources, ...Object.fromEntries(sources.map((x) => [x.id, x])) } }))
      commit(get().pages.map((p) => (to[p.id] ? { ...p, ...to[p.id] } : p)))
    },

    duplicate: (ids) => {
      if (!ids.size) return
      commit(get().pages.flatMap((p) => (ids.has(p.id) ? [p, { ...p, id: newId() }] : [p])))
    },

    reverse: (ids) => {
      const pages = get().pages
      if (ids.size < 2) return commit([...pages].reverse())
      const slots = pages.flatMap((p, i) => (ids.has(p.id) ? [i] : []))
      const out = [...pages]
      slots.forEach((slot, k) => (out[slot] = pages[slots[slots.length - 1 - k]]))
      commit(out)
    },

    reorder: (activeId, overId) => {
      const pages = get().pages
      const from = pages.findIndex((p) => p.id === activeId)
      const to = pages.findIndex((p) => p.id === overId)
      if (from < 0 || to < 0 || from === to) return
      commit(arrayMove(pages, from, to))
    },

    rotate: (ids, delta) =>
      commit(get().pages.map((p) => (ids.has(p.id) ? { ...p, rotation: p.rotation + delta } : p))),

    remove: (ids) => commit(get().pages.filter((p) => !ids.has(p.id))),

    select: (id, mode) =>
      set((s) => {
        const selected = new Set(s.selected)
        if (mode === 'range' && s.anchor) {
          const ids = s.pages.map((p) => p.id)
          const a = ids.indexOf(s.anchor)
          const b = ids.indexOf(id)
          if (a >= 0 && b >= 0) {
            for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(ids[i])
            return { selected }
          }
        }
        if (selected.has(id)) selected.delete(id)
        else selected.add(id)
        return { selected, anchor: id }
      }),

    selectAll: () => set((s) => ({ selected: new Set(s.pages.map((p) => p.id)) })),
    selectOnly: (ids) => set({ selected: new Set(ids), anchor: ids[ids.length - 1] ?? null }),
    invertSelection: () => set((s) => ({ selected: new Set(s.pages.filter((p) => !s.selected.has(p.id)).map((p) => p.id)), anchor: null })),
    deselect: () => set({ selected: new Set(), anchor: null }),

    undo: () =>
      set((s) => {
        if (!s.past.length) return {}
        const prev = s.past[s.past.length - 1]
        return { pages: prev, past: s.past.slice(0, -1), future: [s.pages, ...s.future], selected: keepExisting(s.selected, prev) }
      }),

    redo: () =>
      set((s) => {
        if (!s.future.length) return {}
        const [next, ...rest] = s.future
        return { pages: next, past: [...s.past, s.pages], future: rest, selected: keepExisting(s.selected, next) }
      }),

    // A cancel is remembered from the press until the job's bar closes: the job's own "failed" message is then not shown.
    setBusy: (busy) =>
      set((s) => {
        if (!s.busy || !busy) clearCancel()
        return { busy }
      }),
    notify: (text, opts) => {
      if (opts?.tone === 'error' && cancelRequested()) return // the person stopped it; they do not need to be told it failed
      set({ toast: { id: ++toastSeq, text, tone: opts?.tone ?? 'ok', action: opts?.action } })
    },
    dismissToast: (id) => set((s) => (s.toast?.id === id ? { toast: null } : s)),
  }
})
