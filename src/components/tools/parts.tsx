// Small form pieces shared by the tool panels.
import { useEffect, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react'
import { Check } from '../icons'
import { getThumb, pdfPageSize, peekThumb } from '../../lib/pdf'
import { parseRanges } from '../../lib/ranges'
import { useStore, type Page } from '../../lib/store'

import { COLORS, FAMILIES, cssOf, type Family, type TextLook } from '../../lib/textLook'

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <p id={`${id}-note`} role="alert" className="mt-2 flex items-start gap-2 text-sm font-medium">
          <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-note`} aria-live="polite" className="mt-2 text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function TextInput({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      className={`h-12 w-full rounded-2xl border border-line bg-paper px-4 text-base outline-none focus:border-ink ${className}`}
      {...rest}
    />
  )
}

/** One choice out of a few, as a row of buttons. Arrow keys move between them. */
export function Choices<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
            if (!step) return
            e.preventDefault()
            const next = options[(i + step + options.length) % options.length]
            onChange(next.value)
            ;(e.currentTarget.parentElement?.children[(i + step + options.length) % options.length] as HTMLElement)?.focus()
          }}
          className={`h-10 rounded-full border px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ink ${o.value === value ? 'border-ink bg-ink text-on-ink' : 'border-line hover:bg-desk-2'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Which pages a tool will use: the selected ones, or all of them. */
export function useScope() {
  const total = useStore((s) => s.pages.length)
  const chosen = useStore((s) => s.selected.size)
  return { count: chosen || total, label: chosen ? `the ${chosen} ${chosen === 1 ? 'page' : 'pages'} you selected` : total === 1 ? 'the page' : `all ${total} pages` }
}

/** The font, weight and colour of words put on a page. */
export function LookPicker({ look, onChange }: { look: TextLook; onChange: (l: TextLook) => void }) {
  const own = !COLORS.some((c) => c.value === look.color)
  const toggle = 'grid size-10 place-items-center rounded-full border text-base outline-none focus-visible:ring-2 focus-visible:ring-ink'
  const on = (is: boolean | undefined) => (is ? 'border-ink bg-ink text-on-ink' : 'border-line hover:bg-desk-2')
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-sm font-semibold">Font</div>
        <div className="flex flex-wrap gap-2">
          <Choices<Family> label="Font" value={look.family} onChange={(family) => onChange({ ...look, family })} options={FAMILIES} />
          <button type="button" aria-label="Bold" aria-pressed={!!look.bold} onClick={() => onChange({ ...look, bold: !look.bold })} className={`${toggle} font-bold ${on(look.bold)}`}>
            B
          </button>
          <button type="button" aria-label="Italic" aria-pressed={!!look.italic} onClick={() => onChange({ ...look, italic: !look.italic })} className={`${toggle} italic ${on(look.italic)}`} style={{ fontFamily: cssOf({ ...look, family: 'serif' }).fontFamily }}>
            I
          </button>
        </div>
      </div>
      <ColorPicker color={look.color} onChange={(color) => onChange({ ...look, color })} own={own} />
    </div>
  )
}

/** A few colours that print well, and any other. */
export function ColorPicker({ color, onChange, own = !COLORS.some((c) => c.value === color), label = 'Colour' }: { color: string; onChange: (c: string) => void; own?: boolean; label?: string }) {
  const ring = (is: boolean) => `grid size-8 place-items-center rounded-full border border-black/15 outline-offset-2 ${is ? 'outline-2 outline-ink' : 'focus-visible:outline-2 focus-visible:outline-ink'}`
  return (
    <div>
      <div className="mb-1.5 text-sm font-semibold">{label}</div>
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2.5">
        {COLORS.map((c) => (
          <button key={c.value} type="button" aria-label={c.name} aria-pressed={c.value === color} title={c.name} onClick={() => onChange(c.value)} className={ring(c.value === color)} style={{ background: c.value }}>
            {c.value === color && <Check className="size-4 text-white" aria-hidden="true" />}
          </button>
        ))}
        <label className={`${ring(own)} relative overflow-hidden`} title="Another colour" style={{ background: own ? color : 'conic-gradient(#e11d48,#f59e0b,#22c55e,#0ea5e9,#8b5cf6,#e11d48)' }}>
          <span className="sr-only">Another colour</span>
          <input type="color" value={color} onInput={(e) => onChange(e.currentTarget.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
        </label>
      </div>
    </div>
  )
}

/** A number that is easier to drag than to type. */
export function Slider({ id, label, value, min, max, step = 1, unit = '', onChange }: { id: string; label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <div>
      <label htmlFor={id} className="flex items-baseline justify-between text-sm font-semibold">
        {label}
        <span className="font-normal text-muted tabular-nums">
          {value}
          {unit}
        </span>
      </label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onInput={(e) => onChange(Number(e.currentTarget.value))} className="range mt-2" style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as CSSProperties} />
    </div>
  )
}

export interface PagesChoice {
  which: 'all' | 'rest' | 'some'
  text: string
}
export const ALL_PAGES: PagesChoice = { which: 'all', text: '' }
/** The pages meant, counted from 0; undefined for all of them. */
export function pagesOf(c: PagesChoice, count: number): { only?: number[]; error?: string } {
  if (c.which === 'all') return {}
  if (c.which === 'rest') return { only: Array.from({ length: Math.max(0, count - 1) }, (_, i) => i + 1) }
  try {
    return { only: parseRanges(c.text, count) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
export function PagesPicker({ id, value, count, onChange }: { id: string; value: PagesChoice; count: number; onChange: (c: PagesChoice) => void }) {
  if (count < 2) return null
  const { error } = pagesOf(value, count)
  return (
    <div>
      <div className="mb-1.5 text-sm font-semibold">Which pages</div>
      <Choices<PagesChoice['which']> label="Which pages" value={value.which} onChange={(which) => onChange({ ...value, which })} options={[{ value: 'all', label: 'All' }, { value: 'rest', label: 'All but the first' }, { value: 'some', label: 'Choose' }]} />
      {value.which === 'some' && (
        <div className="mt-3">
          <Field id={id} label="Page numbers" error={value.text.trim() ? error : null} hint="For example 2-9, 12. They count from the first page you are exporting.">
            <TextInput id={id} placeholder="2-9, 12" value={value.text} aria-describedby={`${id}-note`} aria-invalid={!!value.text.trim() && !!error} onInput={(e) => onChange({ ...value, text: e.currentTarget.value })} />
          </Field>
        </div>
      )}
    </div>
  )
}

/** The pages a tool will use, in order. */
export function useTargets(): Page[] {
  const pages = useStore((s) => s.pages)
  const selected = useStore((s) => s.selected)
  return selected.size ? pages.filter((p) => selected.has(p.id)) : pages
}

/** A small picture of a page as it will be seen, with something drawn over it: `over` gets its size in points, and how many pixels a point is. */
export function PagePreview({ page, over, under, most = innerWidth < 640 ? [150, 150] : [190, 250], label }: { page: Page | undefined; over: (size: [number, number], scale: number) => ReactNode; under?: boolean; most?: [number, number]; /** For one with something on it to use. */ label?: string }) {
  const source = useStore((s) => (page ? s.sources[page.sourceId] : undefined))
  const [url, setUrl] = useState<string | null>(null)
  const [size, setSize] = useState<[number, number]>([595, 842])
  useEffect(() => {
    if (!page || !source) return
    let alive = true
    setUrl(peekThumb(page.sourceId, page.index))
    getThumb(source, page.index).then((u) => alive && setUrl(u), () => {})
    if (source.kind === 'image') setSize([(source.width ?? 595) * 0.75, (source.height ?? 842) * 0.75])
    else pdfPageSize(source, page.index).then((s) => alive && setSize(s), () => {})
    return () => void (alive = false)
  }, [page?.id, page?.sourceId, page?.index])
  const turned = Math.abs(((page?.rotation ?? 0) / 90) % 2) === 1
  const [w, h] = turned ? [size[1], size[0]] : size
  const scale = Math.min(most[0] / w, most[1] / h)
  const [bw, bh] = [w * scale, h * scale]
  const [iw, ih] = turned ? [bh, bw] : [bw, bh]
  return (
    <div {...(label ? { role: 'group', 'aria-label': label } : { 'aria-hidden': true })} className="relative mx-auto shrink-0 overflow-hidden rounded-[4px] border border-line bg-white shadow-sm" style={{ width: bw, height: bh, isolation: 'isolate' }}>
      {url && <img src={url} alt="" draggable={false} className="absolute max-w-none" style={{ width: iw, height: ih, left: (bw - iw) / 2, top: (bh - ih) / 2, transform: `rotate(${page?.rotation ?? 0}deg)`, mixBlendMode: under ? 'multiply' : undefined, zIndex: under ? 1 : 0 }} />}
      <div className="absolute inset-0" style={{ zIndex: under ? 0 : 1 }}>
        {over([w, h], scale)}
      </div>
    </div>
  )
}
