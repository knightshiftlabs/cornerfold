import { useEffect, useMemo, useRef, useState } from 'react'
import { LoaderCircle, Search } from '../icons'
import type { Hit } from '../../lib/findText'
import { MAX_HITS } from '../../lib/findText'
import type { Mark } from '../../lib/marks'
import { redactionsOf } from '../../lib/marks'
import { pageMatches, personalMatches, type PersonalHit } from '../../lib/pageFind'
import { KINDS } from '../../lib/personal'
import { cancelWork, clearCancel, isCancelled } from '../../lib/cancel'
import { newId, useStore, type Page } from '../../lib/store'
import type { Finding } from '../../lib/routes'
import { Segmented } from '../controls'
import { Button, Sheet } from '../ui'

interface Found<H extends Hit = Hit> {
  key: string
  page: Page
  number: number
  hit: H
}

/** The part of a box already covered by redactions on the page, as a share of the box. */
const covered = (box: { x: number; y: number; w: number; h: number }, others: { x: number; y: number; w: number; h: number }[]) =>
  others.some((o) => {
    const w = Math.min(box.x + box.w, o.x + o.w) - Math.max(box.x, o.x)
    const h = Math.min(box.y + box.h, o.y + o.h) - Math.max(box.y, o.y)
    return w > 0 && h > 0 && (w * h) / (box.w * box.h) > 0.8
  })

type Look<H extends Hit> = (page: Page) => Promise<{ hasText: boolean; hits: H[] }>

/** Goes through every page with `look`, keeping what it finds and what is ticked. A new search, or closing, ends the last. */
function useSearch<H extends Hit>(tickFirst: (hit: H) => boolean = () => true) {
  const pages = useStore((s) => s.pages)
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null)
  const [found, setFound] = useState<Found<H>[] | null>(null)
  const [unsearchable, setUnsearchable] = useState(0)
  const [failed, setFailed] = useState(0)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const run = useRef(0)
  useEffect(() => () => void (run.current = -1), [])

  const search = async (look: Look<H>) => {
    if (run.current < 0) return
    const mine = ++run.current
    const list = useStore.getState().pages
    setFound(null)
    setProgress({ done: 0, of: list.length })
    const out: Found<H>[] = []
    let none = 0
    let bad = 0
    for (let i = 0; i < list.length; i++) {
      if (run.current !== mine) return
      const page = list[i]
      try {
        const { hasText, hits } = await look(page)
        if (!hasText) none++
        for (const [n, hit] of hits.entries()) if (out.length < MAX_HITS) out.push({ key: `${page.id}:${n}`, page, number: i + 1, hit })
      } catch {
        bad++
      }
      if (run.current === mine) setProgress({ done: i + 1, of: list.length })
      if (out.length >= MAX_HITS) break
    }
    if (run.current !== mine) return
    setFound(out)
    setUnsearchable(none)
    setFailed(bad)
    setTicked(new Set(out.filter((f) => tickFirst(f.hit)).map((f) => f.key)))
    setProgress(null)
  }
  const chosen = useMemo(() => (found ?? []).filter((f) => ticked.has(f.key)), [found, ticked])
  const toggle = (key: string) =>
    setTicked((t) => {
      const next = new Set(t)
      if (!next.delete(key)) next.add(key)
      return next
    })
  return { pages, progress, found, unsearchable, failed, ticked, setTicked, chosen, toggle, search, capped: (found?.length ?? 0) >= MAX_HITS }
}

/** Turns what was chosen into redaction boxes, leaving out what is covered already. Returns the first page that got one. */
function addBoxes(chosen: readonly Found[]): string | null {
  const added: Record<string, Mark[]> = {}
  for (const f of chosen) {
    const already = [...redactionsOf(f.page.marks), ...redactionsOf(added[f.page.id])]
    for (const box of f.hit.boxes) {
      if (covered(box, already)) continue
      ;(added[f.page.id] ??= []).push({ id: newId(), kind: 'redact', ...box })
    }
  }
  if (!Object.keys(added).length) return null
  useStore.getState().addMarks(added)
  return chosen.find((f) => added[f.page.id])!.page.id
}

const Searching = ({ progress }: { progress: { done: number; of: number } }) => (
  <span className="inline-flex items-center gap-2 text-muted">
    <LoaderCircle className="spin size-4" aria-hidden="true" />
    Searching page {Math.min(progress.done + 1, progress.of)} of {progress.of}…
  </span>
)

function Row({ f, on, toggle, note }: { f: Found; on: boolean; toggle: () => void; note?: string }) {
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm">
        <input type="checkbox" checked={on} onChange={toggle} className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]" />
        <span className="shrink-0 tabular-nums text-muted">Page {f.number}</span>
        <span className="min-w-0 break-words">
          <span className="text-muted">{f.hit.before}</span>
          <mark className="rounded bg-hi px-0.5 font-semibold text-[var(--on-paper)]">{f.hit.text}</mark>
          <span className="text-muted">{f.hit.after}</span>
          {note && <span className="block text-xs text-muted">{note}</span>}
        </span>
      </label>
    </li>
  )
}

const LINK = 'font-medium underline underline-offset-2'

interface FinderProps {
  onSwitch: (to: Finding) => void
  onClose: () => void
  onAdded: (firstPageId: string) => void
}
const FINDERS: { value: Finding; label: string }[] = [
  { value: 'words', label: 'Words you type' },
  { value: 'numbers', label: 'Personal numbers' },
]
/** The two finders are one place to the person using them, with this choice at the top of both. */
const LookFor = ({ now, onSwitch }: { now: Finding; onSwitch: FinderProps['onSwitch'] }) => (
  <div className="mb-5">
    <Segmented label="Look for" value={now} options={FINDERS} onChange={(to) => to !== now && onSwitch(to)} />
  </div>
)

/**
 * Find words in the document and turn what is found into redaction boxes. Every match is listed first, with the
 * words around it, and only the ones left ticked are added. Nothing is applied until the document is exported.
 */
export function FindRedact({ onSwitch, onClose, onAdded }: FinderProps) {
  const [query, setQuery] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const { progress, found, unsearchable, failed, ticked, setTicked, chosen, toggle, search: go, capped } = useSearch()
  const search = async () => {
    const asked = query.trim()
    if (!asked || progress) return
    const { sources, fieldValues, paper } = useStore.getState()
    await go((page) => pageMatches(sources[page.sourceId], page, asked, { matchCase, wholeWord }, fieldValues[page.sourceId], paper))
  }
  const pagesWithHits = new Set((found ?? []).map((f) => f.page.id)).size
  const add = () => {
    const first = addBoxes(chosen)
    if (first) onAdded(first)
    else onClose()
  }

  return (
    <Sheet
      title="Find and redact"
      intro="Search every page for a word or phrase. Check the matches below, then add boxes over the ones you want covered."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={add} disabled={!found || chosen.length === 0}>
            Add {chosen.length || ''} {chosen.length === 1 ? 'redaction' : 'redactions'}
          </Button>
        </>
      }
    >
      <LookFor now="words" onSwitch={onSwitch} />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <label htmlFor="find-text" className="text-sm font-semibold">
          Words to find
        </label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="find-text"
            data-autofocus
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
            className="h-12 min-w-0 flex-1 rounded-2xl border border-line bg-paper px-4 text-base outline-none focus:border-ink"
          />
          <Button type="submit" variant="primary" disabled={!query.trim() || !!progress} className="!h-12">
            <Search />
            Find
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.currentTarget.checked)} className="size-4 accent-[var(--ink)]" />
            Match capitals
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.currentTarget.checked)} className="size-4 accent-[var(--ink)]" />
            Whole words only
          </label>
        </div>
      </form>

      <div role="status" aria-live="polite" className="mt-4 text-sm">
        {progress ? (
          <Searching progress={progress} />
        ) : found ? (
          <span className="font-medium">
            {found.length === 0 ? 'No matches.' : `${capped ? 'The first ' : ''}${found.length} ${found.length === 1 ? 'match' : 'matches'} on ${pagesWithHits} ${pagesWithHits === 1 ? 'page' : 'pages'}.`}
            {capped && ' Search for something more specific to see the rest.'}
          </span>
        ) : null}
      </div>

      {found && found.length > 0 && (
        <>
          <div className="mt-2 flex gap-3 text-sm">
            <button type="button" className={LINK} onClick={() => setTicked(new Set(found.map((f) => f.key)))}>
              Tick all
            </button>
            <button type="button" className={LINK} onClick={() => setTicked(new Set())}>
              Untick all
            </button>
          </div>
          <ul className="mt-2 max-h-[32dvh] sm:max-h-[40dvh] divide-y divide-line overflow-y-auto rounded-2xl border border-line bg-paper">
            {found.map((f) => (
              <Row key={f.key} f={f} on={ticked.has(f.key)} toggle={() => toggle(f.key)} />
            ))}
          </ul>
        </>
      )}

      {found && (unsearchable > 0 || failed > 0) && (
        <p className="mt-3 text-sm font-medium">
          {unsearchable > 0 && `${unsearchable} ${unsearchable === 1 ? 'page has' : 'pages have'} no text to search (scans and photos), so Find can’t see words on ${unsearchable === 1 ? 'it' : 'them'} yet: use Read text in scans first, or draw a box by hand. `}
          {failed > 0 && `${failed} ${failed === 1 ? 'page' : 'pages'} could not be read.`}
        </p>
      )}

      <p className="mt-3 text-xs text-muted">
        Boxes are placed from the text on each page and can be a little off, so look over every page afterwards. Only text the page really contains is found, form answers and typed notes included: words in a picture are not.
      </p>
    </Sheet>
  )
}

/** Said under a find when its heading doesn't already: what it is exactly, or that it may be nothing. */
function noteFor({ name, sure }: PersonalHit) {
  if (sure) return PLAIN.has(name) ? undefined : name
  return `Looks like ${/^[AEI]/.test(name) ? 'an' : 'a'} ${/^(Aadhaar|PAN|GSTIN|IBAN|Social)/.test(name) ? name : name[0].toLowerCase() + name.slice(1)}, but may not be`
}
const PLAIN = new Set(['Aadhaar number', 'PAN', 'Phone number', 'Email address', 'Card number', 'Account number', 'Date of birth', 'QR code'])

const ALL_KINDS = new Set(KINDS.map((k) => k.id))
const GROUPS = [...KINDS, { id: 'qr' as const, label: 'QR codes', hint: 'An Aadhaar’s holds its owner’s details' }]

/**
 * Hide personal numbers: looks for Aadhaar, PAN, phone, card and account numbers and the like on every page, lists them
 * by kind, and covers the ones left ticked. Like Find and redact, it only places boxes, which can be looked over first.
 */
export function HidePersonal({ onSwitch, onClose, onAdded }: FinderProps) {
  const [keepLast4, setKeepLast4] = useState(false)
  /** What reading the scans is up to, while it is. */
  const [reading, setReading] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // What only may be personal is listed but left to the person to tick, except an Aadhaar or card number: one digit
  // misread from a scan is enough to make one of those look wrong, and it is still someone's.
  const { progress, found, unsearchable, failed, ticked, setTicked, chosen, toggle, search, capped } = useSearch<PersonalHit>((h) => h.sure || h.kind === 'aadhaar' || h.kind === 'card')

  const look = () => {
    const { sources, fieldValues, paper } = useStore.getState()
    return search((page) => personalMatches(sources[page.sourceId], page, ALL_KINDS, fieldValues[page.sourceId], paper))
  }
  // There is nothing to fill in first, so it starts by itself. Closing the panel stops reading that is still going on.
  const working = useRef(false)
  useEffect(() => {
    void look()
    return () => {
      if (working.current) cancelWork()
    }
  }, [])

  /** Reads the words on scans and photos, so that the numbers on them can be found, and looks again. */
  const readScans = async () => {
    clearCancel()
    working.current = true
    setProblem(null)
    setReading('Getting ready')
    try {
      const { recognizePages } = await import('../../lib/ocr')
      const { read } = await recognizePages({ auto: false, languages: ['eng'] }, setReading, useStore.getState().pages)
      if (!read) setProblem('No words could be made out on them. Draw boxes by hand instead.')
    } catch (e) {
      if (isCancelled(e)) return // what was found before is still listed
      setProblem(`Couldn’t read them: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      working.current = false
      clearCancel()
      setReading(null)
    }
    await look()
  }

  const shorten = (f: Found<PersonalHit>) => (keepLast4 && f.hit.masked ? { ...f, hit: { ...f.hit, ...f.hit.masked } } : f)
  const shown = (found ?? []).map(shorten)
  const groups = GROUPS.map((g) => ({ ...g, items: shown.filter((f) => f.hit.kind === g.id) })).filter((g) => g.items.length)
  const setGroup = (items: Found[], on: boolean) =>
    setTicked((t) => {
      const next = new Set(t)
      for (const f of items) {
        if (on) next.add(f.key)
        else next.delete(f.key)
      }
      return next
    })
  const add = () => {
    const first = addBoxes(chosen.map(shorten))
    if (first) onAdded(first)
    else onClose()
  }
  const scans = `${unsearchable} ${unsearchable === 1 ? 'page is a picture' : 'pages are pictures'}`

  return (
    <Sheet
      title="Hide personal numbers"
      intro="Finds Aadhaar, PAN, phone, card and bank account numbers, emails, birth dates and QR codes on every page. Check the list, then cover the ones you choose."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={add} disabled={!found || chosen.length === 0 || !!reading}>
            Cover {chosen.length || ''} {chosen.length === 1 ? 'item' : 'items'}
          </Button>
        </>
      }
    >
      <LookFor now="numbers" onSwitch={onSwitch} />
      <label className="flex gap-3 text-sm">
        <input
          type="checkbox"
          checked={keepLast4}
          onChange={(e) => setKeepLast4(e.currentTarget.checked)}
          className="mt-0.5 size-5 shrink-0 accent-[var(--ink)]"
        />
        <span>
          <span className="block font-semibold">Leave the last 4 digits showing</span>
          <span className="block text-muted">On Aadhaar, card and account numbers, like a masked Aadhaar.</span>
        </span>
      </label>

      <div role="status" aria-live="polite" className="mt-4 text-sm">
        {reading ? (
          <span className="flex items-center gap-2 text-muted">
            <LoaderCircle className="spin size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{reading}</span>
            <button type="button" className={`${LINK} ml-auto shrink-0 text-fg`} onClick={cancelWork}>
              Stop reading
            </button>
          </span>
        ) : progress ? (
          <Searching progress={progress} />
        ) : found ? (
          <span className="font-medium">
            {found.length ? `${capped ? 'The first ' : ''}${found.length} found.` : 'None found.'}
            {capped && ' Cover these, then look again for the rest.'}
          </span>
        ) : null}
      </div>

      {found && !reading && unsearchable > 0 && (
        <div className="mt-3 rounded-2xl border border-line p-3.5 text-sm">
          <p>
            {scans}, so the words on {unsearchable === 1 ? 'it' : 'them'} can’t be searched until they are read. Only QR codes were looked for there.
          </p>
          <Button className="mt-2.5 border border-line" onClick={() => void readScans()}>
            Read {unsearchable === 1 ? 'it' : 'them'} and look again
          </Button>
          {problem && <p className="mt-2 font-medium">{problem}</p>}
        </div>
      )}

      {found && !reading && groups.length > 0 && (
        <div className="mt-3 space-y-4">
          {groups.map((g) => {
            const on = g.items.filter((f) => ticked.has(f.key)).length
            return (
              <section key={g.id} aria-label={g.label}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <h3 className="min-w-0">
                    <span className="font-semibold">{g.label}</span> <span className="text-muted">{g.hint}</span>
                  </h3>
                  <button type="button" className={`${LINK} shrink-0`} aria-label={`${on ? 'Untick' : 'Tick'} all: ${g.label}`} onClick={() => setGroup(g.items, !on)}>
                    {on ? 'Untick all' : 'Tick all'}
                  </button>
                </div>
                <ul className="mt-1.5 divide-y divide-line rounded-2xl border border-line bg-paper">
                  {g.items.map((f) => (
                    <Row key={f.key} f={f} on={ticked.has(f.key)} toggle={() => toggle(f.key)} note={noteFor(f.hit)} />
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}

      {found && failed > 0 && <p className="mt-3 text-sm font-medium">{`${failed} ${failed === 1 ? 'page' : 'pages'} could not be read.`}</p>}

      <p className="mt-4 text-xs text-muted">
        It can’t find names, addresses, signatures or faces, and it can miss a number, above all on a scan. Look over every page before you share the file.
      </p>
    </Sheet>
  )
}
