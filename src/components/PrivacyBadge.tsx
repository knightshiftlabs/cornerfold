import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { site } from '../lib/platform'
import { ShieldCheck, WifiOff } from './icons'
import { leave } from '../lib/motion'
import { reportHref } from '../lib/report'

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

/** The middle of the badge, seen from the popover under it: it grows from there and goes back there. */
const FROM = '18px -14px'

/** A live reminder of where the files are, which becomes proof when the connection drops. */
export function PrivacyBadge() {
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = () => {
    leave(panel.current, FROM)
    setOpen(false)
  }

  // A layout effect, so Escape and a click outside work from the moment the popover is drawn.
  useLayoutEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && close()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const Icon = online ? ShieldCheck : WifiOff
  const label = online ? 'On this device' : 'Offline, still working'

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={`${label}. About your privacy`}
        className="safe-pill inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[0.8rem] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <Icon className="size-4" aria-hidden="true" />
        <span className="hidden lg:inline">{label}</span>
      </button>
      {open && (
        <div
          ref={panel}
          role="dialog"
          aria-label="Your privacy"
          style={{ transformOrigin: FROM }}
          className="grow-in absolute left-0 top-11 z-50 w-[min(20rem,calc(100vw-2rem))] glass rounded-2xl p-4 text-sm"
        >
          <p className="font-semibold">Your files stay here</p>
          <p className="mt-1.5 leading-relaxed text-muted">
            Cornerfold works entirely inside this browser tab. Your files are never uploaded, and closing the tab clears them from memory.
            {!online && ' Right now you’re offline, and everything still works.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <a href={site('/privacy.html#check')} className="font-semibold text-link hover:underline">
              Check it yourself
            </a>
            <a href={reportHref(__APP_VERSION__, navigator.userAgent)} className="font-semibold text-link hover:underline">
              Report a problem
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
