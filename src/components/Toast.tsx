import { useEffect } from 'react'
import { useStore } from '../lib/store'

export function Toast() {
  const toast = useStore((s) => s.toast)
  const dismiss = useStore((s) => s.dismissToast)

  useEffect(() => {
    if (!toast) return
    // Only this notice: another may take its place in the moment before this timer is cleared.
    const t = setTimeout(() => dismiss(toast.id), toast.action ? 6000 : toast.tone === 'error' ? 5000 : 3000)
    return () => clearTimeout(t)
  }, [toast, dismiss])

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-50">
      {toast && (
        <div
          key={toast.id}
          className="toast-in pointer-events-auto absolute left-1/2 flex max-w-[calc(100vw-2rem)] items-center gap-3 glass rounded-full py-3 pl-5 pr-3 text-[0.95rem] font-medium text-fg"
        >
          {toast.tone === 'error' && <span className="size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />}
          <span className="min-w-0">{toast.text}</span>
          {toast.action ? (
            <button
              type="button"
              className="shrink-0 rounded-full bg-ink px-3.5 py-1 font-semibold text-on-ink active:scale-95"
              onClick={() => {
                toast.action!.run()
                dismiss(toast.id)
              }}
            >
              {toast.action.label}
            </button>
          ) : (
            <span className="w-2" />
          )}
        </div>
      )}
    </div>
  )
}
