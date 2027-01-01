// The choices for what is selected in the editor, or about to be put on the page: its font, colours, lines and layer.
import type { ReactNode } from 'react'
import { AlignCenter, AlignLeft, AlignRight, BringForward, Copy, CopyPlus, EditText, Minus, Plus, SendBack, Trash2, Underline } from '../icons'
import { HIGHLIGHT_COLOR, PEN_COLOR, PEN_LOOK, PEN_WIDTH, type FieldMark, type Mark } from '../../lib/marks'
import { COLORS, FAMILIES, type Family, type TextLook } from '../../lib/textLook'
import { Button } from '../ui'

export type InkMark = Exclude<Mark, FieldMark>
/** What can be chosen for each kind. Kept while Cornerfold is open, so the next one looks like the last. */
export type Style = { look?: TextLook; underline?: boolean; align?: 'left' | 'center' | 'right'; size?: number; color?: string; thick?: number; fill?: string; opacity?: number }

const MARKERS = [
  { value: HIGHLIGHT_COLOR, name: 'Yellow' },
  { value: '#8ef0a0', name: 'Green' },
  { value: '#8fd3ff', name: 'Blue' },
  { value: '#ffb0d0', name: 'Pink' },
  { value: '#ffc27a', name: 'Orange' },
]
/** The ones used most; any other is behind the last one. */
export const FEW = COLORS.filter((c) => ['Black', 'Red', 'Green', 'Blue'].includes(c.name))
export const toggle = (on: boolean | undefined) => `grid size-9 shrink-0 place-items-center rounded-lg border text-sm outline-none focus-visible:ring-2 focus-visible:ring-ink [&_svg]:size-4 ${on ? 'border-ink bg-ink text-on-ink' : 'border-line hover:bg-desk-2'}`
export const select = 'h-9 shrink-0 rounded-lg border border-line bg-desk px-2 text-sm text-fg outline-none focus-visible:ring-2 focus-visible:ring-ink'

export function Swatches({ label, value, onChange, list = FEW, none }: { label: string; value: string | undefined; onChange: (c: string | undefined) => void; list?: { value: string; name: string }[]; none?: string }) {
  const own = value !== undefined && !list.some((c) => c.value === value)
  const ring = (is: boolean) => `size-6 shrink-0 rounded-full border border-black/20 outline-offset-2 ${is ? 'outline-2 outline-ink' : 'focus-visible:outline-2 focus-visible:outline-ink'}`
  return (
    <span role="group" aria-label={label} className="flex shrink-0 items-center gap-1.5">
      <span className="text-xs text-muted">{label}</span>
      {none && <button type="button" aria-label={`${label}: ${none}`} title={none} aria-pressed={value === undefined} onClick={() => onChange(undefined)} className={ring(value === undefined)} style={{ background: 'linear-gradient(135deg, #fff 45%, #c81e1e 45% 55%, #fff 55%)' }} />}
      {list.map((c) => (
        <button key={c.value} type="button" aria-label={`${label}: ${c.name}`} title={c.name} aria-pressed={c.value === value} onClick={() => onChange(c.value)} className={ring(c.value === value)} style={{ background: c.value }} />
      ))}
      <label title="Another colour" className={`${ring(own)} relative overflow-hidden`} style={{ background: own ? value : 'conic-gradient(#e11d48,#f59e0b,#22c55e,#0ea5e9,#8b5cf6,#e11d48)' }}>
        <span className="sr-only">{label}: another colour</span>
        <input type="color" value={value ?? '#ffffff'} onChange={(e) => onChange(e.currentTarget.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
      </label>
    </span>
  )
}
/** A row that is always as high, so that the page under it stays where it is. */
export const BAR = 'flex min-h-[3.0625rem] shrink-0 items-center gap-3 overflow-x-auto [scrollbar-width:none] border-b border-line bg-desk px-3 py-1.5 sm:px-6'
export const Gap = () => <span aria-hidden="true" className="h-6 w-px shrink-0 bg-line" />

export function MarkLook({ mark: m, name, onStyle, actions }: {
  /** The one selected, or one like it that is about to be put on the page. */
  mark: InkMark
  name: string
  onStyle: (s: Style) => void
  /** For the one selected. */
  actions?: { smaller: () => void; larger: () => void; front: () => void; back: () => void; twice: () => void; others?: () => void; remove: () => void; edit?: () => void }
}) {
  const groups: ReactNode[] = []
  const see = 'opacity' in m || m.kind === 'text' || m.kind === 'image' || m.kind === 'outline' || m.kind === 'pen' ? ((m as { opacity?: number }).opacity ?? 1) : null
  if (m.kind === 'text') {
    const look = m.look ?? PEN_LOOK
    groups.push(
      <select key="font" aria-label="Font" className={select} value={look.family} onChange={(e) => onStyle({ look: { ...look, family: e.currentTarget.value as Family } })}>
        {FAMILIES.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>,
      <span key="style" className="flex shrink-0 gap-1">
        <button type="button" aria-label="Bold" aria-pressed={!!look.bold} className={`${toggle(look.bold)} font-bold`} onClick={() => onStyle({ look: { ...look, bold: !look.bold } })}>
          B
        </button>
        <button type="button" aria-label="Italic" aria-pressed={!!look.italic} className={`${toggle(look.italic)} font-serif italic`} onClick={() => onStyle({ look: { ...look, italic: !look.italic } })}>
          I
        </button>
        <button type="button" aria-label="Underline" aria-pressed={!!m.underline} className={toggle(m.underline)} onClick={() => onStyle({ underline: !m.underline })}>
          <Underline />
        </button>
      </span>,
      <label key="size" className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
        Size
        <input type="number" min={4} max={200} step={1} value={m.size} onChange={(e) => Number(e.currentTarget.value) >= 4 && onStyle({ size: Math.min(200, Number(e.currentTarget.value)) })} className={`${select} w-16 tabular-nums`} />
      </label>,
      <Swatches key="colour" label="Colour" value={look.color} onChange={(color) => onStyle({ look: { ...look, color: color! } })} list={[{ value: PEN_LOOK.color, name: 'Ink' }, ...FEW]} />,
      <Swatches key="behind" label="Behind" none="Nothing" value={m.fill} onChange={(fill) => onStyle({ fill })} list={[{ value: '#ffffff', name: 'White' }, { value: HIGHLIGHT_COLOR, name: 'Yellow' }]} />,
    )
    if (m.text.includes('\n'))
      groups.push(
        <span key="align" className="flex shrink-0 gap-1">
          {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([v, Icon]) => (
            <button key={v} type="button" aria-label={`Line up ${v === 'center' ? 'in the middle' : `on the ${v}`}`} aria-pressed={(m.align ?? 'left') === v} className={toggle((m.align ?? 'left') === v)} onClick={() => onStyle({ align: v })}>
              <Icon />
            </button>
          ))}
        </span>,
      )
  } else if (m.kind === 'highlight') groups.push(<Swatches key="colour" label="Colour" value={m.color ?? HIGHLIGHT_COLOR} onChange={(color) => onStyle({ color })} list={MARKERS} />)
  else if (m.kind === 'tick' || m.kind === 'cross') groups.push(<Swatches key="colour" label="Colour" value={m.color ?? PEN_LOOK.color} onChange={(color) => onStyle({ color })} list={[{ value: PEN_LOOK.color, name: 'Ink' }, ...FEW]} />)
  else if (m.kind === 'pen' || m.kind === 'outline') {
    groups.push(
      <Swatches key="colour" label="Line" value={m.color ?? PEN_COLOR} onChange={(color) => onStyle({ color })} list={[{ value: PEN_COLOR, name: 'Red' }, ...COLORS.filter((c) => c.name !== 'Red')].slice(0, m.kind === 'outline' ? 6 : 9)} />,
      <label key="thick" className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
        Thickness
        <select className={select} value={String(m.thick ?? PEN_WIDTH)} onChange={(e) => onStyle({ thick: Number(e.currentTarget.value) })}>
          {m.kind === 'outline' && <option value="0">No line</option>}
          {[0.5, 1, 2, 3, 4, 6, 10, 16].map((n) => (
            <option key={n} value={n}>
              {n} pt
            </option>
          ))}
        </select>
      </label>,
    )
    if (m.kind === 'outline') groups.push(<Swatches key="fill" label="Fill" none="Empty" value={m.fill} onChange={(fill) => onStyle({ fill })} list={[{ value: '#ffffff', name: 'White' }, { value: HIGHLIGHT_COLOR, name: 'Yellow' }, ...FEW]} />)
  }
  if (see !== null)
    groups.push(
      <label key="see" className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
        Solid
        <select className={select} value={String(see)} onChange={(e) => onStyle({ opacity: e.currentTarget.value === '1' ? undefined : Number(e.currentTarget.value) })}>
          {[1, 0.75, 0.5, 0.25].map((n) => (
            <option key={n} value={n}>
              {n * 100}%
            </option>
          ))}
        </select>
      </label>,
    )
  const sized = m.kind !== 'note'
  if (!sized) groups.push(<p key="note" className="text-xs text-muted">A real comment in the exported file: whoever opens it can read it.</p>)
  return (
    <div role="toolbar" aria-label={actions ? 'Selected item' : `How the next ${name} looks`} className={BAR} onPointerDown={(e) => e.stopPropagation()}>
      {actions && (
        <span className="flex shrink-0 items-center gap-0.5">
          {actions.edit && (
            <Button aria-label="Change the words" title="Change the words" className="!h-9 !px-2.5" onClick={actions.edit}>
              <EditText />
            </Button>
          )}
          {sized && (
            <>
              <Button aria-label="Smaller" title="Smaller" className="!h-9 !px-2.5" onClick={actions.smaller}>
                <Minus />
              </Button>
              <Button aria-label="Larger" title="Larger" className="!h-9 !px-2.5" onClick={actions.larger}>
                <Plus />
              </Button>
            </>
          )}
          <Button aria-label="Duplicate" title="Duplicate" className="!h-9 !px-2.5" onClick={actions.twice}>
            <CopyPlus />
          </Button>
          <Button aria-label={`Put this ${name} on other pages`} title="Put on other pages" className="!h-9 !px-2.5" onClick={actions.others} disabled={!actions.others}>
            <Copy />
          </Button>
          <Button aria-label="Bring to the front" title="Bring to the front" className="!h-9 !px-2.5" onClick={actions.front}>
            <BringForward />
          </Button>
          <Button aria-label="Send to the back" title="Send to the back" className="!h-9 !px-2.5" onClick={actions.back}>
            <SendBack />
          </Button>
          <Button aria-label="Remove" title="Remove" className="!h-9 !px-2.5" onClick={actions.remove}>
            <Trash2 />
          </Button>
        </span>
      )}
      {groups.map((g, i) => [(i > 0 || actions) && <Gap key={`gap${i}`} />, g])}
    </div>
  )
}
