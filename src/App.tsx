import { lazy, Suspense, useEffect } from 'react'
import { useStore } from './lib/store'
import { useFileDrop, usePaste, useShortcuts } from './lib/hooks'
import { TopBar } from './components/TopBar'
import { EmptyState } from './components/EmptyState'
import { PageGrid } from './components/PageGrid'
import { Toast } from './components/Toast'
import { BusyBar } from './components/BusyBar'
import { UpdateBar } from './components/UpdateBar'
import { CompressDialog } from './components/CompressDialog'
import { PasswordDialog } from './components/PasswordDialog'
import { DropOverlay, Dock } from './components/Overlays'
import { ToolRail } from './components/ToolRail'
import { CommandPalette } from './components/CommandPalette'
import { usePrefs } from './lib/prefs'
import { openPendingRoute } from './lib/routes'

// The tool panels are fetched the first time one is opened, to keep the first screen small.
const Tools = lazy(() => import('./components/tools'))
const Appearance = lazy(() => import('./components/Appearance'))

export default function App() {
  const hasPages = useStore((s) => s.pages.length > 0)
  const tool = useStore((s) => s.tool)
  const appearance = usePrefs((s) => s.open)
  const rail = usePrefs((s) => s.look.rail)
  const dragging = useFileDrop()
  useShortcuts()
  // A shareable link such as /sign waits for the first file, then opens its tool.
  useEffect(() => {
    if (hasPages) openPendingRoute()
  }, [hasPages])
  usePaste()

  return (
    <>
      <TopBar />
      {hasPages && <ToolRail />}
      <main className={`overflow-x-clip ${hasPages ? (rail ? 'lg:pl-[16.5rem]' : 'lg:pl-[5.25rem]') : ''}`}>{hasPages ? <PageGrid /> : <EmptyState />}</main>
      {hasPages && <Dock />}
      <CommandPalette />
      {dragging && <DropOverlay />}
      <CompressDialog />
      <PasswordDialog />
      {tool && (
        <Suspense fallback={null}>
          <Tools />
        </Suspense>
      )}
      {appearance && (
        <Suspense fallback={null}>
          <Appearance />
        </Suspense>
      )}
      <Toast />
      <BusyBar />
      <UpdateBar />
    </>
  )
}
