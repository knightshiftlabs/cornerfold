import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, LoaderCircle } from '../icons'
import type { MarkImage } from '../../lib/marks'
import { ImageTooLargeError } from '../../lib/imageLimits'
import { SIGNATURE_FILE, SIGNATURE_NOTE, inkToImage, loadSignatureFont, photoSignature, typedSignature } from '../../lib/signature'
import { Button, Sheet } from '../ui'
import { Choices } from './parts'
import { PICTURES, download } from '../../lib/actions'
import { plain } from '../../lib/bytes'

type Way = 'draw' | 'type' | 'photo'

/** Making a signature: drawn with a finger, mouse or pen, typed, or from a photo of one on paper. */
export function SignatureMaker({ onClose, onMade }: { onClose: () => void; onMade: (img: MarkImage) => void }) {
  const [way, setWay] = useState<Way>('draw')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [photo, setPhoto] = useState<MarkImage | null>(null)
  const [drawn, setDrawn] = useState(false)
  // One address per photo, made once and given back when the photo changes or the sheet closes.
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(new Blob([plain(photo.bytes)], { type: 'image/png' })) : ''), [photo])
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl])
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (way === 'type') void loadSignatureFont()
    setProblem(null)
  }, [way])

  // Drawing: smooth strokes that follow the pointer, sized for the screen's pixel density.
  useEffect(() => {
    const c = canvas.current
    if (way !== 'draw' || !c) return
    const ratio = Math.min(devicePixelRatio || 1, 3)
    c.width = c.clientWidth * ratio
    c.height = c.clientHeight * ratio
    const ctx = c.getContext('2d')!
    ctx.lineWidth = 2.6 * ratio
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#0d1a40'
    let last: [number, number] | null = null
    const point = (e: PointerEvent): [number, number] => {
      const r = c.getBoundingClientRect()
      return [(e.clientX - r.left) * ratio, (e.clientY - r.top) * ratio]
    }
    const down = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId)
      last = point(e)
      ctx.beginPath()
      ctx.arc(last[0], last[1], ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.fillStyle = ctx.strokeStyle
      ctx.fill()
      setDrawn(true)
    }
    const move = (e: PointerEvent) => {
      if (!last) return
      const p = point(e)
      const mid: [number, number] = [(last[0] + p[0]) / 2, (last[1] + p[1]) / 2]
      ctx.beginPath()
      ctx.moveTo(last[0], last[1])
      ctx.quadraticCurveTo(last[0], last[1], mid[0], mid[1])
      ctx.lineTo(p[0], p[1])
      ctx.stroke()
      last = p
    }
    const up = () => (last = null)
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
  }, [way])

  const clear = () => {
    const c = canvas.current
    if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setDrawn(false)
  }

  /** Makes the signature and hands it on: onto the page, or into a file the person keeps. */
  const make = async (then: (img: MarkImage) => void) => {
    setBusy(true)
    setProblem(null)
    try {
      const img = way === 'draw' ? await inkToImage(canvas.current!) : way === 'type' ? await typedSignature(name.trim()) : photo
      if (!img) return setProblem(way === 'photo' ? 'No signature found in that photo. Try one with dark ink on plain paper.' : 'Nothing to use yet.')
      then(img)
    } catch {
      setProblem('That didn’t work. Please try again, or another way.')
    } finally {
      setBusy(false)
    }
  }

  const ready = !busy && (way === 'draw' ? drawn : way === 'type' ? !!name.trim() : !!photo)

  return (
    <Sheet
      title="Your signature"
      intro="Cornerfold keeps this only in this tab, and forgets it when you close it."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={() => make(onMade)}>
            {busy && <LoaderCircle className="spin" aria-hidden="true" />}
            Use this signature
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Choices<Way> label="How to make it" value={way} onChange={setWay} options={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'photo', label: 'Photo or file' }]} />
        {way === 'draw' && (
          <div>
            <canvas ref={canvas} aria-label="Draw your signature here" className="h-44 w-full touch-none rounded-2xl border border-line bg-white" />
            <div className="mt-2 flex items-center justify-between text-sm text-muted">
              <span>Draw with your finger, a mouse or a pen. To use the keyboard, choose Type.</span>
              <Button onClick={clear} disabled={!drawn}>
                Clear
              </Button>
            </div>
          </div>
        )}
        {way === 'type' && (
          <div>
            <label htmlFor="sign-name" className="text-sm font-semibold">
              Your name
            </label>
            <input id="sign-name" data-autofocus value={name} onInput={(e) => setName(e.currentTarget.value)} autoComplete="name" className="mt-1.5 h-12 w-full rounded-2xl border border-line bg-paper px-4 text-base outline-none focus:border-ink" />
            <p aria-hidden="true" className="mt-3 min-h-16 rounded-2xl bg-white px-4 text-5xl leading-[4rem] text-[#0d1a40]" style={{ fontFamily: '"Cornerfold Signature", cursive, sans-serif' }}>
              {name}
            </p>
          </div>
        )}
        {way === 'photo' && (
          <div>
            <label className="block text-sm font-semibold">
              A photo of your signature on paper, or a signature file you saved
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
            {photo && <img alt="Your signature, with the paper removed" className="mt-3 max-h-32 rounded-2xl border border-line bg-[repeating-conic-gradient(#eee_0_25%,#fff_0_50%)] bg-[length:16px_16px] p-2" src={photoUrl} />}
            <p className="mt-2 text-sm text-muted">The paper is made see-through, so only the ink goes on the page. The photo itself isn’t kept.</p>
          </div>
        )}
        {problem && (
          <p role="alert" className="text-sm font-medium">
            {problem}
          </p>
        )}
        {way !== 'photo' && (
          <div className="rounded-2xl border border-line p-3.5 text-sm">
            <Button className="border border-line" disabled={!ready} onClick={() => make((img) => download(img.bytes, SIGNATURE_FILE, 'image/png'))}>
              <ArrowDownToLine />
              Save as a file
            </Button>
            <p className="mt-2 text-muted">To use it again another day, save it to your own folder and add it under Photo or file next time. Anyone with the file could use your signature, so keep it somewhere private.</p>
          </div>
        )}
        <p className="text-xs text-muted">{SIGNATURE_NOTE}</p>
      </div>
    </Sheet>
  )
}
