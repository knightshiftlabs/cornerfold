import { useEffect, useRef, useState } from 'react'
import { message } from '../../lib/actions'
import { download } from '../../lib/download'
import { describeArchive, toArchiveFile, type ArchiveResult } from '../../lib/archiveRun'
import { cancelWork, isCancelled } from '../../lib/cancel'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { useScope } from './parts'

export default function ArchivePanel() {
  const close = useStore((s) => s.closeTool)
  const busy = useStore((s) => s.busy)
  const scope = useScope()
  const [result, setResult] = useState<ArchiveResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const working = useRef(false)
  useEffect(() => () => void (working.current && cancelWork()), [])
  const go = async () => {
    setProblem(null)
    working.current = true
    try {
      setResult(await toArchiveFile())
    } catch (e) {
      if (!isCancelled(e)) setProblem(`Couldn’t make the file: ${message(e)}`)
    } finally {
      working.current = false
    }
  }
  const notes = result && describeArchive(result)
  return (
    <Sheet
      title="Save for archiving"
      intro={result ? undefined : `Makes a PDF/A from ${scope.label}: a PDF with everything it needs inside it, so that it looks the same in many years. Courts, archives and some government offices ask for it.`}
      onClose={close}
      footer={
        <>
          <Button onClick={() => (working.current ? cancelWork() : close())}>{result ? 'Close' : 'Cancel'}</Button>
          {result ? (
            <Button variant="primary" data-autofocus onClick={() => download(result.bytes, result.name, 'application/pdf')}>
              Save the PDF/A
            </Button>
          ) : (
            <Button variant="primary" data-autofocus disabled={!!busy} onClick={go}>
              Make the PDF/A
            </Button>
          )}
        </>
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
            <p className="font-semibold">{result.name} is ready.</p>
            {!!notes?.length && (
              <ul className="mt-2 space-y-1.5">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-muted">It is made to the PDF/A-2b standard. Cornerfold has no full checker of its own, so if whoever asked for it is strict, check it with one first, such as veraPDF, which is free.</p>
          </>
        )}
      </div>
      {!result && (
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
          <li>Form answers, notes and signatures added here become part of the pages. Scripts, attached files and passwords have no place in a PDF/A and are left out.</li>
          <li>A page that can’t meet the standard as it is, usually because its fonts aren’t in the file, goes in as a sharp picture with its words over it, so it can still be searched.</li>
          <li>Changing the file afterwards, here or in another program, can undo it. Make this the last step.</li>
        </ul>
      )}
    </Sheet>
  )
}
