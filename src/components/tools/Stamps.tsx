// Page numbers, headers and footers, and watermarks: what is put on every page of an export.
import { useEffect, useMemo, useRef, useState } from 'react'
import { PICTURES, baseName } from '../../lib/actions'
import { plain } from '../../lib/bytes'
import { exportStamped } from '../../lib/exporters'
import { describeFileProblem, normalizeImage } from '../../lib/ingest'
import { measureText } from '../../lib/pdf'
import { BATES_DIGITS, MAX_BAND, MAX_PREFIX, SLOTS, bandText, bandsEmpty, edgeOf, fillBand, labelsFor, watermarkPlaces, type Band, type BandOptions, type Edge, type NumberFormat, type NumberOptions, type NumberPosition, type Slot, type Spot, type WatermarkOptions } from '../../lib/stampText'
import { useStore } from '../../lib/store'
import { PLAIN_LOOK, cssOf, type TextLook } from '../../lib/textLook'
import { Button, Sheet } from '../ui'
import { ALL_PAGES, Choices, Field, LookPicker, PagePreview, PagesPicker, Slider, TextInput, pagesOf, useScope, useTargets } from './parts'

const SIZES = [
  { value: '8', label: 'Tiny' },
  { value: '9', label: 'Small' },
  { value: '11', label: 'Medium' },
  { value: '14', label: 'Large' },
  { value: '18', label: 'Huge' },
]
const POSITIONS: { value: NumberPosition; label: string }[] = [
  { value: 'bottom-center', label: 'Bottom centre' },
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'top-center', label: 'Top centre' },
  { value: 'top-right', label: 'Top right' },
  { value: 'top-left', label: 'Top left' },
]
const EDGES: { value: Edge; label: string }[] = [
  { value: 'near', label: 'Near' },
  { value: 'usual', label: 'Usual' },
  { value: 'far', label: 'Far' },
]
/** What is rarely changed, out of the way until it is wanted. */
function More({ children }: { children: React.ReactNode }) {
  return (
    <details className="group rounded-2xl border border-line">
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-2xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ink [&::-webkit-details-marker]:hidden">
        Look and pages
        <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="space-y-5 px-4 pb-4 pt-1">{children}</div>
    </details>
  )
}
const Columns = ({ children, preview }: { children: React.ReactNode; preview: React.ReactNode }) => (
  <div className="flex flex-col gap-5 sm:flex-row-reverse">
    {/* On a phone it stays at the top while the choices scroll under it, so what they do can be seen. */}
    <div className="z-10 max-sm:sticky max-sm:-top-5 max-sm:-mx-5 max-sm:bg-[var(--glass-bg)] max-sm:py-3 sm:sticky sm:top-0 sm:self-start">{preview}</div>
    <div className="min-w-0 flex-1 space-y-5">{children}</div>
  </div>
)

export function NumbersPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const targets = useTargets()
  const [o, setO] = useState<NumberOptions>({ position: 'bottom-center', format: 'page-n-of-total', start: 1, size: 11, skipFirst: false, prefix: '', digits: 6, words: 'Page {page} of {pages}', look: PLAIN_LOOK, edge: 'usual' })
  const [startText, setStartText] = useState('1')
  const [which, setWhich] = useState(ALL_PAGES)
  const set = (part: Partial<NumberOptions>) => setO((x) => ({ ...x, ...part }))
  const start = Number(startText)
  const bates = o.format === 'bates'
  const startError = Number.isInteger(start) && start >= 0 && start <= (bates ? 99_999_999 : 99999) ? null : 'Type a whole number, such as 1.'
  const prefixError = bates && [...(o.prefix ?? '')].length > MAX_PREFIX ? `Keep the prefix to ${MAX_PREFIX} characters or fewer.` : null
  const wordsError = o.format === 'words' && !/\{(page|roman)\}/i.test(o.words ?? '') ? 'Put {page} where the number goes.' : null
  const count = Math.max(1, scope.count)
  const { only, error: pagesError } = pagesOf(which, count)
  const all: NumberOptions = { ...o, only, start: startError ? 1 : start, prefix: (o.prefix ?? '').trim() }
  const labels = labelsFor(count, all)
  const first = labels.findIndex((l) => l)
  const example = labels[first] ?? '—'
  const ready = !startError && !prefixError && !wordsError && !pagesError
  const go = () => {
    if (!ready) return
    close()
    void exportStamped({ numbers: all })
  }
  return (
    <Sheet
      title="Page numbers"
      intro={`Exports ${scope.label} with page numbers. Your pages here stay as they are.`}
      onClose={close}
      wide
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={go}>
            Export with page numbers
          </Button>
        </>
      }
    >
      <Columns
        preview={
          <PagePreview
            page={targets[Math.max(0, first)]}
            over={([w, h], scale) => {
              const [down, across] = o.position.split('-')
              const side = o.facing && Math.max(0, first) % 2 ? { left: 'right', right: 'left', center: 'center' }[across]! : across
              const edge = edgeOf(w, h, o.edge) * scale
              return (
                <span className="absolute whitespace-nowrap leading-none" style={{ ...cssOf(o.look!), fontSize: Math.max(6, o.size * scale), [down]: edge, ...(side === 'center' ? { left: '50%', transform: 'translateX(-50%)' } : { [side]: edge }) }}>
                  {example}
                </span>
              )
            }}
          />
        }
      >
        <div>
          <div className="mb-2 text-sm font-semibold">Position</div>
          <Choices<NumberPosition> label="Position" value={o.position} onChange={(position) => set({ position })} options={POSITIONS} />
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
              { value: 'roman', label: 'i, ii, iii' },
              { value: 'words', label: 'Your own words' },
              { value: 'bates', label: 'Bates: ABC000001' },
            ]}
          />
        </div>
        {o.format === 'words' && (
          <Field id="numbers-words" label="Your own words" error={wordsError} hint="{page} becomes the number, {pages} the last one, and {roman} the number as i, ii, iii.">
            <TextInput id="numbers-words" aria-describedby="numbers-words-note" value={o.words ?? ''} maxLength={MAX_BAND} aria-invalid={!!wordsError} onInput={(e) => set({ words: e.currentTarget.value })} />
          </Field>
        )}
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
        <Field id="numbers-start" label="First number" error={startError}>
          <TextInput id="numbers-start" inputMode="numeric" value={startText} aria-invalid={!!startError} aria-describedby="numbers-start-note" onInput={(e) => setStartText(e.currentTarget.value)} className="!w-28" />
        </Field>
        <div className="space-y-3">
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={o.skipFirst} onChange={(e) => set({ skipFirst: e.currentTarget.checked })} className="size-5 accent-[var(--ink)]" />
            No number on the first page, such as a cover
          </label>
          {!o.position.endsWith('center') && (
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" checked={!!o.facing} onChange={(e) => set({ facing: e.currentTarget.checked })} className="size-5 accent-[var(--ink)]" />
              Facing pages, as in a book: the other side on every second page
            </label>
          )}
        </div>
        <More>
          <div>
            <div className="mb-1.5 text-sm font-semibold">Size</div>
            <Choices<string> label="Size" value={String(o.size)} onChange={(v) => set({ size: Number(v) })} options={SIZES} />
          </div>
          <LookPicker look={o.look!} onChange={(look) => set({ look })} />
          <div>
            <div className="mb-1.5 text-sm font-semibold">Distance from the edge</div>
            <Choices<Edge> label="Distance from the edge" value={o.edge!} onChange={(edge) => set({ edge })} options={EDGES} />
          </div>
          <PagesPicker id="numbers-pages" value={which} count={count} onChange={setWhich} />
        </More>
        <p className="text-sm text-muted" aria-live="polite">
          The first numbered page will show “{example}”.
        </p>
      </Columns>
    </Sheet>
  )
}

const EMPTY_BAND: Band = { left: '', center: '', right: '' }
const SLOT_NAME = { left: 'left', center: 'centre', right: 'right' } as const

export function BandsPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const targets = useTargets()
  const file = targets.length ? baseName(targets) : ''
  const [header, setHeader] = useState<Band>(EMPTY_BAND)
  const [footer, setFooter] = useState<Band>({ ...EMPTY_BAND, right: 'Page {page} of {pages}' })
  const [size, setSize] = useState('9')
  const [look, setLook] = useState<TextLook>(PLAIN_LOOK)
  const [skipFirst, setSkipFirst] = useState(false)
  const known = { date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), file }
  const bands: BandOptions = { header: fillBand(header, known), footer: fillBand(footer, known), size: Number(size), skipFirst, look }
  const empty = bandsEmpty(bands)
  const go = () => {
    if (empty) return
    close()
    void exportStamped({ bands })
  }
  return (
    <Sheet
      title="Header and footer"
      intro={`Exports ${scope.label} with your text along the top and bottom. Your pages here stay as they are.`}
      onClose={close}
      wide
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={empty} onClick={go}>
            Export with header and footer
          </Button>
        </>
      }
    >
      <Columns
        preview={
          <PagePreview
            page={targets[skipFirst && targets.length > 1 ? 1 : 0]}
            over={([w, h], scale) => {
              const edge = edgeOf(w, h) * scale
              return (['header', 'footer'] as const).flatMap((where) =>
                SLOTS.filter((s) => bands[where][s]).map((s: Slot) => (
                  <span key={where + s} className="absolute whitespace-nowrap leading-none" style={{ ...cssOf(look), fontSize: Math.max(5, Number(size) * scale), [where === 'header' ? 'top' : 'bottom']: edge, ...(s === 'center' ? { left: '50%', transform: 'translateX(-50%)' } : { [s]: edge }) }}>
                    {bandText(bands[where][s], skipFirst && targets.length > 1 ? 2 : 1, scope.count)}
                  </span>
                )),
              )
            }}
          />
        }
      >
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
          Type {'{page}'}, {'{pages}'}, {'{roman}'}, {'{date}'} or {'{file}'} and each is filled in: the page number, how many pages there are, the number as i, ii, iii, today’s date, and the file’s name.
        </p>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={skipFirst} onChange={(e) => setSkipFirst(e.currentTarget.checked)} className="size-5 accent-[var(--ink)]" />
          Leave the first page, such as a cover, without them
        </label>
        <div>
          <div className="mb-1.5 text-sm font-semibold">Size</div>
          <Choices<string> label="Size" value={size} onChange={setSize} options={SIZES} />
        </div>
        <LookPicker look={look} onChange={setLook} />
      </Columns>
    </Sheet>
  )
}

const SPOTS: Spot[] = ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']
const spotName = (s: Spot) => s.replace('-', ' ').replace('center', 'centre').replace(/^./, (c) => c.toUpperCase())
const TURNS = [
  { value: '45', label: 'Diagonal' },
  { value: '0', label: 'Straight across' },
  { value: '315', label: 'Downhill' },
  { value: '90', label: 'Up the side' },
  { value: '270', label: 'Down the side' },
  { value: '180', label: 'Upside down' },
]

export function WatermarkPanel() {
  const close = useStore((s) => s.closeTool)
  const scope = useScope()
  const targets = useTargets()
  const [kind, setKind] = useState<'text' | 'picture'>('text')
  const [text, setText] = useState('')
  const [picture, setPicture] = useState<WatermarkOptions['picture'] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [look, setLook] = useState<TextLook>({ family: 'sans', color: '#737880' })
  const [angle, setAngle] = useState('45')
  const [spot, setSpot] = useState<WatermarkOptions['spot']>('middle-center')
  const [strength, setStrength] = useState(20)
  const [size, setSize] = useState(95)
  const [under, setUnder] = useState(false)
  const [which, setWhich] = useState(ALL_PAGES)
  const chosen = useRef<HTMLInputElement>(null)
  const url = useMemo(() => (picture ? URL.createObjectURL(new Blob([plain(picture.bytes)], { type: picture.mime })) : null), [picture])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  const count = Math.max(1, scope.count)
  const { only, error: pagesError } = pagesOf(which, count)
  const error = kind === 'text' && [...text].length > 60 ? 'Keep it under 60 characters, so it fits across the page.' : null
  const ready = !error && !pagesError && (kind === 'text' ? !!text.trim() : !!picture)
  const options: WatermarkOptions = { text: kind === 'text' ? text.trim() : '', ...(kind === 'picture' && picture ? { picture } : {}), look, angle: Number(angle), opacity: strength / 100, spot, size: size / 100, under, only }
  const take = async (file: File | undefined) => {
    if (!file) return
    setProblem(null)
    await normalizeImage(file).then(setPicture, (e: unknown) => setProblem(describeFileProblem(file, e)))
  }
  const go = () => {
    if (!ready) return
    close()
    void exportStamped({ watermark: options })
  }
  const words = options.text || 'CONFIDENTIAL'
  const shape = kind === 'picture' ? { width: picture ? (100 * picture.width) / picture.height : 100, height: 100 } : { width: measureText(words, { family: cssOf(look).fontFamily }), height: 72 }
  return (
    <Sheet
      title="Watermark"
      intro={`Exports ${scope.label} with a mark of your own on each page. Your pages here stay as they are.`}
      onClose={close}
      wide
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={go}>
            Export with watermark
          </Button>
        </>
      }
    >
      <Columns
        preview={
          <PagePreview
            page={targets[only?.[0] ?? 0]}
            under={under}
            over={([w, h], scale) => {
              const places = watermarkPlaces(w, h, shape, options)
              const big = places.scale * scale
              return places.at.map(([x, y], i) => {
                const style = { left: x * scale, top: (h - y) * scale, opacity: options.opacity, transform: `translate(-50%, -50%) rotate(-${angle}deg)` }
                return kind === 'text' ? (
                  <span key={i} className="absolute whitespace-nowrap leading-none" style={{ ...cssOf(look), ...style, fontSize: 100 * big }}>
                    {words}
                  </span>
                ) : url ? (
                  <img key={i} src={url} alt="" className="absolute max-w-none" style={{ ...style, width: shape.width * big, height: shape.height * big }} />
                ) : null
              })
            }}
          />
        }
      >
        <Choices<'text' | 'picture'> label="What to put on the pages" value={kind} onChange={setKind} options={[{ value: 'text', label: 'Words' }, { value: 'picture', label: 'A picture or logo' }]} />
        {kind === 'text' ? (
          <Field id="watermark-text" label="Text" error={error} hint="For example CONFIDENTIAL, DRAFT or COPY.">
            <TextInput id="watermark-text" data-autofocus placeholder="CONFIDENTIAL" value={text} aria-invalid={!!error} aria-describedby="watermark-text-note" onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
          </Field>
        ) : (
          <div>
            <input ref={chosen} type="file" accept={PICTURES} aria-label="Picture to use as a watermark" className="sr-only" tabIndex={-1} onChange={(e) => void take(e.currentTarget.files?.[0])} />
            <Button className="border border-line" onClick={() => chosen.current?.click()}>
              {picture ? 'Choose another picture' : 'Choose a picture'}
            </Button>
            <p className="mt-2 text-sm text-muted">A PNG with a see-through background looks best.</p>
            {problem && (
              <p role="alert" className="mt-2 text-sm font-medium">
                {problem}
              </p>
            )}
          </div>
        )}
        <div>
          <div className="mb-2 text-sm font-semibold">Where</div>
          <div className="flex items-center gap-4">
            <div role="radiogroup" aria-label="Where" className="grid grid-cols-3 gap-1 rounded-lg border border-line p-1">
              {SPOTS.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={s === spot} aria-label={spotName(s)} title={spotName(s)} onClick={() => setSpot(s)} className={`grid size-8 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ink ${s === spot ? 'bg-ink' : 'hover:bg-desk-2'}`}>
                  <span className={`size-2 rounded-full ${s === spot ? 'bg-[var(--on-ink)]' : 'bg-muted'}`} aria-hidden="true" />
                </button>
              ))}
            </div>
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" checked={spot === 'all-over'} onChange={(e) => setSpot(e.currentTarget.checked ? 'all-over' : 'middle-center')} className="size-5 accent-[var(--ink)]" />
              Repeated all over the page
            </label>
          </div>
        </div>
        <div>
          <div className="mb-2 text-sm font-semibold">Direction</div>
          <Choices<string> label="Direction" value={angle} onChange={setAngle} options={TURNS} />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Slider id="watermark-size" label="Size" value={size} min={5} max={100} step={5} unit="%" onChange={setSize} />
          <Slider id="watermark-strength" label="Strength" value={strength} min={5} max={100} step={5} unit="%" onChange={setStrength} />
        </div>
        <More>
          {kind === 'text' && <LookPicker look={look} onChange={setLook} />}
          <div>
            <div className="mb-1.5 text-sm font-semibold">Layer</div>
            <Choices<'over' | 'under'> label="Layer" value={under ? 'under' : 'over'} onChange={(v) => setUnder(v === 'under')} options={[{ value: 'over', label: 'Over the page' }, { value: 'under', label: 'Behind the words' }]} />
            {under && <p className="mt-2 text-sm text-muted">Scans, and pages with a background of their own, will cover it.</p>}
          </div>
          <PagesPicker id="watermark-pages" value={which} count={count} onChange={setWhich} />
        </More>
      </Columns>
    </Sheet>
  )
}
