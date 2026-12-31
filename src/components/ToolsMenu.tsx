import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Search, Wrench } from './icons'
import { leave } from '../lib/motion'
import { filterGroups } from '../lib/toolSearch'
import { Button } from './ui'
import { tileStyle } from './ToolList'
import { useToolGroups } from './toolGroups'

/** Every tool, for screens too narrow for the tool rail: phones and tablets. */
export function ToolsMenu() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const all = useToolGroups()
  const groups = filterGroups(all, query)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  // Where the button is, so the dropdown can sit under it on tablets.
  const [anchor, setAnchor] = useState<{ top: number; right: number; from: string } | null>(null)

  const close = (refocus = true) => {
    if (open) leave(panel.current, window.matchMedia('(min-width: 640px)').matches ? anchor?.from : undefined)
    setOpen(false)
    if (refocus) root.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus()
  }

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = root.current?.getBoundingClientRect()
      if (r) setAnchor({ top: r.bottom + 8, right: window.innerWidth - r.right, from: `calc(100% - ${r.width / 2}px) -8px` })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  useEffect(() => {
    if (!open) return
    const items = () => [...(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])]
      // On wider screens the phone-only items are hidden, so the arrow keys skip them.
      .filter((el) => !(el.hasAttribute('data-phone-only') && window.matchMedia('(min-width: 640px)').matches))
    // With a keyboard at hand, typing finds a tool straight away. On a touch screen, focusing the search would put the
    // keyboard over half the list, so it waits to be tapped.
    if (window.matchMedia('(pointer: fine)').matches) search.current?.focus()
    else items()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return (e.preventDefault(), e.stopPropagation(), close())
      if (e.key === 'Tab') return close(false)
      const list = items()
      const inSearch = document.activeElement === search.current
      const at = list.indexOf(document.activeElement as HTMLElement)
      // In the search box, Enter runs the first match, and Home and End move the cursor as usual.
      if (inSearch && e.key === 'Enter') return (e.preventDefault(), list[0]?.click())
      const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? (at <= 0 ? -1 : at - 1) : !inSearch && e.key === 'Home' ? 0 : !inSearch && e.key === 'End' ? list.length - 1 : null
      if (to === null) return
      e.preventDefault()
      if (to === -1) return search.current?.focus()
      list[(to + list.length) % list.length]?.focus()
    }
    const onPointer = (e: PointerEvent) => !root.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node) && close(false)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div ref={root} className="relative lg:hidden">
      <Button
        onClick={() => {
          if (open) return close()
          setQuery('')
          setOpen(true)
        }} className="max-sm:px-2.5" aria-label="Tools" aria-haspopup="menu" aria-expanded={open}>
        <Wrench />
        <span className="hidden sm:inline">Tools</span>
      </Button>
      {open &&
        // Drawn at the top of the page, not inside the toolbar: the toolbar's frosted-glass blur would
        // otherwise become the frame that "fixed" is measured from, and on phones the menu would open off screen.
        createPortal(
          <>
            <div className="fixed inset-0 z-50 bg-scrim sm:hidden" aria-hidden="true" />
            <div
              ref={panel}
              style={anchor && window.matchMedia('(min-width: 640px)').matches ? { top: anchor.top, right: anchor.right, transformOrigin: anchor.from } : undefined}
              className="pop-in fixed inset-x-2 bottom-2 z-50 flex max-h-[80dvh] flex-col solid rounded-[var(--r-panel)] sm:inset-x-auto sm:bottom-auto sm:max-h-[calc(100dvh-6rem)] sm:w-80"
            >
              <label className="well m-2 flex items-center gap-2 rounded-[min(var(--r-ctl),14px)] px-2.5 focus-within:border-ink">
                <Search className="size-4 text-muted" aria-hidden="true" />
                <span className="sr-only">Find a tool</span>
                <input
                  ref={search}
                  type="search"
                  value={query}
                  onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                  placeholder="Find a tool"
                  autoComplete="off"
                  enterKeyHint="go"
                  className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-muted"
                />
              </label>
              <div role="menu" aria-label="Tools" className="overflow-y-auto border-t border-line p-2 pt-1">
                {groups.length === 0 && <p className="px-3 py-4 text-sm text-muted">No tool matches “{query}”.</p>}
                {groups.map((group) => (
                  <div key={group.name} role="group" aria-label={group.name} className={`py-1 ${group.menuOnly ? 'sm:hidden' : ''}`}>
                    <div className="px-3 pb-1 pt-2 text-xs font-semibold text-muted">{group.name}</div>
                    {group.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        data-phone-only={group.menuOnly || undefined}
                        onClick={() => {
                          close(false)
                          item.run()
                        }}
                        className="group flex w-full items-center gap-3 rounded-[min(var(--r-ctl),14px)] px-2.5 py-2 text-left outline-none hover:bg-ink hover:text-on-ink focus-visible:bg-ink focus-visible:text-on-ink disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-inherit"
                      >
                        <span className="tile" style={tileStyle(group.color)} aria-hidden="true">
                          <item.icon className="size-[15px]" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">{item.label}</span>
                          {item.hint && <span className="block text-xs text-muted group-hover:text-on-ink group-focus-visible:text-on-ink">{item.hint}</span>}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  )
}
