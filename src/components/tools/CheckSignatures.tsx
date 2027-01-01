import { useEffect, useState } from 'react'
import { LoaderCircle, LockOpen, ShieldCheck } from '../icons'
import { message } from '../../lib/actions'
import { download } from '../../lib/download'
import type { SignCheck } from '../../lib/checkSign'
import { calledOf } from '../../lib/der'
import { checkFile, isSigned } from '../../lib/signRun'
import { useStore, type Source } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { Person } from './Certify'

const when = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** What to make of a signature, in one sentence. */
export function verdictOf(c: SignCheck): string {
  if (c.verdict === 'changed') return 'Don’t rely on this one. The document was changed after it was signed, or the signature is damaged.'
  if (c.verdict === 'unknown') return 'This was signed in a way Cornerfold can’t check. Adobe Reader may be able to.'
  if (c.all) return 'The document is exactly as it was signed.'
  return 'What was signed is unchanged, but something was added to the file afterwards. That can be harmless, such as another signature or a filled-in field. To see what, save the version that was signed and compare the two.'
}

interface Checked {
  source: Source
  result?: SignCheck[]
  problem?: string
}

export default function CheckSignatures() {
  const close = useStore((s) => s.closeTool)
  const sources = useStore((s) => s.sources)
  const pages = useStore((s) => s.pages)
  const [files, setFiles] = useState<Checked[]>([])
  useEffect(() => {
    let alive = true
    const all = [...new Set(pages.map((p) => p.sourceId))].map((id) => sources[id]).filter((s) => s?.kind === 'pdf')
    const signed = all.filter((s) => isSigned(s.bytes))
    setFiles((signed.length ? signed : all.slice(0, 1)).map((source) => ({ source })))
    void (async () => {
      for (const source of signed.length ? signed : []) {
        const done: Checked = await checkFile(source.bytes).then(
          (result) => ({ source, result }),
          (e) => ({ source, problem: message(e) }),
        )
        if (!alive) return
        setFiles((l) => l.map((f) => (f.source === source ? done : f)))
      }
      if (!signed.length && alive) setFiles((l) => l.map((f) => ({ ...f, result: [] })))
    })()
    return () => void (alive = false)
  }, [])

  return (
    <Sheet title="Check signatures" intro="Shows who signed a PDF with a certificate, and if it was changed since. Checked on your device." onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <div role="status" className="space-y-6">
        {!files.length && <p className="text-sm">None of these files is a PDF, so there are no digital signatures in them.</p>}
        {files.map(({ source, result, problem }) => (
          <section key={source.id}>
            <h3 className="truncate text-sm font-semibold">{source.name}</h3>
            {problem ? (
              <p className="mt-2 text-sm">This file couldn’t be checked: {problem}</p>
            ) : !result ? (
              <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                <LoaderCircle className="spin size-4" aria-hidden="true" />
                Checking…
              </p>
            ) : source.copy === 'unlocked' && result.length ? (
              <p className="mt-2 text-sm">This file is locked with a password. Cornerfold works on an unlocked copy, where its {result.length === 1 ? 'signature' : 'signatures'} can’t be checked. Open the file itself in Adobe Reader to see {result.length === 1 ? 'it' : 'them'}.</p>
            ) : !result.length ? (
              <p className="mt-2 text-sm">There is no digital signature in this file. A picture of a signature on a page isn’t one: it says nothing about who put it there.</p>
            ) : (
              <ul className="mt-2 space-y-3">
                {result.map((c, i) => (
                  <li key={i} className="rounded-2xl border border-line px-4 py-3 text-sm">
                    <div className="flex items-start gap-2.5">
                      {c.verdict === 'good' ? <ShieldCheck className="mt-0.5 size-5 shrink-0" aria-hidden="true" /> : <LockOpen className="mt-0.5 size-5 shrink-0" aria-hidden="true" />}
                      <div className="min-w-0 space-y-1.5">
                        {c.who ? <Person who={c.who} /> : <p className="font-semibold">A signature</p>}
                        <p className={c.verdict === 'good' ? '' : 'font-medium'}>{verdictOf(c)}</p>
                        <dl className="space-y-0.5 text-muted">
                          {c.time !== undefined && <Row name={c.stamp ? 'Time stamped' : 'Signed'}>{when(c.time)}{c.stamp ? '' : ', by the signer’s own clock'}</Row>}
                          {c.reason && <Row name="Reason">{c.reason}</Row>}
                          {c.location && <Row name="Place">{c.location}</Row>}
                          {c.by && <Row name="Certificate">{c.own ? 'made by its owner' : `given out by ${calledOf(c.by)}${c.chain?.length ? '' : ', or so it says'}`}, {day(c.from!)} to {day(c.until!)}{c.time !== undefined && (c.time > c.until! || c.time < c.from!) ? '. It wasn’t valid when this was signed' : ''}</Row>}
                        </dl>
                        {c.print && (
                          <details className="text-muted">
                            <summary className="cursor-pointer">Fingerprint, to compare with the signer</summary>
                            <code className="mt-1 block font-mono text-xs break-all">{c.print.toUpperCase().replace(/(..)(?=.)/g, '$1 ')}</code>
                          </details>
                        )}
                        {c.verdict === 'good' && !c.all && (
                          <Button className="!h-9 border border-line" onClick={() => download(source.bytes.slice(0, c.signed), `${source.name}-as-signed.pdf`, 'application/pdf')}>
                            Save the version that was signed
                          </Button>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
        {files.some((f) => f.result?.length && f.source.copy !== 'unlocked') && <p className="text-sm text-muted">What can’t be checked here is whether whoever gave out a certificate is to be trusted, or whether it was withdrawn since. That takes the network, and Cornerfold doesn’t send anything. Anyone can make a certificate in any name, so if it matters, compare the fingerprint with the signer, or open the file in Adobe Reader.</p>}
      </div>
    </Sheet>
  )
}
const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="flex gap-x-1.5">
    <dt className="shrink-0 font-medium">{name}:</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
)
