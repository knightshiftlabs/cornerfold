import { useState } from 'react'
import { isCancelled } from '../../lib/cancel'
import { SINGLE, builtInLanguages } from '../../lib/platform'
import { MAX_LANGUAGES, OCR_LANGUAGES, DETECTION_MB, downloadMb, languageByCode, loadChoice, saveChoice, type OcrChoice } from '../../lib/ocrLanguages'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { Choices } from './parts'

const GROUPS = ['European', 'Indian', 'Other'] as const

/** Read text in scans: OCR for the chosen pages that are pictures, so their words can be searched and redacted. */
export default function OcrPanel() {
  const close = useStore((s) => s.closeTool)
  const total = useStore((s) => s.pages.length)
  const chosen = useStore((s) => s.selected.size)
  const busy = useStore((s) => s.busy)
  const [choice, setChoice] = useState<OcrChoice>(loadChoice)
  const scope = chosen ? `the ${chosen} ${chosen === 1 ? 'page' : 'pages'} you selected` : total === 1 ? 'the page' : `all ${total} pages`
  const full = choice.languages.length >= MAX_LANGUAGES

  const toggle = (code: string) =>
    setChoice((c) => {
      const has = c.languages.includes(code)
      const languages = has ? c.languages.filter((x) => x !== code) : [...c.languages, code].slice(0, MAX_LANGUAGES)
      return { ...c, languages }
    })

  const run = async () => {
    saveChoice(choice)
    close()
    const st = useStore.getState()
    st.setBusy('Getting ready')
    try {
      const { recognizePages, describeOcr } = await import('../../lib/ocr')
      const result = await recognizePages(choice, (label) => useStore.getState().setBusy(label))
      useStore.getState().notify(describeOcr(result))
    } catch (e) {
      if (!isCancelled(e))
        useStore.getState().notify(`Couldn’t read the text: ${e instanceof Error ? e.message : String(e)}. ${SINGLE ? '' : 'If this is the first time with these languages, Cornerfold needs to be online once to fetch them.'}`, { tone: 'error' })
    } finally {
      useStore.getState().setBusy(null)
    }
  }

  /** The reading engine itself, compressed on the way: about 1.5 MB. */
  const ENGINE_MB = 1.5
  const size = Math.round((downloadMb(choice.auto ? [] : choice.languages, choice.auto) + ENGINE_MB) * 10) / 10
  const ready = choice.auto || choice.languages.length > 0

  return (
    <Sheet
      title="Read text in scans"
      intro={`Reads the words on scanned pages and photos among ${scope}, so you can select, search and copy them, and find and redact them. The pages look exactly as before. Crooked, grey or speckled scans read much better after Clean up scans.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" data-autofocus disabled={!!busy || !ready} onClick={() => void run()}>
            Read text
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div>
          <p className="mb-1.5 font-semibold">Language</p>
          <Choices
            label="Language"
            value={choice.auto ? 'auto' : 'pick'}
            onChange={(v) => setChoice((c) => ({ ...c, auto: v === 'auto' }))}
            options={[
              { value: 'pick', label: 'Choose languages' },
              { value: 'auto', label: 'Detect automatically' },
            ]}
          />
        </div>
        <p className="text-muted">
          {choice.auto
            ? `Cornerfold works out each page’s script first, then reads it in the language you ticked for that script below, or the usual one (Hindi for Devanagari, English for Latin letters). When it can’t tell, which happens on short pages and often with Indian scripts, it tries the languages you ticked and English, and keeps whichever reads best. Detection needs a further ${DETECTION_MB} MB the first time.`
            : `Tick up to ${MAX_LANGUAGES} languages the pages are written in. Fewer is faster and more accurate.`}
        </p>
        <fieldset className="space-y-3">
          <legend className="sr-only">Languages</legend>
          {GROUPS.map((group) => (
            <div key={group}>
              <p className="mb-1.5 font-semibold">{group}</p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
                {OCR_LANGUAGES.filter((l) => l.group === group).map((l) => {
                  const on = choice.languages.includes(l.code)
                  return (
                    <label key={l.code} className={`flex min-h-9 items-center gap-2 ${!on && full ? 'opacity-50' : ''}`}>
                      <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(l.code)} className="size-4 shrink-0 accent-[var(--ink)]" />
                      <span>
                        {l.name}
                        {l.own && (
                          <span lang={l.code.slice(0, 2)} className="ml-1 text-muted">
                            {l.own}
                          </span>
                        )}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          ))}
        </fieldset>
        <ul className="list-disc space-y-1.5 pl-5 text-muted">
          <li>Clean, straight scans read best; handwriting and photos taken at an angle read poorly. Arabic, Urdu and Hebrew may not search perfectly.</li>
          <li>Pages that already have text are left as they are. It takes a few seconds a page on a computer, longer on a phone.</li>
          <li>
            {SINGLE && builtInLanguages()
              ? `The text reader, ${builtInLanguages()!.map((c) => languageByCode(c)?.name ?? c).join(' and ')} are inside this lite copy. Any other language is downloaded from cornerfold.org the first time you use it (1 to 3 MB), and used only if it matches the fingerprint inside this file. Nothing else is fetched.`
              : SINGLE
              ? 'The text reader and every language are already inside this file, so nothing is downloaded.'
              : choice.auto
              ? `The first time, Cornerfold downloads its text reader and detection from this site (about ${size} MB), then each language (1 to 3 MB) the first time a page needs it, and keeps them so they work offline after that.`
              : `The first time, Cornerfold downloads its text reader and these languages from this site (about ${size} MB), and keeps them so they work offline after that.`}{' '}
            Your files never leave your device.
          </li>
        </ul>
      </div>
    </Sheet>
  )
}
