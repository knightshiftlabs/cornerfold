import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { cancelWork } from '../lib/cancel'
import { useStore } from '../lib/store'

/** Short jobs finish before this, and a bar that flashes for a moment is worse than none. */
const SHOW_AFTER_MS = 700

/**
 * What Cornerfold is doing, with a way to stop it, on every screen size. It appears only when a job is slow enough
 * to be noticed, and Cancel ends the PDF engine itself (lib/cancel.ts), so the memory comes back at once.
 */
export function BusyBar() {
  const busy = useStore((s) => s.busy)
  const notify = useStore((s) => s.notify)
  const working = busy !== null
  const [late, setLate] = useState(false)

  useEffect(() => {
    if (!working) return setLate(false)
    const t = setTimeout(() => setLate(true), SHOW_AFTER_MS)
    return () => clearTimeout(t)
  }, [working])

  if (!working || !late) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div role="status" aria-live="polite" className="toast-in pointer-events-auto flex max-w-full items-center gap-3 rounded-full bg-fg py-2.5 pl-5 pr-2.5 text-[0.95rem] font-medium text-desk shadow-[0_12px_32px_-8px_rgb(16_24_40/0.45)]">
        <LoaderCircle className="spin size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{busy}</span>
        <button
          type="button"
          className="shrink-0 rounded-full bg-hi px-3.5 py-1 font-semibold text-[#1d2532] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-desk"
          onClick={() => {
            cancelWork()
            notify('Cancelled')
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
