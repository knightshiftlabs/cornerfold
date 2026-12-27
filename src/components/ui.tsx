import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode, type RefObject } from 'react'
import { X } from './icons'

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost'; size?: 'md' | 'lg' }

export function Button({ variant = 'ghost', size = 'md', className = '', ...rest }: Props) {
  const base =
    'inline-flex items-center justify-center gap-2 whitespace-nowrap font-semibold rounded-[var(--r-ctl)] select-none transition-[background-color,transform,filter] duration-100 active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&_svg]:size-[1.1em] [&_svg]:shrink-0'
  const sizes = size === 'lg' ? 'h-14 px-8 text-lg' : 'h-10 px-4 text-[0.92rem] max-sm:h-9 max-sm:px-3 max-sm:text-[0.875rem]'
  const look = variant === 'primary' ? 'btn-primary' : 'btn-ghost text-fg'
  return <button type="button" className={`${base} ${sizes} ${look} ${className}`} {...rest} />
}

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid place-items-center size-10 max-sm:size-9 rounded-[var(--r-ctl)] text-fg [@media(hover:hover)_and_(pointer:fine)]:hover:bg-fg/10 active:scale-[0.94] transition-[background-color,transform] duration-100 disabled:opacity-35 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&_svg]:size-[18px] ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

/** The mark: a page with its corner folded over in the accent. */
export function Mark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 28" className={className} aria-hidden="true">
      <path d="M2.5 1h12.6L23 8.9v16.6a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 1 25.5v-23A1.5 1.5 0 0 1 2.5 1z" fill="var(--mark)" />
      <path d="M15.1 1v6.4a1.5 1.5 0 0 0 1.5 1.5H23z" fill="var(--hi)" />
    </svg>
  )
}

/** On small screens with a busy toolbar, `compact` shows just the mark. */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Mark className="h-7 w-6" />
      <span className={`wordmark ${compact ? 'hidden sm:inline' : ''}`}>Cornerfold</span>
    </span>
  )
}

/** What makes a box a dialog: focus goes into it when it opens, Tab stays inside it, and Escape closes it. */
export function useDialog(panel: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const el = panel.current!
    ;(el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return e.preventDefault(), close.current()
      if (e.key !== 'Tab') return
      const items = [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select, textarea, a[href]')].filter(
        (i) => i === document.activeElement || (i.offsetParent !== null && getComputedStyle(i).visibility !== 'hidden'),
      )
      if (!items.length) return
      // The button that had focus may be gone, with the part of the dialog it was in.
      if (!el.contains(document.activeElement)) return e.preventDefault(), items[0].focus()
      const [first, last] = [items[0], items[items.length - 1]]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) e.preventDefault(), last.focus()
      else if (!e.shiftKey && document.activeElement === last) e.preventDefault(), first.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * The shell every tool panel shares: a dialog that takes focus when it opens, keeps Tab inside it, and
 * closes with Escape, its close button, or a click outside. On phones it rises from the bottom.
 */
export function Sheet({ title, intro, onClose, children, footer, wide }: { title: string; intro?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  useDialog(panel, onClose)

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-scrim backdrop-blur-[6px] sm:items-center sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        className={`toast-in-up solid max-h-[92dvh] w-full overflow-y-auto rounded-t-[var(--r-panel)] p-5 outline-none sm:rounded-[var(--r-panel)] sm:p-7 ${wide ? 'max-w-4xl' : 'max-w-lg'}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="sheet-title" className="display text-[1.75rem] leading-tight">
              {title}
            </h2>
            {intro && <p className="mt-1 text-sm text-muted">{intro}</p>}
          </div>
          <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-1 shrink-0">
            <X />
          </IconButton>
        </div>
        <div className="mt-5">{children}</div>
        {footer && (
          // Stays at the foot of the sheet while a long list scrolls, so its buttons never end up out of sight on a phone.
          // Browsers pin it inside the sheet's padding, hence the negative offsets: without them, words scroll past below it.
          <div className="sticky -bottom-5 -mx-5 -mb-5 mt-4 flex flex-wrap justify-end gap-2 bg-[var(--glass-bg)] px-5 pb-5 pt-3 sm:-bottom-7 sm:-mx-7 sm:-mb-7 sm:px-7 sm:pb-7">{footer}</div>
        )}
      </div>
    </div>
  )
}
