import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, Copy, Highlighter, LoaderCircle, Minus, PenLine, Plus, CalendarDays, EyeOff, Search, Signature, Square, Trash2, Type, X } from '../icons'
import { HIGHLIGHT, PEN_RED, PEN_WIDTH, areaBetween, clamp01, cssColor, penStroke, type FieldMark, type Mark, type MarkImage } from '../../lib/marks'
import type { FormField } from '../../lib/pdf'
import { usePageView } from './usePageView'
import { newId, useStore } from '../../lib/store'
import { Button } from '../ui'
import { SignatureMaker } from './SignatureMaker'
import { FindRedact, HidePersonal } from './FindRedact'
import { setNameCleaner } from '../../lib/actions'
import { nameWithoutNumbers } from '../../lib/personal'
import { RepeatMark, markName } from './RepeatMark'
import { SIGNATURE_NOTE } from '../../lib/signature'
import { takeRedactIntent, type Finding } from '../../lib/routes'
import { REDACT_NOTE } from '../../lib/redactNote'
import { plain } from '../../lib/bytes'
import { own } from '../../lib/fileTrouble'

/** A mark before it has an id and a place. (Omit over each kind separately, so each keeps its own fields.) */
type NewMark = Mark extends infer M ? (M extends Mark ? Omit<M, 'id' | 'x' | 'y'> & { x?: number; y?: number } : never) : never

setNameCleaner(nameWithoutNumbers)

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
type InkMark = Exclude<Mark, FieldMark>
/** Places to fill in, made with Make a form, are real fields only once exported; here they are left alone. */
const notField = (m: Mark): m is InkMark => m.kind !== 'field'
const label = (m: Mark) => (m.kind === 'text' ? `Text: ${m.text || 'empty'}` : m.kind === 'image' ? 'Signature' : m.kind === 'redact' ? 'Redaction' : m.kind === 'highlight' ? 'Highlight' : m.kind === 'outline' ? 'Outline' : m.kind === 'pen' ? 'Drawing' : m.kind === 'tick' ? 'Tick' : 'Cross')

/** Marks that cover an area, and can be drawn by dragging from one corner to the other. */
type AreaKind = 'redact' | 'highlight' | 'outline'
const isArea = (kind: Mark['kind']): kind is AreaKind => kind === 'redact' || kind === 'highlight' || kind === 'outline'

export default function FillSign() {
  const pages = useStore((s) => s.pages)
  const startId = useStore((s) => s.previewPage)
  const close = useStore((s) => s.closeTool)
  const setMarks = useStore((s) => s.setMarks)
  const lockAnswers = useStore((s) => s.lockAnswers)
  const setLockAnswers = useStore((s) => s.setLockAnswers)
  const markImages = useStore((s) => s.markImages)
  const [pageId, setPageId] = useState(startId ?? pages[0]?.id)
  const at = Math.max(0, pages.findIndex((p) => p.id === pageId))
  const page = pages[at]
  const { view, fields } = usePageView(page)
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
  const [armed, setArmed] = useState<NewMark | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<[number, number]>([0, 0]) // the page's size on screen, in pixels

  // Fit the page into the space available.
  useLayoutEffect(() => {
    const fit = () => {
      if (!frame.current || !view) return
      const [fw, fh] = [frame.current.clientWidth - 24, frame.current.clientHeight - 24]
      const scale = Math.min(fw / view.size[0], fh / view.size[1])
      setBox([Math.max(1, view.size[0] * scale), Math.max(1, view.size[1] * scale)])
    }
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [view])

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

  /** Adds a mark and selects it. New marks step down the page so they don't land on top of each other. */
  const add = (mark: NewMark) => {
    const id = newId()
    const step = (marks.length % 8) * 0.04
    const next = { x: 0.1, y: 0.1 + step, ...mark, id } as Mark
    save([...marks, next])
    setSelected(id)
    if (next.kind === 'text' && !next.text) setEditing(id)
  }
  /**
   * A toolbar button: clicked with a pointer, it waits for a click on the page; pressed with the keyboard
   * (which browsers report as a click with no pointer detail), it places the mark at once, to move with arrows.
   */
  const offer = (mark: NewMark) => (e: { detail: number }) => {
    if (e.detail === 0) return add(mark)
    setSelected(null)
    setArmed(armed && armed.kind === mark.kind && (armed.kind !== 'text' || (armed as { text: string }).text === (mark as { text?: string }).text) ? null : mark)
  }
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
    let x = (e.clientX - r.left) / r.width
    let y = (e.clientY - r.top) / r.height
    if (armed.kind === 'tick' || armed.kind === 'cross') {
      x -= (armed.size * pt) / 2 / r.width
      y -= (armed.size * pt) / 2 / r.height
    } else if (armed.kind === 'text') y -= (armed.size * pt * 0.6) / r.height
    if (armed.kind === 'text') opening.current = Infinity
    add({ ...armed, x: clamp01(x), y: clamp01(y) } as NewMark)
    setArmed(null)
  }
  // The box for the text takes the keyboard at once, while the click that opened it is still going on. The rest of that
  // click must not take it away again, or the box, still empty, would close: it does where it lands beside the box, and
  // in Safari anywhere. Until this time (none while the button is down, and a moment longer for what a tap sends after
  // it) the box holds on to the keyboard; the next press ends it.
  const opening = useRef(0)
  useEffect(() => {
    const down = () => (opening.current = 0)
    const up = () => (opening.current &&= Math.min(opening.current, performance.now() + 400))
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [])
  const keepFocus = (e: ReactMouseEvent) => {
    if (performance.now() < opening.current && !(e.target as HTMLElement).closest('textarea')) e.preventDefault()
  }

  /** What is being drawn right now: the points the pointer has passed through, as fractions of the page. */
  const [sketch, setSketch] = useState<[number, number][] | null>(null)
  const moveSketch = (e: ReactPointerEvent) => {
    if (!sketch || !stage.current) return
    const r = stage.current.getBoundingClientRect()
    const p: [number, number] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
    if (armed?.kind !== 'pen') return setSketch([sketch[0], p])
    // Points closer than a pixel or two add nothing to see, and long lines would grow without end.
    const last = sketch[sketch.length - 1]
    if (Math.hypot((p[0] - last[0]) * r.width, (p[1] - last[1]) * r.height) >= 1.5) setSketch([...sketch, p])
  }
  const endSketch = () => {
    if (!sketch || !armed) return
    setSketch(null)
    if (armed.kind === 'pen') {
      // The pen stays in hand for the next line; Escape or the button puts it down.
      return save([...marks, { id: newId(), kind: 'pen', ...penStroke(sketch) }])
    }
    if (!isArea(armed.kind)) return
    const a = armed as { kind: AreaKind; w: number; h: number }
    const drawn = areaBetween(sketch[0], sketch[sketch.length - 1])
    // A click with no drag puts one of the usual size there, with its middle where the click was.
    const clicked = drawn.w * box[0] < 5 && drawn.h * box[1] < 5
    const [cx, cy] = sketch[0]
    const where = clicked ? { w: a.w, h: a.h, x: Math.min(1 - a.w, Math.max(0, cx - a.w / 2)), y: Math.min(1 - a.h, Math.max(0, cy - a.h / 2)) } : { ...drawn, w: Math.max(0.005, drawn.w), h: Math.max(0.005, drawn.h) }
    add({ kind: a.kind, ...where } as NewMark)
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
    const w = 0.3
    const h = w * shape
    add({ kind: 'image', imageId: img.id, w, h, x: 0.55, y: Math.min(0.85, 0.75) })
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
      Enter: () => m.kind === 'text' && setEditing(m.id),
    }
    const run = keys[e.key]
    if (!run) return
    e.preventDefault()
    e.stopPropagation()
    run()
  }
  const resize = (m: InkMark, dir: 1 | -1) => {
    if (m.kind === 'image') {
      const w = Math.max(0.04, Math.min(1, m.w * (dir > 0 ? 1.1 : 1 / 1.1)))
      update(m.id, { w, h: m.h * (w / m.w) })
    } else if (m.kind === 'redact' || m.kind === 'highlight' || m.kind === 'outline' || m.kind === 'pen') {
      const k = dir > 0 ? 1.1 : 1 / 1.1
      update(m.id, { w: Math.max(0.01, Math.min(1 - m.x, m.w * k)), h: Math.max(0.01, Math.min(1 - m.y, m.h * k)) })
    } else update(m.id, { size: Math.max(6, Math.min(120, Math.round(m.size * (dir > 0 ? 1.15 : 1 / 1.15)))) })
  }

  // The editor's own keys: Escape lets go of a mark, then closes; arrows outside a mark change page. A layout effect, so
  // the handler is in place the moment the editor is drawn, and always knows the current mark rather than the last one.
  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (making || finding || repeating) return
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
  }, [editing, selected, making, finding, repeating, armed])

  const shown = useMemo(() => marks.filter(notField).map((m) => (draft && draft.id === m.id ? (draft as InkMark) : m)), [marks, draft])
  const current = shown.find((m) => m.id === selected)
  if (!page) return null

  /** After a finder has placed its boxes: goes to the first page that got one, so they can be looked over. */
  const showFound = (firstPageId: string) => {
    setFinding(null)
    setPageId(firstPageId)
    setSelected(null)
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Fill and sign" className="fixed inset-0 z-50 flex flex-col bg-desk-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <div className="mr-auto min-w-0">
          <div className="font-semibold">Fill and sign</div>
          <div className="text-xs text-muted tabular-nums">
            Page {at + 1} of {pages.length}
          </div>
        </div>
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

      <div role="toolbar" aria-label="Add to the page" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <Button className="border border-line" aria-pressed={armed?.kind === 'text' && !(armed as { text: string }).text} onClick={offer({ kind: 'text', text: '', size: 12 })}>
          <Type />
          Text
        </Button>
        <Button className="border border-line" aria-pressed={armed?.kind === 'highlight'} onClick={offer({ kind: 'highlight', w: 0.3, h: 0.022 })}>
          <Highlighter />
          Highlight
        </Button>
        <Button
          className="border border-line"
          aria-pressed={armed?.kind === 'pen'}
          onClick={() => {
            setSelected(null)
            setArmed(armed?.kind === 'pen' ? null : { kind: 'pen', w: 0, h: 0, points: [] })
          }}
        >
          <PenLine />
          Draw
        </Button>
        <Button className="border border-line" aria-pressed={armed?.kind === 'outline'} onClick={offer({ kind: 'outline', w: 0.3, h: 0.06 })}>
          <Square />
          Outline
        </Button>
        <Button className="border border-line" onClick={() => setMaking(true)}>
          <Signature />
          Signature
        </Button>
        {Object.values(markImages).slice(-2).map((img, i) => (
          <Button key={img.id} className="border border-line" onClick={() => addSignature(img)} aria-label={`Add signature ${i + 1} again`}>
            <img src={URL.createObjectURL(new Blob([plain(img.png)], { type: 'image/png' }))} alt="" className="h-6 max-w-16 object-contain" onLoad={(e) => URL.revokeObjectURL(e.currentTarget.src)} />
          </Button>
        ))}
        <Button className="border border-line" aria-label="Tick" aria-pressed={armed?.kind === 'tick'} onClick={offer({ kind: 'tick', size: 16 })}>
          <Check />
        </Button>
        <Button className="border border-line" aria-label="Cross" aria-pressed={armed?.kind === 'cross'} onClick={offer({ kind: 'cross', size: 16 })}>
          <X />
        </Button>
        <Button className="border border-line" aria-pressed={armed?.kind === 'text' && !!(armed as { text: string }).text} onClick={offer({ kind: 'text', text: today(), size: 12 })}>
          <CalendarDays />
          Date
        </Button>
        <Button className="border border-line" aria-pressed={armed?.kind === 'redact'} onClick={offer({ kind: 'redact', w: 0.3, h: 0.04 })}>
          <EyeOff />
          Redact
        </Button>
        <Button className="border border-line" onClick={() => setFinding('words')}>
          <Search />
          Find and redact
        </Button>
        {current && (
          <span className="ml-auto flex items-center gap-1" aria-label="Selected item">
            <Button aria-label="Smaller" className="!px-2.5" onClick={() => resize(current, -1)}>
              <Minus />
            </Button>
            <Button aria-label="Larger" className="!px-2.5" onClick={() => resize(current, 1)}>
              <Plus />
            </Button>
            <Button aria-label={`Put this ${markName(current)} on other pages`} title="Put on other pages" className="!px-2.5" onClick={() => setRepeating(true)} disabled={pages.length < 2 || !view}>
              <Copy />
            </Button>
            <Button aria-label="Remove" className="!px-2.5" onClick={() => remove(current.id)}>
              <Trash2 />
            </Button>
          </span>
        )}
      </div>

      <div ref={frame} className="relative min-h-0 flex-1 overflow-auto" onPointerDown={() => editing === null && setSelected(null)}>
        <div className="grid min-h-full place-items-center p-3">
          {!view ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="spin size-5" aria-hidden="true" />
              Drawing the page…
            </div>
          ) : (
            <div ref={stage} className={`relative bg-white shadow-[0_12px_40px_-12px_rgb(16_24_40/0.45)] ${armed ? 'cursor-crosshair touch-none' : ''}`} style={{ width: box[0], height: box[1] }} onPointerDown={place} onMouseDown={keepFocus} onPointerMove={sketch ? moveSketch : moveDrag} onPointerUp={sketch ? endSketch : endDrag} onPointerCancel={sketch ? () => setSketch(null) : endDrag}>
              {view.photo ? (
                <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute" style={{ left: `${view.photo.x * 100}%`, top: `${view.photo.y * 100}%`, width: `${view.photo.w * 100}%`, height: `${view.photo.h * 100}%` }} />
              ) : (
                view.url && <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute inset-0 size-full" />
              )}
              {armed && <div className="absolute inset-0 z-20" aria-hidden="true" />}
              {fields
                .filter((f) => f.kind === 'sign')
                .map((f) => {
                  const done = marks.some((m) => m.kind === 'image' && m.x < f.x + f.w && m.x + m.w > f.x && m.y < f.y + f.h && m.y + m.h > f.y)
                  return (
                    !done && (
                      <button
                        key={`${f.name}:${f.x}`}
                        type="button"
                        className="absolute grid place-items-center overflow-hidden rounded-[2px] bg-[rgb(219_234_254/0.75)] text-xs font-medium text-[#1e3a5f] outline-none focus-visible:ring-2 focus-visible:ring-ink"
                        style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }}
                        aria-label={`Sign here: ${f.label}`}
                        onClick={() => {
                          spot.current = f
                          const ready = Object.values(markImages).at(-1)
                          if (ready) addSignature(ready)
                          else setMaking(true)
                        }}
                      >
                        Sign here
                      </button>
                    )
                  )
                })}
              {fields.filter((f) => f.kind !== 'sign').map((f) => (
                <FieldInput key={`${f.name}:${f.option ?? ''}:${f.x}`} field={f} sourceId={page.sourceId} heightPx={f.h * box[1]} onProblem={setProblem} />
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
                  onText={() => {
                    setProblem(null)
                    return true
                  }}
                  opening={() => performance.now() < opening.current}
                  onDone={(text) => {
                    setEditing(null)
                    if (!text.trim()) remove(m.id)
                    else update(m.id, { text })
                  }}
                />
              ))}
              {sketch && armed && <Sketch kind={armed.kind} path={sketch} box={box} pt={pt} />}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-line bg-desk px-3 py-2 text-xs text-muted sm:px-6">
        {armed ? (
          <p role="status" className="font-medium text-fg">
            {armed.kind === 'pen' ? 'Draw on the page. Press Escape, or Draw again, when you’re done.' : isArea(armed.kind) ? 'Drag across the area, or click where it should go. Press Escape to cancel.' : 'Click on the page where it should go. Press Escape to cancel.'}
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
            {marks.some((m) => m.kind === 'image') && <span className="block">{SIGNATURE_NOTE}</span>}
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

/** What is being drawn, before the pointer lets go. */
function Sketch({ kind, path, box, pt }: { kind: Mark['kind']; path: [number, number][]; box: [number, number]; pt: number }) {
  if (kind === 'pen')
    return (
      <svg viewBox={`0 0 ${box[0]} ${box[1]}`} className="pointer-events-none absolute inset-0 z-20 size-full" aria-hidden="true">
        <polyline points={path.map(([x, y]) => `${x * box[0]},${y * box[1]}`).join(' ')} fill="none" stroke={cssColor(PEN_RED)} strokeWidth={PEN_WIDTH * pt} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  const a = areaBetween(path[0], path[path.length - 1])
  return <div aria-hidden="true" className={`pointer-events-none absolute z-20 ${areaClass(kind)}`} style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%`, ...areaStyle(kind, pt) }} />
}
const areaClass = (kind: Mark['kind']) => (kind === 'redact' ? 'bg-black/85' : kind === 'highlight' ? 'mix-blend-multiply' : '')
const areaStyle = (kind: Mark['kind'], pt: number) => (kind === 'highlight' ? { background: cssColor(HIGHLIGHT) } : kind === 'outline' ? { boxShadow: `0 0 0 ${(PEN_WIDTH * pt) / 2}px ${cssColor(PEN_RED)}, inset 0 0 0 ${(PEN_WIDTH * pt) / 2}px ${cssColor(PEN_RED)}` } : {})

function FieldInput({ field: f, sourceId, heightPx, onProblem }: { field: FormField; sourceId: string; heightPx: number; onProblem: (p: string | null) => void }) {
  const stored = useStore((s) => own(s.fieldValues[sourceId], f.name))
  const setField = useStore((s) => s.setField)
  const value = stored ?? f.value
  const style = { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }
  const base = 'absolute rounded-[2px] bg-[rgb(219_234_254/0.75)] outline-none focus:ring-2 focus:ring-ink disabled:opacity-60'
  const font = Math.max(9, Math.min(16, heightPx * 0.62))
  if (f.kind === 'checkbox')
    return <input type="checkbox" aria-label={f.label} disabled={f.readOnly} checked={value === true} onChange={(e) => setField(sourceId, f.name, e.currentTarget.checked)} className={`${base} m-0 accent-[var(--ink)]`} style={style} />
  if (f.kind === 'radio')
    return <input type="radio" name={`${sourceId}:${f.name}`} aria-label={f.label} disabled={f.readOnly} checked={value === f.option} onChange={() => setField(sourceId, f.name, f.option!)} className={`${base} m-0 accent-[var(--ink)]`} style={style} />
  if (f.kind === 'choice')
    return (
      <select aria-label={f.label} disabled={f.readOnly} value={String(value)} onChange={(e) => setField(sourceId, f.name, e.currentTarget.value)} className={base} style={{ ...style, fontSize: font }}>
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

function MarkView(props: {
  mark: InkMark
  pt: number
  box: [number, number]
  selected: boolean
  editing: boolean
  image?: MarkImage
  onPointerDown: (e: ReactPointerEvent, mode: 'move' | 'resize') => void
  onKeyDown: (e: KeyboardEvent) => void
  onFocus: () => void
  onEdit: () => void
  onText: (text: string) => boolean
  onDone: (text: string) => void
  /** The click that opened this box is still going on: it does not end the typing. */
  opening: () => boolean
}) {
  const { mark: m, pt, selected, editing } = props
  const [text, setText] = useState(m.kind === 'text' ? m.text : '')
  const area = useRef<HTMLTextAreaElement>(null)
  // Before the page is next drawn, not after: whatever is typed straight after the click belongs in the box. (An ordinary
  // effect waits for the drawing, and the first letter typed could be lost.)
  useLayoutEffect(() => {
    if (editing) area.current?.focus()
  }, [editing])
  const url = useMemo(() => (props.image ? URL.createObjectURL(new Blob([plain(props.image.png)], { type: 'image/png' })) : ''), [props.image])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  const ring = selected ? 'outline outline-2 outline-offset-2 outline-ink' : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-ink/60'
  const pos = { left: `${m.x * 100}%`, top: `${m.y * 100}%` }
  const common = {
    role: 'button',
    tabIndex: 0,
    'aria-label': `${label(m)}. Arrow keys move it, plus and minus resize it, Delete removes it.`,
    'aria-pressed': selected,
    onPointerDown: (e: ReactPointerEvent) => props.onPointerDown(e, 'move'),
    onKeyDown: props.onKeyDown,
    onFocus: props.onFocus,
  } as const

  if (m.kind === 'text') {
    const size = m.size * pt
    if (editing)
      return (
        <textarea
          ref={area}
          aria-label="Text to add"
          value={text}
          rows={Math.max(1, text.split('\n').length)}
          onChange={(e) => props.onText(e.currentTarget.value) && setText(e.currentTarget.value)}
          onBlur={() => {
            if (!props.opening()) return props.onDone(text)
            const back = () => area.current?.focus()
            queueMicrotask(back)
            setTimeout(back) // Safari takes it once more after that
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
              e.preventDefault()
              e.stopPropagation()
              props.onDone(text)
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          placeholder="Type here"
          className="absolute z-10 min-w-24 resize-none overflow-hidden rounded-[2px] border border-ink bg-white/90 p-0 font-[Helvetica,Arial,sans-serif] leading-[1.25] text-[#0d1a40] outline-none"
          style={{ ...pos, fontSize: size, width: `${Math.max(8, Math.min(90, Math.max(...text.split('\n').map((l) => l.length), 10) * 0.6 * size + 8))}px` }}
        />
      )
    return (
      <div {...common} onDoubleClick={props.onEdit} className={`absolute cursor-move select-none whitespace-pre font-[Helvetica,Arial,sans-serif] leading-[1.25] text-[#0d1a40] ${ring}`} style={{ ...pos, fontSize: size }}>
        {m.text}
      </div>
    )
  }
  if (m.kind === 'image')
    return (
      <div {...common} className={`absolute cursor-move ${ring}`} style={{ ...pos, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}>
        {url && <img src={url} alt="" draggable={false} className="pointer-events-none size-full" />}
        {selected && <span aria-hidden="true" onPointerDown={(e) => props.onPointerDown(e, 'resize')} className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full border-2 border-white bg-ink" />}
      </div>
    )
  if (m.kind === 'pen')
    return (
      <div {...common} className={`absolute cursor-move ${ring}`} style={{ ...pos, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}>
        <svg viewBox={`0 0 ${m.w * props.box[0]} ${m.h * props.box[1]}`} className="pointer-events-none size-full overflow-visible" aria-hidden="true">
          <polyline points={(m.points.length > 1 ? m.points : [...m.points, ...m.points]).map(([x, y]) => `${x * m.w * props.box[0]},${y * m.h * props.box[1]}`).join(' ')} fill="none" stroke={cssColor(PEN_RED)} strokeWidth={PEN_WIDTH * pt} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {selected && <span aria-hidden="true" onPointerDown={(e) => props.onPointerDown(e, 'resize')} className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full border-2 border-white bg-ink" />}
      </div>
    )
  if (m.kind === 'redact' || m.kind === 'highlight' || m.kind === 'outline')
    return (
      <div {...common} className={`absolute cursor-move ${areaClass(m.kind)} ${ring}`} style={{ ...pos, width: `${m.w * 100}%`, height: `${m.h * 100}%`, ...areaStyle(m.kind, pt) }}>
        {selected && <span aria-hidden="true" onPointerDown={(e) => props.onPointerDown(e, 'resize')} className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full border-2 border-white bg-ink" />}
      </div>
    )
  const s = m.size * pt
  return (
    <div {...common} className={`absolute cursor-move ${ring}`} style={{ ...pos, width: s, height: s }}>
      <svg viewBox="0 0 1 1" className="pointer-events-none size-full" aria-hidden="true">
        {m.kind === 'tick' ? (
          <polyline points="0.1,0.55 0.4,0.85 0.92,0.12" fill="none" stroke="#0d1a40" strokeWidth="0.12" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M0.15,0.15 L0.85,0.85 M0.85,0.15 L0.15,0.85" stroke="#0d1a40" strokeWidth="0.12" strokeLinecap="round" />
        )}
      </svg>
      {selected && <span aria-hidden="true" onPointerDown={(e) => props.onPointerDown(e, 'resize')} className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full border-2 border-white bg-ink" />}
    </div>
  )
}
