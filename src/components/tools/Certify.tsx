import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, Lock } from '../icons'
import { message, targets } from '../../lib/actions'
import { download } from '../../lib/download'
import { plain } from '../../lib/bytes'
import { cancelWork, isCancelled } from '../../lib/cancel'
import { calledOf, type Who } from '../../lib/der'
import type { MarkImage } from '../../lib/marks'
import type { KeyInfo, SignPlace } from '../../lib/signPdf'
import { describeKeyFile, makeKey, signDocument, toSign, type Signed, type ToSign } from '../../lib/signRun'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { SignatureMaker } from './SignatureMaker'
import { Choices, Field, PagePreview, Slider, TextInput } from './parts'

const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const KEY_TROUBLE: Record<string, string> = {
  password: 'That isn’t the password of this file.',
  'no-key': 'There is a certificate in this file, but not the private key that goes with it, so nothing can be signed with it. Ask for the .p12 or .pfx file that has both.',
  kind: 'This file holds a kind of key the browser can’t sign with.',
  'not-one': 'This isn’t a certificate file. It ends in .p12 or .pfx.',
}
const signTrouble = (s: Exclude<Signed, { status: 'ok' }>): string => {
  if (s.status === 'late') return `The certificate ran out on ${day(s.until)}, so nothing can be signed with it any more.`
  if (s.status === 'early') return `The certificate can’t be used before ${day(s.from)}. Is this device’s clock right?`
  if (s.status === 'closed') return 'Whoever signed this document first closed it: no more signatures can be added.'
  if (s.status === 'broken') return 'This file couldn’t be signed: the way it is put together is damaged. Nothing was saved.'
  return KEY_TROUBLE[s.status]
}
const keep = (v: number, size: number) => Math.min(1 - size, Math.max(0, v))

/** Where the signature shows, moved about on a picture of the page. */
function Spot({ place, count, onChange, picture, name }: { place: SignPlace; count: number; onChange: (p: SignPlace) => void; picture?: string; name: string }) {
  const pages = targets()
  const grab = useRef<{ x: number; y: number; from: SignPlace } | null>(null)
  const narrow = innerWidth < 640
  const to = (x: number, y: number) => onChange({ ...place, x: keep(x, place.w), y: keep(y, place.h) })
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    grab.current = { x: e.clientX, y: e.clientY, from: place }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const keys = (e: KeyboardEvent) => {
    const by = e.shiftKey ? 0.05 : 0.01
    const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key] ?? [0, 0]
    if (!dx && !dy) return
    e.preventDefault()
    to(place.x + dx, place.y + dy)
  }
  return (
    <div>
      <PagePreview
        page={pages[place.page]}
        label={`Page ${place.page + 1}, with the signature on it`}
        most={narrow ? [240, 260] : [260, 330]}
        over={([w, h], scale) => (
          <button
            type="button"
            aria-label="The signature’s place. Drag it, or use the arrow keys."
            onPointerDown={down}
            onPointerMove={(e) => grab.current && to(grab.current.from.x + (e.clientX - grab.current.x) / (w * scale), grab.current.from.y + (e.clientY - grab.current.y) / (h * scale))}
            onPointerUp={() => (grab.current = null)}
            onPointerCancel={() => (grab.current = null)}
            onKeyDown={keys}
            className="absolute flex cursor-move touch-none items-center gap-1 overflow-hidden rounded-[2px] border border-ink bg-[rgb(191_219_254/0.45)] px-1 text-left text-[7px] leading-tight text-[#111318] outline-none focus-visible:ring-2 focus-visible:ring-ink"
            style={{ left: `${place.x * 100}%`, top: `${place.y * 100}%`, width: `${place.w * 100}%`, height: `${place.h * 100}%` }}
          >
            {picture && <img src={picture} alt="" draggable={false} className="h-4/5 max-w-[42%] object-contain" />}
            <span>
              Digitally signed by
              <br />
              <b>{name}</b>
            </span>
          </button>
        )}
      />
      {count > 1 && (
        <div className="mt-2 flex items-center justify-center gap-2 text-sm tabular-nums">
          <Button aria-label="Previous page" className="!h-9 !px-2.5" disabled={!place.page} onClick={() => onChange({ ...place, page: place.page - 1 })}>
            <ChevronLeft />
          </Button>
          Page {place.page + 1} of {count}
          <Button aria-label="Next page" className="!h-9 !px-2.5" disabled={place.page === count - 1} onClick={() => onChange({ ...place, page: place.page + 1 })}>
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  )
}

/** Makes a certificate for someone who has none. */
function MakeOne({ onMade, onBack }: { onMade: (file: { name: string; bytes: Uint8Array }, password: string) => void; onBack: () => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const mismatch = again !== '' && again !== password
  const odd = email.trim() !== '' && !/^[\x21-\x7e]+@[\x21-\x7e]+$/.test(email.trim())
  const ready = !!name.trim() && password.length >= 8 && password === again && !odd && !working
  const go = async () => {
    if (!ready) return
    setWorking(true)
    setProblem(null)
    try {
      const bytes = await makeKey(name.trim().slice(0, 64), email.trim(), password)
      const file = { name: `${name.trim().replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60)} certificate.p12`, bytes }
      download(bytes, file.name, 'application/x-pkcs12')
      onMade(file, password)
    } catch (e) {
      setProblem(`It couldn’t be made: ${message(e)}`)
      setWorking(false)
    }
  }
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        void go()
      }}
    >
      <p className="text-sm text-muted">A certificate you make yourself shows that a document wasn’t changed after you signed it, and that the same person signed each time. It doesn’t prove who you are: nobody has checked your name, and programs will say so. Where the law asks for more, get one from an office that checks.</p>
      <Field id="key-name" label="Your name, as it should appear">
        <TextInput id="key-name" data-autofocus maxLength={64} autoCapitalize="words" value={name} onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field id="key-email" label="E-mail (optional)" error={odd ? 'That isn’t an e-mail address.' : null}>
        <TextInput id="key-email" type="email" maxLength={120} value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
      </Field>
      <Field id="key-password" label="A password for it" hint="At least 8 characters. Cornerfold keeps neither the file nor the password: you need both the next time you sign.">
        <TextInput id="key-password" type="password" autoComplete="new-password" aria-describedby="key-password-note" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
      </Field>
      <Field id="key-again" label="Type it again" error={mismatch ? 'The two passwords are different.' : null}>
        <TextInput id="key-again" type="password" autoComplete="new-password" value={again} onInput={(e) => setAgain(e.currentTarget.value)} />
      </Field>
      {problem && (
        <p role="alert" className="text-sm font-medium">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onBack} disabled={working}>
          Back
        </Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          {working && <LoaderCircle className="spin" />}
          {working ? 'Making it…' : 'Make it and save the file'}
        </Button>
      </div>
    </form>
  )
}

export default function CertifyPanel() {
  const close = useStore((s) => s.closeTool)
  const markImages = useStore((s) => s.markImages)
  const count = targets().length
  const [doc, setDoc] = useState<ToSign | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null)
  const [password, setPassword] = useState('')
  const [key, setKey] = useState<KeyInfo | null>(null)
  const [keyProblem, setKeyProblem] = useState<string | null>(null)
  const [making, setMaking] = useState<'key' | 'signature' | null>(null)
  const [shows, setShows] = useState<string>('page')
  const [place, setPlace] = useState<SignPlace>({ page: count - 1, x: 0.56, y: 0.82, w: 0.38, h: 0.1 })
  const [reason, setReason] = useState('')
  const [location, setLocation] = useState('')
  const [picture, setPicture] = useState<MarkImage | null>(null)
  const [pictureUrl, setPictureUrl] = useState<string>()
  const [working, setWorking] = useState(false)
  const [done, setDone] = useState<Uint8Array | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    toSign().then(
      (d) => {
        if (!alive) return
        setDoc(d)
        // A place made for it is where it belongs.
        if (d.empty.length) setShows(`field:${d.empty[0]}`)
      },
      (e) => alive && !isCancelled(e) && setProblem(`The document couldn’t be put together: ${message(e)}`),
    )
    return () => {
      alive = false
      cancelWork()
    }
  }, [])
  useEffect(() => {
    if (!picture) return setPictureUrl(undefined)
    const url = URL.createObjectURL(new Blob([plain(picture.bytes)], { type: picture.mime }))
    setPictureUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [picture])

  const tries = useRef(0)
  const open = async (f: { name: string; bytes: Uint8Array }, pw: string, quietly = false) => {
    const mine = ++tries.current
    setKeyProblem(null)
    if (!quietly) setWorking(true)
    try {
      const info = await describeKeyFile(f.bytes, pw)
      if (mine !== tries.current) return
      if (info.status === 'ok') setKey(info)
      else if (info.status !== 'password' || !quietly) setKeyProblem(KEY_TROUBLE[info.status])
    } catch (e) {
      if (mine === tries.current) setKeyProblem(`The certificate couldn’t be opened: ${message(e)}`)
    } finally {
      if (!quietly) setWorking(false)
    }
  }
  const choose = async (f: File | undefined) => {
    if (!f) return
    setKey(null)
    setPassword('')
    if (f.size > 2_000_000) return setKeyProblem(KEY_TROUBLE['not-one'])
    const held = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }
    setFile(held)
    // Nearly every file has a password; one that hasn't opens at once.
    await open(held, '', true)
  }
  const late = key && key.until < Date.now()
  const sign = async () => {
    if (!doc || !file || !key || working) return
    setWorking(true)
    setProblem(null)
    try {
      const out = await signDocument(doc, {
        keyFile: file.bytes,
        password,
        reason: reason.trim() || undefined,
        location: location.trim() || undefined,
        ...(shows === 'page' ? { place } : shows.startsWith('field:') ? { field: shows.slice(6) } : {}),
        ...(picture && shows !== 'hidden' ? { picture: { bytes: picture.bytes, mime: picture.mime } } : {}),
      })
      if (out.status === 'ok') setDone(out.bytes)
      else setProblem(signTrouble(out))
    } catch (e) {
      if (!isCancelled(e)) setProblem(`It couldn’t be signed: ${message(e)}`)
    } finally {
      setWorking(false)
    }
  }

  if (making === 'signature')
    return (
      <SignatureMaker
        only
        onClose={() => setMaking(null)}
        onMade={(img) => {
          setPicture(img)
          setMaking(null)
        }}
      />
    )
  const described = (k: KeyInfo) => `${k.own ? 'Made by its owner' : `Given out by ${calledOf(k.by)}`}, ${late ? 'ran out on' : 'valid until'} ${day(k.until)}.`
  const earlier = Object.values(markImages).filter((i) => !i.picture)
  return (
    <Sheet
      title={making === 'key' ? 'Make a certificate' : 'Digital signature'}
      intro={done || making ? undefined : 'Signs the document with your own certificate. Anyone who opens it can see who signed, and if it was changed since. The certificate, its password and the document stay on your device.'}
      onClose={close}
      wide
      footer={
        making ? null : done ? (
          <>
            <Button onClick={close}>Close</Button>
            <Button variant="primary" data-autofocus onClick={() => download(done, doc!.name, 'application/pdf')}>
              Save the signed PDF
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" disabled={!doc || !key || !!late || working} onClick={sign}>
              {working && key ? <LoaderCircle className="spin" /> : <Lock />}
              {working && key ? 'Signing…' : 'Sign'}
            </Button>
          </>
        )
      }
    >
      {making === 'key' ? (
        <MakeOne
          onBack={() => setMaking(null)}
          onMade={(f, pw) => {
            setFile(f)
            setPassword(pw)
            setMaking(null)
            void open(f, pw)
          }}
        />
      ) : done ? (
        <div role="status" className="space-y-3 text-sm">
          <p className="flex items-center gap-2 text-base font-semibold">
            <Check className="size-5" aria-hidden="true" />
            Signed by {calledOf(key!.who)}.
          </p>
          <p>Save it now. Any change after this, here or in another program, breaks the signature.</p>
          {doc!.signed > 0 && <p>The {doc!.signed === 1 ? 'signature' : `${doc!.signed} signatures`} that {doc!.signed === 1 ? 'was' : 'were'} there before {doc!.signed === 1 ? 'is' : 'are'} still good.</p>}
          <p className="text-muted">If someone else has to sign as well, send them this file. They can add theirs here too, without breaking yours.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {problem && (
            <p role="alert" className="flex items-start gap-2 text-sm font-medium">
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-hi" aria-hidden="true" />
              {problem}
            </p>
          )}
          {doc?.undone && <p className="rounded-2xl border border-line bg-desk-2 px-4 py-3 text-sm">A file here was signed before. What you changed in it breaks that signature. To keep it, open the file again by itself and sign it without changing anything.</p>}
          {!!doc?.signed && (
            <p className="rounded-2xl border border-line bg-desk-2 px-4 py-3 text-sm">
              This file has {doc.signed === 1 ? 'a signature' : `${doc.signed} signatures`} already. Yours is added, and {doc.signed === 1 ? 'it stays' : 'they stay'} good.
            </p>
          )}

          <section>
            <h3 className="text-sm font-semibold">Your certificate</h3>
            <input ref={input} type="file" accept=".p12,.pfx,application/x-pkcs12" aria-label="Certificate file" className="sr-only" tabIndex={-1} onChange={(e) => {
              void choose(e.currentTarget.files?.[0])
              e.currentTarget.value = ''
            }} />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button className="border border-line" data-autofocus onClick={() => input.current?.click()}>
                {file ? 'Choose another file' : 'Choose a .p12 or .pfx file'}
              </Button>
              {!file && (
                <Button className="border border-line" onClick={() => setMaking('key')}>
                  Make one
                </Button>
              )}
              {file && <span className="min-w-0 truncate text-sm text-muted">{file.name}</span>}
            </div>
            {file && !key && (
              <form
                className="mt-4 flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void open(file, password)
                }}
              >
                <div className="min-w-56 flex-1">
                  <Field id="cert-password" label="Its password" error={keyProblem}>
                    <TextInput id="cert-password" type="password" autoComplete="off" aria-describedby="cert-password-note" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
                  </Field>
                </div>
                <Button type="submit" variant="primary" className="!h-12" disabled={!password || working}>
                  {working ? <LoaderCircle className="spin" /> : null}
                  Open it
                </Button>
              </form>
            )}
            {!file && keyProblem && (
              <p role="alert" className="mt-2 text-sm font-medium">
                {keyProblem}
              </p>
            )}
            {key && (
              <div role="status" className="mt-3 text-sm">
                <Person who={key.who} />
                <p className={late ? 'font-medium' : 'text-muted'}>{described(key)}</p>
              </div>
            )}
          </section>

          <section className={`grid gap-6 ${shows === 'page' ? 'sm:grid-cols-[1fr_auto]' : ''}`}>
            <div className="space-y-5">
              <div>
                <div className="mb-1.5 text-sm font-semibold">Where it shows</div>
                <Choices label="Where it shows" value={shows} onChange={setShows} options={[...(doc?.empty ?? []).slice(0, 8).map((n) => ({ value: `field:${n}`, label: `In “${n.length > 30 ? `${n.slice(0, 29)}…` : n}”` })), { value: 'page', label: 'On a page' }, { value: 'hidden', label: 'Nowhere' }]} />
                {shows === 'hidden' && <p className="mt-2 text-sm text-muted">The signature is in the file, and PDF readers list it, but nothing is added to the pages.</p>}
              </div>
              {shows === 'page' && <Slider id="sign-size" label="Size" value={Math.round(place.w * 100)} min={20} max={70} unit="%" onChange={(v) => setPlace((p) => ({ ...p, w: v / 100, h: (v / 100) * (0.1 / 0.38), x: keep(p.x, v / 100), y: keep(p.y, (v / 100) * (0.1 / 0.38)) }))} />}
              {shows !== 'hidden' && (
                <div>
                  <div className="mb-1.5 text-sm font-semibold">Your signature beside the name (optional)</div>
                  <div className="flex flex-wrap items-center gap-2">
                    {pictureUrl ? (
                      <>
                        <img src={pictureUrl} alt="Your signature" className="h-10 max-w-32 rounded-lg border border-line bg-white object-contain px-2" />
                        <Button onClick={() => setPicture(null)}>Leave it out</Button>
                      </>
                    ) : (
                      <>
                        {earlier.slice(-1).map((i) => (
                          <Button key={i.id} className="border border-line" onClick={() => setPicture(i)}>
                            Use the one on the pages
                          </Button>
                        ))}
                        <Button className="border border-line" onClick={() => setMaking('signature')}>
                          Draw, type or add one
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
              <Field id="sign-reason" label="Reason (optional)">
                <TextInput id="sign-reason" maxLength={120} autoCapitalize="sentences" placeholder="I agree to the terms" value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
              </Field>
              <Field id="sign-place" label="Place (optional)">
                <TextInput id="sign-place" maxLength={60} autoCapitalize="words" value={location} onInput={(e) => setLocation(e.currentTarget.value)} />
              </Field>
            </div>
            {shows === 'page' && <Spot place={place} count={count} onChange={setPlace} picture={pictureUrl} name={key ? calledOf(key.who) : '…'} />}
          </section>
          {!doc && !problem && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle className="spin size-4" aria-hidden="true" />
              Putting the document together…
            </p>
          )}
        </div>
      )}
    </Sheet>
  )
}

export function Person({ who }: { who: Who }) {
  const more = [who.name && who.org, who.unit, who.email, who.country].filter(Boolean)
  return (
    <p>
      <span className="font-semibold">{calledOf(who)}</span>
      {more.length > 0 && <span className="text-muted"> · {more.join(', ')}</span>}
    </p>
  )
}
