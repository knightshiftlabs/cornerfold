import { useEffect, useRef, useState } from 'react'
import { message } from '../../lib/actions'
import { download } from '../../lib/download'
import { cancelWork, isCancelled } from '../../lib/cancel'
import { describeOffice, toOffice, TYPES, type Kind, type OfficeResult } from '../../lib/office'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { useScope } from './parts'

const WORDS = {
  word: {
    title: 'Save as Word',
    intro: (scope: string) => `Makes a Word document from ${scope}, with the text, headings, lists, tables and pictures as parts you can edit.`,
    go: 'Make the Word file',
    save: 'Save as .docx',
    notes: [
      'A PDF keeps only letters and lines at places on a page. Paragraphs, headings and tables are worked out from how it looks, so check the result against the PDF.',
      'Charts and other drawings go in as pictures. So do scanned pages, unless you run Read text in scans first, and pages with a redaction, so that nothing under a box can come out.',
      'Fonts are asked for by name. If you don’t have one, Word shows another in its place, and lines may break elsewhere.',
    ],
  },
  powerpoint: {
    title: 'Save as PowerPoint',
    intro: (scope: string) => `Makes a slide from each page of ${scope}: text in boxes where it stands on the page, tables and pictures, all of them parts you can move and edit.`,
    go: 'Make the presentation',
    save: 'Save as .pptx',
    notes: [
      'Every slide in a presentation has one size, so pages of another size are fitted on to it.',
      'Charts and other drawings go in as pictures. So do scanned pages, unless you run Read text in scans first, and pages with a redaction, so that nothing under a box can come out.',
      'Fonts are asked for by name. If you don’t have one, PowerPoint shows another in its place, and words may stand a little differently.',
    ],
  },
  excel: {
    title: 'Save as Excel',
    intro: (scope: string) => `Finds the tables in ${scope} and puts each on a sheet of its own. One that goes on over several pages becomes one table.`,
    go: 'Find the tables',
    save: 'Save as .xlsx',
    notes: [
      'Amounts and dates become real numbers and dates, shown as they were written, so you can add them up and sort them.',
      'Account and phone numbers stay text, and so does a date that could be read two ways, such as 04/05/2026 when nothing else in its column settles it.',
      'Words outside the tables go on a sheet at the end. Scanned pages need Read text in scans first. Pages with a redaction are skipped.',
    ],
  },
} as const

export default function OfficePanel({ kind }: { kind: Kind }) {
  const close = useStore((s) => s.closeTool)
  const busy = useStore((s) => s.busy)
  const scope = useScope()
  const [result, setResult] = useState<OfficeResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const w = WORDS[kind]
  // Closing the panel ends the work too: there would be nowhere left to save the file from.
  const working = useRef(false)
  useEffect(() => () => void (working.current && cancelWork()), [])
  const go = async () => {
    setProblem(null)
    working.current = true
    try {
      setResult(await toOffice(kind))
    } catch (e) {
      if (!isCancelled(e)) setProblem(`Couldn’t make the file: ${message(e)}`)
    } finally {
      working.current = false
    }
  }
  const notes = result && describeOffice(kind, result)
  return (
    <Sheet
      title={w.title}
      intro={result ? undefined : w.intro(scope.label)}
      onClose={close}
      footer={
        result?.bytes ? (
          <>
            <Button onClick={close}>Close</Button>
            <Button variant="primary" data-autofocus onClick={() => download(result.bytes!, result.name, TYPES[kind])}>
              {w.save}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => (working.current ? cancelWork() : close())}>{result ? 'Close' : 'Cancel'}</Button>
            {!result && (
              <Button variant="primary" data-autofocus disabled={!!busy} onClick={go}>
                {w.go}
              </Button>
            )}
          </>
        )
      }
    >
      <div role="status" className="text-sm">
        {problem && (
          <p className="mb-4 flex items-start gap-2 font-medium">
            <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />
            {problem}
          </p>
        )}
        {result && (
          <>
            {result.bytes && <p className="font-semibold">{result.name} is ready.</p>}
            {!!notes?.length && (
              <ul className="mt-2 space-y-1.5">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            {result.bytes && <p className="mt-3 text-muted">{kind !== 'excel' ? 'Look it over against the PDF before you rely on it.' : 'Check the totals against the PDF before you rely on them.'}</p>}
          </>
        )}
      </div>
      {!result && (
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
          {w.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
