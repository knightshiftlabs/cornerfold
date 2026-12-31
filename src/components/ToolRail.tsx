// On wider screens, every tool stays in view beside the pages, instead of behind a menu. It folds down to its icons
// for more room, and remembers that choice.
import { ChevronLeft, ChevronRight, Search } from './icons'
import { MOD } from '../lib/actions'
import { useCommand } from '../lib/command'
import { usePrefs } from '../lib/prefs'
import { tileStyle } from './ToolList'
import { useToolGroups } from './toolGroups'

export function ToolRail() {
  const open = usePrefs((s) => s.look.rail)
  const set = usePrefs((s) => s.set)
  const groups = useToolGroups().filter((g) => !g.menuOnly)

  return (
    <nav
      aria-label="Tools"
      className={`glass fixed bottom-3 left-5 top-[5rem] z-30 hidden flex-col rounded-[var(--r-panel)] lg:flex ${open ? 'w-60' : 'w-[3.75rem]'}`}
    >
      <div className={`flex items-center px-2 pt-2 ${open ? 'justify-between pl-3.5' : 'justify-center'}`}>
        {open && <span className="text-sm font-semibold">Tools</span>}
        <button
          type="button"
          onClick={() => set('rail', !open)}
          aria-label={open ? 'Fold the tools to icons' : 'Show the tools’ names'}
          title={open ? 'Fold to icons' : 'Show names'}
          aria-expanded={open}
          className="grid size-9 place-items-center rounded-[min(var(--r-ctl),12px)] text-muted outline-none hover:bg-ink hover:text-on-ink focus-visible:bg-ink focus-visible:text-on-ink"
        >
          {open ? <ChevronLeft className="size-[18px]" /> : <ChevronRight className="size-[18px]" />}
        </button>
      </div>
      <button
        type="button"
        onClick={(e) => useCommand.getState().show(e.currentTarget)}
        aria-label="Find a tool"
        title={`Find a tool (${MOD} K)`}
        className={`mt-1 flex items-center rounded-[min(var(--r-ctl),12px)] py-2 text-muted outline-none hover:bg-ink hover:text-on-ink focus-visible:bg-ink focus-visible:text-on-ink ${open ? 'mx-2 gap-2 px-2.5' : 'mx-auto justify-center px-0'}`}
      >
        <Search className="size-[18px] shrink-0" aria-hidden="true" />
        {open && (
          <>
            <span className="flex-1 text-left text-sm">Find a tool</span>
            <kbd className="rounded border border-line px-1.5 py-0.5 text-[0.7rem] font-semibold">{MOD} K</kbd>
          </>
        )}
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name} className="pt-2">
            {open ? (
              <div className="px-2.5 pb-1 pt-1 text-xs font-semibold text-muted">{group.name}</div>
            ) : (
              <div className="mx-auto my-1.5 h-px w-6 bg-line" aria-hidden="true" />
            )}
            {group.items.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={item.disabled}
                onClick={item.run}
                // Folded, the name is still there for screen readers and as a tooltip.
                aria-label={open ? undefined : item.label}
                title={open ? item.hint : item.hint ? `${item.label.replace(/…$/, '')}: ${item.hint}` : item.label}
                className={`group flex w-full items-center gap-2.5 rounded-[min(var(--r-ctl),12px)] py-1 text-left text-[0.9rem] outline-none hover:bg-ink hover:text-on-ink focus-visible:bg-ink focus-visible:text-on-ink disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-inherit ${open ? 'px-2' : 'justify-center px-0'}`}
              >
                <span className="tile" style={tileStyle(group.color)} aria-hidden="true">
                  <item.icon className="size-[15px]" />
                </span>
                {open && <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </nav>
  )
}
