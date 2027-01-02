// Compare two PDFs: pick an old and a new version (from the files already added, or any other PDF on the device),
// and see which pages were added, taken out or changed, and which words changed on each page.
import { useEffect, useMemo, useRef, useState } from 'react'
import { describeSummary, pairLabel, reportText, summarize, withContext, type PageResult } from '../../lib/compare'
import { CompareCancelled, comparePdfs } from '../../lib/compareRun'
import { describeFileProblem, openForCompare } from '../../lib/ingest'
import { releaseSource } from '../../lib/pdf'
import { download } from '../../lib/download'
import { useStore, type Source } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { Field } from './parts'

const OTHER = '__other__'
const selectClass = 'h-11 w-full rounded-[min(var(--r-ctl),14px)] border border-line bg-paper px-3 text-[16px] text-[var(--on-paper)] outline-none focus:border-ink'

type State = { step: 'pick' } | { step: 'reading'; done: number; total: number } | { step: 'done'; results: PageResult[] } | { step: 'failed'; message: string }

export default function Compare() {
  const close = useStore((s) => s.closeTool)
  const sources = useStore((s) => s.sources)
  const pages = useStore((s) => s.pages)
  // Files added to Cornerfold that still have pages here, then any opened just for comparing.
  const added = useMemo(() => Object.values(sources).filter((s) => s.kind === 'pdf' && pages.some((p) => p.sourceId === s.id)), [sources, pages])
  const [extra, setExtra] = useState<Source[]>([])
  const extraRef = useRef(extra)
  extraRef.current = extra
  const all = [...added, ...extra]
  const [oldId, setOldId] = useState(added[0]?.id ?? '')
  const [newId, setNewId] = useState(added[1]?.id ?? '')
  // Files still being added when the panel opened are offered as soon as they arrive.
  useEffect(() => {
    if (!oldId && added[0]) setOldId(added[0].id)
    if (!newId && added[1]) setNewId(added[1].id)
  }, [added, oldId, newId])
  const [state, setState] = useState<State>({ step: 'pick' })
  const [problem, setProblem] = useState<string | null>(null)
  const stop = useRef(false)

  // Files opened only for comparing are let go when the panel closes.
  useEffect(
    () => () => {
      stop.current = true
      for (const s of extraRef.current) releaseSource(s.id)
    },
    [],
  )

  const choose = (side: 'old' | 'new', value: string) => {
    setProblem(null)
    if (value !== OTHER) return side === 'old' ? setOldId(value) : setNewId(value)
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/pdf,.pdf'
    input.hidden = true
    input.onchange = async () => {
      const f = input.files?.[0]
      input.remove()
      if (!f) return
      try {
        const s = await openForCompare(f)
        setExtra((x) => [...x, s])
        if (side === 'old') setOldId(s.id)
        else setNewId(s.id)
      } catch (e) {
        setProblem(describeFileProblem(f, e))
      }
    }
    input.addEventListener('cancel', () => input.remove())
    document.body.append(input)
    input.click()
  }

  const a = all.find((s) => s.id === oldId)
  const b = all.find((s) => s.id === newId)
  // The same file, whether picked twice or chosen again from the device.
  const same = useMemo(() => !!a && !!b && (a === b || (a.bytes.length === b.bytes.length && a.bytes.every((x, i) => x === b.bytes[i]))), [a, b])
  const run = async () => {
    if (!a || !b) return
    stop.current = false
    setState({ step: 'reading', done: 0, total: a.pageCount + b.pageCount })
    try {
      const results = await comparePdfs(a, b, (done, total) => setState({ step: 'reading', done, total }), () => stop.current)
      setState({ step: 'done', results })
    } catch (e) {
      if (e instanceof CompareCancelled) return setState({ step: 'pick' })
      setState({ step: 'failed', message: 'Cornerfold couldn’t read one of the files to compare them. It may be damaged.' })
    }
  }

  const options = (
    <>
      {all.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name} ({s.pageCount} {s.pageCount === 1 ? 'page' : 'pages'})
        </option>
      ))}
      <option value={OTHER}>Choose a PDF on this device…</option>
    </>
  )
  const picker = (side: 'old' | 'new', label: string, value: string) => (
    <Field id={`compare-${side}`} label={label}>
      <select id={`compare-${side}`} className={selectClass} value={value} onChange={(e) => choose(side, e.currentTarget.value)}>
        {!value && <option value="">Choose a file</option>}
        {options}
      </select>
    </Field>
  )

  const result = state.step === 'done' ? state.results : null
  const changes = result?.filter((r) => !r.moved && (r.pair.kind !== 'same' || r.looksDifferent)) ?? []

  return (
    <Sheet
      title="Compare two PDFs"
      wide
      intro="Shows what changed from an older version to a newer one: pages added or taken out, and the words changed on each page. The files never leave this device."
      onClose={close}
      footer={
        result && a && b ? (
          <>
            <Button onClick={() => setState({ step: 'pick' })}>Compare others</Button>
            <Button variant="primary" onClick={() => download(new TextEncoder().encode(reportText(a.name, b.name, result)), `${a.name} vs ${b.name}.txt`, 'text/plain;charset=utf-8')}>
              Save as .txt
            </Button>
          </>
        ) : state.step === 'reading' ? (
          <Button onClick={() => (stop.current = true)}>Stop</Button>
        ) : (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" data-autofocus disabled={!a || !b || same} onClick={run}>
              Compare
            </Button>
          </>
        )
      }
    >
      {result && a && b ? (
        <div>
          <p role="status" className="text-sm font-semibold">
            {describeSummary(summarize(result))}
          </p>
          <p className="mt-1 text-sm text-muted">
            {a.name} (old) and {b.name} (new). Only the text is compared word by word; pages with no text, such as scans, are compared by how they look.
          </p>
          {changes.length > 0 && (
            <ol className="mt-4 flex flex-col gap-3" aria-label="Changes">
              {changes.map((r, k) => (
                <li key={k} className="rounded-2xl border border-line bg-paper p-3.5 text-[var(--on-paper)]">
                  <h3 className="text-sm font-bold">{pairLabel(r.pair)}</h3>
                  <Change r={r} />
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : state.step === 'reading' ? (
        <p role="status" className="text-sm">
          Reading page {Math.min(state.done + 1, state.total)} of {state.total}…
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {picker('old', 'Old version', oldId)}
          {picker('new', 'New version', newId)}
          {(problem || same || state.step === 'failed') && (
            <p role="alert" className="flex items-start gap-2 text-sm font-medium">
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />
              {problem ?? (same ? 'Choose two different files.' : state.step === 'failed' ? state.message : '')}
            </p>
          )}
          <p className="text-sm text-muted">Files are compared as they were added, without changes made here (such as redactions or turned pages). Files you choose from the device are only read for the comparison; they aren’t added to your pages.</p>
        </div>
      )}
    </Sheet>
  )
}

function Change({ r }: { r: PageResult }) {
  const note = 'mt-1.5 text-sm text-[var(--on-paper-muted)]'
  if (r.pair.kind === 'added') return <p className={note}>This page is new.</p>
  if (r.pair.kind === 'removed') return <p className={note}>This page is no longer there.</p>
  if (r.noText) return <p className={note}>No text on these pages (scans or pictures), and they look different.</p>
  if (r.pair.kind === 'same' && r.looksDifferent) return <p className={note}>The words are the same, but the page looks different: a picture, colour or layout changed.</p>
  if (!r.ops) return <p className={note}>This page is too long to compare word by word, but its text changed.</p>
  return (
    <p className="mt-1.5 text-[0.95rem] leading-relaxed [overflow-wrap:anywhere]">
      {withContext(r.ops).map((op, k) =>
        op.kind === 'gap' ? (
          <span key={k} className="text-[var(--on-paper-muted)]">
            {' … '}
          </span>
        ) : op.kind === 'del' ? (
          <del key={k} className="rounded bg-[var(--del-bg)] px-0.5 text-[var(--del-fg)]">
            <span className="sr-only">[taken out: </span>
            {op.words.join(' ')}
            <span className="sr-only">]</span>{' '}
          </del>
        ) : op.kind === 'ins' ? (
          <ins key={k} className="rounded bg-[var(--ins-bg)] px-0.5 text-[var(--ins-fg)] no-underline">
            <span className="sr-only">[put in: </span>
            {op.words.join(' ')}
            <span className="sr-only">]</span>{' '}
          </ins>
        ) : (
          <span key={k}>{op.words.join(' ')} </span>
        ),
      )}
    </p>
  )
}
