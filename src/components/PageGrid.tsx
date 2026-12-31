import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import {
  DndContext,
  DragOverlay,
  useDndMonitor,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type ScreenReaderInstructions,
} from '@dnd-kit/core'
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, RotateCcw, RotateCw, Trash2, Maximize2 } from './icons'
import { useStore, type Page } from '../lib/store'
import { getThumb, peekThumb } from '../lib/pdf'
import { entering, useLean } from '../lib/motion'
import { deletePages } from '../lib/actions'
import { motionScale, usePrefs } from '../lib/prefs'
import { tick } from '../lib/sound'


// What a screen reader says while a page is moved with the keyboard. The library's own wording names each item
// by its internal id, which for Cornerfold is a random string, so people would hear "draggable item 8f3a2c…".
const position = (id: string | number) => useStore.getState().pages.findIndex((p) => p.id === String(id)) + 1
// Only a change of position is announced. The library also reports the page as over its own starting place the
// moment it is picked up, which would cut off the instructions before anyone heard them. Positions are noted
// during the move: by the time the drop is announced, the pages have already been reordered.
let lastOver: string | null = null
let from = 0
let to = 0
const announcements: Announcements = {
  onDragStart: ({ active }) => {
    lastOver = String(active.id)
    from = to = position(active.id)
    return `Picked up page ${from} of ${useStore.getState().pages.length}. Use the arrow keys to move it, Space to drop it, or Escape to cancel.`
  },
  onDragOver: ({ over }) => {
    const now = over ? String(over.id) : null
    if (now === lastOver) return undefined
    lastOver = now
    to = over ? position(over.id) : 0
    return to ? `Page ${from} is over position ${to}.` : `Page ${from} is not over a position.`
  },
  onDragEnd: ({ over }) => (over && to && to !== from ? `Page ${from} dropped at position ${to}.` : `Page ${from} dropped where it was.`),
  onDragCancel: () => `Moving cancelled. Page ${from} is back where it was.`,
}
const screenReaderInstructions: ScreenReaderInstructions = {
  draggable: 'To move a page, press Space, then use the arrow keys, and press Space again to drop it. Press Escape to cancel.',
}

export function PageGrid() {
  const pages = useStore((s) => s.pages)
  const reorder = useStore((s) => s.reorder)
  const deselect = useStore((s) => s.deselect)
  const [activeId, setActiveId] = useState<string | null>(null)
  const ids = useMemo(() => pages.map((p) => p.id), [pages])

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const activeIndex = activeId ? ids.indexOf(activeId) : -1
  const clearOnBackground = (e: MouseEvent) => e.target === e.currentTarget && deselect()

  return (
    <div className="min-h-[calc(100dvh-5rem)] px-3 pb-28 pt-5 sm:px-8" onClick={clearOnBackground}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ announcements, screenReaderInstructions }}
        onDragStart={(e) => setActiveId(String(e.active.id))}
        onDragEnd={(e) => {
          setActiveId(null)
          if (e.over) {
            reorder(String(e.active.id), String(e.over.id))
            if (usePrefs.getState().look.sound) tick()
          }
        }}
        onDragCancel={() => setActiveId(null)}
      >
        <SortableContext items={ids} strategy={rectSortingStrategy}>
          <ol
            className="grid grid-cols-[repeat(auto-fill,minmax(calc(96px+var(--size)*1.4px),1fr))] gap-x-[var(--gap-x)] gap-y-[var(--gap-y)] sm:grid-cols-[repeat(auto-fill,minmax(calc(120px+var(--size)*1.5px),1fr))]"
            onClick={clearOnBackground}
          >
            {pages.map((p, i) => (
              <SortablePage key={p.id} page={p} number={i + 1} />
            ))}
          </ol>
        </SortableContext>
        <DragOverlay dropAnimation={{ duration: Math.round(200 * motionScale()), easing: 'cubic-bezier(.2,.8,.2,1)' }}>
          {activeIndex >= 0 ? <Lifted page={pages[activeIndex]} number={activeIndex + 1} /> : null}
        </DragOverlay>
      </DndContext>
    </div>
  )
}

const SortablePage = memo(function SortablePage({ page, number }: { page: Page; number: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id })
  const selected = useStore((s) => s.selected.has(page.id))
  const select = useStore((s) => s.select)
  const rotate = useStore((s) => s.rotate)
  const openPreview = useStore((s) => s.openPreview)
  const [enter] = useState(() => {
    const e = entering.get(page.id)
    entering.delete(page.id)
    return e
  })

  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.3 : 1 }
  const enterStyle = enter ? ({ '--d': `${enter.delay}ms`, '--tilt': `${enter.tilt}deg` } as CSSProperties) : undefined
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation()
    fn()
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      aria-label={`Page ${number}`}
      aria-pressed={selected}
      onClick={(e) => select(page.id, e.shiftKey ? 'range' : 'toggle')}
      className="group relative cursor-grab touch-manipulation rounded-[var(--r-card)] outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      <div className={enter ? 'sheet-enter' : undefined} style={enterStyle}>
        <CardFace page={page} number={number} selected={selected} />
      </div>
      <div
        className={`absolute left-3.5 top-3.5 flex gap-1 transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:static [@media(pointer:coarse)]:mt-1.5 [@media(pointer:coarse)]:justify-between [@media(pointer:coarse)]:px-1.5 [@media(pointer:coarse)]:opacity-100 opacity-0`}
      >
        <CardAction label="Enlarge page" onClick={stop(() => openPreview(page.id))}>
          <Maximize2 />
        </CardAction>
        <CardAction label="Rotate left" onClick={stop(() => rotate(new Set([page.id]), -90))}>
          <RotateCcw />
        </CardAction>
        <CardAction label="Rotate right" onClick={stop(() => rotate(new Set([page.id]), 90))}>
          <RotateCw />
        </CardAction>
        <CardAction label="Delete page" onClick={stop(() => deletePages(new Set([page.id])))}>
          <Trash2 />
        </CardAction>
      </div>
    </li>
  )
})

function CardAction({ label, onClick, children }: { label: string; onClick: (e: MouseEvent) => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      onPointerDown={(e) => e.stopPropagation()}
      className="card-act grid size-8 place-items-center rounded-full active:scale-90 transition-transform [&_svg]:size-4"
    >
      {children}
    </button>
  )
}

/** The page in your hand: it leans the way it is moving, more the faster it goes, and hangs straight when you stop. */
function Lifted({ page, number }: { page: Page; number: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const lean = useLean(ref)
  useDndMonitor({ onDragMove: ({ delta }) => lean(delta.x) })
  return (
    <div ref={ref}>
      <CardFace page={page} number={number} lifted />
    </div>
  )
}

function CardFace({ page, number, selected, lifted }: { page: Page; number: number; selected?: boolean; lifted?: boolean }) {
  const source = useStore((s) => s.sources[page.sourceId])
  return (
    <div className={`card ${selected ? 'is-selected' : ''} ${lifted ? 'is-lifted' : ''}`}>
      <div className="sheet-box">
        <Thumb key={`${page.sourceId}:${page.index}`} page={page} />
      </div>
      {selected && (
        <span className="sel-badge" aria-hidden="true">
          <Check strokeWidth={3} />
        </span>
      )}
      <div className="mt-2.5 flex min-w-0 items-baseline gap-2 px-0.5">
        <span className="card-num font-bold tabular-nums">{number}</span>
        <span className="card-src truncate text-xs text-muted">
          {source.name}
          {source.pageCount > 1 ? `, p. ${page.index + 1}` : ''}
        </span>
      </div>
    </div>
  )
}

/** A page's picture. Its `key` is the picture's source, so a page whose picture is replaced (Clean up scans) shows the new one. */
function Thumb({ page }: { page: Page }) {
  const source = useStore((s) => s.sources[page.sourceId])
  const [url, setUrl] = useState<string | null>(() => peekThumb(page.sourceId, page.index))
  const [failed, setFailed] = useState(false)
  // A picture that was waited for takes over from its blank sheet softly. One that was there already just shows.
  const [arriving, setArriving] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (url || !ref.current) return
    let alive = true
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        io.disconnect()
        ref.current?.classList.add('is-loading') // the light passes only over sheets being drawn, not all of a long file
        getThumb(source, page.index).then(
          (u) => alive && (setArriving(true), setUrl(u)),
          () => alive && (ref.current?.classList.remove('is-loading'), setFailed(true)),
        )
      },
      { rootMargin: '600px' },
    )
    io.observe(ref.current)
    return () => {
      alive = false
      io.disconnect()
    }
  }, [url, source, page.index])

  const turn = { transform: `rotate(${page.rotation}deg)` }
  // A photo's shape is known before it is drawn, so its blank sheet has it. A PDF's isn't: most are A4 or near it.
  const { width: w, height: h } = source
  const blank = w && h ? { ...turn, width: `${Math.min(1, w / h) * 100}%`, height: `${Math.min(1, h / w) * 100}%` } : turn
  if (url)
    return (
      <>
        {arriving && <div className="sheet is-blank is-leaving" style={blank} aria-hidden="true" onAnimationEnd={() => setArriving(false)} />}
        <img src={url} alt="" draggable={false} className={arriving ? 'sheet is-arriving' : 'sheet'} style={turn} />
      </>
    )
  return (
    <div ref={ref} className="sheet is-blank grid place-items-center text-xs text-[var(--on-paper-muted)]" style={blank}>
      {failed ? 'Preview unavailable' : null}
    </div>
  )
}
