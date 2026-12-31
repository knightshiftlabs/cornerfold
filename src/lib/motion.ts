import { useEffect, useMemo, type RefObject } from 'react'
import { motionScale } from './prefs'

/** Entrance choreography for newly added pages: a short stagger and a random tilt that settles flat. */
export const entering = new Map<string, { delay: number; tilt: number }>()

export function stage(pageIds: string[]) {
  const reduce = motionScale() === 0
  pageIds.forEach((id, i) => {
    entering.set(id, { delay: reduce ? 0 : Math.min(i, 24) * 28, tilt: reduce ? 0 : Math.random() * 12 - 6 })
  })
}

const clamp = (n: number, most: number) => Math.max(-most, Math.min(most, n))

/**
 * Leans an element with the speed it is carried at. Give it each new position across the screen; a spring does the rest,
 * so a change of direction is never a jolt, and it stops asking for frames once the element hangs straight.
 */
export function useLean(ref: RefObject<HTMLElement | null>) {
  const lean = useMemo(() => {
    let at: number | null = null
    let then = 0
    let speed = 0 // pixels a second, fading as soon as nothing more is heard
    let angle = 0
    let turn = 0
    let frame = 0
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - then) / 1000)
      then = now
      speed *= Math.exp(-dt * 9)
      const to = clamp((speed / 70) * motionScale(), 12)
      turn += ((to - angle) * 420 - turn * 30) * dt
      angle += turn * dt
      const still = Math.abs(speed) < 5 && Math.abs(angle) < 0.05 && Math.abs(turn) < 0.5
      if (ref.current) ref.current.style.transform = still ? '' : `rotate(${angle.toFixed(2)}deg)`
      frame = still || !ref.current ? 0 : requestAnimationFrame(step)
    }
    let heard = 0
    return {
      move(x: number) {
        const now = performance.now()
        if (at !== null && now > heard) speed += ((x - at) / Math.max(0.008, (now - heard) / 1000) - speed) * 0.35
        at = x
        heard = now
        if (!frame && motionScale()) {
          then = now
          frame = requestAnimationFrame(step)
        }
      },
      end: () => cancelAnimationFrame(frame),
    }
  }, [ref])
  useEffect(() => lean.end, [lean])
  return lean.move
}

/**
 * A menu or a popover going back where it came from. What closes is gone at once, for the keyboard, for screen readers and
 * for the next click; only its picture stays for the moment it takes to shrink away. `origin` is a CSS transform-origin.
 */
export function leave(el: HTMLElement | null, origin?: string) {
  const m = motionScale()
  if (!el || !m || typeof el.animate !== 'function') return
  const box = el.getBoundingClientRect()
  const copy = el.cloneNode(true) as HTMLElement
  for (const n of [copy, ...copy.querySelectorAll('[id]')]) n.removeAttribute('id')
  copy.removeAttribute('role')
  copy.setAttribute('aria-hidden', 'true')
  copy.setAttribute('inert', '')
  Object.assign(copy.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, right: 'auto', bottom: 'auto', width: `${box.width}px`, height: `${box.height}px`, margin: '0', animation: 'none', pointerEvents: 'none', transformOrigin: origin ?? '50% 100%' })
  document.body.append(copy)
  const from = el.querySelectorAll('*')
  copy.querySelectorAll('*').forEach((n, i) => from[i].scrollTop && (n.scrollTop = from[i].scrollTop))
  const gone = copy.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: origin ? 'scale(0.7)' : 'translateY(24px)' }], { duration: 150 * m, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' })
  const clear = () => copy.remove()
  gone.finished.then(clear, clear)
}

/** Grows an element out of a point on the screen: the button that opened it. */
export function growFrom(el: HTMLElement | null, point: { x: number; y: number } | null) {
  const m = motionScale()
  if (!el || !point || !m || typeof el.animate !== 'function') return
  // Its place without the entrance animation, which has already begun.
  const { offsetLeft: left, offsetTop: top } = el
  const at = `${point.x - left}px ${point.y - top}px`
  el.animate([{ opacity: 0, transform: 'scale(0.25)', transformOrigin: at }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: 'none', transformOrigin: at }], { duration: 320 * m, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
}

const REACH = 90

/**
 * For a mouse: a main button leans towards the pointer as it comes near, as if drawn to it. It moves a few pixels at most,
 * so it is never somewhere other than where it was aimed for. Touch screens and reduced motion get the button as it is.
 */
export function useMagnet(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    let x = 0
    let y = 0
    const onMove = (e: PointerEvent) => {
      const el = ref.current
      if (!el || e.pointerType !== 'mouse') return
      const r = el.getBoundingClientRect()
      const dx = e.clientX - (r.left + r.width / 2 - x)
      const dy = e.clientY - (r.top + r.height / 2 - y)
      // How far outside the button the pointer is; inside, it pulls its hardest.
      const out = Math.hypot(Math.max(0, Math.abs(dx) - r.width / 2), Math.max(0, Math.abs(dy) - r.height / 2))
      const pull = motionScale() * Math.max(0, 1 - out / REACH)
      const to = [clamp(dx * 0.16 * pull, 14), clamp(dy * 0.22 * pull, 9)]
      if (to[0] === x && to[1] === y) return
      ;[x, y] = to
      el.style.translate = x || y ? `${x.toFixed(1)}px ${y.toFixed(1)}px` : ''
    }
    const home = () => {
      x = y = 0
      if (ref.current) ref.current.style.translate = ''
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    document.documentElement.addEventListener('pointerleave', home)
    return () => {
      window.removeEventListener('pointermove', onMove)
      document.documentElement.removeEventListener('pointerleave', home)
    }
  }, [ref])
}
