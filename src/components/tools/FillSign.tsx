import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowShape, CalendarDays, Check, ChevronLeft, ChevronRight, CircleShape, EditText, EyeOff, FileImage, Highlighter, LineShape, LoaderCircle, Note, PenLine, Redo2, Search, Signature, Square, Type, Undo2, X } from '../icons'
import { NOTE_SIZE, areaBetween, clamp01, penStroke, type Mark, type MarkImage } from '../../lib/marks'
import type { FormField } from '../../lib/pdf'
import { usePageView } from './usePageView'
import { Zoom, useStage } from './useStage'
import { placeKey, usePlaces, type Place } from './usePlaces'
import { newId, useStore } from '../../lib/store'
import { Button } from '../ui'
import { SignatureMaker } from './SignatureMaker'
import { FindRedact, HidePersonal } from './FindRedact'
import { PICTURES, setNameCleaner } from '../../lib/actions'
import { describeFileProblem, normalizeImage } from '../../lib/ingest'
import { nameWithoutNumbers } from '../../lib/personal'
import { RepeatMark } from './RepeatMark'
import { MarkLook, type InkMark, type Style } from './MarkLook'
import { MarkView, Sketch, isArea, markName, type AreaKind } from './MarkView'
import { SIGNATURE_NOTE } from '../../lib/signature'
import { takeRedactIntent, type Finding } from '../../lib/routes'
import { REDACT_NOTE } from '../../lib/redactNote'
import { plain } from '../../lib/bytes'
import { own } from '../../lib/fileTrouble'
import { INITIALS, NAMELESS, personColor, standsIn, whose } from '../../lib/people'

/** A mark before it has an id and a place. (Omit over each kind separately, so each keeps its own fields.) */
type NewMark = Mark extends infer M ? (M extends Mark ? Omit<M, 'id' | 'x' | 'y'> & { x?: number; y?: number } : never) : never
/** One in hand; a line may have to be a straight one. */
type Armed = NewMark & { straight?: boolean }
/** How the last of each kind looked, for the next one. Forgotten when the page is closed. */
const styles: Record<string, Style> = {}
/** Lines and drawings share a look, and so do boxes and circles. */
const styleKey = (m: { kind: Mark['kind'] }) => (m.kind === 'cross' ? 'tick' : m.kind)

setNameCleaner(nameWithoutNumbers)

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
/** Places to fill in, made with Make a form, are real fields only once exported; here they are left alone. */
const notField = (m: Mark): m is InkMark => m.kind !== 'field'
const PEN = { kind: 'pen' as const, w: 0, h: 0, points: [] as [number, number][] }
const TOOL = 'border border-line max-lg:!px-2.5'
/** Marks that are typed into as soon as they are on the page. */
const WRITTEN: ReadonlySet<Mark['kind']> = new Set(['text', 'note'])

export default function FillSign() {
  const pages = useStore((s) => s.pages)
  const startId = useStore((s) => s.previewPage)
  const close = useStore((s) => s.closeTool)
  const setMarks = useStore((s) => s.setMarks)
  const lockAnswers = useStore((s) => s.lockAnswers)
  const setLockAnswers = useStore((s) => s.setLockAnswers)
  const markImages = useStore((s) => s.markImages)
  const sources = useStore((s) => s.sources)
  const [pageId, setPageId] = useState(startId ?? pages[0]?.id)
  const at = Math.max(0, pages.findIndex((p) => p.id === pageId))
  const page = pages[at]
  const { view, fields } = usePageView(page)
  const fieldValues = useStore((s) => s.fieldValues)
  /** Who is signing, when the document asks several people by name; null is anyone. */
  const [me, setMe] = useState<string | null>(null)
  const { places, people } = usePlaces(pages)
  /** The place gone to last, and the one to go to once its page is there. */
  const [spotAt, setSpotAt] = useState<string | null>(null)
  const goingTo = useRef<Place | null>(null)
  const last = useRef(-1)
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  /** The form's own place for a signature, when one was clicked: the signature goes there. */
  const spot = useRef<FormField | null>(null)
  const [finding, setFinding] = useState<Finding | null>(takeRedactIntent)
  const [repeating, setRepeating] = useState(false)
  /** What the last bigger change did, said once in the bar at the bottom. */
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** A tool waiting for a click on the page to say where its mark goes. */
  const [armed, setArmed] = useState<Armed | null>(null)
  /** Changes made before the editor was opened stay as they are; only those made in it are taken back here. */
  const before = useRef(useStore.getState().past.length)
  const canUndo = useStore((s) => s.past.length > before.current)
  const canRedo = useStore((s) => s.future.length > 0)
  const picking = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  // The page's size on screen, in pixels.
  const { box, zoom, zoomTo, inView } = useStage(frame, stage, view?.size, page?.id, {
    onPinch: () => {
      setSketch(null)
      setDraft(null)
      drag.current = null
    },
  })

  useEffect(() => {
    if (!page) close()
  }, [page])

  const marks = page?.marks ?? []
  const pt = view ? box[1] / view.size[1] : 1 // screen pixels per point
  const save = (next: Mark[]) => {
    setNotice(null)
    if (page) setMarks(page.id, next)
  }
  const update = (id: string, change: Partial<Mark>) => save(marks.map((m) => (m.id === id ? ({ ...m, ...change } as Mark) : m)))
  const remove = (id: string) => {
    save(marks.filter((m) => m.id !== id))
    setSelected(null)
  }

  /** A place for something this large, so far along and down the part of the page that is in view. */
  const inSight = (x: number, y: number, w = 0, h = 0) => {
    const v = zoom > 1 ? inView() : { x: 0, y: 0, w: 1, h: 1 }
    const along = (from: number, long: number, share: number, size: number) => Math.max(0, Math.min(1 - size, from + Math.max(0, Math.min(long - size, long * share))))
    return { x: along(v.x, v.w, x, w), y: along(v.y, v.h, y, h) }
  }
  /** Adds a mark and selects it. New marks step down the page so they don't land on top of each other. */
  const add = (mark: NewMark) => {
    const id = newId()
    const step = (marks.length % 8) * 0.04
    const next = { ...inSight(0.1, 0.1 + step), ...mark, id } as Mark
    save([...marks, next])
    setSelected(id)
    if ((next.kind === 'text' || next.kind === 'note') && !next.text) setEditing(id)
  }
  /**
   * A toolbar button: clicked with a pointer, it waits for a click on the page; pressed with the keyboard
   * (which browsers report as a click with no pointer detail), it places the mark at once, to move with arrows.
   */
  const offer = (plainMark: Armed) => (e: { detail: number }) => {
    const mark = { ...plainMark, ...styles[styleKey(plainMark)] } as Armed
    if (e.detail === 0) return add(mark.kind === 'pen' ? ({ ...mark, straight: undefined, ...inSight(0.3, 0.45, 0.25, 0.06), w: 0.25, h: 0.06, points: [[0, 1], [1, 0]] } as NewMark) : mark)
    setSelected(null)
    setArmed(inHand(plainMark) ? null : mark)
  }
  /** Whether this is the one in hand. */
  const inHand = (m: Armed) => !!armed && armed.kind === m.kind && (['text', 'round', 'arrow', 'straight'] as const).every((k) => ((armed as Record<string, unknown>)[k] ?? '') === ((m as Record<string, unknown>)[k] ?? ''))
  /** Places the waiting mark where the page was clicked: text by its top left, a tick or cross by its middle. */
  const place = (e: ReactPointerEvent) => {
    if (!armed || !stage.current) return
    e.stopPropagation()
    const r = stage.current.getBoundingClientRect()
    if (armed.kind === 'pen' || isArea(armed.kind)) {
      // Drawn by dragging: it is added when the pointer lets go (endSketch).
      stage.current.setPointerCapture(e.pointerId)
      return setSketch([[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]])
    }
    if (WRITTEN.has(armed.kind)) return // put there by the click: see write
    const mark = armed as Armed & { kind: 'tick'; size: number }
    const half = (mark.size * pt) / 2
    add({ ...armed, x: clamp01((e.clientX - r.left - half) / r.width), y: clamp01((e.clientY - r.top - half) / r.height) } as NewMark)
    setArmed(null)
  }
  /**
   * A text or a note goes where the click ends, not where it begins: its box takes the keyboard, and the click is the last
   * thing a press of a button or a tap brings about. Before it, browsers give the keyboard to whatever was pressed.
   */
  const write = (e: ReactMouseEvent) => {
    if (!armed || !WRITTEN.has(armed.kind) || !stage.current) return
    const r = stage.current.getBoundingClientRect()
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
    if (armed.kind === 'text') add({ ...armed, x: clamp01(x), y: clamp01(y - (armed.size * pt * 0.6) / r.height) } as NewMark)
    else add({ ...armed, x: clamp01(Math.min(x, 1 - (NOTE_SIZE * pt) / r.width)), y: clamp01(Math.min(y, 1 - (NOTE_SIZE * pt) / r.height)) } as NewMark)
    setArmed(null)
  }

  /** What is being drawn right now: the points the pointer has passed through, as fractions of the page. */
  const [sketch, setSketch] = useState<[number, number][] | null>(null)
  const moveSketch = (e: ReactPointerEvent) => {
    if (!sketch || !stage.current) return
    const r = stage.current.getBoundingClientRect()
    const p: [number, number] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
    if (armed?.straight && e.shiftKey) {
      // Held to level, upright or halfway, as in drawing programs.
      const [dx, dy] = [(p[0] - sketch[0][0]) * r.width, (p[1] - sketch[0][1]) * r.height]
      const way = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
      const long = Math.hypot(dx, dy)
      p[0] = sketch[0][0] + (Math.cos(way) * long) / r.width
      p[1] = sketch[0][1] + (Math.sin(way) * long) / r.height
    }
    if (armed?.kind !== 'pen' || armed.straight) return setSketch([sketch[0], p])
    // Points closer than a pixel or two add nothing to see, and long lines would grow without end.
    const last = sketch[sketch.length - 1]
    if (Math.hypot((p[0] - last[0]) * r.width, (p[1] - last[1]) * r.height) >= 1.5) setSketch([...sketch, p])
  }
  const endSketch = () => {
    if (!sketch || !armed) return
    setSketch(null)
    if (armed.kind === 'pen') {
      const { straight, x: _x, y: _y, ...pen } = armed
      if (!straight) return save([...marks, { ...pen, id: newId(), ...penStroke(sketch) }]) // it stays in hand for the next line; Escape or the button puts it down
      const [from, to] = [sketch[0], sketch[sketch.length - 1]]
      // A click with no drag gives one of the usual length, ending where the click was.
      const short = Math.hypot((to[0] - from[0]) * box[0], (to[1] - from[1]) * box[1]) < 5
      add({ ...pen, ...penStroke(short ? [[Math.max(0, to[0] - 0.2), Math.min(1, to[1] + 0.05)], to] : [from, to]) })
      return setArmed(null)
    }
    if (!isArea(armed.kind)) return
    const a = armed as Armed & { kind: AreaKind; w: number; h: number }
    const drawn = areaBetween(sketch[0], sketch[sketch.length - 1])
    // A click with no drag puts one of the usual size there, with its middle where the click was.
    const clicked = drawn.w * box[0] < 5 && drawn.h * box[1] < 5
    const [cx, cy] = sketch[0]
    const where = clicked ? { w: a.w, h: a.h, x: Math.min(1 - a.w, Math.max(0, cx - a.w / 2)), y: Math.min(1 - a.h, Math.max(0, cy - a.h / 2)) } : { ...drawn, w: Math.max(0.005, drawn.w), h: Math.max(0.005, drawn.h) }
    add({ ...a, ...where } as NewMark)
    setArmed(null)
  }

  const addSignature = (img: MarkImage) => {
    if (!view) return
    const shape = (img.height / img.width) * (view.size[0] / view.size[1]) // its height for a width of 1, as shares of the page
    const f = spot.current
    spot.current = null
    if (f) {
      // As big as fits, standing on the line at the bottom of the place for it.
      const w = Math.min(f.w, (f.h * 0.94) / shape)
      return add({ kind: 'image', imageId: img.id, w, h: w * shape, x: f.x, y: f.y + f.h - w * shape })
    }
    // Initials about as high as two lines of text, a stamp as large as one on paper.
    const w = img.what === 'initials' ? Math.min(0.14, 26 / view.size[1] / shape) : img.what === 'stamp' ? Math.min(0.32, (img.width > img.height * 1.4 ? 140 : 100) / view.size[0]) : 0.3
    add({ kind: 'image', imageId: img.id, w, h: w * shape, x: 0.55, y: Math.min(1 - w * shape, 0.75) })
  }

  const signedOn = (pageId: string, f: FormField) => !!pages.find((p) => p.id === pageId)?.marks?.some((m) => m.kind === 'image' && markImages[m.imageId]?.what !== 'stamp' && standsIn(m, f))
  const filledIn = ({ pageId, sourceId, field: f }: Place) => (f.kind === 'sign' ? signedOn(pageId, f) : ((v) => v !== '' && v !== false)(own(fieldValues[sourceId], f.name) ?? f.value))
  // What has to be done: signatures, what the form calls required, and all else that people are asked for by name.
  const due = places.filter((p) => (p.field.kind === 'sign' || p.field.required || (p.who && p.field.kind !== 'checkbox')) && (!me || p.who === me))
  const left = due.filter((p) => !filledIn(p))
  const nextPlace = () => {
    const next = left.find((p) => places.indexOf(p) > last.current) ?? left[0]
    if (!next) return
    last.current = places.indexOf(next)
    setSelected(null)
    setEditing(null)
    setArmed(null)
    goingTo.current = next
    if (next.pageId !== page.id) setPageId(next.pageId)
    else goThere()
  }
  const goThere = () => {
    const key = goingTo.current && placeKey(goingTo.current.field)
    const there = key && stage.current?.querySelector<HTMLElement>(`[data-place="${CSS.escape(key)}"]`)
    if (!there) return
    goingTo.current = null
    setSpotAt(key)
    there.focus()
    there.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  // The page a place is on has been drawn, with its fields.
  useEffect(() => void (goingTo.current?.pageId === page?.id && goThere()), [fields, page?.id])

  /** Signs in a place of the form's own: with what was made before for it, or else with something new. */
  const signHere = (f: FormField) => {
    spot.current = f
    const small = INITIALS.test(whose(f.label, people).what)
    const ready = Object.values(markImages).filter((i) => !i.picture && (small ? i.what === 'initials' : !i.what)).at(-1)
    if (ready) addSignature(ready)
    else setMaking(true)
  }

  const addPicture = async (file: File | undefined) => {
    if (!file || !view) return
    setProblem(null)
    try {
      const { bytes, mime, width, height } = await normalizeImage(file)
      const img: MarkImage = { id: newId(), bytes, mime, width, height, picture: true }
      useStore.getState().addMarkImage(img)
      const shape = (height / width) * (view.size[0] / view.size[1])
      const w = Math.min(0.5, 0.5 / shape, (width * 0.75) / view.size[0])
      add({ kind: 'image', imageId: img.id, w, h: w * shape, ...inSight((1 - w) / 2, (1 - w * shape) / 2, w, w * shape) })
    } catch (e) {
      setProblem(describeFileProblem(file, e))
    }
  }

  const go = (step: number) => {
    const next = pages[at + step]
    if (!next) return
    setSelected(null)
    setEditing(null)
    setNotice(null)
    setPageId(next.id)
  }

  // Moving and resizing with a pointer: the change is saved once, when the pointer lets go.
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; x: number; y: number; start: Mark } | null>(null)
  const [draft, setDraft] = useState<Mark | null>(null)
  const startDrag = (e: ReactPointerEvent, m: Mark, mode: 'move' | 'resize') => {
    if (editing === m.id) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { id: m.id, mode, x: e.clientX, y: e.clientY, start: m }
    setSelected(m.id)
  }
  const moveDrag = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d || !view) return
    const dx = (e.clientX - d.x) / box[0]
    const dy = (e.clientY - d.y) / box[1]
    const m = d.start
    if (d.mode === 'move') {
      const [w, h] = isArea(m.kind) || m.kind === 'pen' ? [(m as { w: number }).w, (m as { h: number }).h] : [0, 0]
      setDraft({ ...m, x: Math.min(1 - w, Math.max(0, m.x + dx)), y: Math.min(1 - h, Math.max(0, m.y + dy)) } as Mark)
    } else if (m.kind === 'redact' || m.kind === 'highlight' || m.kind === 'outline' || m.kind === 'pen') setDraft({ ...m, w: Math.max(0.01, Math.min(1 - m.x, m.w + dx)), h: Math.max(0.01, Math.min(1 - m.y, m.h + dy)) })
    else if (m.kind === 'image') {
      const w = Math.max(0.04, Math.min(1 - m.x, m.w + dx))
      setDraft({ ...m, w, h: m.h * (w / m.w) })
    } else if (m.kind === 'tick' || m.kind === 'cross') setDraft({ ...m, size: Math.max(8, Math.min(120, m.size + (dx * box[0]) / pt)) })
  }
  const endDrag = () => {
    if (drag.current && draft) update(draft.id, draft)
    drag.current = null
    setDraft(null)
  }

  const nudge = (e: KeyboardEvent, m: InkMark) => {
    if (editing === m.id) return
    const step = e.shiftKey ? 0.05 : 0.01
    const keys: Record<string, () => void> = {
      ArrowLeft: () => update(m.id, { x: clamp01(m.x - step) }),
      ArrowRight: () => update(m.id, { x: clamp01(m.x + step) }),
      ArrowUp: () => update(m.id, { y: clamp01(m.y - step) }),
      ArrowDown: () => update(m.id, { y: clamp01(m.y + step) }),
      Delete: () => remove(m.id),
      Backspace: () => remove(m.id),
      '+': () => resize(m, 1),
      '=': () => resize(m, 1),
      '-': () => resize(m, -1),
      Enter: () => (m.kind === 'text' || m.kind === 'note') && setEditing(m.id),
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    e.stopPropagation()
    run()
  }
  const resize = (m: InkMark, dir: 1 | -1) => {
    if (m.kind === 'note') return
    if (m.kind === 'image') {
      const w = Math.max(0.04, Math.min(1, m.w * (dir > 0 ? 1.1 : 1 / 1.1)))
      update(m.id, { w, h: m.h * (w / m.w) })
    } else if (m.kind === 'redact' || m.kind === 'highlight' || m.kind === 'outline' || m.kind === 'pen') {
      const k = dir > 0 ? 1.1 : 1 / 1.1
      update(m.id, { w: Math.max(0.01, Math.min(1 - m.x, m.w * k)), h: Math.max(0.01, Math.min(1 - m.y, m.h * k)) })
    } else update(m.id, { size: Math.max(6, Math.min(120, Math.round(m.size * (dir > 0 ? 1.15 : 1 / 1.15)))) })
  }

  const shown = useMemo(() => marks.filter(notField).map((m) => (draft && draft.id === m.id ? (draft as InkMark) : m)), [marks, draft])
  const current = shown.find((m) => m.id === selected)
  const twice = (m: InkMark) => {
    const { id: _, ...copy } = m
    add({ ...copy, x: Math.min(0.97, m.x + 0.02), y: Math.min(0.97, m.y + 0.02) } as NewMark)
  }
  /** Changes how the one selected looks, or else the one in hand; the next of its kind will look the same. */
  const restyle = (s: Style) => {
    const m = current ?? armed
    if (!m) return
    styles[styleKey(m)] = { ...styles[styleKey(m)], ...s }
    if (current) update(current.id, s as Partial<Mark>)
    else setArmed({ ...armed!, ...s } as Armed)
  }
  const takeBack = () => {
    if (!canUndo) return
    setSelected(null)
    setEditing(null)
    useStore.getState().undo()
  }
  const putBack = () => canRedo && useStore.getState().redo()

  // The editor's own keys: Escape lets go of a mark, then closes; arrows outside a mark change page. A layout effect, so
  // the handler is in place the moment the editor is drawn, and always knows the current mark rather than the last one.
  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (making || finding || repeating) return
      const mod = e.metaKey || e.ctrlKey
      const typing = (e.target as Element | null)?.closest?.('input, textarea, select')
      if (mod && !typing && /^[zyd]$/i.test(e.key)) {
        e.preventDefault()
        if (/d/i.test(e.key)) return void (current && twice(current))
        return void (/y/i.test(e.key) || e.shiftKey ? putBack() : takeBack())
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        if (armed) {
          setArmed(null)
          setSketch(null)
        }
        else if (editing) setEditing(null)
        else if (selected) setSelected(null)
        else close()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  if (!page) return null
  const asked = spot.current && whose(spot.current.label, people)

  /** After a finder has placed its boxes: goes to the first page that got one, so they can be looked over. */
  const showFound = (firstPageId: string) => {
    setFinding(null)
    setPageId(firstPageId)
    setSelected(null)
  }

  const tool = (name: string, Icon: typeof Type, mark: Armed, only?: 'icon') => (
    <Button key={name} className={TOOL} aria-label={name} title={name} aria-pressed={inHand(mark)} onClick={offer(mark)}>
      <Icon />
      {!only && <span className="max-lg:hidden">{name}</span>}
    </Button>
  )

  return (
    <div role="dialog" aria-modal="true" aria-label="Fill and sign" className="fixed inset-0 z-50 flex flex-col bg-desk-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <div className="mr-auto min-w-0">
          <div className="font-semibold">Fill and sign</div>
          <div className="text-xs text-muted tabular-nums">
            Page {at + 1} of {pages.length}
          </div>
        </div>
        <Button aria-label="Undo" title="Undo" onClick={takeBack} disabled={!canUndo} className="!px-2.5">
          <Undo2 />
        </Button>
        <Button aria-label="Redo" title="Redo" onClick={putBack} disabled={!canRedo} className="!px-2.5">
          <Redo2 />
        </Button>
        <Zoom zoom={zoom} zoomTo={zoomTo} />
        <Button aria-label="Previous page" onClick={() => go(-1)} disabled={at === 0} className="!px-2.5">
          <ChevronLeft />
        </Button>
        <Button aria-label="Next page" onClick={() => go(1)} disabled={at === pages.length - 1} className="!px-2.5">
          <ChevronRight />
        </Button>
        <Button variant="primary" onClick={close}>
          <Check />
          Done
        </Button>
      </div>

      <div role="toolbar" aria-label="Add to the page" className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line bg-desk px-3 py-2 sm:gap-1.5 sm:px-6">
        {tool('Text', Type, { kind: 'text', text: '', size: 12 })}
        {sources[page.sourceId]?.kind === 'pdf' && (
          <Button className={TOOL} aria-label="Edit the page’s own text" title="Edit the page’s own text" onClick={() => useStore.setState({ tool: 'edit', previewPage: page.id })}>
            <EditText />
            <span className="max-lg:hidden">Edit text</span>
          </Button>
        )}
        <Button className={TOOL} title="Signature, initials or stamp" onClick={() => setMaking(true)}>
          <Signature />
          Signature
        </Button>
        {Object.values(markImages).filter((i) => !i.picture).slice(-2).map((img, i) => (
          <Button key={img.id} className={TOOL} onClick={() => addSignature(img)} aria-label={`Add signature ${i + 1} again`}>
            <img src={URL.createObjectURL(new Blob([plain(img.bytes)], { type: img.mime }))} alt="" className="h-6 max-w-16 object-contain" onLoad={(e) => URL.revokeObjectURL(e.currentTarget.src)} />
          </Button>
        ))}
        <input ref={picking} type="file" accept={PICTURES} aria-label="Picture to put on the page" className="sr-only" tabIndex={-1} onChange={(e) => {
          void addPicture(e.currentTarget.files?.[0])
          e.currentTarget.value = ''
        }} />
        <Button className={TOOL} aria-label="Picture" title="Picture" onClick={() => picking.current?.click()}>
          <FileImage />
          <span className="max-lg:hidden">Picture</span>
        </Button>
        {tool('Note', Note, { kind: 'note', text: '' })}
        {tool('Highlight', Highlighter, { kind: 'highlight', w: 0.3, h: 0.022 })}
        {tool('Draw', PenLine, PEN)}
        {tool('Line', LineShape, { ...PEN, straight: true }, 'icon')}
        {tool('Arrow', ArrowShape, { ...PEN, straight: true, arrow: true }, 'icon')}
        {tool('Outline', Square, { kind: 'outline', w: 0.3, h: 0.06 }, 'icon')}
        {tool('Circle', CircleShape, { kind: 'outline', round: true, w: 0.2, h: 0.1 }, 'icon')}
        {tool('Tick', Check, { kind: 'tick', size: 16 }, 'icon')}
        {tool('Cross', X, { kind: 'cross', size: 16 }, 'icon')}
        {tool('Date', CalendarDays, { kind: 'text', text: today(), size: 12 })}
        {tool('Redact', EyeOff, { kind: 'redact', w: 0.3, h: 0.04 })}
        <Button className={TOOL} aria-label="Find and redact" title="Find and redact" onClick={() => setFinding('words')}>
          <Search />
          <span className="max-lg:hidden">Find and redact</span>
        </Button>
      </div>
      {current ?? (armed && armed.kind !== 'field' ? armed : null) ? (
        <MarkLook
          mark={(current ?? armed) as InkMark}
          name={markName((current ?? armed) as Mark, current?.kind === 'image' ? markImages[current.imageId] : undefined)}
          onStyle={restyle}
          actions={
            current && {
              smaller: () => resize(current, -1),
              larger: () => resize(current, 1),
              front: () => save([...marks.filter((m) => m.id !== current.id), current]),
              back: () => save([current, ...marks.filter((m) => m.id !== current.id)]),
              twice: () => twice(current),
              others: pages.length > 1 && view ? () => setRepeating(true) : undefined,
              remove: () => remove(current.id),
              edit: current.kind === 'note' || current.kind === 'text' ? () => setEditing(current.id) : undefined,
            }
          }
        />
      ) : (
        // Always there, so that the page doesn't move when something is picked.
        <div className="flex min-h-[3.0625rem] shrink-0 items-center justify-between gap-3 border-b border-line bg-desk px-3 py-1.5 text-xs text-muted sm:px-6">
          {due.length || me ? (
            <div role="group" aria-label="What is asked of you" className="flex min-w-0 items-center gap-2">
              {people.length > 1 && (
                <select
                  aria-label="Who is signing"
                  className="h-9 min-w-0 max-w-40 rounded-lg border border-line bg-desk px-2 text-base text-fg outline-none focus:ring-2 focus:ring-ink sm:text-sm"
                  value={me ?? ''}
                  onChange={(e) => {
                    setMe(e.currentTarget.value || null)
                    last.current = -1
                  }}
                >
                  <option value="">Who are you?</option>
                  {people.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              )}
              <p role="status" className="min-w-0 truncate text-sm font-medium text-fg">
                {left.length ? (
                  <>
                    {left.length} <span className="max-sm:sr-only">{left.length === 1 ? 'place' : 'places'}</span> left
                  </>
                ) : (
                  'All done. Choose Done, then export the file.'
                )}
              </p>
              {left.length > 0 && (
                <Button className="!h-9 shrink-0 border border-line !px-3 !text-xs" onClick={nextPlace}>
                  Next place
                  <ChevronRight />
                </Button>
              )}
            </div>
          ) : (
            <p>Pick a tool, then click on the page. Click anything you’ve added to change how it looks.</p>
          )}
          {marks.filter(notField).length > 1 && (
            <Button className="!h-9 border border-line !px-3 !text-xs" onClick={() => save(marks.filter((m) => m.kind === 'field'))}>
              Remove all from this page
            </Button>
          )}
        </div>
      )}

      <div ref={frame} className="relative min-h-0 flex-1 overflow-auto" onPointerDown={() => editing === null && setSelected(null)}>
        <div className="grid min-h-full w-max min-w-full place-items-center p-3">
          {!view ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="spin size-5" aria-hidden="true" />
              Drawing the page…
            </div>
          ) : (
            <div ref={stage} className={`relative bg-white shadow-[0_12px_40px_-12px_rgb(16_24_40/0.45)] ${armed ? 'cursor-crosshair touch-none' : ''}`} style={{ width: box[0], height: box[1] }} onPointerDown={place} onClick={write} onPointerMove={sketch ? moveSketch : moveDrag} onPointerUp={sketch ? endSketch : endDrag} onPointerCancel={sketch ? () => setSketch(null) : endDrag}>
              {view.photo ? (
                <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute" style={{ left: `${view.photo.x * 100}%`, top: `${view.photo.y * 100}%`, width: `${view.photo.w * 100}%`, height: `${view.photo.h * 100}%` }} />
              ) : (
                view.url && <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute inset-0 size-full" />
              )}
              {armed && <div className="absolute inset-0 z-20" aria-hidden="true" />}
              {fields
                .filter((f) => f.kind === 'sign' && !signedOn(page.id, f))
                .map((f) => {
                  const { who, what } = whose(f.label, people)
                  const small = INITIALS.test(what)
                  const others = !!me && !!who && who !== me
                  const color = who && people.length > 1 ? personColor(people.indexOf(who)) : undefined
                  return (
                    <button
                      key={placeKey(f)}
                      data-place={placeKey(f)}
                      type="button"
                      disabled={others}
                      className={`absolute grid place-items-center overflow-hidden rounded-[2px] border border-transparent bg-[rgb(219_234_254/0.75)] px-1 text-xs font-medium text-[#1e3a5f] outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60 ${spotAt === placeKey(f) ? 'z-10 ring-2 ring-ink ring-offset-1' : ''}`}
                      style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%`, ...(color ? { background: `color-mix(in srgb, ${color} 18%, #ffffffd0)`, borderColor: color } : {}) }}
                      aria-label={`${small ? 'Initials here' : 'Sign here'}: ${f.label}`}
                      onClick={() => signHere(f)}
                    >
                      <span className="max-w-full truncate" style={{ fontSize: Math.min(12, f.h * box[1] * 0.6) }}>{who && who !== me && people.length > 1 ? (small ? `${who}, initials` : `${who} signs here`) : small ? 'Initials' : 'Sign here'}</span>
                    </button>
                  )
                })}
              {fields.filter((f) => f.kind !== 'sign').map((f) => (
                <FieldInput key={`${f.name}:${f.option ?? ''}:${f.x}`} field={f} sourceId={page.sourceId} heightPx={f.h * box[1]} onProblem={setProblem} asked={whose(f.label, people)} me={me} />
              ))}
              {shown.map((m) => (
                <MarkView
                  key={m.id}
                  mark={m}
                  pt={pt}
                  box={box}
                  selected={m.id === selected}
                  editing={m.id === editing}
                  image={m.kind === 'image' ? markImages[m.imageId] : undefined}
                  onPointerDown={(e, mode) => startDrag(e, m, mode)}
                  onKeyDown={(e) => nudge(e, m)}
                  onFocus={() => setSelected(m.id)}
                  onEdit={() => setEditing(m.id)}
                  onDone={(text) => {
                    setEditing(null)
                    if (!text.trim()) remove(m.id)
                    else update(m.id, { text })
                  }}
                />
              ))}
              {sketch && armed && <Sketch mark={armed} path={sketch} box={box} pt={pt} />}
            </div>
          )}
        </div>
      </div>

      <div className="flex min-h-10 shrink-0 items-center border-t border-line bg-desk px-3 py-2 text-xs text-muted sm:px-6">
        {armed ? (
          <p role="status" className="font-medium text-fg">
            {armed.straight ? 'Drag from one end to the other. Hold Shift to keep it level or upright. Press Escape to cancel.' : armed.kind === 'pen' ? 'Draw on the page. Press Escape, or Draw again, when you’re done.' : isArea(armed.kind) ? 'Drag across the area, or click where it should go. Press Escape to cancel.' : 'Click on the page where it should go. Press Escape to cancel.'}
          </p>
        ) : notice ? (
          <p role="status" className="font-medium text-fg">
            {notice}
          </p>
        ) : problem ? (
          <p role="alert" className="flex items-start gap-2 font-medium text-fg">
            <span className="mt-1 size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />
            {problem}
          </p>
        ) : (
          <p>
            Drag to move, or use the arrow keys. Changes are added to the pages here, and appear in everything you export.{' '}
            {marks.some((m) => m.kind === 'image' && !markImages[m.imageId]?.picture) && <span className="block">{SIGNATURE_NOTE}</span>}
            {marks.some((m) => m.kind === 'redact') && <span className="block font-medium text-fg">{REDACT_NOTE}</span>}
            {fields.some((f) => f.kind !== 'sign') && (
              <label className="ml-1 inline-flex items-center gap-1.5 font-medium text-fg">
                <input type="checkbox" checked={lockAnswers} onChange={(e) => setLockAnswers(e.currentTarget.checked)} className="size-4 accent-[var(--ink)]" />
                Lock the answers when exporting, so they can’t be changed
              </label>
            )}
          </p>
        )}
      </div>

      {repeating && current && view && (
        <RepeatMark
          mark={current}
          from={page}
          fromSize={view.size}
          onClose={() => setRepeating(false)}
          onDone={(message) => {
            setRepeating(false)
            setNotice(message)
          }}
        />
      )}
      {finding === 'words' && <FindRedact onSwitch={setFinding} onClose={() => setFinding(null)} onAdded={showFound} />}
      {finding === 'numbers' && <HidePersonal onSwitch={setFinding} onClose={() => setFinding(null)} onAdded={showFound} />}
      {making && (
        <SignatureMaker
          start={asked && INITIALS.test(asked.what) ? 'initials' : 'signature'}
          who={NAMELESS.test(asked?.who ?? '') ? undefined : asked?.who}
          onClose={() => {
            spot.current = null
            setMaking(false)
          }}
          onMade={(img) => {
            useStore.getState().addMarkImage(img)
            setMaking(false)
            addSignature(img)
          }}
        />
      )}
    </div>
  )
}

function FieldInput({ field, sourceId, heightPx, onProblem, asked: { who, what }, me }: { field: FormField; sourceId: string; heightPx: number; onProblem: (p: string | null) => void; asked: { who?: string; what: string }; me: string | null }) {
  const stored = useStore((s) => own(s.fieldValues[sourceId], field.name))
  const setField = useStore((s) => s.setField)
  const value = stored ?? field.value
  // Someone else's to fill in, once it is said who is signing.
  const f = { ...field, readOnly: field.readOnly || (!!me && !!who && who !== me) }
  const place = { 'data-place': placeKey(field) }
  const style = { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }
  const base = 'absolute rounded-[2px] bg-[rgb(219_234_254/0.75)] outline-none focus:ring-2 focus:ring-ink disabled:opacity-60'
  const font = Math.max(9, Math.min(16, heightPx * 0.62))
  if (f.kind === 'checkbox')
    return <input {...place} type="checkbox" aria-label={f.label} disabled={f.readOnly} checked={value === true} onChange={(e) => setField(sourceId, f.name, e.currentTarget.checked)} className={`${base} m-0 accent-[var(--ink)]`} style={style} />
  if (f.kind === 'radio')
    return <input {...place} type="radio" name={`${sourceId}:${f.name}`} aria-label={f.label} disabled={f.readOnly} checked={value === f.option} onChange={() => setField(sourceId, f.name, f.option!)} className={`${base} m-0 accent-[var(--ink)]`} style={style} />
  if (f.kind === 'choice')
    return (
      <select {...place} aria-label={f.label} disabled={f.readOnly} value={String(value)} onChange={(e) => setField(sourceId, f.name, e.currentTarget.value)} className={base} style={{ ...style, fontSize: font }}>
        <option value="">—</option>
        {f.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )
  const Tag = f.multiline ? 'textarea' : 'input'
  return (
    <Tag
      {...place}
      // What can be known is filled in as the place is opened, and can be changed.
      onFocus={() => {
        if (who && !value) {
          if (/^Date signed\b/.test(what)) setField(sourceId, f.name, today())
          else if (/^Full name\b/.test(what) && !NAMELESS.test(who)) setField(sourceId, f.name, who)
        }
      }}
      aria-label={f.label}
      disabled={f.readOnly}
      value={String(value)}
      onChange={(e: { currentTarget: { value: string } }) => {
        const text = e.currentTarget.value
        onProblem(null)
        setField(sourceId, f.name, text)
      }}
      className={`${base} resize-none px-1`}
      style={{ ...style, fontSize: font }}
    />
  )
}
