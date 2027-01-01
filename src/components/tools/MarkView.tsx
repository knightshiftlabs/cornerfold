// What is put on a page, as the editor shows it: each thing where and as it will be in the exported file (markDraw.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { plain } from '../../lib/bytes'
import { HIGHLIGHT_COLOR, LINE_HEIGHT, NOTE_SIZE, PEN_COLOR, PEN_LOOK, PEN_WIDTH, areaBetween, arrowHead, type Mark, type MarkImage } from '../../lib/marks'
import { cssOf } from '../../lib/textLook'
import type { InkMark } from './MarkLook'

/** Marks that cover an area, and can be drawn by dragging from one corner to the other. */
export type AreaKind = 'redact' | 'highlight' | 'outline'
export const isArea = (kind: Mark['kind']): kind is AreaKind => kind === 'redact' || kind === 'highlight' || kind === 'outline'

/** What a thing on the page is called, in the editor and to screen readers. */
export const markName = (m: Mark, image?: MarkImage) =>
  m.kind === 'redact' ? 'box' : m.kind === 'image' ? (image?.picture ? 'picture' : 'signature') : m.kind === 'outline' && m.round ? 'circle' : m.kind === 'pen' ? (m.arrow ? 'arrow' : m.points.length === 2 ? 'line' : 'drawing') : m.kind
const label = (m: Mark, image?: MarkImage) => (m.kind === 'text' ? `Text: ${m.text || 'empty'}` : m.kind === 'note' ? `Note: ${m.text || 'empty'}` : m.kind === 'redact' ? 'Redaction' : markName(m, image).replace(/^./, (c) => c.toUpperCase()))

type Points = readonly (readonly [number, number])[]
/** A line through points on the screen, with a head if it is an arrow. */
function Stroke({ points, m, pt }: { points: Points; m: Pick<Extract<Mark, { kind: 'pen' }>, 'color' | 'thick' | 'opacity' | 'arrow'>; pt: number }) {
  const all = points.length > 1 ? points : [...points, ...points]
  const thick = (m.thick ?? PEN_WIDTH) * pt
  const to = all[all.length - 1]
  const sides = m.arrow ? arrowHead(all[all.length - 2], to, thick) : []
  const path = (list: Points) => list.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')
  return <path d={`${path(all)} ${sides.length ? path([sides[0], to, sides[1]]) : ''}`} fill="none" stroke={m.color ?? PEN_COLOR} strokeOpacity={m.opacity} strokeWidth={thick} strokeLinecap="round" strokeLinejoin="round" />
}
/** The look of a box, a circle, a highlight or a redaction. */
function Area({ m, pt, w, h }: { m: { kind: AreaKind; round?: boolean; color?: string; thick?: number; fill?: string; opacity?: number }; pt: number; w: number; h: number }) {
  if (m.kind === 'redact') return <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/85" />
  if (m.kind === 'highlight') return <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: m.color ?? HIGHLIGHT_COLOR }} />
  const line = { stroke: (m.thick ?? PEN_WIDTH) ? (m.color ?? PEN_COLOR) : 'none', strokeWidth: (m.thick ?? PEN_WIDTH) * pt, fill: m.fill ?? 'none', opacity: m.opacity }
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${w} ${h}`}>
      {m.round ? <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...line} /> : <rect width={w} height={h} {...line} />}
    </svg>
  )
}

/** What is being drawn, before the pointer lets go. */
export function Sketch({ mark, path, box, pt }: { mark: { kind: Mark['kind'] }; path: [number, number][]; box: [number, number]; pt: number }) {
  if (mark.kind === 'pen')
    return (
      <svg viewBox={`0 0 ${box[0]} ${box[1]}`} className="pointer-events-none absolute inset-0 z-20 size-full" aria-hidden="true">
        <Stroke points={path.map(([x, y]) => [x * box[0], y * box[1]] as const)} m={mark as Extract<Mark, { kind: 'pen' }>} pt={pt} />
      </svg>
    )
  const a = areaBetween(path[0], path[path.length - 1])
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute z-20 ${mark.kind === 'highlight' ? 'mix-blend-multiply' : ''}`} style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` }}>
      <Area m={mark as { kind: AreaKind }} pt={pt} w={a.w * box[0]} h={a.h * box[1]} />
    </div>
  )
}

export function MarkView(props: {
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
  onDone: (text: string) => void
  /** The click that opened this box is still going on: it does not end the typing. */
  opening: () => boolean
}) {
  const { mark: m, pt, selected, editing, box } = props
  const said = m.kind === 'text' || m.kind === 'note' ? m.text : ''
  const [text, setText] = useState(said)
  const area = useRef<HTMLTextAreaElement>(null)
  // Before the page is next drawn, not after: whatever is typed straight after the click belongs in the box. (An ordinary
  // effect waits for the drawing, and the first letter typed could be lost.)
  useLayoutEffect(() => {
    if (editing) area.current?.focus()
    else setText(said)
  }, [editing, said])
  const url = useMemo(() => (props.image ? URL.createObjectURL(new Blob([plain(props.image.bytes)], { type: props.image.mime })) : ''), [props.image])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  const ring = selected ? 'outline outline-2 outline-offset-2 outline-ink' : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-ink/60'
  const pos = { left: `${m.x * 100}%`, top: `${m.y * 100}%` }
  const common = {
    role: 'button',
    tabIndex: 0,
    'aria-label': `${label(m, props.image)}. Arrow keys move it, ${m.kind === 'note' ? 'Enter changes it' : 'plus and minus resize it'}, Delete removes it.`,
    'aria-pressed': selected,
    onPointerDown: (e: ReactPointerEvent) => props.onPointerDown(e, 'move'),
    onKeyDown: props.onKeyDown,
    onFocus: props.onFocus,
  } as const
  const corner = selected && <span aria-hidden="true" onPointerDown={(e) => props.onPointerDown(e, 'resize')} className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full border-2 border-white bg-ink" />
  const typing = {
    ref: area,
    value: text,
    onChange: (e: { currentTarget: { value: string } }) => setText(e.currentTarget.value),
    onBlur: () => {
      if (!props.opening()) return props.onDone(text)
      const back = () => area.current?.focus()
      queueMicrotask(back)
      setTimeout(back) // Safari takes it once more after that
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        e.stopPropagation()
        props.onDone(text)
      }
    },
    onPointerDown: (e: ReactPointerEvent) => e.stopPropagation(),
  }

  if (m.kind === 'note') {
    const size = NOTE_SIZE * pt
    // The words open towards the middle of the page, so that they don't run off it.
    const side = { [m.x > 0.5 ? 'right' : 'left']: 0, [m.y > 0.6 ? 'bottom' : 'top']: size + 6 }
    return (
      <div {...(editing ? {} : common)} onDoubleClick={props.onEdit} className={`absolute cursor-move ${selected || editing ? 'z-10' : ''} ${editing ? '' : ring}`} style={{ ...pos, width: size, height: size }}>
        <svg viewBox="0 0 20 20" className="pointer-events-none size-full" aria-hidden="true">
          <path d="M3 1.5h14q1.5 0 1.5 1.5v9q0 1.5-1.5 1.5H9L5 18v-4.5H3q-1.5 0-1.5-1.5V3q0-1.5 1.5-1.5z" fill="#f8cc40" stroke="#59470d" strokeLinejoin="round" />
          <path d="M5 5.3h10 M5 8.3h10 M5 11.1h6" stroke="#59470d" />
        </svg>
        {editing ? (
          <textarea {...typing} aria-label="What the note says" rows={4} maxLength={4000} placeholder="Write a note" className="absolute z-10 w-60 resize-none rounded-lg border border-[#59470d]/40 bg-[#fff3c4] p-2 text-sm leading-snug text-[#33290a] shadow-lg outline-none" style={side} />
        ) : (
          selected && m.text && (
            <p aria-hidden="true" className="pointer-events-none absolute z-10 line-clamp-6 w-max max-w-60 whitespace-pre-wrap rounded-lg border border-[#59470d]/40 bg-[#fff3c4] p-2 text-sm leading-snug text-[#33290a] shadow-lg" style={side}>
              {m.text}
            </p>
          )
        )}
      </div>
    )
  }
  if (m.kind === 'text') {
    const size = m.size * pt
    const look = { ...cssOf(m.look ?? PEN_LOOK), fontSize: size, lineHeight: LINE_HEIGHT, textAlign: m.align, textDecoration: m.underline ? 'underline' : undefined, opacity: m.opacity }
    const behind = m.fill ? { background: m.fill, boxShadow: `${size * 0.2}px 0 0 ${m.fill}, -${size * 0.2}px 0 0 ${m.fill}` } : {}
    if (editing)
      return (
        <textarea
          {...typing}
          aria-label="Text to add"
          rows={Math.max(1, text.split('\n').length)}
          placeholder="Type here"
          className="absolute z-10 min-w-24 resize-none overflow-hidden rounded-[2px] border border-ink bg-white/90 p-0 outline-none"
          style={{ ...pos, ...look, opacity: 1, width: `${Math.max(8, Math.min(90, Math.max(...text.split('\n').map((l) => l.length), 10) * 0.6 * size + 8))}px` }}
        />
      )
    return (
      <div {...common} onDoubleClick={props.onEdit} className={`absolute cursor-move select-none whitespace-pre ${ring}`} style={{ ...pos, ...look, ...behind }}>
        {m.text}
      </div>
    )
  }
  if ('w' in m) {
    const [w, h] = [m.w * box[0], m.h * box[1]]
    return (
      <div {...common} className={`absolute cursor-move ${m.kind === 'highlight' ? 'mix-blend-multiply' : ''} ${ring}`} style={{ ...pos, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}>
        {m.kind === 'image' ? (
          url && <img src={url} alt="" draggable={false} className="pointer-events-none size-full" style={{ opacity: m.opacity }} />
        ) : m.kind === 'pen' ? (
          <svg viewBox={`0 0 ${w} ${h}`} className="pointer-events-none size-full overflow-visible" aria-hidden="true">
            <Stroke points={m.points.map(([x, y]) => [x * w, y * h] as const)} m={m} pt={pt} />
          </svg>
        ) : (
          <Area m={m} pt={pt} w={w} h={h} />
        )}
        {corner}
      </div>
    )
  }
  const s = m.size * pt
  return (
    <div {...common} className={`absolute cursor-move ${ring}`} style={{ ...pos, width: s, height: s }}>
      <svg viewBox="0 0 1 1" className="pointer-events-none size-full" aria-hidden="true" stroke={m.color ?? PEN_LOOK.color} strokeWidth="0.12" strokeLinecap="round" strokeLinejoin="round" fill="none">
        {m.kind === 'tick' ? <polyline points="0.1,0.55 0.4,0.85 0.92,0.12" /> : <path d="M0.15,0.15 L0.85,0.85 M0.85,0.15 L0.15,0.85" />}
      </svg>
      {corner}
    </div>
  )
}
