// A photo with four corners that can be dragged, or moved with the arrow keys, onto the corners of the paper in it. Used by
// Flatten a photo and by Scan with camera.
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { isSheet, type Corners, type Point } from '../../lib/flattenPhoto'

const NAMES = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner']
/** Where the corners start when the paper can't be found: a little way in, so that they can be seen and taken hold of. */
export const START: Corners = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]]
const clamp = (v: number) => Math.min(1, Math.max(0, v))

export function CornerEditor({ url, alt, corners: now, onChange }: { url: string; alt: string; corners: Corners; onChange: (c: Corners) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const move = (i: number, to: Point) => {
    const next = now.map((c, k) => (k === i ? [clamp(to[0]), clamp(to[1])] : c)) as Corners
    if (isSheet(next)) onChange(next) // a corner can't be dragged across the paper
  }
  const drag = (i: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const b = box.current!.getBoundingClientRect()
    move(i, [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height])
  }
  const nudge = (i: number) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.005
    const [dx, dy] = e.key === 'ArrowLeft' ? [-step, 0] : e.key === 'ArrowRight' ? [step, 0] : e.key === 'ArrowUp' ? [0, -step] : e.key === 'ArrowDown' ? [0, step] : [0, 0]
    if (!dx && !dy) return
    e.preventDefault()
    move(i, [now[i][0] + dx, now[i][1] + dy])
  }
  return (
    <div ref={box} className="relative touch-none select-none">
      <img src={url} alt={alt} draggable={false} className="block max-h-[46dvh] max-w-full" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        <path fillRule="evenodd" d={`M0 0H100V100H0Z M${now.map(([x, y]) => `${x * 100} ${y * 100}`).join('L')}Z`} fill="rgb(0 0 0 / .45)" />
        <path d={`M${now.map(([x, y]) => `${x * 100} ${y * 100}`).join('L')}Z`} fill="none" stroke="#ffc83d" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {now.map(([x, y], i) => (
        <button
          key={i}
          type="button"
          aria-label={`${NAMES[i]}, ${Math.round(x * 100)}% across, ${Math.round(y * 100)}% down. Arrow keys move it.`}
          className="absolute grid size-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d] active:cursor-grabbing"
          style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={drag(i)}
          onKeyDown={nudge(i)}
        >
          <span className="size-5 rounded-full border-[3px] border-[#ffc83d] bg-black/40" />
        </button>
      ))}
    </div>
  )
}
