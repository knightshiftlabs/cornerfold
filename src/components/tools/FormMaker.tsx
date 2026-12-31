import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, CopyPlus, DropList, LoaderCircle, RadioDot, Search, Signature, TextLines, TickBox, Trash2, Type } from '../icons'
import { areaBetween, clamp01, type FieldMark, type FieldType, type Mark } from '../../lib/marks'
import { blanksOn, describeBlanks, nameNear } from '../../lib/formFindRun'
import { newId, useStore } from '../../lib/store'
import { Button } from '../ui'
import { usePageView } from './usePageView'

const KINDS: { type: FieldType; label: string; icon: typeof Type; size: [number, number] }[] = [
  { type: 'text', label: 'Text', icon: Type, size: [170, 20] },
  { type: 'lines', label: 'Long text', icon: TextLines, size: [260, 70] },
  { type: 'check', label: 'Tick box', icon: TickBox, size: [13, 13] },
  { type: 'radio', label: 'Choice', icon: RadioDot, size: [13, 13] },
  { type: 'list', label: 'List', icon: DropList, size: [150, 20] },
  { type: 'sign', label: 'Signature', icon: Signature, size: [170, 40] },
]
const kindOf = (type: FieldType) => KINDS.find((k) => k.type === type)!
const isField = (m: Mark): m is FieldMark => m.kind === 'field'
const square = (type: FieldType) => type === 'check' || type === 'radio'

/** Puts real form fields on the pages: ones anybody can fill in, in any PDF reader. */
export default function FormMaker() {
  const pages = useStore((s) => s.pages)
  const startId = useStore((s) => s.previewPage)
  const close = useStore((s) => s.closeTool)
  const setMarks = useStore((s) => s.setMarks)
  const [pageId, setPageId] = useState(startId ?? pages[0]?.id)
  const at = Math.max(0, pages.findIndex((p) => p.id === pageId))
  const page = pages[at]
  const { view, fields: already } = usePageView(page)
  const [armed, setArmed] = useState<FieldType | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const nameBox = useRef<HTMLInputElement>(null)
  const [box, setBox] = useState<[number, number]>([0, 0])

  useLayoutEffect(() => {
    const fit = () => {
      if (!frame.current || !view) return
      const [fw, fh] = [frame.current.clientWidth - 24, frame.current.clientHeight - 24]
      // Wide enough to work on: a phone scrolls the page up and down rather than showing all of it tiny.
      const scale = Math.max(Math.min(fw / view.size[0], fh / view.size[1]), Math.min(fw / view.size[0], 1))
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
  const mine = marks.filter(isField)
  const save = (next: Mark[]) => page && setMarks(page.id, next)
  const update = (id: string, change: Partial<FieldMark>) => save(marks.map((m) => (m.id === id ? ({ ...m, ...change } as Mark) : m)))
  const remove = (id: string) => {
    save(marks.filter((m) => m.id !== id))
    setSelected(null)
  }
  /** "Text 3": the first number not in use for this kind on any page. */
  const plainName = (type: FieldType) => {
    const used = new Set(useStore.getState().pages.flatMap((p) => (p.marks ?? []).filter(isField).map((f) => f.name)))
    for (let n = 1; ; n++) if (!used.has(`${kindOf(type).label} ${n}`)) return `${kindOf(type).label} ${n}`
  }

  const add = async (type: FieldType, area?: { x: number; y: number; w: number; h: number }) => {
    if (!page || !view) return
    const [pw, ph] = view.size
    // Like the last one of its kind, so a column of fields comes out even.
    const like = mine.filter((m) => m.type === type).at(-1)
    const [w, h] = like ? [like.w, like.h] : [kindOf(type).size[0] / pw, kindOf(type).size[1] / ph]
    const place = area ?? { x: 0.1, y: clamp01(0.1 + (mine.length % 10) * 0.05), w, h }
    const size = { w: Math.min(place.w || w, 1), h: Math.min(place.h || h, 1) }
    const spot = { x: Math.min(1 - size.w, Math.max(0, place.x)), y: Math.min(1 - size.h, Math.max(0, place.y)), ...size }
    const id = newId()
    let field: FieldMark = { id, kind: 'field', type, name: plainName(type), ...spot }
    if (type === 'list') field.options = ['Option 1', 'Option 2', 'Option 3']
    if (type === 'radio') {
      // Another answer to the question being worked on, or a new question.
      const group = (current?.type === 'radio' ? current : like)?.name
      const count = mine.filter((m) => m.type === 'radio' && m.name === group).length
      field = { ...field, name: group ?? field.name, option: `Answer ${count + 1}` }
    } else {
      const near = await nameNear(page, view.size, spot, type)
      if (near) field = { ...field, name: near, read: true }
    }
    const now = useStore.getState().pages.find((p) => p.id === page.id)
    setMarks(page.id, [...(now?.marks ?? []), field])
    setSelected(id)
    setNotice(null)
  }

  const [sketch, setSketch] = useState<[[number, number], [number, number]] | null>(null)
  const drag = useRef<{ mode: 'move' | 'resize'; x: number; y: number; start: FieldMark } | null>(null)
  const [draft, setDraft] = useState<FieldMark | null>(null)
  const where = (e: ReactPointerEvent): [number, number] => {
    const r = stage.current!.getBoundingClientRect()
    return [clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height)]
  }
  const down = (e: ReactPointerEvent) => {
    if (!armed) return setSelected(null)
    stage.current!.setPointerCapture(e.pointerId)
    setSketch([where(e), where(e)])
  }
  const move = (e: ReactPointerEvent) => {
    if (sketch) return setSketch([sketch[0], where(e)])
    const d = drag.current
    if (!d || !view) return
    const [dx, dy] = [(e.clientX - d.x) / box[0], (e.clientY - d.y) / box[1]]
    const m = d.start
    if (d.mode === 'move') return setDraft({ ...m, x: Math.min(1 - m.w, Math.max(0, m.x + dx)), y: Math.min(1 - m.h, Math.max(0, m.y + dy)) })
    const w = Math.max(6 / view.size[0], Math.min(1 - m.x, m.w + dx))
    setDraft({ ...m, w, h: square(m.type) ? (w * view.size[0]) / view.size[1] : Math.max(6 / view.size[1], Math.min(1 - m.y, m.h + dy)) })
  }
  const up = () => {
    if (sketch && armed && view) {
      const a = areaBetween(...sketch)
      const clicked = a.w * box[0] < 6 && a.h * box[1] < 6
      const size = kindOf(armed).size
      const like = mine.filter((m) => m.type === armed).at(-1)
      const [w, h] = like ? [like.w, like.h] : [size[0] / view.size[0], size[1] / view.size[1]]
      if (clicked) void add(armed, square(armed) ? { x: a.x - w / 2, y: a.y - h / 2, w, h } : { x: a.x, y: a.y - h / 2, w, h })
      else void add(armed, square(armed) ? { ...a, h: (a.w * view.size[0]) / view.size[1] } : { ...a, w: Math.max(a.w, 12 / view.size[0]), h: Math.max(a.h, 10 / view.size[1]) })
      // Choices come in twos and more, so that one stays in hand.
      if (armed !== 'radio') setArmed(null)
    }
    setSketch(null)
    if (drag.current && draft) update(draft.id, { x: draft.x, y: draft.y, w: draft.w, h: draft.h })
    drag.current = null
    setDraft(null)
  }
  const grab = (e: ReactPointerEvent, m: FieldMark, mode: 'move' | 'resize') => {
    if (armed) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).closest<HTMLElement>('[data-field]')?.focus()
    stage.current!.setPointerCapture(e.pointerId)
    drag.current = { mode, x: e.clientX, y: e.clientY, start: m }
    setSelected(m.id)
  }
  const keys = (e: KeyboardEvent, m: FieldMark) => {
    const step = (e.altKey ? 1 : e.shiftKey ? 20 : 4) / 600
    const go: Record<string, () => void> = {
      ArrowLeft: () => update(m.id, { x: Math.max(0, m.x - step) }),
      ArrowRight: () => update(m.id, { x: Math.min(1 - m.w, m.x + step) }),
      ArrowUp: () => update(m.id, { y: Math.max(0, m.y - step) }),
      ArrowDown: () => update(m.id, { y: Math.min(1 - m.h, m.y + step) }),
      Delete: () => remove(m.id),
      Backspace: () => remove(m.id),
      Enter: () => nameBox.current?.select(),
      '+': () => update(m.id, { w: Math.min(1 - m.x, m.w * 1.1), ...(square(m.type) ? { h: m.h * 1.1 } : {}) }),
      '-': () => update(m.id, { w: Math.max(0.01, m.w / 1.1), ...(square(m.type) ? { h: m.h / 1.1 } : {}) }),
    }
    if (!go[e.key]) return
    e.preventDefault()
    e.stopPropagation()
    go[e.key]()
  }
  const copy = (m: FieldMark) => {
    const id = newId()
    // Straight under it, where the next line of a form is; beside it when there is no room below.
    const below = m.y + m.h * 2.2 <= 1
    const same = mine.filter((f) => f.type === 'radio' && f.name === m.name).length
    save([...marks, { ...m, id, read: undefined, name: m.type === 'radio' ? m.name : plainName(m.type), option: m.type === 'radio' ? `Answer ${same + 1}` : undefined, x: below ? m.x : clamp01(Math.min(1 - m.w, m.x + m.w * 1.2)), y: below ? m.y + m.h * 1.2 : m.y }])
    setSelected(id)
  }

  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || looking) return
      e.preventDefault()
      if (armed) {
        setArmed(null)
        setSketch(null)
      } else if (selected) setSelected(null)
      else close()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [armed, selected, looking])

  /** Looks for the blanks on every page and puts a field on each, as one step that can be undone. */
  const find = async () => {
    setLooking(true)
    setNotice(null)
    try {
      const result = await blanksOn(useStore.getState().pages)
      if (Object.keys(result.added).length) useStore.getState().addMarks(result.added)
      setNotice(describeBlanks(result))
      const first = useStore.getState().pages.find((p) => result.added[p.id]?.length)
      if (first && !result.added[page.id]?.length) setPageId(first.id)
    } catch {
      setNotice('The page couldn’t be read, so nothing was added. You can still place fields yourself.')
    } finally {
      setLooking(false)
    }
  }

  if (!page) return null
  const shown = mine.map((m) => (draft?.id === m.id ? draft : m))
  const current = shown.find((m) => m.id === selected)
  const go = (step: number) => {
    if (!pages[at + step]) return
    setSelected(null)
    setPageId(pages[at + step].id)
  }
  const pct = (m: { x: number; y: number; w: number; h: number }) => ({ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` })
  const input = 'h-9 rounded-lg border border-line bg-desk px-2.5 text-base text-fg outline-none focus:ring-2 focus:ring-ink sm:text-sm'

  return (
    <div role="dialog" aria-modal="true" aria-label="Make a form" className="fixed inset-0 z-50 flex flex-col bg-desk-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <div className="mr-auto min-w-0">
          <div className="font-semibold">Make a form</div>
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

      <div role="toolbar" aria-label="Add to the form" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <Button variant="primary" onClick={() => void find()} disabled={looking || !view}>
          {looking ? <LoaderCircle className="spin" /> : <Search />}
          Find the blanks
        </Button>
        {KINDS.map(({ type, label, icon: Icon }) => (
          <Button
            key={type}
            className="border border-line"
            aria-pressed={armed === type}
            onClick={(e: { detail: number }) => {
              // From the keyboard there is no pointer to say where: it is placed at once, to be moved with the arrows.
              if (e.detail === 0) return void add(type)
              if (type !== 'radio') setSelected(null)
              setArmed(armed === type ? null : type)
            }}
          >
            <Icon />
            {label}
          </Button>
        ))}
      </div>

      <div ref={frame} className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full place-items-center p-3">
          {!view ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="spin size-5" aria-hidden="true" />
              Drawing the page…
            </div>
          ) : (
            <div ref={stage} className={`relative bg-white shadow-[0_12px_40px_-12px_rgb(16_24_40/0.45)] ${armed ? 'cursor-crosshair touch-none' : ''}`} style={{ width: box[0], height: box[1] }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              {view.photo ? <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute" style={pct(view.photo)} /> : view.url && <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute inset-0 size-full" />}
              {already.map((f) => (
                <div key={`${f.name}:${f.x}:${f.y}`} title="Already in this form" className="absolute rounded-[2px] bg-[rgb(120_130_150/0.18)]" style={pct(f)} />
              ))}
              {shown.map((m) => {
                const Icon = kindOf(m.type).icon
                const tall = m.h * box[1]
                return (
                  <div
                    key={m.id}
                    data-field={m.type}
                    role="button"
                    tabIndex={0}
                    aria-pressed={m.id === selected}
                    aria-label={`${kindOf(m.type).label}: ${m.name}${m.option ? `, ${m.option}` : ''}${m.required ? ', required' : ''}`}
                    className={`absolute flex touch-none items-center gap-1 overflow-visible bg-[rgb(191_219_254/0.55)] text-[#12305c] outline-none ${m.type === 'radio' ? 'rounded-full' : 'rounded-[2px]'} ${m.id === selected ? 'z-10 ring-2 ring-ink' : 'ring-1 ring-[rgb(37_99_235/0.55)]'} ${armed ? 'pointer-events-none' : 'cursor-move'}`}
                    style={pct(m)}
                    onPointerDown={(e) => grab(e, m, 'move')}
                    onFocus={() => setSelected(m.id)}
                    onKeyDown={(e) => keys(e, m)}
                  >
                    {!square(m.type) && tall >= 11 && (
                      <span className="pointer-events-none flex min-w-0 items-center gap-1 px-1 font-medium" style={{ fontSize: Math.min(12, tall * 0.62) }}>
                        <Icon className="size-[1.1em] shrink-0" />
                        <span className="truncate">{m.name}</span>
                      </span>
                    )}
                    {m.id === selected && <span className="absolute -bottom-2.5 -right-2.5 z-10 size-5 cursor-nwse-resize rounded-full border-2 border-white bg-ink" onPointerDown={(e) => grab(e, m, 'resize')} />}
                  </div>
                )
              })}
              {sketch && <div aria-hidden="true" className="pointer-events-none absolute z-20 bg-[rgb(191_219_254/0.55)] ring-2 ring-ink" style={pct(areaBetween(...sketch))} />}
            </div>
          )}
        </div>
      </div>

      <div className="max-h-[45%] shrink-0 overflow-auto border-t border-line bg-desk px-3 py-2 text-sm sm:px-6">
        {current && !armed ? (
          <div role="group" aria-label="This field" className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-muted sm:max-w-72">
              {current.type === 'radio' ? 'The question' : 'What it’s for'}
              <input
                ref={nameBox}
                className={input}
                value={current.name}
                maxLength={80}
                onChange={(e) => {
                  const name = e.currentTarget.value
                  // Renaming a question renames it on all its answers.
                  save(marks.map((m) => (m.id === current.id || (current.type === 'radio' && isField(m) && m.type === 'radio' && m.name === current.name) ? { ...m, name, read: undefined } : m)))
                }}
              />
            </label>
            {current.type === 'radio' && (
              <label className="flex min-w-32 flex-1 flex-col gap-1 text-xs text-muted sm:max-w-56">
                This answer
                <input className={input} value={current.option ?? ''} maxLength={80} onChange={(e) => update(current.id, { option: e.currentTarget.value, read: undefined })} />
              </label>
            )}
            {current.type === 'list' && (
              <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-muted sm:max-w-72">
                Answers, one on each line
                <textarea rows={3} className={`${input} h-auto resize-none py-1.5`} value={(current.options ?? []).join('\n')} onChange={(e) => update(current.id, { options: e.currentTarget.value.split('\n').slice(0, 200) })} />
              </label>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-1.5">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--ink)]"
                  checked={!!current.required}
                  onChange={(e) => {
                    const required = e.currentTarget.checked || undefined
                    save(marks.map((m) => (m.id === current.id || (current.type === 'radio' && isField(m) && m.type === 'radio' && m.name === current.name) ? { ...m, required } : m)))
                  }}
                />
                Must be filled in
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" className="size-4 accent-[var(--ink)]" checked={!current.bare} onChange={(e) => update(current.id, { bare: !e.currentTarget.checked || undefined })} />
                {current.type === 'sign' ? 'Draw a line' : 'Draw a box'}
              </label>
            </div>
            <div className="ml-auto flex gap-1">
              <Button className="border border-line" onClick={() => copy(current)}>
                <CopyPlus />
                Another
              </Button>
              <Button aria-label="Remove" className="!px-2.5" onClick={() => remove(current.id)}>
                <Trash2 />
              </Button>
            </div>
          </div>
        ) : (
          <p role="status" className={armed || notice || looking ? 'font-medium' : 'text-muted'}>
            {looking
              ? 'Looking for lines to write on and boxes to fill…'
              : armed === 'radio'
                ? 'Click once for each answer to the question. Press Escape, or Choice again, when you’re done.'
                : armed
                  ? 'Drag across the space, or click where it should go. Press Escape to cancel.'
                  : (notice ?? (mine.length ? 'Click a field to name it. Drag to move. When you export, these become fields anyone can fill in.' : 'Find the blanks on a form that was made to be printed, or pick a kind of field and place it yourself.'))}
          </p>
        )}
      </div>
    </div>
  )
}
