import { useState } from 'react'
import { Copy, LoaderCircle } from '../icons'
import type { Mark } from '../../lib/marks'
import { placeImage } from '../../lib/paper'
import { pdfPageSize } from '../../lib/pdf'
import { formatRanges, parseRanges, RangeProblem } from '../../lib/ranges'
import { describeRepeat, planRepeat, type Target } from '../../lib/repeat'
import { newId, useStore, type Page } from '../../lib/store'
import { Button, Sheet } from '../ui'

/** What the mark is called in sentences: "the box", "the signature". */
export const markName = (m: Mark) => (m.kind === 'redact' ? 'box' : m.kind === 'image' ? 'signature' : m.kind === 'text' ? 'text' : m.kind === 'pen' ? 'drawing' : m.kind)

/**
 * Puts the selected mark on other pages too, in the same place: a redaction over a header that repeats on every
 * page, or initials in each corner. Pages of another size are skipped and named, not given a mark somewhere else.
 */
export function RepeatMark({ mark, from, fromSize, onClose, onDone }: { mark: Mark; from: Page; fromSize: [number, number]; onClose: () => void; onDone: (message: string) => void }) {
  const pages = useStore((s) => s.pages)
  const sources = useStore((s) => s.sources)
  const paper = useStore((s) => s.paper)
  const addMarks = useStore((s) => s.addMarks)
  const [which, setWhich] = useState<'all' | 'some'>('all')
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const what = markName(mark)
  const others = pages.length - 1

  const sizeOf = async (p: Page): Promise<[number, number]> => {
    const source = sources[p.sourceId]
    if (source.kind === 'image') return placeImage((source.width ?? 1) * 0.75, (source.height ?? 1) * 0.75, paper).page
    return pdfPageSize(source, p.index)
  }

  const apply = async () => {
    let chosen: number[]
    try {
      chosen = which === 'all' ? pages.map((_, i) => i) : parseRanges(typed, pages.length)
    } catch (e) {
      return setProblem(e instanceof RangeProblem ? e.message : 'Those page numbers could not be read.')
    }
    const picked = chosen.filter((i) => pages[i].id !== from.id)
    if (!picked.length) return setProblem(`That is only the page the ${what} is already on. Choose some other pages.`)
    setProblem(null)
    setBusy(true)
    try {
      const targets: (Target & { marks?: Mark[] })[] = []
      for (const i of picked) targets.push({ id: pages[i].id, number: i + 1, size: await sizeOf(pages[i]), marks: pages[i].marks })
      const plan = planRepeat(mark, fromSize, targets, newId)
      if (Object.keys(plan.added).length) addMarks(plan.added)
      onDone(describeRepeat(plan, what, (numbers) => formatRanges(numbers.map((n) => n - 1))))
    } catch {
      setBusy(false)
      setProblem('Some pages could not be read, so nothing was added. Try again, or choose fewer pages.')
    }
  }

  return (
    <Sheet
      title={`Put this ${what} on other pages`}
      intro={`The copies go in the same place on each page. Pages of a different size are skipped, so nothing lands where you did not mean it to.`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void apply()} disabled={busy || (which === 'some' && !typed.trim())}>
            {busy ? <LoaderCircle className="spin" aria-hidden="true" /> : <Copy />}
            Add to pages
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void apply()
        }}
        className="space-y-3 text-sm"
      >
        <label className="flex items-center gap-2.5">
          <input type="radio" name="repeat-which" checked={which === 'all'} onChange={() => setWhich('all')} className="size-4 accent-[var(--ink)]" data-autofocus />
          <span>
            Every other page <span className="text-muted tabular-nums">({others})</span>
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <label className="flex items-center gap-2.5">
            <input type="radio" name="repeat-which" checked={which === 'some'} onChange={() => setWhich('some')} className="size-4 accent-[var(--ink)]" />
            These pages
          </label>
          <input
            aria-label="Pages to add it to"
            value={typed}
            onFocus={() => setWhich('some')}
            onInput={(e) => {
              setTyped(e.currentTarget.value)
              setWhich('some')
              setProblem(null)
            }}
            placeholder="2-5, 9"
            inputMode="numeric"
            autoComplete="off"
            className="h-11 w-40 rounded-2xl border border-line bg-paper px-4 text-base outline-none focus:border-ink"
          />
        </div>
        {problem && (
          <p role="alert" className="font-medium">
            {problem}
          </p>
        )}
      </form>
    </Sheet>
  )
}
