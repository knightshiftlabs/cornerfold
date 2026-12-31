import { ArrowDownToLine, Check, LoaderCircle, Plus, Redo2, RotateCw, Scissors, Shrink, SlidersHorizontal, Trash2, Undo2, X } from './icons'
import { site } from '../lib/platform'
import { usePrefs } from '../lib/prefs'
import { useStore } from '../lib/store'
import { deleteSelected, exportPdf, pickFiles, rotateTargets, splitPages } from '../lib/actions'
import type { CSSProperties } from 'react'
import { Button, IconButton, Wordmark } from './ui'
import { PrivacyBadge } from './PrivacyBadge'
import { ToolsMenu } from './ToolsMenu'

export function TopBar() {
  const pages = useStore((s) => s.pages)
  const selected = useStore((s) => s.selected.size)
  const busy = useStore((s) => s.busy)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
  const deselect = useStore((s) => s.deselect)

  const files = new Set(pages.map((p) => p.sourceId)).size
  const summary = `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}${files > 1 ? ` from ${files} files` : ''}`

  return (
    <header className="glass sticky top-3 z-40 mx-2 mt-3 flex h-14 items-center gap-1 rounded-[var(--r-bar)] px-2 min-[380px]:gap-1.5 min-[380px]:px-2.5 sm:mx-5 sm:gap-3 sm:px-4">
      {/* On phones and small tablets, while pages are selected, the logo and badge step aside so the actions fit. */}
      <a href="/" className={`rounded-lg focus-visible:outline-2 focus-visible:outline-ink ${selected ? 'max-md:hidden' : ''}`} aria-label="Cornerfold home">
        <Wordmark compact={pages.length > 0} />
      </a>
      {pages.length > 0 && (
        <span className={selected ? 'max-md:hidden' : 'contents'}>
          <PrivacyBadge />
        </span>
      )}

      <div className="hidden min-w-0 whitespace-nowrap text-sm text-muted xl:block" aria-live="polite">
        {busy ? (
          <span className="inline-flex items-center gap-1.5">
            <LoaderCircle className="spin size-4" aria-hidden="true" />
            {busy}
          </span>
        ) : pages.length ? (
          summary
        ) : null}
      </div>

      <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
        {pages.length > 0 ? (
          <>
            <IconButton label="Undo" onClick={undo} disabled={!canUndo} className={selected ? 'max-sm:hidden' : ''}>
              <Undo2 />
            </IconButton>
            <IconButton label="Redo" onClick={redo} disabled={!canRedo} className="hidden lg:grid">
              <Redo2 />
            </IconButton>
            <span className="mx-2 h-6 w-px bg-line max-sm:hidden" aria-hidden="true" />

            {selected > 0 ? (
              <span className="btn-on inline-flex items-center rounded-[var(--r-ctl)] py-0.5 pl-1 pr-0.5">
                {/* Where space is short just the number shows, as in a phone's own selection bar; "selected" stays for screen readers. */}
                <span className="whitespace-nowrap px-1.5 text-sm font-semibold tabular-nums sm:px-2">
                  {selected}
                  <span className="max-xl:sr-only"> selected</span>
                </span>
                <IconButton label="Rotate selected" onClick={() => rotateTargets(90)}>
                  <RotateCw />
                </IconButton>
                <IconButton label="Delete selected" onClick={deleteSelected}>
                  <Trash2 />
                </IconButton>
                <IconButton label="Clear selection" onClick={deselect}>
                  <X />
                </IconButton>
              </span>
            ) : (
              <Button onClick={pickFiles} aria-label="Add files" className="max-lg:px-2.5">
                <Plus />
                <span className="hidden lg:inline">Add files</span>
              </Button>
            )}

            <ToolsMenu />
            <IconButton label="Appearance" onClick={() => usePrefs.getState().setOpen(true)} className="max-sm:hidden">
              <SlidersHorizontal />
            </IconButton>
            {/* Below the width of the tool rail, Compress and Split are in the Tools menu: the bar has no room for them. */}
            <Button onClick={() => useStore.getState().setCompressOpen(true)} disabled={!!busy} aria-label="Compress" className="max-lg:hidden">
              <Shrink />
              <span className="hidden sm:inline">Compress</span>
            </Button>
            <Button onClick={splitPages} disabled={!!busy || pages.length < 2} aria-label="Split into separate PDFs" className="max-lg:hidden">
              <Scissors />
              Split
            </Button>
            <ExportButton selected={selected} busy={!!busy} />
          </>
        ) : (
          <nav className="flex items-center gap-1 text-sm font-medium text-muted">
            <a href={site('/changes.html')} className="rounded-[var(--r-ctl)] px-3 py-2 hover:text-fg max-sm:hidden">
              What’s new
            </a>
            <a href={site('/privacy.html')} className="rounded-[var(--r-ctl)] px-3 py-2 hover:text-fg max-sm:hidden">
              Privacy
            </a>
            <button type="button" onClick={() => usePrefs.getState().setOpen(true)} className="rounded-[var(--r-ctl)] px-3 py-2 hover:text-fg max-sm:hidden">
              Appearance
            </button>
            {/* On phones the three words do not fit beside the logo; the footer has the two page links. */}
            <IconButton label="Appearance" onClick={() => usePrefs.getState().setOpen(true)} className="sm:hidden">
              <SlidersHorizontal />
            </IconButton>
          </nav>
        )}
      </div>
    </header>
  )
}

/** Fills from the left as the file is made, then says it is saved. Its name stays Export for screen readers: the notice tells them the rest. */
function ExportButton({ selected, busy }: { selected: number; busy: boolean }) {
  const exporting = useStore((s) => s.exporting)
  const going = typeof exporting === 'number'
  return (
    <Button
      variant="primary"
      onClick={exportPdf}
      disabled={busy}
      data-step={going ? 'going' : (exporting ?? undefined)}
      className="export ml-1 data-[step]:opacity-100"
      style={{ '--part': going ? exporting : 1 } as CSSProperties}
    >
      <span className="export-name">
        <ArrowDownToLine />
        Export
        {selected ? <span className="max-xl:hidden"> {selected}</span> : null}
        <span className="hidden lg:inline">{selected ? '' : ' PDF'}</span>
      </span>
      {exporting === 'saved' && (
        <span className="export-saved" aria-hidden="true">
          <Check strokeWidth={3} />
          Saved
        </span>
      )}
    </Button>
  )
}
