// The tool panels. Loaded only when a tool is first opened, so they cost nothing on the first screen.
import { lazy, useMemo, useState } from 'react'
import { collectMarkdown, collectText, exportProtected, exportStamped, saveImages, savePictures } from '../../lib/exporters'
import { BATES_DIGITS, MAX_BAND, MAX_PREFIX, SLOTS, bandText, bandsEmpty, fillBand, labelsFor, type Band, type BandOptions, type NumberFormat, type NumberOptions, type NumberPosition, type Slot, type WatermarkOptions } from '../../lib/stampText'
import { baseName, download } from '../../lib/actions'
import { describePaper, placeImage, type Paper } from '../../lib/paper'
import { chunks, selectIndices, splitBy } from '../../lib/pageTools'
import { everyNth, formatRanges, parseGroups, parseRanges } from '../../lib/ranges'
import { useStore } from '../../lib/store'
import { MM, PAPERS, type Margins, type PaperName } from '../../lib/layout'
import { EMPTY_DETAILS, MAX_DETAIL, cleanDetails, detailsProblem, type DocDetails } from '../../lib/details'
import { Button, Sheet } from '../ui'
import { Choices, Field, TextInput, useScope } from './parts'
import Preview from './Preview'
import FillSign from './FillSign'
import FormMaker from './FormMaker'
import EditText from './EditText'
import Compare from './Compare'
import OcrPanel from './Ocr'
import CleanScansPanel from './CleanScans'
import { describeSheets, planSheets, type PerSheet, type SheetOptions } from '../../lib/sheets'
import { takeMarkdownIntent } from '../../lib/routes'
import FlattenPhotoPanel from './FlattenPhoto'
import ScanCamera from './Scan'

// Reading a page's structure and writing Word and Excel files is a good deal of code: it comes when it is asked for.
const ArchivePanel = lazy(() => import('./Archive'))
const OfficePanel = lazy(() => import('./Office'))

export default function Tools() {
  const tool = useStore((s) => s.tool)
  if (tool === 'select') return <SelectPanel />
  if (tool === 'split') return <SplitPanel />
  if (tool === 'paper') return <PaperPanel />
  if (tool === 'preview') return <Preview />
  if (tool === 'sign') return <FillSign />
  if (tool === 'edit') return <EditText />
  if (tool === 'form') return <FormMaker />
  if (tool === 'images') return <ImagesPanel />
  if (tool === 'word' || tool === 'excel' || tool === 'powerpoint') return <OfficePanel key={tool} kind={tool} />
  if (tool === 'archive') return <ArchivePanel />
  if (tool === 'text') return <TextPanel />
  if (tool === 'numbers') return <NumbersPanel />
  if (tool === 'bands') return <BandsPanel />
  if (tool === 'watermark') return <WatermarkPanel />
  if (tool === 'protect') return <ProtectPanel />
  if (tool === 'details') return <DetailsPanel />
  if (tool === 'layout') return <LayoutPanel />
  if (tool === 'pictures') return <PicturesPanel />
  if (tool === 'compare') return <Compare />
  if (tool === 'ocr') return <OcrPanel />
  if (tool === 'clean') return <CleanScansPanel />
  if (tool === 'sheets') return <SheetsPanel />
  if (tool === 'flatten') return <FlattenPhotoPanel />
  if (tool === 'scan') return <ScanCamera />
  return null
}

const pagesWord = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
const problemOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function SelectPanel() {
  const pages = useStore((s) => s.pages)
  const selected = useStore((s) => s.selected)
  const close = useStore((s) => s.closeTool)
  const total = pages.length
  const [text, setText] = useState(() => formatRanges(pages.flatMap((p, i) => (selected.has(p.id) ? [i] : []))))
  const [step, setStep] = useState('3')

  const typed = useMemo(() => {
    if (!text.trim()) return null
    try {
      return { indices: parseRanges(text, total) }
    } catch (e) {
      return { error: problemOf(e) }
    }
  }, [text, total])
  const nth = Math.floor(Number(step))
  const pick = (indices: number[]) => {
    selectIndices(indices)
    close()
  }

  return (
    <Sheet
      title="Select pages"
      intro={`This document has ${pagesWord(total)}.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!typed?.indices?.length} onClick={() => typed?.indices && pick(typed.indices)}>
            Select
          </Button>
        </>
      }
    >
      <Field id="select-ranges" label="Page numbers" error={typed?.error} hint={typed?.indices ? `Selects ${typed.indices.length} of ${pagesWord(total)}.` : 'For example 1-3, 7, 10- (a number then a dash means “to the end”).'}>
        <TextInput
          id="select-ranges"
          data-autofocus
          inputMode="text"
          placeholder="1-3, 7, 10-"
          value={text}
          aria-describedby="select-ranges-note"
          aria-invalid={!!typed?.error}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && typed?.indices?.length && pick(typed.indices)}
        />
      </Field>

      <div className="mt-6">
        <div className="text-sm font-semibold">Or pick a pattern</div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button className="border border-line" onClick={() => pick(everyNth(total, 2, 1))}>
            Odd pages
          </Button>
          <Button className="border border-line" onClick={() => pick(everyNth(total, 2, 2))}>
            Even pages
          </Button>
          <Button className="border border-line" onClick={() => pick(pages.map((_, i) => i))}>
            All
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="select-step" className="text-sm">
            Every
          </label>
          <TextInput id="select-step" inputMode="numeric" value={step} onInput={(e) => setStep(e.currentTarget.value)} className="!h-10 !w-20 text-center" aria-label="Every how many pages" />
          <span className="text-sm">pages, starting at that page</span>
          <Button className="border border-line" disabled={!(nth >= 2 && nth <= total)} onClick={() => pick(everyNth(total, nth, nth))}>
            Select every {nth >= 2 ? nth : 'N'}
          </Button>
        </div>
      </div>
    </Sheet>
  )
}

type SplitKind = 'each' | 'ranges' | 'every' | 'size'

function SplitPanel() {
  const total = useStore((s) => s.pages.length)
  const close = useStore((s) => s.closeTool)
  const [kind, setKind] = useState<SplitKind>('ranges')
  const [ranges, setRanges] = useState('')
  const [every, setEvery] = useState('2')
  const [megabytes, setMegabytes] = useState('5')

  const plan = useMemo((): { groups?: number[][]; maxBytes?: number; note?: string; error?: string } => {
    try {
      if (kind === 'each') return { groups: chunks(total, 1), note: `Makes ${total} PDFs, one for each page.` }
      if (kind === 'ranges') {
        if (!ranges.trim()) return { note: 'Each range you type becomes its own PDF. For example 1-3, 4-10 makes two.' }
        const groups = parseGroups(ranges, total)
        return { groups, note: `Makes ${groups.length} ${groups.length === 1 ? 'PDF' : 'PDFs'}: ${groups.map((g) => pagesWord(g.length)).join(', ')}.` }
      }
      if (kind === 'every') {
        const n = Math.floor(Number(every))
        if (!(n >= 1)) return { error: 'Type a number of pages, 1 or more.' }
        const groups = chunks(total, n)
        return { groups, note: `Makes ${groups.length} ${groups.length === 1 ? 'PDF' : 'PDFs'} of up to ${pagesWord(n)} each.` }
      }
      const mb = Number(megabytes)
      if (!(mb > 0)) return { error: 'Type a size in MB, such as 5 or 0.5.' }
      return { maxBytes: Math.round(mb * 1024 * 1024), note: `Puts as many pages in each PDF as fit under ${megabytes} MB. A page bigger than that on its own gets a PDF to itself.` }
    } catch (e) {
      return { error: problemOf(e) }
    }
  }, [kind, ranges, every, megabytes, total])

  const ready = !!(plan.groups?.length || plan.maxBytes)
  const go = () => {
    if (!ready) return
    close()
    void splitBy(plan.maxBytes ? { maxBytes: plan.maxBytes } : { groups: plan.groups! })
  }

  return (
    <Sheet
      title="Split"
      intro={`Splits the whole document (${pagesWord(total)}) in its current order. You get the PDFs together in one ZIP.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={go}>
            Split
          </Button>
        </>
      }
    >
      <Choices<SplitKind>
        label="How to split"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'ranges', label: 'By ranges' },
          { value: 'every', label: 'Every N pages' },
          { value: 'size', label: 'By size' },
          { value: 'each', label: 'Every page' },
        ]}
      />
      <div className="mt-5">
        {kind === 'ranges' && (
          <Field id="split-ranges" label="Ranges" error={plan.error} hint={plan.note}>
            <TextInput id="split-ranges" data-autofocus placeholder="1-3, 4-10" value={ranges} aria-describedby="split-ranges-note" aria-invalid={!!plan.error} onInput={(e) => setRanges(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
          </Field>
        )}
        {kind === 'every' && (
          <Field id="split-every" label="Pages in each PDF" error={plan.error} hint={plan.note}>
            <TextInput id="split-every" inputMode="numeric" value={every} aria-describedby="split-every-note" aria-invalid={!!plan.error} onInput={(e) => setEvery(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && go()} className="!w-28" />
          </Field>
        )}
        {kind === 'size' && (
          <Field id="split-size" label="Largest size of each PDF, in MB" error={plan.error} hint={plan.note}>
            <TextInput id="split-size" inputMode="decimal" value={megabytes} aria-describedby="split-size-note" aria-invalid={!!plan.error} onInput={(e) => setMegabytes(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && go()} className="!w-28" />
          </Field>
        )}
        {kind === 'each' && <p className="text-sm text-muted">{plan.note}</p>}
      </div>
    </Sheet>
  )
}

/** A small drawing of a page with a photo of the given shape placed on it. */
function PaperDrawing({ paper, photo, label }: { paper: Paper; photo: [number, number]; label: string }) {
  const { page, box } = placeImage(photo[0], photo[1], paper)
  const scale = 112 / Math.max(page[0], page[1])
  const pct = (n: number, of: number) => `${(n / of) * 100}%`
  return (
    <figure className="flex flex-col items-center gap-2">
      <div className="grid h-[120px] w-[120px] place-items-center">
        <div className="relative rounded-[3px] border border-line bg-white shadow-sm" style={{ width: page[0] * scale, height: page[1] * scale }}>
          <div
            className="absolute rounded-[2px] bg-[linear-gradient(135deg,var(--ink),var(--hi))] opacity-80"
            style={{ left: pct(box.x, page[0]), bottom: pct(box.y, page[1]), width: pct(box.width, page[0]), height: pct(box.height, page[1]) }}
          />
        </div>
      </div>
      <figcaption className="text-xs text-muted">{label}</figcaption>
    </figure>
  )
}

function PaperPanel() {
  const current = useStore((s) => s.paper)
  const setPaper = useStore((s) => s.setPaper)
  const notify = useStore((s) => s.notify)
  const close = useStore((s) => s.closeTool)
  const photos = useStore((s) => s.pages.filter((p) => s.sources[p.sourceId]?.kind === 'image').length)
  const [draft, setDraft] = useState<Paper>(current)
  const change = (part: Partial<Paper>) => setDraft((d) => ({ ...d, ...part }))
  const save = () => {
    setPaper(draft)
    notify(`Photos will be placed on pages as ${describePaper(draft)} when you export.`)
    close()
  }

  return (
    <Sheet
      title="Page size for photos"
      intro={
        photos
          ? `Applies to the ${photos === 1 ? 'photo' : `${photos} photos`} in this document when you export, split or compress. PDF pages stay as they are.`
          : 'Applies to photos and screenshots you add, when you export, split or compress. PDF pages stay as they are.'
      }
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Use these settings
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-2 text-sm font-semibold">Paper</div>
          <Choices<Paper['size']> label="Paper" value={draft.size} onChange={(size) => change({ size })} options={[{ value: 'original', label: 'Photo’s own size' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }]} />
        </div>
        {draft.size !== 'original' && (
          <>
            <div>
              <div className="mb-2 text-sm font-semibold">Margin</div>
              <Choices<Paper['margin']> label="Margin" value={draft.margin} onChange={(margin) => change({ margin })} options={[{ value: 'none', label: 'None' }, { value: 'small', label: '1 cm' }, { value: 'wide', label: '2 cm' }]} />
            </div>
            <div>
              <div className="mb-2 text-sm font-semibold">Orientation</div>
              <Choices<Paper['orientation']> label="Orientation" value={draft.orientation} onChange={(orientation) => change({ orientation })} options={[{ value: 'auto', label: 'Match each photo' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />
            </div>
          </>
        )}
        <div className="flex justify-center gap-6 rounded-2xl bg-desk-2 py-3" aria-hidden="true">
          <PaperDrawing paper={draft} photo={[1600, 1200]} label="A landscape photo" />
          <PaperDrawing paper={draft} photo={[1200, 1600]} label="A portrait photo" />
        </div>
        <p className="text-sm text-muted">The page cards keep showing the photos themselves. The paper is added when the PDF is made.</p>
      </div>
    </Sheet>
  )
}

function ImagesPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const [format, setFormat] = useState<'jpg' | 'png'>('jpg')
  const [dpi, setDpi] = useState<'72' | '150' | '300'>('150')
  const go = () => {
    close()
    void saveImages(format, Number(dpi))
  }
  return (
    <Sheet
      title="Save as images"
      intro={`Saves ${scope.label} as ${scope.count === 1 ? 'an image' : 'images, together in one ZIP'}.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={go}>
            Save {scope.count === 1 ? 'image' : `${scope.count} images`}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-2 text-sm font-semibold">Format</div>
          <Choices<'jpg' | 'png'> label="Format" value={format} onChange={setFormat} options={[{ value: 'jpg', label: 'JPG, smaller' }, { value: 'png', label: 'PNG, sharpest' }]} />
        </div>
        <div>
          <div className="mb-2 text-sm font-semibold">Detail</div>
          <Choices<'72' | '150' | '300'> label="Detail" value={dpi} onChange={setDpi} options={[{ value: '72', label: 'Screen' }, { value: '150', label: 'Standard' }, { value: '300', label: 'Print' }]} />
          <p className="mt-2 text-sm text-muted">
            {dpi === '72' ? 'Good for sharing on a phone or a website.' : dpi === '150' ? 'Clear on any screen, and fine for most printing.' : 'Sharp enough to print. Files are larger.'} Photos are saved at their own size.
          </p>
        </div>
      </div>
    </Sheet>
  )
}

function TextPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const [state, setState] = useState<'idle' | 'reading' | Awaited<ReturnType<typeof collectText>>>('idle')
  const [copied, setCopied] = useState(false)
  const [as, setAs] = useState<'text' | 'markdown'>(() => (takeMarkdownIntent() ? 'markdown' : 'text'))
  const read = async () => {
    setState('reading')
    setState(await (as === 'markdown' ? collectMarkdown() : collectText()))
  }
  const result = typeof state === 'object' ? state : null
  return (
    <Sheet
      title="Extract text"
      intro={`Copies the text from ${scope.label}, so you can paste it or save it as a file.`}
      onClose={close}
      footer={
        result ? (
          <>
            <Button
              onClick={async () => {
                await navigator.clipboard.writeText(result.text)
                setCopied(true)
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button variant="primary" onClick={() => download(new TextEncoder().encode(result.text), result.name, as === 'markdown' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8')}>
              {as === 'markdown' ? 'Save as .md' : 'Save as .txt'}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" data-autofocus disabled={state === 'reading'} onClick={read}>
              {state === 'reading' ? 'Reading…' : 'Extract text'}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div>
          <p role="status" className="text-sm">
            {result.withText === result.total
              ? `Text found on ${result.total === 1 ? 'the page' : `all ${result.total} pages`}.`
              : `Text found on ${result.withText} of ${pagesWord(result.total)}.`}
            {result.failed.length > 0 && ` Cornerfold couldn’t read ${result.failed.length === 1 ? 'page' : 'pages'} ${result.failed.join(', ')}, so ${result.failed.length === 1 ? 'it is' : 'they are'} marked in the text.`}
            {result.without > 0 && ` ${result.without === 1 ? '1 page has' : `${result.without} pages have`} no text: ${result.without === 1 ? 'it is probably a scan or a picture' : 'they are probably scans or pictures'}, so Read text in scans can read them first.`}
          </p>
          <textarea readOnly value={result.text} aria-label="The text" className="mt-3 h-64 w-full resize-y rounded-2xl border border-line bg-paper p-3 font-mono text-xs outline-none focus:border-ink" />
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <Choices<'text' | 'markdown'> label="Save as" value={as} onChange={setAs} options={[{ value: 'text', label: 'Plain text' }, { value: 'markdown', label: 'Markdown' }]} />
          <p className="text-muted">
            {as === 'markdown' ? 'Keeps headings, lists and tables, for notes, wikis and AI tools. Files with accessibility tags come out best; in others they are worked out from how the page looks. ' : ''}
            Only text that is really in the PDF can be read, not text inside photos or scans.
          </p>
        </div>
      )}
    </Sheet>
  )
}

const POSITIONS: { value: NumberPosition; label: string }[] = [
  { value: 'bottom-center', label: 'Bottom centre' },
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'top-center', label: 'Top centre' },
  { value: 'top-right', label: 'Top right' },
  { value: 'top-left', label: 'Top left' },
]

function NumbersPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const [o, setO] = useState<NumberOptions>({ position: 'bottom-center', format: 'page-n-of-total', start: 1, size: 11, skipFirst: false, prefix: '', digits: 6 })
  const [startText, setStartText] = useState('1')
  const set = (part: Partial<NumberOptions>) => setO((x) => ({ ...x, ...part }))
  const start = Number(startText)
  const bates = o.format === 'bates'
  const startError = Number.isInteger(start) && start >= 0 && start <= (bates ? 99_999_999 : 99999) ? null : 'Type a whole number, such as 1.'
  const prefixError = bates && [...(o.prefix ?? '')].length > MAX_PREFIX ? `Keep the prefix to ${MAX_PREFIX} characters or fewer.` : null
  const labels = labelsFor(Math.max(1, scope.count), { ...o, start: startError ? 1 : start })
  const example = labels.find((l) => l) ?? '—'
  const top = o.position.startsWith('top')
  const align = o.position.endsWith('left') ? 'justify-start' : o.position.endsWith('right') ? 'justify-end' : 'justify-center'
  const go = () => {
    if (startError || prefixError) return
    close()
    void exportStamped({ numbers: { ...o, start, prefix: (o.prefix ?? '').trim() } })
  }
  return (
    <Sheet
      title="Page numbers"
      intro={`Exports ${scope.label} with page numbers. Your pages here stay as they are.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!!startError || !!prefixError} onClick={go}>
            Export with page numbers
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex gap-5">
          <div className="min-w-0 flex-1">
            <div className="mb-2 text-sm font-semibold">Position</div>
            <Choices<NumberPosition> label="Position" value={o.position} onChange={(position) => set({ position })} options={POSITIONS} />
          </div>
          <div aria-hidden="true" className={`hidden h-[132px] w-[96px] shrink-0 flex-col rounded-[4px] border border-line bg-white p-2 shadow-sm sm:flex ${top ? 'justify-start' : 'justify-end'}`}>
            <div className={`flex ${align}`}>
              <span className="rounded-sm bg-desk-2 px-1 text-[8px] font-semibold text-[#333]">{example}</span>
            </div>
          </div>
        </div>
        <div>
          <div className="mb-2 text-sm font-semibold">Style</div>
          <Choices<NumberFormat>
            label="Style"
            value={o.format}
            onChange={(format) => set({ format })}
            options={[
              { value: 'page-n-of-total', label: 'Page 1 of 9' },
              { value: 'n-of-total', label: '1 / 9' },
              { value: 'page-n', label: 'Page 1' },
              { value: 'n', label: '1' },
              { value: 'bates', label: 'Bates: ABC000001' },
            ]}
          />
        </div>
        {bates && (
          <div className="flex flex-wrap items-start gap-5">
            <Field id="numbers-prefix" label="Prefix" error={prefixError} hint="Text before the number, such as a case reference. Can be left empty.">
              <TextInput id="numbers-prefix" aria-describedby="numbers-prefix-note" value={o.prefix ?? ''} maxLength={MAX_PREFIX + 10} aria-invalid={!!prefixError} placeholder="ABC" onInput={(e) => set({ prefix: e.currentTarget.value })} className="!w-48" />
            </Field>
            <div>
              <div className="mb-1.5 text-sm font-semibold">Digits</div>
              <Choices<string> label="Digits" value={String(o.digits ?? 6)} onChange={(v) => set({ digits: Number(v) })} options={BATES_DIGITS.map((d) => ({ value: String(d), label: String(d) }))} />
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-start gap-5">
          <Field id="numbers-start" label="First number" error={startError}>
            <TextInput id="numbers-start" inputMode="numeric" value={startText} aria-invalid={!!startError} aria-describedby="numbers-start-note" onInput={(e) => setStartText(e.currentTarget.value)} className="!w-28" />
          </Field>
          <div>
            <div className="mb-1.5 text-sm font-semibold">Size</div>
            <Choices<'9' | '11' | '14'> label="Size" value={String(o.size) as '9' | '11' | '14'} onChange={(v) => set({ size: Number(v) })} options={[{ value: '9', label: 'Small' }, { value: '11', label: 'Medium' }, { value: '14', label: 'Large' }]} />
          </div>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={o.skipFirst} onChange={(e) => set({ skipFirst: e.currentTarget.checked })} className="size-5 accent-[var(--ink)]" />
          No number on the first page, such as a cover
        </label>
        <p className="text-sm text-muted" aria-live="polite">
          The first numbered page will show “{example}”.
        </p>
      </div>
    </Sheet>
  )
}

const EMPTY_BAND: Band = { left: '', center: '', right: '' }
const SLOT_NAME = { left: 'left', center: 'centre', right: 'right' } as const

function BandsPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const file = useStore((s) => {
    const list = s.pages.filter((p) => !s.selected.size || s.selected.has(p.id))
    return list.length ? baseName(list) : ''
  })
  const [header, setHeader] = useState<Band>(EMPTY_BAND)
  const [footer, setFooter] = useState<Band>({ ...EMPTY_BAND, right: 'Page {page} of {pages}' })
  const [size, setSize] = useState<'8' | '10' | '12'>('10')
  const [skipFirst, setSkipFirst] = useState(false)
  const known = { date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), file }
  const bands: BandOptions = { header: fillBand(header, known), footer: fillBand(footer, known), size: Number(size), skipFirst }
  const empty = bandsEmpty(bands)
  const go = () => {
    if (empty) return
    close()
    void exportStamped({ bands })
  }
  const sample = (band: Band, s: Slot) => bandText(band[s], 1, scope.count)
  return (
    <Sheet
      title="Header and footer"
      intro={`Exports ${scope.label} with your text along the top and bottom. Your pages here stay as they are.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={empty} onClick={go}>
            Export with header and footer
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {(
          [
            ['Header', header, setHeader],
            ['Footer', footer, setFooter],
          ] as const
        ).map(([name, band, set]) => (
          <fieldset key={name}>
            <legend className="mb-2 text-sm font-semibold">{name}</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {SLOTS.map((s) => (
                <TextInput key={s} aria-label={`${name}, ${SLOT_NAME[s]}`} placeholder={SLOT_NAME[s].replace(/^./, (c) => c.toUpperCase())} value={band[s]} maxLength={MAX_BAND} onInput={(e) => set({ ...band, [s]: e.currentTarget.value })} />
              ))}
            </div>
          </fieldset>
        ))}
        <p className="text-sm text-muted">
          Type {'{page}'}, {'{pages}'}, {'{date}'} or {'{file}'} and each is filled in: the page number, how many pages there are, today’s date, and the file’s name.
        </p>
        <div aria-hidden="true" className="flex h-40 flex-col justify-between rounded-[4px] border border-line bg-white p-3 text-[10px] text-[#33383f] shadow-sm">
          {[bands.header, bands.footer].map((band, i) => (
            <div key={i} className="grid grid-cols-3 gap-2">
              <span className="truncate">{sample(band, 'left')}</span>
              <span className="truncate text-center">{sample(band, 'center')}</span>
              <span className="truncate text-right">{sample(band, 'right')}</span>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-1.5 text-sm font-semibold">Size</div>
          <Choices<'8' | '10' | '12'> label="Size" value={size} onChange={setSize} options={[{ value: '8', label: 'Small' }, { value: '10', label: 'Medium' }, { value: '12', label: 'Large' }]} />
        </div>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={skipFirst} onChange={(e) => setSkipFirst(e.currentTarget.checked)} className="size-5 accent-[var(--ink)]" />
          Leave the first page, such as a cover, without them
        </label>
      </div>
    </Sheet>
  )
}

function WatermarkPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const [text, setText] = useState('')
  const [angle, setAngle] = useState<'45' | '0'>('45')
  const [strength, setStrength] = useState<'0.12' | '0.2' | '0.35'>('0.2')
  const error = [...text].length > 60 ? 'Keep it under 60 characters, so it fits across the page.' : null
  const options: WatermarkOptions = { text: text.trim(), angle: Number(angle) as 0 | 45, opacity: Number(strength) }
  const go = () => {
    if (error || !options.text) return
    close()
    void exportStamped({ watermark: options })
  }
  return (
    <Sheet
      title="Watermark"
      intro={`Exports ${scope.label} with a see-through watermark across each page. Your pages here stay as they are.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!!error || !options.text} onClick={go}>
            Export with watermark
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex gap-5">
          <div className="min-w-0 flex-1">
            <Field id="watermark-text" label="Text" error={error} hint="For example CONFIDENTIAL, DRAFT or COPY.">
              <TextInput id="watermark-text" data-autofocus placeholder="CONFIDENTIAL" value={text} aria-invalid={!!error} aria-describedby="watermark-text-note" onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
            </Field>
          </div>
          <div aria-hidden="true" className="hidden h-[132px] w-[96px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-line bg-white shadow-sm sm:flex">
            <span className="whitespace-nowrap text-[11px] font-bold text-[#6b7280]" style={{ transform: `rotate(-${angle}deg)`, opacity: Math.min(1, Number(strength) * 3) }}>
              {options.text || 'CONFIDENTIAL'}
            </span>
          </div>
        </div>
        <div>
          <div className="mb-2 text-sm font-semibold">Direction</div>
          <Choices<'45' | '0'> label="Direction" value={angle} onChange={setAngle} options={[{ value: '45', label: 'Diagonal' }, { value: '0', label: 'Straight across' }]} />
        </div>
        <div>
          <div className="mb-2 text-sm font-semibold">Strength</div>
          <Choices<'0.12' | '0.2' | '0.35'> label="Strength" value={strength} onChange={setStrength} options={[{ value: '0.12', label: 'Faint' }, { value: '0.2', label: 'Medium' }, { value: '0.35', label: 'Strong' }]} />
        </div>
      </div>
    </Sheet>
  )
}

function ProtectPanel() {
  const close = useStore((s) => s.closeTool)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [shown, setShown] = useState(false)
  const [blockPrinting, setBlockPrinting] = useState(false)
  const [blockCopying, setBlockCopying] = useState(false)
  const [blockEditing, setBlockEditing] = useState(false)
  const [working, setWorking] = useState(false)
  const [ownOwner, setOwnOwner] = useState(false)
  const [owner, setOwner] = useState('')
  const [ownerAgain, setOwnerAgain] = useState('')
  const mismatch = !shown && again !== '' && again !== password
  // A permissions password only means something when there is a restriction for it to lift.
  const restricted = blockPrinting || blockCopying || blockEditing
  const usingOwner = restricted && ownOwner
  const ownerMismatch = usingOwner && !shown && ownerAgain !== '' && ownerAgain !== owner
  const ownerSame = usingOwner && owner !== '' && owner === password
  const ownerReady = !usingOwner || (owner !== '' && !ownerSame && (shown || owner === ownerAgain))
  const ready = password !== '' && (shown || password === again) && ownerReady && !working

  const go = async () => {
    if (!ready) return
    setWorking(true)
    const ok = await exportProtected({ password, blockPrinting, blockCopying, blockEditing, ...(usingOwner ? { ownerPassword: owner } : {}) })
    setWorking(false)
    if (ok) close()
  }

  return (
    <Sheet
      title="Protect with password"
      intro="The exported file is locked with AES-256 encryption. Nobody can open it without the password, and it never leaves your device."
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={go}>
            {working ? 'Locking…' : 'Lock and export'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <Field id="protect-password" label="Password to open the file" hint="Cornerfold cannot recover it. If it is lost, so is the file’s content.">
          <TextInput id="protect-password" data-autofocus type={shown ? 'text' : 'password'} autoComplete="new-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
        </Field>
        {!shown && (
          <Field id="protect-again" label="Type it again" error={mismatch ? 'The two passwords are different.' : null}>
            <TextInput id="protect-again" type="password" autoComplete="new-password" aria-invalid={mismatch} aria-describedby="protect-again-note" value={again} onInput={(e) => setAgain(e.currentTarget.value)} />
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={shown} onChange={(e) => setShown(e.currentTarget.checked)} className="size-4 accent-[var(--ink)]" />
          Show the password
        </label>
        <fieldset>
          <legend className="text-sm font-semibold">Ask readers not to allow</legend>
          <div className="mt-2 space-y-1.5 text-sm">
            {([
              ['Printing', blockPrinting, setBlockPrinting],
              ['Copying text', blockCopying, setBlockCopying],
              ['Editing', blockEditing, setBlockEditing],
            ] as const).map(([label, on, set]) => (
              <label key={label} className="flex items-center gap-2">
                <input type="checkbox" checked={on} onChange={(e) => set(e.currentTarget.checked)} className="size-4 accent-[var(--ink)]" />
                {label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">These are a request: well-behaved PDF readers follow them, but some programs ignore them. Only the password keeps people out.</p>
        </fieldset>
        {restricted && (
          <div className="space-y-3">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={ownOwner} onChange={(e) => setOwnOwner(e.currentTarget.checked)} className="mt-0.5 size-4 accent-[var(--ink)]" />
              <span>Let me change these later, with a second password</span>
            </label>
            {usingOwner ? (
              <>
                <Field
                  id="protect-owner"
                  label="Password to change the restrictions"
                  error={ownerSame ? 'Use a different password from the one that opens the file.' : null}
                  hint="Anyone with it can open the file and lift every restriction. Keep it to yourself."
                >
                  <TextInput id="protect-owner" type={shown ? 'text' : 'password'} autoComplete="new-password" aria-invalid={ownerSame} aria-describedby="protect-owner-note" value={owner} onInput={(e) => setOwner(e.currentTarget.value)} />
                </Field>
                {!shown && (
                  <Field id="protect-owner-again" label="Type the second password again" error={ownerMismatch ? 'The two passwords are different.' : null}>
                    <TextInput id="protect-owner-again" type="password" autoComplete="new-password" aria-invalid={ownerMismatch} aria-describedby="protect-owner-again-note" value={ownerAgain} onInput={(e) => setOwnerAgain(e.currentTarget.value)} />
                  </Field>
                )}
              </>
            ) : (
              <p className="text-sm text-muted">Without one, nobody can change the restrictions afterwards, not even you.</p>
            )}
          </div>
        )}
      </form>
    </Sheet>
  )
}

const DETAIL_FIELDS: { key: keyof DocDetails; label: string; hint?: string }[] = [
  { key: 'title', label: 'Title', hint: 'Many PDF readers show it instead of the file name.' },
  { key: 'author', label: 'Author' },
  { key: 'subject', label: 'Subject' },
  { key: 'keywords', label: 'Keywords', hint: 'Separate them with commas.' },
]

function DetailsPanel() {
  const close = useStore((s) => s.closeTool)
  const saved = useStore((s) => s.details)
  const setDetails = useStore((s) => s.setDetails)
  const [d, setD] = useState<DocDetails>(saved ?? EMPTY_DETAILS)
  const problem = detailsProblem(d)
  const save = () => {
    if (problem) return
    setDetails(cleanDetails(d))
    close()
  }
  return (
    <Sheet
      title="Document details"
      intro="Written into every PDF you export from now on, until you clear them. Without them, Cornerfold writes no details at all, and carries none over from your files."
      onClose={close}
      footer={
        <>
          {saved && (
            <Button
              onClick={() => {
                setDetails(null)
                close()
              }}
            >
              Clear details
            </Button>
          )}
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!!problem} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {DETAIL_FIELDS.map((f, i) => (
          <Field key={f.key} id={`details-${f.key}`} label={f.label} hint={f.hint} error={d[f.key].length > MAX_DETAIL ? problem : null}>
            <TextInput id={`details-${f.key}`} data-autofocus={i === 0 ? true : undefined} value={d[f.key]} aria-describedby={`details-${f.key}-note`} onInput={(e) => setD({ ...d, [f.key]: e.currentTarget.value })} onKeyDown={(e) => e.key === 'Enter' && save()} />
          </Field>
        ))}
        <p className="text-sm text-muted">Kept only in this tab: closing it forgets them. Saving as images or text leaves them out, as those are not PDFs.</p>
      </div>
    </Sheet>
  )
}

const SIDES: (keyof Margins)[] = ['top', 'right', 'bottom', 'left']

function LayoutPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const [kind, setKind] = useState<'trim' | 'fit'>('trim')
  const [mm, setMm] = useState<Record<keyof Margins, string>>({ top: '10', right: '10', bottom: '10', left: '10' })
  const [paper, setPaper] = useState<PaperName>('a4')
  const parsed = SIDES.map((k) => Number(mm[k]))
  const marginError = parsed.every((v) => Number.isFinite(v) && v >= 0 && v <= 500) ? (parsed.every((v) => v === 0) ? 'Type a margin to trim on at least one side.' : null) : 'Type each margin in millimetres, such as 10.'
  const ready = kind === 'fit' || !marginError
  const go = () => {
    if (!ready) return
    close()
    const margins = Object.fromEntries(SIDES.map((k, i) => [k, parsed[i] * MM])) as unknown as Margins
    void exportStamped({ layout: kind === 'trim' ? { kind, margins } : { kind, paper } })
  }
  return (
    <Sheet
      title="Trim or resize pages"
      intro={`Exports ${scope.label} trimmed or resized. Your pages here stay as they are.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={go}>
            {kind === 'trim' ? 'Export trimmed' : 'Export resized'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Choices<'trim' | 'fit'> label="What to do" value={kind} onChange={setKind} options={[{ value: 'trim', label: 'Trim the margins' }, { value: 'fit', label: 'Fit to a paper size' }]} />
        {kind === 'trim' ? (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {SIDES.map((k) => (
                <Field key={k} id={`layout-${k}`} label={`${k[0].toUpperCase()}${k.slice(1)} (mm)`}>
                  <TextInput id={`layout-${k}`} inputMode="decimal" value={mm[k]} aria-invalid={!!marginError} onInput={(e) => setMm({ ...mm, [k]: e.currentTarget.value })} className="!w-24" />
                </Field>
              ))}
            </div>
            {marginError && (
              <p role="alert" className="text-sm font-medium">
                {marginError}
              </p>
            )}
            <p className="text-sm text-muted">
              Each side is as you see the page, so a turned page is trimmed the way it looks. Trimming only hides the edges: what is cut off is still in the file, and anyone can bring it back. To remove something for good, use Redact in Fill and sign.
            </p>
          </>
        ) : (
          <>
            <Choices<PaperName> label="Paper" value={paper} onChange={setPaper} options={(Object.keys(PAPERS) as PaperName[]).map((k) => ({ value: k, label: PAPERS[k].label }))} />
            <p className="text-sm text-muted">Each page is scaled to fit the paper, keeping its shape, and centred. Landscape pages get landscape paper. A page of a different shape gets white space on two sides.</p>
          </>
        )}
      </div>
    </Sheet>
  )
}

/** One side of the finished paper, with the pages' numbers where they will be. */
function SheetPicture({ count, options }: { count: number; options: SheetOptions }) {
  const plan = planSheets(count, [595, 842], options)
  const [w, h] = plan.size
  return (
    <div className="flex flex-wrap items-end justify-center gap-4 rounded-xl border border-line bg-desk-2 p-4" aria-hidden="true">
      {plan.sides.slice(0, 2).map((side, s) => (
        <svg key={s} viewBox={`0 0 ${w} ${h}`} className={w > h ? 'w-40' : 'h-40'}>
          <rect width={w} height={h} fill="#fff" />
          {plan.cells.map((c, i) =>
            side[i] === null ? null : (
              <g key={i}>
                <rect x={c.x} y={h - c.y - c.height} width={c.width} height={c.height} fill="#f1ede3" stroke="#b9b2a2" strokeWidth="3" />
                <text x={c.x + c.width / 2} y={h - c.y - c.height / 2} textAnchor="middle" dominantBaseline="central" fontSize={Math.min(c.width, c.height) * 0.4} fontWeight="700" fill="#17202c">
                  {side[i]! + 1}
                </text>
              </g>
            ),
          )}
        </svg>
      ))}
    </div>
  )
}

function SheetsPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const [kind, setKind] = useState<SheetOptions['kind']>('pages')
  const [per, setPer] = useState<PerSheet>(2)
  const [paper, setPaper] = useState<PaperName>('a4')
  const [frame, setFrame] = useState(false)
  const options: SheetOptions = { kind, per, paper, frame }
  const go = () => {
    close()
    void exportStamped({ sheets: options })
  }
  return (
    <Sheet
      title="Pages per sheet"
      intro={`Exports ${scope.label} for printing, several to a sheet or as a booklet. Your pages here stay as they are.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={go}>
            {kind === 'booklet' ? 'Export booklet' : 'Export sheets'}
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <Choices<SheetOptions['kind']> label="What to make" value={kind} onChange={setKind} options={[{ value: 'pages', label: 'Several to a sheet' }, { value: 'booklet', label: 'Booklet' }]} />
        <SheetPicture count={scope.count} options={options} />
        <p role="status" className="text-center text-muted">
          {describeSheets(scope.count, options)}
        </p>
        {kind === 'pages' && (
          <div>
            <p className="mb-1.5 font-semibold">Pages on each side</p>
            <Choices label="Pages on each side" value={String(per)} onChange={(v) => setPer(Number(v) as PerSheet)} options={['2', '4', '6', '9'].map((v) => ({ value: v, label: v }))} />
          </div>
        )}
        <div>
          <p className="mb-1.5 font-semibold">Paper</p>
          <Choices<PaperName> label="Paper" value={paper} onChange={setPaper} options={(Object.keys(PAPERS) as PaperName[]).map((k) => ({ value: k, label: PAPERS[k].label }))} />
        </div>
        <label className="flex items-center gap-3">
          <input type="checkbox" checked={frame} onChange={(e) => setFrame(e.currentTarget.checked)} className="size-5 shrink-0 accent-[var(--ink)]" />
          <span className="font-semibold">Thin line round each page</span>
        </label>
        <p className="text-muted">
          {kind === 'booklet' ? 'Print on both sides, flipping on the short edge, then fold the stack in half. ' : ''}Links, bookmarks and form fields don’t come along; what is filled in does.
        </p>
      </div>
    </Sheet>
  )
}

function PicturesPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const go = () => {
    close()
    void savePictures()
  }
  return (
    <Sheet
      title="Pictures in the pages"
      intro={`Saves the photos and images stored in ${scope.label}, each as its own file, at the size it is stored, not as it is shown on the page.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={go}>
            Save pictures
          </Button>
        </>
      }
    >
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
        <li>Pictures from a PDF come out as PNG, so nothing is lost, though a photo can be larger than it was inside the PDF. A page you added from a photo gives that photo back as it is.</li>
        <li>A picture used on several pages comes out once. Tiny ones, such as dots and lines, are left out.</li>
        <li>Pages with a redaction box are skipped, so nothing under a box can come out this way.</li>
        <li>To save each whole page as a picture instead, use Save as images.</li>
      </ul>
    </Sheet>
  )
}
