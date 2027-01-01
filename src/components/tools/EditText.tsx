import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, ListChecks, LoaderCircle, TextLines, Trash2, Type, Undo2 } from '../icons'
import { isCancelled, stopAll } from '../../lib/cancel'
import { editLines, linesOn, type Edited, type Lines, type Place } from '../../lib/textEditRun'
import { canMove, paragraphOf, type Line } from '../../lib/textLines'
import type { Restyle } from '../../lib/textPlan'
import { FAMILIES, type Family } from '../../lib/textLook'
import { useStore } from '../../lib/store'
import { Button } from '../ui'
import { BAR, FEW, Gap, Swatches, select, toggle } from './MarkLook'
import { usePageView } from './usePageView'

const list = (letters: string[]) => letters.map((c) => `“${c}”`).join(letters.length === 2 ? ' and ' : ', ')
const WHY: Record<NonNullable<Line['fixed']>, string> = {
  script: 'Letters in this script join and change shape, so the words can’t be changed here. The line can still be moved, coloured, resized or taken out.',
  turned: 'The words of a line at an angle can’t be changed here. The line can still be moved, coloured, resized or taken out.',
  drawn: 'These letters are drawings, not text in a font, so they can’t be changed.',
  inside: 'This line is part of a drawing the page uses as a whole, which can’t be edited yet.',
}
const OTHERWISE = ' To replace it, black it out with Redact, or write over it with Fill and sign.'
/** How far a pointer goes before it is a drag and not a click, in pixels. */
const DRAG = 4

/** What came of a change, and whether it needs looking at. */
function outcome(done: Edited, { to, style }: { to?: string; style?: Restyle }, lines: Line[], room: number): { text: string; look?: boolean } {
  const n = lines.length
  if (done.status === 'same') return { text: to === undefined ? 'It looks like that already.' : 'That’s what it says already.' }
  if (done.status === 'letters') return { text: `Neither the page’s font nor a standard one has ${list(done.missing)}. Nothing was changed.`, look: true }
  if (done.status === 'cannot') return { text: `${n > 1 ? 'These lines' : 'This line'} can’t be changed like that without risking the rest of the page, so nothing was changed.${n > 1 || canMove(lines[0]) ? '' : OTHERWISE}`, look: true }
  if (to === '') return { text: n > 1 ? `${n} lines taken out of the page.` : 'Taken out of the page.' }
  const over = n === 1 && lines[0].x + (style?.dx ?? 0) + lines[0].w + done.longer > room
  const said =
    done.missing.length ? `The page’s font doesn’t have ${list(done.missing)}, so “${done.word}” is in a standard font like it. Check that it looks right.`
    : done.standard && !style?.family ? 'The page has no such letters of its own, so this is in a standard font like it. Check that it looks right.'
    : to !== undefined ? 'Changed, in the page’s own font.'
    : Object.entries(style ?? {}).every(([k, v]) => v === undefined || k === 'dx' || k === 'dy') ? 'Moved.'
    : 'Changed.'
  return { text: over ? `${said} The line is longer now, and runs into what’s beside it.` : said, look: over || !!done.missing.length || !!done.standard }
}
/** What a font is called, without what programs add to its name. */
function fontTitle(name: string) {
  const plain = name.replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0].replace(/(PS)?MT$|PS$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return plain || 'The page’s own'
}
/** The line that says this, nearest to where it was; -1 if none does. */
function findLine(lines: readonly Line[], p: Place) {
  let best = -1
  const far = (l: Line) => Math.hypot(l.x - p.x, l.y - p.y)
  for (const [i, l] of lines.entries()) if (l.text.trim() === p.text.trim() && (best < 0 || far(l) < far(lines[best]))) best = i
  return best
}
const add = (a: Restyle | null, b: Restyle): Restyle => ({ ...a, ...b, ...(b.dx || b.dy || a?.dx || a?.dy ? { dx: (a?.dx ?? 0) + (b.dx ?? 0), dy: (a?.dy ?? 0) + (b.dy ?? 0) } : {}) })
const fits = (l: Line, w: number, h: number) =>
  l.fixed === 'turned'
    ? { left: `${(l.x / w) * 100}%`, top: `${((l.y - l.size) / h) * 100}%`, width: `${(l.size / w) * 100}%`, height: `${(l.size / h) * 100}%` }
    : { left: `${((l.x - 1.5) / w) * 100}%`, top: `${((l.y - l.size * 0.92) / h) * 100}%`, width: `${((l.w + 3) / w) * 100}%`, height: `${((l.size * 1.22) / h) * 100}%` }

/** Changes what the page itself says, where it says it and how it looks, a line or a paragraph at a time. */
export default function EditText() {
  const pages = useStore((s) => s.pages)
  const startId = useStore((s) => s.previewPage)
  const close = useStore((s) => s.closeTool)
  const [pageId, setPageId] = useState(startId ?? pages[0]?.id)
  const at = Math.max(0, pages.findIndex((p) => p.id === pageId))
  const page = pages[at]
  const { view } = usePageView(page)
  /** The lines as shown: of the picture on screen, which is a moment behind when the page has just changed. */
  const [read, setRead] = useState<(Lines & { of: string }) | null>(null)
  const [next, setNext] = useState<(Lines & { of: string }) | null>(null)
  const [chosen, setChosen] = useState<number[]>([])
  /** Clicks add to what is chosen, as with Shift held down. */
  const [several, setSeveral] = useState(false)
  const [text, setText] = useState('')
  const [notice, setNotice] = useState<{ text: string; look?: boolean } | null>(null)
  const [working, setWorking] = useState(false)
  /** Nearly every change is made at once. One that isn't can be called off. */
  const [slow, setSlow] = useState(false)
  /** How many changes made here can be taken back. */
  const [made, setMade] = useState(0)
  /** A look or a move that is asked for: it waits a moment, since more of it often follows. Then it is on its way until the page is drawn anew. */
  const [asked, setAsked] = useState<Restyle | null>(null)
  const [sent, setSent] = useState<Restyle | null>(null)
  const wait = useRef(0)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  const held = useRef<{ x: number; y: number; line: number | null; on: HTMLElement; moving: boolean } | null>(null)
  const [frameBox, setFrameBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const justDragged = useRef(false)
  /** What to choose again once the changed page is there. */
  const keep = useRef<Place[] | null>(null)
  const news = useRef<{ text: string; look?: boolean } | null>(null)
  /** The line clicked while the page was being changed. */
  const wanted = useRef<Place | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLInputElement>(null)
  const [size, setSize] = useState<[number, number]>([0, 0])

  useLayoutEffect(() => {
    const fit = () => {
      if (!frame.current || !view) return
      const [fw, fh] = [frame.current.clientWidth - 24, frame.current.clientHeight - 24]
      // Large enough to read and to hit a line with a finger: on a phone the page is moved about under it.
      const scale = Math.max(Math.min(fw / view.size[0], fh / view.size[1]), Math.min(fw / view.size[0], 1.2), innerWidth < 640 ? 1 : 0)
      setSize([Math.max(1, view.size[0] * scale), Math.max(1, view.size[1] * scale)])
    }
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [view?.size.join()])
  useEffect(() => {
    if (!page) close()
  }, [page])
  const shownPage = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!page || !view) return
    let alive = true
    if (shownPage.current !== page.id) setRead(null)
    shownPage.current = page.id
    const of = page.sourceId
    linesOn(page, view.size).then(
      (lines) => alive && setNext({ ...lines, of }),
      () => alive && setNext({ lines: [], fonts: {}, picture: false, of }),
    )
    return () => void (alive = false)
  }, [page?.id, page?.sourceId, page?.index, view?.size.join()])
  // The lines and the picture of the page change together.
  useLayoutEffect(() => {
    if (!next || !view || next.of !== view.of || next.of !== page?.sourceId) return
    const again = (keep.current ?? []).map((p) => findLine(next.lines, p))
    keep.current = null
    const focused = document.activeElement?.hasAttribute('data-line')
    const now = [...new Set(again.filter((i) => i >= 0))].sort((a, b) => a - b)
    setRead(next)
    setChosen(now)
    setText(now.length === 1 ? next.lines[now[0]].text : '')
    setSent(null)
    if (news.current) setNotice(news.current)
    news.current = null
    if (focused && now.length) requestAnimationFrame(() => frame.current?.querySelector<HTMLElement>(`[data-line="${now[0]}"]`)?.focus())
  }, [next, view])

  const target = useMemo(() => (read ? chosen.map((i) => read.lines[i]).filter(Boolean) : []), [read, chosen])
  const line = target.length === 1 ? target[0] : undefined
  const busy = working || !read || read.of !== page?.sourceId
  const choose = (i: number, more: boolean) => {
    // The page is being changed: the line is chosen as soon as that is done.
    if (busy) return void (wanted.current = read?.lines[i] ?? null)
    setNotice(null)
    setAsked(null)
    const l = read.lines[i]
    const now = !more ? [i] : chosen.includes(i) ? chosen.filter((c) => c !== i) : canMove(l) ? [...chosen.filter((c) => canMove(read.lines[c])), i].sort((a, b) => a - b) : chosen
    setChosen(now)
    setText(now.length === 1 ? read.lines[now[0]].text : '')
    // With a finger, the keyboard would cover half the page each time a line is touched.
    if (!more && !l.fixed && matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => box.current?.focus())
  }
  useEffect(() => {
    if (busy || !wanted.current) return
    const i = findLine(read.lines, wanted.current)
    wanted.current = null
    if (i >= 0) choose(i, false)
  }, [busy])
  const chooseAll = (all: number[]) => {
    if (busy) return
    setNotice(null)
    setAsked(null)
    setChosen(all)
    setText(all.length === 1 ? read.lines[all[0]].text : '')
  }
  const go = (step: number) => {
    if (!pages[at + step] || working) return
    setChosen([])
    setNotice(null)
    setAsked(null)
    setPageId(pages[at + step].id)
  }
  const apply = async (change: { to?: string; style?: Restyle }) => {
    if (!target.length || busy || !view) return
    setWorking(true)
    setNotice(null)
    setAsked(null)
    setSent(change.style ?? null)
    // As far as the line may go: what stands beside it, or the edge of the page.
    const [dx, dy] = [change.style?.dx ?? 0, change.style?.dy ?? 0]
    const beside = read.lines.filter((l) => !target.includes(l) && Math.abs(l.y - target[0].y - dy) < target[0].size && l.x > target[0].x + dx + target[0].w - 1)
    const room = Math.min(view.size[0], ...beside.map((l) => l.x))
    try {
      const done = await editLines(page, target, change)
      const said = outcome(done, change, target, room)
      if (done.status === 'ok') {
        setMade((n) => n + 1)
        // Said once the page shows it.
        news.current = said
        // A changed word is done with. A line that was moved or coloured often isn't.
        keep.current = change.style ? done.lines : []
        if (!change.style) setChosen([])
      } else {
        setSent(null)
        setNotice(said)
      }
    } catch (e) {
      setSent(null)
      setNotice(isCancelled(e) ? { text: 'Stopped. Nothing was changed.' } : { text: `The page couldn’t be changed: ${e instanceof Error ? e.message : String(e)}`, look: true })
    } finally {
      setWorking(false)
    }
  }
  /** New words typed but not put in yet go in with a new look. */
  const words = line && !line.fixed && text !== line.text && text.trim() ? text : undefined
  const ask = (style: Restyle, soon = 0) => {
    wait.current = soon
    setNotice(null)
    setAsked((a) => add(a, style))
  }
  useEffect(() => {
    if (!asked || busy || drag) return
    const t = setTimeout(() => void apply({ style: asked, to: words }), wait.current)
    return () => clearTimeout(t)
  }, [asked, busy, drag])
  const back = () => {
    if (!made || working) return
    useStore.getState().undo()
    setMade((n) => n - 1)
    keep.current = null
    setChosen([])
    setAsked(null)
    setNotice({ text: 'Put back as it was.' })
  }
  useEffect(() => {
    setSlow(false)
    if (!working) return
    const t = setTimeout(() => setSlow(true), 1200)
    return () => clearTimeout(t)
  }, [working])
  useLayoutEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && e.target !== box.current) return e.preventDefault(), back()
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (working) stopAll()
      else if (held.current) letGo()
      else if (chosen.length) setChosen([])
      else close()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  // Moving lines with the pointer, or drawing a frame around several.
  const perPoint = view ? size[0] / view.size[0] : 1
  /** As far as the chosen lines may go and still be on the page. */
  const within = (dx: number, dy: number, lines = target) => {
    const [w, h] = view!.size
    const [l, r] = [Math.min(...lines.map((i) => i.x)), Math.max(...lines.map((i) => i.x + (i.fixed === 'turned' ? i.size : i.w)))]
    const [t, b] = [Math.min(...lines.map((i) => i.y - i.size)), Math.max(...lines.map((i) => i.y + i.size * 0.25))]
    return { dx: Math.max(Math.min(0, -l), Math.min(Math.max(0, w - r), dx)), dy: Math.max(Math.min(0, -t), Math.min(Math.max(0, h - b), dy)) }
  }
  const letGo = () => {
    held.current = null
    setDrag(null)
    setFrameBox(null)
  }
  const down = (e: ReactPointerEvent) => {
    justDragged.current = false
    if (busy || e.button !== 0 || held.current) return
    const on = (e.target as HTMLElement).closest<HTMLElement>('[data-line]')
    const i = on ? Number(on.dataset.line) : null
    // A finger on a line that isn't chosen moves the page about, and so does one beside the lines.
    if (e.pointerType === 'touch' && (i === null || !chosen.includes(i))) return
    if (i !== null && !canMove(read.lines[i])) return
    const el = on ?? sheet.current!
    held.current = { x: e.clientX, y: e.clientY, line: i, on: el, moving: false }
    el.setPointerCapture(e.pointerId)
  }
  const move = (e: ReactPointerEvent) => {
    const h = held.current
    if (!h || busy) return
    let [dx, dy] = [e.clientX - h.x, e.clientY - h.y]
    if (!h.moving) {
      if (Math.hypot(dx, dy) < DRAG) return
      h.moving = true
      setNotice(null)
      setAsked(null)
      if (h.line !== null && !chosen.includes(h.line)) {
        setChosen([h.line])
        setText(read.lines[h.line].text)
      }
    }
    if (h.line === null) {
      const r = sheet.current!.getBoundingClientRect()
      const [x, y] = [(Math.min(h.x, e.clientX) - r.left) / perPoint, (Math.min(h.y, e.clientY) - r.top) / perPoint]
      return setFrameBox({ x, y, w: Math.abs(dx) / perPoint, h: Math.abs(dy) / perPoint })
    }
    // With Shift, along one line only.
    if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
    setDrag(within(dx / perPoint, dy / perPoint, chosen.includes(h.line) ? target : [read.lines[h.line]]))
  }
  const up = () => {
    const h = held.current
    held.current = null
    if (!h?.moving) return
    justDragged.current = true
    if (h.line !== null) {
      if (drag && (drag.dx || drag.dy)) ask(drag)
      h.on.focus({ preventScroll: true })
    } else if (frameBox && read) {
      const b = frameBox
      const inside = read.lines.flatMap((l, i) => (canMove(l) && l.x < b.x + b.w && l.x + l.w > b.x && l.y - l.size * 0.7 < b.y + b.h && l.y > b.y ? [i] : []))
      chooseAll(inside)
    }
    setDrag(null)
    setFrameBox(null)
  }
  const onKeys = (e: KeyboardEvent) => {
    if (!(e.target as HTMLElement).hasAttribute('data-line') || !target.length || !target.every(canMove) || e.ctrlKey || e.metaKey || e.altKey) return
    const by = e.shiftKey ? 10 : 1
    const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key] ?? [0, 0]
    if (dx || dy) e.preventDefault(), nudge(dx, dy)
    else if (e.key === 'Delete' || e.key === 'Backspace') e.preventDefault(), void apply({ to: '' })
  }
  const nudge = (dx: number, dy: number) => {
    const so = { dx: asked?.dx ?? 0, dy: asked?.dy ?? 0 }
    const to = within(so.dx + dx, so.dy + dy)
    ask({ dx: to.dx - so.dx, dy: to.dy - so.dy }, 500)
  }

  const shown = { ...sent, ...asked }
  const off = { dx: (sent?.dx ?? 0) + (asked?.dx ?? 0) + (drag?.dx ?? 0), dy: (sent?.dy ?? 0) + (asked?.dy ?? 0) + (drag?.dy ?? 0) }
  const away = !!(off.dx || off.dy)
  const buttons = useMemo(
    () =>
      view &&
      read?.lines.map((l, i) => {
        const on = chosen.includes(i)
        return (
          <button
            key={i}
            type="button"
            data-line={i}
            aria-label={l.text.trim()}
            aria-pressed={on}
            className={`absolute rounded-[2px] outline-none focus-visible:ring-2 focus-visible:ring-ink ${on ? `z-10 bg-[rgb(191_219_254/0.45)] ring-2 ring-ink ${canMove(l) ? 'cursor-move touch-none' : ''}` : canMove(l) ? 'cursor-pointer ring-[rgb(37_99_235/0.45)] hover:bg-[rgb(191_219_254/0.35)] hover:ring-1' : 'cursor-help hover:bg-[rgb(120_130_150/0.18)]'}`}
            style={fits(l, view.size[0], view.size[1])}
          />
        )
      }),
    [read, chosen, view?.size.join()],
  )

  if (!page) return null
  const count = read?.lines.length ?? 0
  const movable = !!target.length && target.every(canMove)
  const look = target[0]
  const isBold = shown.bold ?? (!!look && target.every((l) => l.bold))
  const isItalic = shown.italic ?? (!!look && target.every((l) => l.italic))
  const pt = shown.size ?? (look ? Math.round(look.size * 10) / 10 : 12)
  const NUDGE = '!h-9 !px-2'
  return (
    <div role="dialog" aria-modal="true" aria-label="Edit text" className="fixed inset-0 z-50 flex flex-col bg-desk-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-desk px-3 py-2 sm:px-6">
        <div className="mr-auto min-w-0">
          <div className="font-semibold">Edit text</div>
          <div className="text-xs text-muted tabular-nums">
            Page {at + 1} of {pages.length}
          </div>
        </div>
        {made > 0 && (
          <Button onClick={back} disabled={working} className="max-sm:!px-2.5">
            <Undo2 />
            <span className="max-sm:sr-only">Undo</span>
          </Button>
        )}
        <Button aria-label="Previous page" onClick={() => go(-1)} disabled={at === 0 || working} className="!px-2.5">
          <ChevronLeft />
        </Button>
        <Button aria-label="Next page" onClick={() => go(1)} disabled={at === pages.length - 1 || working} className="!px-2.5">
          <ChevronRight />
        </Button>
        <Button variant="primary" onClick={close} disabled={working}>
          <Check />
          Done
        </Button>
      </div>

      {movable ? (
        <div role="toolbar" aria-label={target.length > 1 ? `${target.length} chosen lines` : 'Chosen line'} className={BAR}>
          <span className="flex shrink-0 items-center gap-0.5">
            <Button aria-label="Move left" title="Move left" className={NUDGE} onClick={() => nudge(-1, 0)}>
              <ChevronLeft />
            </Button>
            <Button aria-label="Move up" title="Move up" className={NUDGE} onClick={() => nudge(0, -1)}>
              <ChevronLeft className="rotate-90" />
            </Button>
            <Button aria-label="Move down" title="Move down" className={NUDGE} onClick={() => nudge(0, 1)}>
              <ChevronRight className="rotate-90" />
            </Button>
            <Button aria-label="Move right" title="Move right" className={NUDGE} onClick={() => nudge(1, 0)}>
              <ChevronRight />
            </Button>
            <Button aria-label={target.length > 1 ? 'Remove the lines' : 'Remove'} title="Take out of the page" className="!h-9 !px-2.5" disabled={working} onClick={() => void apply({ to: '' })}>
              <Trash2 />
            </Button>
          </span>
          <Gap />
          <select aria-label="Font" className={select} value={shown.family ?? ''} disabled={target.some((l) => l.fixed === 'script')} onChange={(e) => e.currentTarget.value && ask({ family: e.currentTarget.value as Family })}>
            <option value="">{fontTitle(read?.fonts[look.shows[0].font]?.name ?? '')}</option>
            {FAMILIES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <span className="flex shrink-0 gap-1">
            <button type="button" aria-label="Bold" aria-pressed={isBold} className={`${toggle(isBold)} font-bold`} onClick={() => ask({ bold: !isBold })}>
              B
            </button>
            <button type="button" aria-label="Italic" aria-pressed={isItalic} className={`${toggle(isItalic)} font-serif italic`} onClick={() => ask({ italic: !isItalic })}>
              I
            </button>
          </span>
          <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
            Size
            <input type="number" min={4} max={200} step={0.5} value={pt} onChange={(e) => Number(e.currentTarget.value) >= 4 && ask({ size: Math.min(200, Number(e.currentTarget.value)) }, 600)} className={`${select} w-18 tabular-nums`} />
          </label>
          <Gap />
          <Swatches label="Colour" value={shown.color ?? look.color} onChange={(color) => color && ask({ color }, FEW.some((c) => c.value === color) || color === '#000000' ? 0 : 500)} list={[{ value: '#000000', name: 'Black' }, ...FEW.slice(1)]} />
          <Gap />
          <button type="button" aria-label="The whole paragraph" title="The whole paragraph" className={toggle(false)} disabled={target.length > 1} onClick={() => chooseAll(paragraphOf(read!.lines, chosen[0]))}>
            <TextLines />
          </button>
          <button type="button" aria-label="Choose several" title="Choose several" aria-pressed={several} className={toggle(several)} onClick={() => setSeveral(!several)}>
            <ListChecks />
          </button>
        </div>
      ) : (
        <div className={`${BAR} justify-between text-sm text-muted`}>
          <span className="min-w-0 truncate">{count ? 'Drag a line to move it. Double-click for the whole paragraph.' : ''}</span>
          <Button className="!h-9 shrink-0 border border-line" onClick={() => useStore.setState({ tool: 'sign', previewPage: page.id })}>
            <Type />
            Add text, pictures or shapes
          </Button>
        </div>
      )}

      <div ref={frame} className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full w-max min-w-full place-items-center p-3">
          {!view ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="spin size-5" aria-hidden="true" />
              Drawing the page…
            </div>
          ) : (
            <div
              ref={sheet}
              className={`relative bg-white shadow-[0_12px_40px_-12px_rgb(16_24_40/0.45)] ${busy && read ? '[&_*]:!cursor-progress' : ''}`}
              style={{ width: size[0], height: size[1] }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={letGo}
              onKeyDown={onKeys}
              onDoubleClick={(e) => {
                const i = (e.target as HTMLElement).closest<HTMLElement>('[data-line]')?.dataset.line
                if (i && read) chooseAll(paragraphOf(read.lines, Number(i)))
              }}
              onClick={(e) => {
                if (justDragged.current) return void (justDragged.current = false)
                const on = (e.target as HTMLElement).closest<HTMLElement>('[data-line]')
                if (on) choose(Number(on.dataset.line), several || e.shiftKey || e.ctrlKey || e.metaKey)
                else if (!busy) setChosen([])
              }}
            >
              {view.url && <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute inset-0 size-full object-contain" />}
              {buttons}
              {/* The lines on their way: the picture of them goes along, and where they were is paler. */}
              {away &&
                target.map((l, i) => {
                  const place = fits(l, view.size[0], view.size[1])
                  return (
                    <span key={i} aria-hidden="true" className="pointer-events-none">
                      <span className="absolute z-10 bg-white/80" style={place} />
                      <span data-moving className="absolute z-20 overflow-hidden rounded-[2px] shadow-[0_2px_10px_rgb(16_24_40/0.35)] ring-2 ring-ink" style={{ ...place, transform: `translate(${off.dx * perPoint}px, ${off.dy * perPoint}px)` }}>
                        {view.url && <img src={view.url} alt="" draggable={false} className="absolute max-w-none" style={{ width: size[0], height: size[1], left: -((l.x - (l.fixed === 'turned' ? 0 : 1.5)) * perPoint), top: -((l.y - l.size * (l.fixed === 'turned' ? 1 : 0.92)) * perPoint) }} />}
                      </span>
                    </span>
                  )
                })}
              {frameBox && <span aria-hidden="true" className="pointer-events-none absolute z-20 border border-ink bg-[rgb(191_219_254/0.3)]" style={{ left: frameBox.x * perPoint, top: frameBox.y * perPoint, width: frameBox.w * perPoint, height: frameBox.h * perPoint }} />}
            </div>
          )}
        </div>
      </div>

      <div className="flex max-h-[45%] min-h-10 shrink-0 flex-col justify-center overflow-auto border-t border-line bg-desk px-3 py-2 text-sm sm:px-6">
        {line && !line.fixed ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void apply({ to: text.trim() ? text : '' })
            }}
          >
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-muted">
              What this line says
              <input
                ref={box}
                className="h-10 w-full rounded-lg border border-line bg-desk px-2.5 text-base text-fg outline-none focus:ring-2 focus:ring-ink"
                value={text}
                maxLength={2000}
                autoComplete="off"
                spellCheck={false}
                disabled={working}
                onChange={(e) => setText(e.currentTarget.value)}
              />
            </label>
            <Button type="submit" variant="primary" disabled={busy || text === line.text}>
              {working ? <LoaderCircle className="spin" /> : <Check />}
              {text.trim() ? 'Change it' : 'Remove the line'}
            </Button>
            {slow && <Button onClick={stopAll}>Stop</Button>}
            {notice && (
              <p role="status" className="basis-full font-medium">
                {notice.text}
              </p>
            )}
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <p role="status" className={notice || target.length ? 'font-medium' : 'text-muted'}>
              {notice?.text ??
                (line
                  ? WHY[line.fixed!] + (canMove(line) ? '' : OTHERWISE)
                  : target.length
                    ? `${target.length} lines chosen. Drag them, use the arrow keys, or change how they look.`
                    : !read || !view
                      ? 'Reading the page…'
                      : count
                        ? 'Click a line to change what it says. The old words are taken out of the file, not covered up.'
                        : read.picture
                          ? 'This page is a picture, such as a scan, so there’s no text in it to change. You can cover words with Redact and write with Fill and sign.'
                          : 'The page couldn’t be read.')}
            </p>
            {slow && <Button onClick={stopAll}>Stop</Button>}
          </div>
        )}
      </div>
    </div>
  )
}
