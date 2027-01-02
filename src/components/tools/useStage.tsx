import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ZoomIn, ZoomOut } from '../icons'
import { Button } from '../ui'

const MOST = 4
const STEPS = [1, 1.25, 1.5, 2, 3, MOST]

/**
 * The page in an editor: as large as fits into the frame, or larger, with what is looked at staying where it is. Zoom by
 * the buttons, by pinching, or with Ctrl and the wheel; the bars around the page stay as they are.
 */
export function useStage(frame: RefObject<HTMLElement | null>, sheet: RefObject<HTMLElement | null>, size: readonly [number, number] | undefined, page: string | undefined, options: { /** At least this many pixels for a point, if the width allows it: see `fitted`. */ scale?: (fit: number, wide: number) => number; /** Two fingers are on the page: whatever one of them had begun is off. */ onPinch?: () => void } = {}) {
  const [fit, setFit] = useState<[number, number]>([0, 0])
  const [zoom, setZoom] = useState(1)
  const now = useRef({ zoom, options })
  now.current = { zoom, options }

  useLayoutEffect(() => {
    const measure = () => {
      if (!frame.current || !size) return
      const [fw, fh] = [frame.current.clientWidth - 24, frame.current.clientHeight - 24]
      const wide = fw / size[0]
      const whole = Math.min(wide, fh / size[1])
      const scale = now.current.options.scale?.(whole, wide) ?? whole
      setFit([Math.max(1, size[0] * scale), Math.max(1, size[1] * scale)])
    }
    measure()
    // Not with every line the bars have to say: the page would jump about while it is worked on.
    addEventListener('resize', measure)
    return () => removeEventListener('resize', measure)
  }, [size?.join()])

  /** The spot of the page that has to stay under this point of the screen. */
  const held = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null)
  const zoomTo = (to: number, at?: { x: number; y: number }) => {
    const [f, s] = [frame.current?.getBoundingClientRect(), sheet.current?.getBoundingClientRect()]
    const next = Math.min(MOST, Math.max(1, to))
    if (!f || !s || next === now.current.zoom) return
    const { x, y } = at ?? { x: f.left + f.width / 2, y: f.top + f.height / 2 }
    held.current = { x, y, fx: (x - s.left) / s.width, fy: (y - s.top) / s.height }
    now.current.zoom = next
    setZoom(next)
  }
  useLayoutEffect(() => {
    const [f, s, h] = [frame.current, sheet.current?.getBoundingClientRect(), held.current]
    held.current = null
    if (!f || !s || !h) return
    f.scrollLeft += s.left + h.fx * s.width - h.x
    f.scrollTop += s.top + h.fy * s.height - h.y
  }, [zoom])
  // Another page is read from its top.
  useLayoutEffect(() => void (frame.current && (frame.current.scrollTop = 0)), [page])

  useLayoutEffect(() => {
    const f = frame.current
    if (!f) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return // pinching a touchpad comes as this too
      e.preventDefault()
      zoomTo(now.current.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.005)), { x: e.clientX, y: e.clientY })
    }
    let pinch: { apart: number; zoom: number } | null = null
    const apart = ([a, b]: TouchList) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    const touch = (e: TouchEvent) => {
      if (e.touches.length !== 2) return void (pinch = null)
      e.preventDefault()
      if (!pinch) {
        pinch = { apart: Math.max(1, apart(e.touches)), zoom: now.current.zoom }
        return now.current.options.onPinch?.()
      }
      const [a, b] = e.touches
      zoomTo((pinch.zoom * apart(e.touches)) / pinch.apart, { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 })
    }
    const end = () => void (pinch = null)
    f.addEventListener('wheel', wheel, { passive: false })
    f.addEventListener('touchstart', touch, { passive: false })
    f.addEventListener('touchmove', touch, { passive: false })
    f.addEventListener('touchend', end)
    f.addEventListener('touchcancel', end)
    return () => {
      f.removeEventListener('wheel', wheel)
      f.removeEventListener('touchstart', touch)
      f.removeEventListener('touchmove', touch)
      f.removeEventListener('touchend', end)
      f.removeEventListener('touchcancel', end)
    }
  }, [page === undefined])

  /** The part of the page that is in view, as shares of it. */
  const inView = () => {
    const [f, s] = [frame.current?.getBoundingClientRect(), sheet.current?.getBoundingClientRect()]
    if (!f || !s) return { x: 0, y: 0, w: 1, h: 1 }
    const [l, t] = [Math.max(f.left, s.left), Math.max(f.top, s.top)]
    return { x: (l - s.left) / s.width, y: (t - s.top) / s.height, w: Math.max(0, Math.min(f.right, s.right) - l) / s.width, h: Math.max(0, Math.min(f.bottom, s.bottom) - t) / s.height }
  }
  return { box: [fit[0] * zoom, fit[1] * zoom] as [number, number], zoom, zoomTo, inView }
}

/** Larger and smaller, for the bar at the top. Phones have none: there the page is pinched. */
export function Zoom({ zoom, zoomTo }: { zoom: number; zoomTo: (to: number) => void }) {
  const smaller = STEPS.filter((s) => s < zoom - 0.01).at(-1)
  const larger = STEPS.find((s) => s > zoom + 0.01)
  return (
    <div role="group" aria-label="How large the page is shown" className="mr-1 flex items-center max-sm:hidden">
      <Button aria-label="Zoom out" title="Zoom out" className="!px-2.5" disabled={!smaller} onClick={() => smaller && zoomTo(smaller)}>
        <ZoomOut />
      </Button>
      <span className="w-11 text-center text-xs text-muted tabular-nums" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <Button aria-label="Zoom in" title="Zoom in" className="!px-2.5" disabled={!larger} onClick={() => larger && zoomTo(larger)}>
        <ZoomIn />
      </Button>
    </div>
  )
}
