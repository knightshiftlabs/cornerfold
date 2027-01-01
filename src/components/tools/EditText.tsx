import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, Undo2 } from '../icons'
import { isCancelled, stopAll } from '../../lib/cancel'
import { editLine, linesOn, type Edited, type Lines } from '../../lib/textEditRun'
import type { Line } from '../../lib/textLines'
import { useStore } from '../../lib/store'
import { Button } from '../ui'
import { usePageView } from './usePageView'

const list = (letters: string[]) => letters.map((c) => `“${c}”`).join(letters.length === 2 ? ' and ' : ', ')
const WHY: Record<NonNullable<Line['fixed']>, string> = {
  script: 'Letters in this script join and change shape, so they can’t be changed one at a time.',
  turned: 'This line runs at an angle, which can’t be edited yet.',
  drawn: 'These letters are drawings, not text in a font, so they can’t be changed.',
  inside: 'This line is part of a drawing the page uses as a whole, which can’t be edited yet.',
}
const OTHERWISE = ' To replace it, black it out with Redact, or write over it with Fill and sign.'

/** What came of a change, and whether it needs looking at. */
function outcome(done: Edited, line: Line, room: number): { text: string; look?: boolean } {
  if (done.status === 'same') return { text: 'That’s what it says already.' }
  if (done.status === 'letters') return { text: `Neither the page’s font nor a standard one has ${list(done.missing)}. Nothing was changed.`, look: true }
  if (done.status === 'cannot') return { text: `This line can’t be changed without risking the rest of the page, so nothing was changed.${OTHERWISE}`, look: true }
  const over = line.x + line.w + done.longer > room
  const font = done.missing.length ? `The page’s font doesn’t have ${list(done.missing)}, so “${done.word}” is in a standard font like it. Check that it looks right.` : 'Changed, in the page’s own font.'
  return { text: over ? `${font} The line is longer now, and runs into what’s beside it.` : font, look: over || !!done.missing.length }
}

/** Changes what the page itself says, a line at a time. */
export default function EditText() {
  const pages = useStore((s) => s.pages)
  const startId = useStore((s) => s.previewPage)
  const close = useStore((s) => s.closeTool)
  const [pageId, setPageId] = useState(startId ?? pages[0]?.id)
  const at = Math.max(0, pages.findIndex((p) => p.id === pageId))
  const page = pages[at]
  const { view } = usePageView(page)
  const [read, setRead] = useState<Lines | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [notice, setNotice] = useState<{ text: string; look?: boolean } | null>(null)
  const [working, setWorking] = useState(false)
  /** Nearly every change is made at once. One that isn't can be called off. */
  const [slow, setSlow] = useState(false)
  /** How many changes made here can be taken back. */
  const [made, setMade] = useState(0)
  const frame = useRef<HTMLDivElement>(null)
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
  }, [view])
  useEffect(() => {
    if (!page) close()
  }, [page])
  useEffect(() => {
    if (!page || !view) return
    let alive = true
    setRead(null)
    linesOn(page, view.size).then(
      (lines) => alive && setRead(lines),
      () => alive && setRead({ lines: [], picture: false }),
    )
    return () => void (alive = false)
  }, [page?.id, page?.sourceId, page?.index, view?.size.join()])

  const line = chosen === null ? undefined : read?.lines[chosen]
  const choose = (i: number) => {
    if (working || !read) return
    setChosen(i)
    setText(read.lines[i].text)
    setNotice(null)
  }
  useEffect(() => {
    if (line && !line.fixed) box.current?.focus()
  }, [chosen, line])
  const go = (step: number) => {
    if (!pages[at + step] || working) return
    setChosen(null)
    setNotice(null)
    setPageId(pages[at + step].id)
  }
  const change = async () => {
    if (!line || line.fixed || working || !view) return
    setWorking(true)
    setNotice(null)
    // As far as the line may go: what stands beside it, or the edge of the page.
    const beside = read!.lines.filter((l) => l !== line && Math.abs(l.y - line.y) < line.size && l.x > line.x + line.w - 1)
    const room = Math.min(view.size[0], ...beside.map((l) => l.x))
    try {
      const done = await editLine(page, line, text)
      setNotice(outcome(done, line, room))
      if (done.status === 'ok') {
        setMade((n) => n + 1)
        setChosen(null)
      }
    } catch (e) {
      setNotice(isCancelled(e) ? { text: 'Stopped. Nothing was changed.' } : { text: `The page couldn’t be changed: ${e instanceof Error ? e.message : String(e)}`, look: true })
    } finally {
      setWorking(false)
    }
  }
  const back = () => {
    useStore.getState().undo()
    setMade((n) => n - 1)
    setChosen(null)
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
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (working) stopAll()
      else if (chosen !== null) setChosen(null)
      else close()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [chosen, working])

  if (!page) return null
  const count = read?.lines.length ?? 0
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
          <Button onClick={back} disabled={working}>
            <Undo2 />
            Undo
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

      <div ref={frame} className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full w-max min-w-full place-items-center p-3">
          {!view ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="spin size-5" aria-hidden="true" />
              Drawing the page…
            </div>
          ) : (
            <div className="relative bg-white shadow-[0_12px_40px_-12px_rgb(16_24_40/0.45)]" style={{ width: size[0], height: size[1] }}>
              {view.url && <img src={view.url} alt={`Page ${at + 1}`} draggable={false} className="absolute inset-0 size-full object-contain" />}
              {read?.lines.map((l, i) => {
                const [w, h] = view.size
                return (
                  <button
                    key={i}
                    type="button"
                    data-line
                    aria-label={l.text.trim()}
                    aria-pressed={i === chosen}
                    disabled={working}
                    onClick={() => choose(i)}
                    className={`absolute rounded-[2px] outline-none focus-visible:ring-2 focus-visible:ring-ink ${i === chosen ? 'z-10 bg-[rgb(191_219_254/0.45)] ring-2 ring-ink' : l.fixed ? 'cursor-help hover:bg-[rgb(120_130_150/0.18)]' : 'cursor-text ring-[rgb(37_99_235/0.45)] hover:bg-[rgb(191_219_254/0.35)] hover:ring-1'}`}
                    style={
                      l.fixed === 'turned'
                        ? { left: `${(l.x / w) * 100}%`, top: `${((l.y - l.size) / h) * 100}%`, width: `${(l.size / w) * 100}%`, height: `${(l.size / h) * 100}%` }
                        : { left: `${((l.x - 1.5) / w) * 100}%`, top: `${((l.y - l.size * 0.92) / h) * 100}%`, width: `${((l.w + 3) / w) * 100}%`, height: `${((l.size * 1.22) / h) * 100}%` }
                    }
                  />
                )
              })}
            </div>
          )}
        </div>
      </div>

      <div className="max-h-[45%] shrink-0 overflow-auto border-t border-line bg-desk px-3 py-2 text-sm sm:px-6">
        {line && !line.fixed ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void change()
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
            <Button type="submit" variant="primary" disabled={working || text === line.text}>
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
          <p role="status" className={notice || line ? 'font-medium' : 'text-muted'}>
            {line
              ? WHY[line.fixed!] + OTHERWISE
              : (notice?.text ??
                (!read || !view
                  ? 'Reading the page…'
                  : count
                    ? 'Click a line to change what it says. The old words are taken out of the file, not covered up.'
                    : read.picture
                      ? 'This page is a picture, such as a scan, so there’s no text in it to change. You can cover words with Redact and write with Fill and sign.'
                      : 'The page couldn’t be read.'))}
          </p>
        )}
      </div>
    </div>
  )
}
