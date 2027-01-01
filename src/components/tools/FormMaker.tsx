import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, CopyPlus, DropList, Initials, LoaderCircle, Plus, RadioDot, Search, Send, Signature, TextLines, TickBox, Trash2, Type, User, X } from '../icons'
import { areaBetween, clamp01, type FieldMark, type FieldType, type Mark } from '../../lib/marks'
import { blanksOn, describeBlanks, nameNear } from '../../lib/formFindRun'
import { LONGEST_NAME, NAMELESS, fieldName, personColor, tidyName } from '../../lib/people'
import { newId, useStore } from '../../lib/store'
import { Button } from '../ui'
import { SendToSign } from './SendToSign'
import { usePageView } from './usePageView'
import { Zoom, useStage } from './useStage'

interface Kind {
  type: FieldType
  label: string
  icon: typeof Type
  /** In points. */
  size: [number, number]
}
const KINDS: Kind[] = [
  { type: 'text', label: 'Text', icon: Type, size: [170, 20] },
  { type: 'lines', label: 'Long text', icon: TextLines, size: [260, 70] },
  { type: 'check', label: 'Tick box', icon: TickBox, size: [13, 13] },
  { type: 'radio', label: 'Choice', icon: RadioDot, size: [13, 13] },
  { type: 'list', label: 'List', icon: DropList, size: [150, 20] },
  { type: 'sign', label: 'Signature', icon: Signature, size: [170, 40] },
]
/** What someone can be asked for when a document is sent round to be signed. The names are what Fill and sign goes by. */
const ASKED: Kind[] = [
  { type: 'sign', label: 'Signature', icon: Signature, size: [170, 40] },
  { type: 'sign', label: 'Initials', icon: Initials, size: [72, 30] },
  { type: 'text', label: 'Full name', icon: User, size: [170, 20] },
  { type: 'text', label: 'Date signed', icon: CalendarDays, size: [110, 20] },
  { type: 'text', label: 'Text', icon: Type, size: [170, 20] },
  { type: 'check', label: 'Tick box', icon: TickBox, size: [13, 13] },
]
/** What kind a field is: by its name too, as initials are a small signature, and a date signed is a text. */
const kindOf = (m: { type: FieldType; name: string; who?: string }) => (m.who === undefined ? undefined : ASKED.find((k) => k.type === m.type && m.name.startsWith(k.label))) ?? KINDS.find((k) => k.type === m.type)!
const isField = (m: Mark): m is FieldMark => m.kind === 'field'
const square = (type: FieldType) => type === 'check' || type === 'radio'

/** See-through, in a person's colour, or blue for a field that is for anyone. */
const tint = (color: string, share: number) => `color-mix(in srgb, ${color} ${share * 100}%, transparent)`

/**
 * Puts real form fields on the pages: ones anybody can fill in, in any PDF reader. With `asking`, they are places for one
 * person or several to sign, and the file can be handed on from here.
 */
export default function FormMaker({ asking = false }: { asking?: boolean }) {
  const pages = useStore((s) => s.pages)
  const startId = useStore((s) => s.previewPage)
  const close = useStore((s) => s.closeTool)
  const setMarks = useStore((s) => s.setMarks)
  const [pageId, setPageId] = useState(startId ?? pages[0]?.id)
  const at = Math.max(0, pages.findIndex((p) => p.id === pageId))
  const page = pages[at]
  const { view, fields: already } = usePageView(page)
  const [armed, setArmed] = useState<Kind | null>(null)
  /** Who is asked to sign, in the order they were added, and the one who gets the next place. */
  const [people, setPeople] = useState<string[]>(() => {
    const known = [...new Set(pages.flatMap((p) => p.marks ?? []).filter(isField).flatMap((f) => f.who ?? []))]
    return known.length || !asking ? known : ['Signer 1']
  })
  const [active, setActive] = useState(0)
  /** The active person's name while it is being typed. */
  const [typed, setTyped] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const nameBox = useRef<HTMLInputElement>(null)
  const { box, zoom, zoomTo } = useStage(frame, stage, view?.size, page?.id, {
    // Wide enough to work on: a phone scrolls the page up and down rather than showing all of it tiny. Places to sign are
    // large, and it is the whole page one looks for them on.
    scale: (whole, wide) => (asking ? whole : Math.max(whole, Math.min(wide, 1))),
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
  const mine = marks.filter(isField)
  const save = (next: Mark[]) => page && setMarks(page.id, next)
  const update = (id: string, change: Partial<FieldMark>) => save(marks.map((m) => (m.id === id ? ({ ...m, ...change } as Mark) : m)))
  const remove = (id: string) => {
    save(marks.filter((m) => m.id !== id))
    setSelected(null)
  }
  const everyField = () => useStore.getState().pages.flatMap((p) => (p.marks ?? []).filter(isField))
  /** "Text 3": the first number not in use for this kind on any page. The first of what one person is asked for has none. */
  const plainName = (kind: Kind, who?: string) => {
    const used = new Set(everyField().filter((f) => f.who === who).map((f) => f.name))
    for (let n = 1; ; n++) {
      const name = who !== undefined && n === 1 ? kind.label : `${kind.label} ${n}`
      if (!used.has(name)) return name
    }
  }
  const colorOf = (who: string | undefined) => (who === undefined ? '#2563eb' : personColor(people.indexOf(who)))

  /** Gives the active person the name that was typed, on all their places. */
  const rename = () => {
    setTyped(null)
    const from = people[active]
    let to = tidyName(typed ?? '')
    if (!to || to === from) return from
    for (let n = 2; people.includes(to); n++) to = `${tidyName(typed!).slice(0, LONGEST_NAME - 4)} ${n}`
    setPeople(people.map((p) => (p === from ? to : p)))
    const theirs = useStore.getState().pages.filter((p) => p.marks?.some((m) => isField(m) && m.who === from))
    if (theirs.length) useStore.getState().replaceMarks(Object.fromEntries(theirs.map((p) => [p.id, p.marks!.map((m) => (isField(m) && m.who === from ? { ...m, who: to } : m))])))
    return to
  }
  const addPerson = () => {
    const now = typed === null ? people : people.map((p, i) => (i === active ? rename() : p))
    let n = now.length + 1
    while (now.includes(`Signer ${n}`)) n++
    setPeople([...now, `Signer ${n}`])
    setActive(now.length)
    setSelected(null)
  }
  const removePerson = () => {
    const gone = people[active]
    const theirs = useStore.getState().pages.filter((p) => p.marks?.some((m) => isField(m) && m.who === gone))
    if (theirs.length) useStore.getState().replaceMarks(Object.fromEntries(theirs.map((p) => [p.id, p.marks!.filter((m) => !isField(m) || m.who !== gone)])))
    setTyped(null)
    setPeople(people.filter((p) => p !== gone))
    setActive(Math.max(0, active - 1))
    setSelected(null)
  }

  const add = async (kind: Kind, area?: { x: number; y: number; w: number; h: number }) => {
    if (!page || !view) return
    const { type } = kind
    const who = asking ? (typed === null ? people[active] : rename()) : undefined
    const [pw, ph] = view.size
    // Like the last one of its kind, so a column of fields comes out even.
    const like = mine.filter((m) => kindOf(m) === kind).at(-1)
    const [w, h] = like ? [like.w, like.h] : [kind.size[0] / pw, kind.size[1] / ph]
    const place = area ?? { x: 0.1, y: clamp01(0.1 + (mine.length % 10) * 0.05), w, h }
    const size = { w: Math.min(place.w || w, 1), h: Math.min(place.h || h, 1) }
    const spot = { x: Math.min(1 - size.w, Math.max(0, place.x)), y: Math.min(1 - size.h, Math.max(0, place.y)), ...size }
    const id = newId()
    let field: FieldMark = { id, kind: 'field', type, name: plainName(kind, who), ...(who === undefined ? {} : { who, ...(type === 'text' ? { required: true, bare: true } : {}) }), ...spot }
    if (type === 'list') field.options = ['Option 1', 'Option 2', 'Option 3']
    if (type === 'radio') {
      // Another answer to the question being worked on, or a new question.
      const group = (current?.type === 'radio' ? current : like)?.name
      const count = mine.filter((m) => m.type === 'radio' && m.name === group).length
      field = { ...field, name: group ?? field.name, option: `Answer ${count + 1}` }
    } else if (who === undefined || kind.label === 'Text' || type === 'check') {
      const near = await nameNear(page, view.size, spot, type)
      if (near && !(who !== undefined && everyField().some((f) => f.who === who && f.name === near))) field = { ...field, name: near, read: true }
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
      const { size, type } = armed
      const like = mine.filter((m) => kindOf(m) === armed).at(-1)
      const [w, h] = like ? [like.w, like.h] : [size[0] / view.size[0], size[1] / view.size[1]]
      if (clicked) void add(armed, square(type) ? { x: a.x - w / 2, y: a.y - h / 2, w, h } : { x: a.x, y: a.y - h / 2, w, h })
      else void add(armed, square(type) ? { ...a, h: (a.w * view.size[0]) / view.size[1] } : { ...a, w: Math.max(a.w, 12 / view.size[0]), h: Math.max(a.h, 10 / view.size[1]) })
      // Choices come in twos and more, so that one stays in hand.
      if (type !== 'radio') setArmed(null)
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
    save([...marks, { ...m, id, read: undefined, name: m.type === 'radio' ? m.name : plainName(kindOf(m), m.who), option: m.type === 'radio' ? `Answer ${same + 1}` : undefined, x: below ? m.x : clamp01(Math.min(1 - m.w, m.x + m.w * 1.2)), y: below ? m.y + m.h * 1.2 : m.y }])
    setSelected(id)
  }

  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || looking || sending) return
      e.preventDefault()
      if (armed) {
        setArmed(null)
        setSketch(null)
      } else if (selected) setSelected(null)
      else close()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [armed, selected, looking, sending])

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
  const title = asking ? 'Ask for signatures' : 'Make a form'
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
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex flex-col bg-desk-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <div className="mr-auto min-w-0">
          <div className="truncate font-semibold">{title}</div>
          <div className="text-xs text-muted tabular-nums">
            Page {at + 1} of {pages.length}
          </div>
        </div>
        <Zoom zoom={zoom} zoomTo={zoomTo} />
        <Button aria-label="Previous page" onClick={() => go(-1)} disabled={at === 0} className="!px-2.5">
          <ChevronLeft />
        </Button>
        <Button aria-label="Next page" onClick={() => go(1)} disabled={at === pages.length - 1} className="!px-2.5">
          <ChevronRight />
        </Button>
        <Button variant={asking ? 'ghost' : 'primary'} className={asking ? 'max-sm:!px-2.5' : ''} aria-label="Done" onClick={close}>
          <Check />
          <span className={asking ? 'max-sm:hidden' : ''}>Done</span>
        </Button>
        {asking && (
          <Button
            variant="primary"
            onClick={() => {
              if (typed !== null) rename()
              if (everyField().some((f) => f.who !== undefined && f.type === 'sign')) return setSending(true)
              setArmed(null)
              setSelected(null)
              setNotice('Nobody has a place to sign yet. Pick Signature, then click on the page where it should go.')
            }}
          >
            <Send />
            Send…
          </Button>
        )}
      </div>

      {asking && (
        <div role="group" aria-label="Who signs" className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-desk px-3 py-2 sm:px-6">
          {people.map((who, i) =>
            i === active ? (
              <span key={i} className="flex h-10 shrink-0 items-center gap-2 rounded-full border-2 bg-desk pl-3 pr-1" style={{ borderColor: colorOf(who) }}>
                <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: colorOf(who) }} />
                <input
                  aria-label="Name of the person"
                  className="w-32 bg-transparent text-base font-semibold text-fg outline-none sm:text-sm"
                  value={typed ?? who}
                  maxLength={LONGEST_NAME}
                  autoComplete="off"
                  spellCheck={false}
                  // A name nobody has chosen yet is there to be typed over.
                  onFocus={(e) => NAMELESS.test(who) && e.currentTarget.select()}
                  onChange={(e) => setTyped(e.currentTarget.value)}
                  onBlur={() => typed !== null && rename()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
                {people.length > 1 && (
                  <button type="button" aria-label={`Remove ${who} and their places`} title="Remove this person and their places" className="grid size-8 place-items-center rounded-full text-muted outline-none hover:bg-desk-2 focus-visible:ring-2 focus-visible:ring-ink" onClick={removePerson}>
                    <X className="size-4" />
                  </button>
                )}
              </span>
            ) : (
              <button
                key={i}
                type="button"
                className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-line px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ink"
                onClick={() => {
                  setActive(i)
                  setSelected(null)
                }}
              >
                <span aria-hidden="true" className="size-3 rounded-full" style={{ background: colorOf(who) }} />
                {who}
              </button>
            ),
          )}
          <Button className="shrink-0" onClick={addPerson} disabled={people.length >= 20}>
            <Plus />
            Add a person
          </Button>
        </div>
      )}

      <div role="toolbar" aria-label={asking ? 'What to ask for' : 'Add to the form'} className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-desk px-3 py-2 sm:px-6">
        {!asking && (
          <Button variant="primary" onClick={() => void find()} disabled={looking || !view}>
            {looking ? <LoaderCircle className="spin" /> : <Search />}
            Find the blanks
          </Button>
        )}
        {(asking ? ASKED : KINDS).map((kind) => (
          <Button
            key={kind.label}
            className="border border-line"
            aria-pressed={armed === kind}
            onClick={(e: { detail: number }) => {
              // From the keyboard there is no pointer to say where: it is placed at once, to be moved with the arrows.
              if (e.detail === 0) return void add(kind)
              if (kind.type !== 'radio') setSelected(null)
              setArmed(armed === kind ? null : kind)
            }}
          >
            <kind.icon />
            {kind.label}
          </Button>
        ))}
      </div>

      <div ref={frame} className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full w-max min-w-full place-items-center p-3">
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
                const { icon: Icon, label } = kindOf(m)
                const color = colorOf(m.who)
                const tall = m.h * box[1]
                const who = typed !== null && m.who === people[active] ? typed : m.who
                return (
                  <div
                    key={m.id}
                    data-field={m.type}
                    role="button"
                    tabIndex={0}
                    aria-pressed={m.id === selected}
                    aria-label={`${label}: ${fieldName(m)}${m.option ? `, ${m.option}` : ''}${m.required ? ', required' : ''}`}
                    className={`absolute flex touch-none items-center gap-1 overflow-visible text-[#12203c] outline-none ${m.type === 'radio' ? 'rounded-full' : 'rounded-[2px]'} ${m.id === selected ? 'z-10 ring-2 ring-ink' : 'ring-1 ring-[var(--of)]'} ${armed ? 'pointer-events-none' : 'cursor-move'}`}
                    style={{ ...pct(m), background: tint(color, 0.2), '--of': tint(color, 0.7) } as CSSProperties}
                    onPointerDown={(e) => grab(e, m, 'move')}
                    onFocus={() => setSelected(m.id)}
                    onKeyDown={(e) => keys(e, m)}
                  >
                    {!square(m.type) && tall >= 11 && (
                      <span className="pointer-events-none flex min-w-0 items-center gap-1 px-1 font-medium" style={{ fontSize: Math.min(12, tall * 0.62) }}>
                        <Icon className="size-[1.1em] shrink-0" />
                        <span className="truncate">{who === undefined || m.w * box[0] < 130 ? m.name : `${who}: ${m.name}`}</span>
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
            {asking && people.length > 1 && (
              <label className="flex min-w-32 flex-col gap-1 text-xs text-muted">
                Who
                <select
                  className={input}
                  value={current.who ?? ''}
                  onChange={(e) => {
                    const who = e.currentTarget.value
                    update(current.id, { who, name: plainName(kindOf(current), who), read: undefined })
                  }}
                >
                  {current.who === undefined && <option value="">Anyone</option>}
                  {people.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
            )}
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
              {!(asking && current.type === 'sign') && (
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
              )}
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
              : armed?.type === 'radio'
                ? 'Click once for each answer to the question. Press Escape, or Choice again, when you’re done.'
                : armed
                  ? 'Drag across the space, or click where it should go. Press Escape to cancel.'
                  : (notice ?? (asking ? (mine.length ? 'Click a place to change it. Drag to move. Give everyone their places, then choose Send.' : 'Type who signs, pick what you need from them, then click on the page where it goes.') : mine.length ? 'Click a field to name it. Drag to move. When you export, these become fields anyone can fill in.' : 'Find the blanks on a form that was made to be printed, or pick a kind of field and place it yourself.'))}
          </p>
        )}
      </div>
      {sending && <SendToSign people={people} onClose={() => setSending(false)} />}
    </div>
  )
}
