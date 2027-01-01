import { useEffect, useMemo, useState } from 'react'
import { ArrowDownToLine, Check, CopyPlus, LoaderCircle, Share } from '../icons'
import { baseName, message as problemText } from '../../lib/actions'
import { download } from '../../lib/download'
import { runJob } from '../../lib/engine'
import { personColor } from '../../lib/people'
import { canShare, share } from '../../lib/share'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { Field } from './parts'

const inWords = (names: readonly string[]) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** What goes with the file. It can be changed before it is sent. */
export function signingMessage(file: string, people: readonly string[]) {
  const many = people.length > 1
  return [
    `Hello ${inWords(people)},`,
    `Please sign “${file}”${many ? `, one after the other: ${people.join(', then ')}` : ''}.`,
    `Open it in any PDF app. Or go to cornerfold.org/sign and choose the file there: your places are marked${many ? ' with your name' : ''}, and the file stays on your device.`,
    many ? 'When you have signed, pass the signed file on to the next person. The last one sends it back to me.' : 'Then send me the signed file.',
    'Thank you!',
  ].join('\n\n')
}

/** The file with everyone's places in it, and the ways to get it to them. There is no server here that could send it. */
export function SendToSign({ people, onClose }: { people: string[]; onClose: () => void }) {
  const pages = useStore((s) => s.pages)
  const [file, setFile] = useState<{ bytes: Uint8Array; name: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const sharing = useMemo(() => canShare(), [])
  const count = (who: string) => pages.flatMap((p) => p.marks ?? []).filter((m) => m.kind === 'field' && m.who === who && m.type === 'sign').length
  const asked = people.filter((who) => count(who))
  const without = people.filter((who) => !count(who))
  const name = `${baseName(pages)}-to-sign.pdf`
  const [text, setText] = useState(() => signingMessage(name, asked))

  // Made at once, so that it is ready when a button is pressed: browsers only share straight after a press.
  useEffect(() => {
    let wanted = true
    runJob('merge', pages, name).then(
      ({ files: [made] }) => wanted && setFile(made),
      (e) => wanted && setProblem(`The file couldn’t be made: ${problemText(e)}`),
    )
    return () => void (wanted = false)
  }, [])
  const copy = () => navigator.clipboard.writeText(text)

  return (
    <Sheet
      title="Send it to be signed"
      intro="Cornerfold has no server to send it from. You pass the file on yourself, by e-mail, WhatsApp or any other way."
      onClose={onClose}
      footer={
        <>
          <Button
            className="border border-line"
            onClick={() => copy().then(() => setDone('The message is copied.'), () => setProblem('The browser didn’t let the message be copied. Select it and copy it yourself.'))}
          >
            <CopyPlus />
            Copy the message
          </Button>
          <Button
            variant={sharing ? 'ghost' : 'primary'}
            className={sharing ? 'border border-line' : ''}
            disabled={!file}
            onClick={() => {
              download(file!.bytes, file!.name, 'application/pdf')
              setDone(`Saved ${file!.name}. Send it with the message above.`)
            }}
          >
            {!file && !problem && !sharing ? <LoaderCircle className="spin" /> : <ArrowDownToLine />}
            Save the file
          </Button>
          {sharing && (
            <Button
              variant="primary"
              disabled={!file}
              onClick={() => {
                // The message can't always go along with a file, so it is there to be pasted.
                void copy().catch(() => {})
                share(file!.bytes, file!.name, 'application/pdf').then(
                  (sent) => sent && setDone('The message is copied too: paste it where you sent the file.'),
                  () => setProblem('This device didn’t take the file. Save it, and send it from there.'),
                )
              }}
            >
              {!file && !problem ? <LoaderCircle className="spin" /> : <Share />}
              Share the file
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <ul className="space-y-1.5 text-sm">
          {people.map((who, i) => (
            <li key={who} className="flex items-center gap-2">
              <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: personColor(i) }} />
              <span className="font-semibold">{who}</span>
              <span className="text-muted">{count(who) ? `signs in ${count(who)} ${count(who) === 1 ? 'place' : 'places'}` : 'has no place to sign yet'}</span>
            </li>
          ))}
        </ul>
        {without.length > 0 && <p className="text-sm text-muted">Close this to give {inWords(without)} a place, or send it without.</p>}
        <Field id="signing-message" label="A message to send with it">
          <textarea id="signing-message" rows={9} className="w-full resize-y rounded-2xl border border-line bg-paper px-4 py-3 text-base outline-none focus:border-ink sm:text-sm" value={text} onChange={(e) => setText(e.currentTarget.value)} />
        </Field>
        {problem ? (
          <p role="alert" className="flex items-start gap-2 text-sm font-medium">
            <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />
            {problem}
          </p>
        ) : (
          done && (
            <p role="status" className="flex items-center gap-2 text-sm font-medium">
              <Check className="size-4 shrink-0" aria-hidden="true" />
              {done}
            </p>
          )
        )}
      </div>
    </Sheet>
  )
}
