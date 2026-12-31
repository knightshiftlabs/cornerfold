// Type to run any tool. Opens with Ctrl-K or ⌘-K, from anywhere. Before any file is added it lists the tools and opens
// the one you pick with the file chooser; with pages open it runs the tool there and then, like the Tools menu and the
// rail, which it shares its list with. One box, every tool, no hunting through a menu.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { exportPdf, pickFiles } from '../lib/actions'
import { useCommand } from '../lib/command'
import { growFrom } from '../lib/motion'
import { usePrefs } from '../lib/prefs'
import { chooseRoute, GROUPS, ROUTES } from '../lib/routes'
import { useStore } from '../lib/store'
import { filterGroups } from '../lib/toolSearch'
import { begin, GROUP_COLOR, ROUTE_ICONS, tileStyle } from './ToolList'
import { useToolGroups, type ToolItem } from './toolGroups'
import { ArrowDownToLine, CornerDownLeft, Palette, Plus, Search } from './icons'

interface Command extends ToolItem {
  color: string
}
interface Group {
  name: string
  items: Command[]
}

/** The commands available right now, grouped: the tools, plus a few things the top bar does. */
function useCommands(): Group[] {
  const toolGroups = useToolGroups()
  const hasPages = useStore((s) => s.pages.length > 0)
  const busy = useStore((s) => !!s.busy)
  const setAppearance = usePrefs((s) => s.setOpen)

  return useMemo(() => {
    const appearance: Command = { icon: Palette, label: 'Appearance…', hint: 'Theme, accent and more', keywords: 'theme dark light settings', color: '#4a6fd6', run: () => setAppearance(true) }
    if (!hasPages) {
      const byGroup: Group[] = GROUPS.map((name) => ({
        name,
        items: ROUTES.filter((r) => r.group === name).map(
          (r): Command => ({ icon: ROUTE_ICONS[r.path], label: r.name, hint: r.blurb, keywords: r.path.slice(1), color: GROUP_COLOR[name], run: () => (chooseRoute(r), begin(r)) }),
        ),
      }))
      return [...byGroup, { name: 'General', items: [appearance] }]
    }
    const tools: Group[] = toolGroups.filter((g) => !g.menuOnly).map((g) => ({ name: g.name, items: g.items.map((i): Command => ({ ...i, color: g.color })) }))
    const general: Group = {
      name: 'General',
      items: [
        { icon: Plus, label: 'Add files', keywords: 'open import more', color: '#4a6fd6', run: pickFiles },
        { icon: ArrowDownToLine, label: 'Export', hint: 'Save the result', keywords: 'save download pdf', color: '#4a6fd6', disabled: busy, run: exportPdf },
        appearance,
      ],
    }
    return [...tools, general]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPages, busy, toolGroups])
}

export function CommandPalette() {
  const open = useCommand((s) => s.open)
  const hide = useCommand((s) => s.hide)
  const all = useCommands()
  const [query, setQuery] = useState('')
  const groups = filterGroups(all, query)
  const flat = groups.flatMap((g) => g.items)
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  // A fresh box each time it opens.
  useLayoutEffect(() => {
    if (open) {
      setQuery('')
      setActive(0)
      input.current?.focus()
      growFrom(box.current, useCommand.getState().from)
    }
  }, [open])

  // Keep the active row in view as the arrows move it.
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, query])

  if (!open) return null

  const run = (c: Command | undefined) => {
    if (!c || c.disabled) return
    hide()
    c.run()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return (e.preventDefault(), hide())
    if (e.key === 'Enter') return (e.preventDefault(), run(flat[active]))
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    if (!flat.length) return
    // Step past disabled rows so Enter always lands on something that runs.
    const step = (from: number, dir: number) => {
      for (let i = 1; i <= flat.length; i++) {
        const at = (from + dir * i + flat.length * i) % flat.length
        if (!flat[at].disabled) return at
      }
      return from
    }
    if (e.key === 'ArrowDown') setActive((a) => step(a, 1))
    else if (e.key === 'ArrowUp') setActive((a) => step(a, -1))
    else if (e.key === 'Home') setActive(flat.findIndex((c) => !c.disabled) >= 0 ? flat.findIndex((c) => !c.disabled) : 0)
    else setActive(step(0, -1))
  }

  let index = -1
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-scrim p-3 pt-[12vh] backdrop-blur-[6px]" onMouseDown={(e) => e.target === e.currentTarget && hide()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label="Find a tool" className="pop-near solid flex max-h-[76vh] w-full max-w-xl flex-col rounded-[var(--r-panel)]">
        <div className="well m-2 flex items-center gap-2.5 rounded-[min(var(--r-ctl),14px)] px-3">
          <Search className="size-[18px] text-muted" aria-hidden="true" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-list"
            aria-activedescendant={flat[active] ? `command-${active}` : undefined}
            value={query}
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value)
              setActive(0)
            }}
            onKeyDown={onKey}
            placeholder="Search for a tool…"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-muted"
          />
          <kbd className="hidden rounded border border-line px-1.5 py-0.5 text-[0.7rem] font-semibold text-muted sm:block">esc</kbd>
        </div>
        <ul ref={list} id="command-list" role="listbox" aria-label="Tools" className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line p-2">
          {flat.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No tool matches “{query}”.</li>}
          {groups.map((group) => (
            <li key={group.name} role="group" aria-label={group.name}>
              <div className="px-3 pb-1 pt-2 text-xs font-semibold text-muted">{group.name}</div>
              <ul>
                {group.items.map((item) => {
                  index++
                  const i = index
                  const on = i === active
                  return (
                    <li
                      key={item.label}
                      id={`command-${i}`}
                      role="option"
                      aria-selected={on}
                      aria-disabled={item.disabled}
                      data-active={on}
                      onMouseMove={() => setActive(i)}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        run(item)
                      }}
                      className={`flex cursor-pointer items-center gap-3 rounded-[min(var(--r-ctl),14px)] px-2.5 py-2 ${item.disabled ? 'opacity-45' : ''} ${on ? 'bg-ink text-on-ink' : ''}`}
                    >
                      <span className="tile" style={tileStyle(item.color)} aria-hidden="true">
                        <item.icon className="size-[15px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{item.label}</span>
                        {item.hint && <span className={`block truncate text-xs ${on ? 'text-on-ink/80' : 'text-muted'}`}>{item.hint}</span>}
                      </span>
                      {on && <CornerDownLeft className="size-4 shrink-0 opacity-70" aria-hidden="true" />}
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  )
}
