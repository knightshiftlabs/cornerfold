import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { LoaderCircle } from '../icons'
import { isCancelled } from '../../lib/cancel'
import { isSheet, type Corners, type Point } from '../../lib/flattenPhoto'
import type { FlatPaper } from '../../lib/scanCleanRun'
import { useStore, type Page } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { Choices } from './parts'

type Shown = { url: string; width: number; height: number; found: boolean }
const NAMES = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner']
/** Where the corners start when the paper can't be found: a little way in, so that they can be seen and taken hold of. */
const START: Corners = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]]
const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** Flatten a photo: a page photographed at an angle, pulled square between four corners that can be dragged. */
export default function FlattenPhotoPanel() {
  const close = useStore((s) => s.closeTool)
  const busy = useStore((s) => s.busy)
  const [pages, setPages] = useState<Page[] | null>(null)
  const [at, setAt] = useState(0)
  const [shown, setShown] = useState<Shown | null>(null)
  const [corners, setCorners] = useState<Record<string, Corners>>({})
  const [paper, setPaper] = useState<FlatPaper>('auto')
  const [whiten, setWhiten] = useState(true)
  /** Photos whose corners are to be used: found and shown, or placed by hand. */
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const box = useRef<HTMLDivElement>(null)
  const page = pages?.[at]
  const now = page ? corners[page.id] : undefined

  useEffect(() => {
    let wanted = true
    void import('../../lib/scanCleanRun').then((m) => m.flattenable()).then((list) => wanted && setPages(list), () => wanted && setPages([]))
    return () => {
      wanted = false
    }
  }, [])

  useEffect(() => {
    if (!page) return
    let wanted = true
    let url: string | null = null
    setShown(null)
    void (async () => {
      const { photoToFlatten } = await import('../../lib/scanCleanRun')
      const p = await photoToFlatten(page)
      if (!wanted) return
      url = URL.createObjectURL(p.picture)
      setShown({ url, width: p.width, height: p.height, found: !!p.corners })
      setCorners((c) => (c[page.id] ? c : { ...c, [page.id]: p.corners ?? START }))
      if (p.corners) setTouched((t) => new Set(t).add(page.id))
    })().catch(() => wanted && setPages((list) => list!.filter((x) => x !== page)))
    return () => {
      wanted = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [page])

  const move = (i: number, to: Point) => {
    if (!page || !now) return
    const next = now.map((c, k) => (k === i ? [clamp(to[0]), clamp(to[1])] : c)) as Corners
    if (!isSheet(next)) return // a corner can't be dragged across the paper
    setCorners((c) => ({ ...c, [page.id]: next }))
    setTouched((t) => new Set(t).add(page.id))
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
    move(i, [now![i][0] + dx, now![i][1] + dy])
  }

  const run = async () => {
    const list = pages!.map((p) => ({ page: p, corners: touched.has(p.id) ? corners[p.id] : null }))
    close()
    const st = useStore.getState()
    st.setBusy('Getting ready')
    try {
      const { describeFlatten, flattenPages } = await import('../../lib/scanCleanRun')
      const result = await flattenPages(list, { paper, whiten }, (label) => useStore.getState().setBusy(label))
      useStore.getState().notify(describeFlatten(result), result.done ? { action: { label: 'Read their text', run: () => useStore.getState().openTool('ocr') } } : undefined)
    } catch (e) {
      if (!isCancelled(e)) useStore.getState().notify(`Couldn’t flatten the photos: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      useStore.getState().setBusy(null)
    }
  }

  const many = (pages?.length ?? 0) > 1
  const ready = !!pages?.length && !busy && !!shown && (many || touched.has(page!.id))
  return (
    <Sheet
      title="Flatten a photo"
      intro="Turns a photo of a page, taken at an angle, into a flat page. Drag the four corners onto the corners of the paper. Undo brings the photo back."
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" data-autofocus disabled={!ready} onClick={() => void run()}>
            {many ? `Flatten ${pages!.length} photos` : 'Flatten'}
          </Button>
        </>
      }
    >
      {pages && !pages.length ? (
        <p role="status" className="rounded-2xl border border-line p-3.5 text-sm">
          There’s no photo to flatten here. Add a photo of a page first. Pages with text, or with marks you’ve added, are left as they are.
        </p>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="grid min-h-56 place-items-center rounded-xl border border-line bg-desk-2 p-5" aria-busy={!shown}>
            {shown && now ? (
              <div ref={box} className="relative touch-none select-none">
                <img src={shown.url} alt={`Photo ${at + 1}`} draggable={false} className="block max-h-[46dvh] max-w-full" />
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
            ) : (
              <LoaderCircle className="spin size-5" aria-hidden="true" />
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-muted">
              {!shown ? 'Looking for the paper…' : shown.found ? 'Found the paper. Check the corners before you go on.' : 'Couldn’t tell where the paper ends. Drag each corner into place.'}
            </p>
            {many && (
              <div className="flex items-center gap-2">
                <Button disabled={at === 0} onClick={() => setAt(at - 1)}>
                  Back
                </Button>
                <span className="tabular-nums">
                  {at + 1} of {pages!.length}
                </span>
                <Button disabled={at === pages!.length - 1} onClick={() => setAt(at + 1)}>
                  Next
                </Button>
              </div>
            )}
          </div>
          <div>
            <p className="mb-1.5 font-semibold">Paper</p>
            <Choices<FlatPaper> label="Paper" value={paper} onChange={setPaper} options={[{ value: 'auto', label: 'Work it out' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }]} />
          </div>
          <label className="flex gap-3">
            <input type="checkbox" checked={whiten} onChange={(e) => setWhiten(e.currentTarget.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--ink)]" />
            <span>
              <span className="block font-semibold">Whiten the paper too</span>
              <span className="block text-muted">Evens out shadows, as Clean up scans does. Very pale shading and pencil may fade.</span>
            </span>
          </label>
          {many && <p className="text-muted">Photos you don’t look at are done too, where the paper can be found.</p>}
        </div>
      )}
    </Sheet>
  )
}
