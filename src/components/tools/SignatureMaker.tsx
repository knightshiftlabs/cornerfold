import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, LoaderCircle } from '../icons'
import type { MarkImage } from '../../lib/marks'
import { ImageTooLargeError } from '../../lib/imageLimits'
import { HANDS, INK, INKS, SIGNATURE_FILE, SIGNATURE_NOTE, handFont, initialsOf, inkToImage, loadHand, photoSignature, typedSignature, type Hand } from '../../lib/signature'
import { drawStamp, stampImage, type StampText } from '../../lib/rubberStamp'
import { Button, Sheet } from '../ui'
import { Choices, Field, TextInput } from './parts'
import { Swatches } from './MarkLook'
import { PICTURES } from '../../lib/actions'
import { download } from '../../lib/download'
import { plain } from '../../lib/bytes'

type Way = 'draw' | 'type' | 'photo'
export type Making = 'signature' | 'initials' | 'stamp'
const TITLES: Record<Making, string> = { signature: 'Your signature', initials: 'Your initials', stamp: 'A stamp' }
/** What was last typed and chosen, for the next one. Forgotten with the tab, like all else here. */
const last = { name: '', initials: '', ink: INK, hand: 'plain' as Hand, stamp: { shape: 'round', top: '', middle: 'APPROVED', bottom: '', color: '#1d4ed8' } as StampText }
const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** Making a signature, initials or a stamp: drawn with a finger, mouse or pen, typed, or from a photo of one on paper. */
export function SignatureMaker({ onClose, onMade, only, start = 'signature', who = '' }: { onClose: () => void; onMade: (img: MarkImage) => void; /** A signature and nothing else. */ only?: boolean; start?: Making; /** The name of the person, where the document says it. */ who?: string }) {
  const [what, setWhat] = useState<Making>(start)
  const [way, setWay] = useState<Way>('draw')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [name, setName] = useState(last.name || who)
  const [initials, setInitials] = useState(last.initials || initialsOf(who))
  const [hand, setHand] = useState<Hand>(last.hand)
  const [ink, setInk] = useState(last.ink)
  const [stamp, setStamp] = useState<StampText>(() => ({ ...last.stamp, bottom: last.stamp.bottom || today() }))
  const [photo, setPhoto] = useState<MarkImage | null>(null)
  const [drawn, setDrawn] = useState(false)
  // One address per photo, made once and given back when the photo changes or the sheet closes.
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(new Blob([plain(photo.bytes)], { type: 'image/png' })) : ''), [photo])
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl])
  const canvas = useRef<HTMLCanvasElement>(null)
  const color = useRef(ink)
  const typed = what === 'initials' ? initials : name

  useEffect(() => {
    if (what !== 'stamp' && way === 'type') for (const h of HANDS) loadHand(h.value).catch(() => {})
    setProblem(null)
  }, [way, what])
  useEffect(() => {
    color.current = ink
    last.ink = ink
    // What is drawn already takes the new colour too.
    const c = canvas.current
    if (!c || !drawn) return
    const ctx = c.getContext('2d')!
    ctx.save()
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = ink
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.restore()
  }, [ink])

  // Drawing: smooth strokes that follow the pointer, sized for the screen's pixel density.
  useEffect(() => {
    const c = canvas.current
    if (what === 'stamp' || way !== 'draw' || !c) return
    setDrawn(false)
    const ratio = Math.min(devicePixelRatio || 1, 3)
    c.width = c.clientWidth * ratio
    c.height = c.clientHeight * ratio
    const ctx = c.getContext('2d')!
    ctx.lineWidth = 2.6 * ratio
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    let at: [number, number] | null = null
    const point = (e: PointerEvent): [number, number] => {
      const r = c.getBoundingClientRect()
      return [(e.clientX - r.left) * ratio, (e.clientY - r.top) * ratio]
    }
    const down = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId)
      at = point(e)
      ctx.strokeStyle = ctx.fillStyle = color.current
      ctx.beginPath()
      ctx.arc(at[0], at[1], ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.fill()
      setDrawn(true)
    }
    const move = (e: PointerEvent) => {
      if (!at) return
      const p = point(e)
      const mid: [number, number] = [(at[0] + p[0]) / 2, (at[1] + p[1]) / 2]
      ctx.beginPath()
      ctx.moveTo(at[0], at[1])
      ctx.quadraticCurveTo(at[0], at[1], mid[0], mid[1])
      ctx.lineTo(p[0], p[1])
      ctx.stroke()
      at = p
    }
    const up = () => (at = null)
    c.addEventListener('pointerdown', down)
    c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    return () => {
      c.removeEventListener('pointerdown', down)
      c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up)
      c.removeEventListener('pointercancel', up)
    }
  }, [way, what])

  // The stamp, as it is typed.
  useEffect(() => {
    const c = canvas.current
    if (what !== 'stamp' || !c) return
    c.width = 480
    c.height = stamp.shape === 'round' ? 480 : 240
    drawStamp(c.getContext('2d')!, 480, stamp)
    last.stamp = stamp
  }, [what, stamp])

  const clear = () => {
    const c = canvas.current
    if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setDrawn(false)
  }

  /** Makes it and hands it on: onto the page, or into a file the person keeps. */
  const make = async (then: (img: MarkImage) => void) => {
    setBusy(true)
    setProblem(null)
    try {
      const img = what === 'stamp' ? await stampImage(stamp) : way === 'draw' ? await inkToImage(canvas.current!) : way === 'type' ? await typedSignature(typed.trim(), hand, ink) : photo
      if (!img) return setProblem(way === 'photo' && what !== 'stamp' ? 'No signature found in that photo. Try one with dark ink on plain paper.' : 'Nothing to use yet.')
      then(what === 'initials' ? { ...img, what } : img)
    } catch {
      setProblem('That didn’t work. Please try again, or another way.')
    } finally {
      setBusy(false)
    }
  }

  const ready = !busy && (what === 'stamp' ? !!`${stamp.top}${stamp.middle}${stamp.bottom}`.trim() : way === 'draw' ? drawn : way === 'type' ? !!typed.trim() : !!photo)
  const inks = <Swatches label="Ink" value={ink} onChange={(c) => c && setInk(c)} list={INKS} />

  return (
    <Sheet
      title={TITLES[what]}
      intro="Cornerfold keeps this only in this tab, and forgets it when you close it."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={() => make(onMade)}>
            {busy && <LoaderCircle className="spin" aria-hidden="true" />}
            {what === 'stamp' ? 'Use this stamp' : what === 'initials' ? 'Use these initials' : 'Use this signature'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!only && <Choices<Making> label="What to make" value={what} onChange={setWhat} options={[{ value: 'signature', label: 'Signature' }, { value: 'initials', label: 'Initials' }, { value: 'stamp', label: 'Stamp' }]} />}
        {what === 'stamp' ? (
          <div className="grid gap-5 sm:grid-cols-[1fr_12rem]">
            <div className="space-y-4">
              <Choices<StampText['shape']> label="Shape" value={stamp.shape} onChange={(shape) => setStamp({ ...stamp, shape })} options={[{ value: 'round', label: 'Round' }, { value: 'box', label: 'Box' }]} />
              <Field id="stamp-top" label={stamp.shape === 'round' ? 'Around the edge' : 'Above'}>
                <TextInput id="stamp-top" maxLength={60} placeholder="Your company" value={stamp.top} onInput={(e) => setStamp({ ...stamp, top: e.currentTarget.value })} />
              </Field>
              <Field id="stamp-middle" label="Across the middle">
                <TextInput id="stamp-middle" maxLength={24} value={stamp.middle} onInput={(e) => setStamp({ ...stamp, middle: e.currentTarget.value })} />
              </Field>
              <Field id="stamp-bottom" label="Below">
                <TextInput id="stamp-bottom" maxLength={40} value={stamp.bottom} onInput={(e) => setStamp({ ...stamp, bottom: e.currentTarget.value })} />
              </Field>
              <Swatches label="Ink" value={stamp.color} onChange={(c) => c && setStamp({ ...stamp, color: c })} list={INKS} />
            </div>
            <div className="grid place-items-center rounded-2xl border border-line bg-white p-3">
              <canvas key="stamp" ref={canvas} role="img" aria-label="The stamp as it will look" className="w-full max-w-44" />
            </div>
          </div>
        ) : (
          <>
            <Choices<Way> label="How to make it" value={way} onChange={setWay} options={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'photo', label: 'Photo or file' }]} />
            {way === 'draw' && (
              <div>
                <canvas key={what} ref={canvas} aria-label={`Draw your ${what} here`} className="h-44 w-full touch-none rounded-2xl border border-line bg-white" />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                  {inks}
                  <Button onClick={clear} disabled={!drawn}>
                    Clear
                  </Button>
                </div>
                <p className="mt-2 text-sm text-muted">Draw with your finger, a mouse or a pen. To use the keyboard, choose Type.</p>
              </div>
            )}
            {way === 'type' && (
              <div className="space-y-3">
                {what === 'signature' ? (
                  <Field id="sign-name" label="Your name">
                    <TextInput
                      id="sign-name"
                      data-autofocus
                      autoComplete="name"
                      maxLength={80}
                      value={name}
                      onInput={(e) => {
                        const v = e.currentTarget.value
                        if (!initials || initials === initialsOf(name)) setInitials((last.initials = initialsOf(v)))
                        setName((last.name = v))
                      }}
                    />
                  </Field>
                ) : (
                  <Field id="sign-initials" label="Your initials">
                    <TextInput id="sign-initials" data-autofocus maxLength={8} value={initials} onInput={(e) => setInitials((last.initials = e.currentTarget.value))} />
                  </Field>
                )}
                <div role="radiogroup" aria-label="Handwriting" className="grid gap-2 sm:grid-cols-2">
                  {HANDS.map((h) => (
                    <button
                      key={h.value}
                      type="button"
                      role="radio"
                      aria-checked={h.value === hand}
                      aria-label={h.label}
                      onClick={() => setHand((last.hand = h.value))}
                      className={`flex h-20 items-center overflow-hidden rounded-2xl border bg-white px-4 text-left whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ink ${h.value === hand ? 'border-ink ring-2 ring-ink' : 'border-line'}`}
                      style={{ fontFamily: handFont(h.value), fontSize: `${2.4 * h.scale}rem`, lineHeight: 1.6, color: ink }}
                    >
                      {typed || h.label}
                    </button>
                  ))}
                </div>
                {inks}
              </div>
            )}
            {way === 'photo' && (
              <div>
                <label className="block text-sm font-semibold">
                  A photo of your {what} on paper, or a file you saved
                  <input
                    type="file"
                    accept={PICTURES}
                    className="mt-2 block w-full text-sm"
                    onChange={async (e) => {
                      const file = e.currentTarget.files?.[0]
                      if (!file) return
                      setBusy(true)
                      setProblem(null)
                      setPhoto(
                        await photoSignature(file).catch((err) => {
                          if (err instanceof ImageTooLargeError) setProblem('That photo is too large to use safely. A photo taken at your phone’s normal camera setting is fine; try a smaller one.')
                          return null
                        }),
                      )
                      setBusy(false)
                    }}
                  />
                </label>
                {photo && <img alt={`Your ${what}, with the paper removed`} className="mt-3 max-h-32 rounded-2xl border border-line bg-[repeating-conic-gradient(#eee_0_25%,#fff_0_50%)] bg-[length:16px_16px] p-2" src={photoUrl} />}
                <p className="mt-2 text-sm text-muted">The paper is made see-through, so only the ink goes on the page. The photo itself isn’t kept.</p>
              </div>
            )}
          </>
        )}
        {problem && (
          <p role="alert" className="text-sm font-medium">
            {problem}
          </p>
        )}
        {(way !== 'photo' || what === 'stamp') && (
          <div className="rounded-2xl border border-line p-3.5 text-sm">
            <Button className="border border-line" disabled={!ready} onClick={() => make((img) => download(img.bytes, what === 'signature' ? SIGNATURE_FILE : `my-${what}.png`, 'image/png'))}>
              <ArrowDownToLine />
              Save as a file
            </Button>
            <p className="mt-2 text-muted">
              {what === 'stamp'
                ? 'To use it again another day, save it to your own folder and put it on the page with Picture next time.'
                : `To use ${what === 'initials' ? 'them' : 'it'} again another day, save ${what === 'initials' ? 'them' : 'it'} to your own folder and add ${what === 'initials' ? 'them' : 'it'} under Photo or file next time. Anyone with the file could use your ${what}, so keep it somewhere private.`}
            </p>
          </div>
        )}
        <p className="text-xs text-muted">{what === 'stamp' ? 'A stamp made here is a picture. It proves nothing about who put it there, and making one in someone else’s name can be forgery.' : SIGNATURE_NOTE}</p>
      </div>
    </Sheet>
  )
}
