// Scan with camera: point it at a page, and it finds the paper, takes the picture when you hold still, and goes on to the
// next one. The pages are pulled flat and whitened, can be put right afterwards, and join the document like any others.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { openCamera, problemOf, CameraError, type Camera, type CameraProblem } from '../../lib/camera'
import type { Corners } from '../../lib/flattenPhoto'
import { loadChoice } from '../../lib/ocrLanguages'
import { languagesIn, readText } from '../../lib/readText'
import { ImageTooLargeError } from '../../lib/imageLimits'
import type { Look, ScanLook, ScanPaper } from '../../lib/scanPage'
import { addScans, cardSheet, frameOf, scanName, startScan, type MadeShot, type Scan } from '../../lib/scanRun'
import { TWIN, alike, steadyHand, type Aim } from '../../lib/scanSteady'
import { newId, useStore } from '../../lib/store'
import { Segmented } from '../controls'
import { Camera as CameraIcon, CameraSwitch, Check, ChevronLeft, ChevronRight, Images, Lamp, LoaderCircle, Plus, RotateCw, Trash2, X } from '../icons'
import { Button, IconButton, useDialog } from '../ui'
import { CornerEditor, START } from './CornerEditor'

/** What is being scanned. An open book gives two pages each time. */
type Mode = 'page' | 'book' | 'card'
type Kind = 'page' | 'card'
type Ink = 'lighter' | 'normal' | 'darker'
interface Taken {
  photo: Blob
  corners: Corners | null
  guessed?: boolean
}
interface Shot {
  id: string
  kind: Kind
  photo: Blob
  /** Where the sheet is, or null to keep the whole picture. */
  corners: Corners | null
  /** The corners are a guess, for the person to check. */
  guessed?: boolean
  turns: number
  /** Its own look, where it differs from the other pages'. */
  look?: ScanLook
  ink?: Ink
  /** Goes up when the picture is taken again. */
  take: number
  made?: MadeShot & { url: string; key: string }
  problem?: string
}
type View = { at: 'camera' } | { at: 'pages' } | { at: 'page'; id: string; corners?: { url: string; now: Corners } }

/** How often the video is looked at while aiming. Each look waits for the last, so a slow phone just looks less often. */
const LOOK_EVERY_MS = 110
/**
 * How long an open camera may show nothing before it is opened afresh, and how often that is tried. Some iPhones now and
 * then open the camera and send no picture, above all in an app on the home screen.
 */
const SILENT_MS = 5000
const SILENT_TRIES = 2
/** How long it may look for paper before saying that the button works without it. */
const LOST_MS = 6000
/** Fewer dots an inch than this, and small print is hard to read. */
const LOW_DPI = 150

const PROBLEMS: Record<CameraProblem, string> = {
  denied: 'Your browser isn’t allowed to use the camera here. You can allow it in the browser’s settings for this site, then try again.',
  none: 'No camera was found on this device.',
  busy: 'The camera is being used by another app. Close that one, then try again.',
  silent: 'The camera opened, but no picture is coming from it. Try again, or use photos instead.',
  unsupported: 'This browser can’t show the camera here.',
}
const INK: Record<Ink, number> = { lighter: -1, normal: 0, darker: 1 }
const INKS: { value: Ink; label: string }[] = [{ value: 'lighter', label: 'Lighter' }, { value: 'normal', label: 'Normal' }, { value: 'darker', label: 'Darker' }]
const LOOKS: { value: ScanLook; label: string }[] = [{ value: 'colour', label: 'Colour' }, { value: 'grey', label: 'Grey' }, { value: 'mono', label: 'Black and white' }, { value: 'photo', label: 'Photo' }]
const PAPERS: { value: Exclude<ScanPaper, 'card'>; label: string }[] = [{ value: 'auto', label: 'Automatic' }, { value: 'a4', label: 'A4' }, { value: 'a5', label: 'A5' }, { value: 'letter', label: 'Letter' }, { value: 'legal', label: 'Legal' }]
const SAY: Record<Mode, Record<Aim, string>> = {
  page: { looking: 'Point the camera at a page', closer: 'Come a little closer', moving: 'Hold still', holding: 'Hold still', shoot: 'Hold still', taken: 'Got it. Bring in the next page', same: 'You have this page. Press the button to take it again' },
  book: { looking: 'Point the camera at both open pages', closer: 'Come a little closer', moving: 'Hold still', holding: 'Hold still', shoot: 'Hold still', taken: 'Got both. Turn the page', same: 'You have these pages. Press the button to take them again' },
  card: { looking: 'Point the camera at the card', closer: 'Come a little closer', moving: 'Hold still', holding: 'Hold still', shoot: 'Hold still', taken: 'Got it. Now the other side', same: 'You have this side. Now turn the card over' },
}
const dpiOf = (m: MadeShot) => Math.round(m.height / (m.points[1] / 72))
const pagesWord = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`

/**
 * The phone's own Back (a button on Android, a swipe on iPhone) goes one step back inside the scanner, rather than leaving
 * the site with the scans in it. While the scanner is open the browser's history has one extra entry, for Back to use up.
 */
function useBackStep(step: () => void) {
  const latest = useRef(step)
  latest.current = step
  useEffect(() => {
    const path = location.pathname
    let open = true
    let held = false
    const hold = () => {
      history.pushState({ scanning: true }, '')
      held = true
    }
    hold()
    const onPop = () => {
      held = false
      latest.current()
      setTimeout(() => open && hold())
    }
    window.addEventListener('popstate', onPop)
    return () => {
      open = false
      window.removeEventListener('popstate', onPop)
      // Once pages have been added the address has moved on (routes.ts), and there is nothing to take back.
      if (held && location.pathname === path) history.back()
    }
  }, [])
}

export default function ScanCamera() {
  const close = useStore((s) => s.closeTool)
  const [view, setView] = useState<View>({ at: 'camera' })
  const [mode, setMode] = useState<Mode>('page')
  /** The page being taken again, if one is. */
  const [again, setAgain] = useState<string | null>(null)
  const [shots, setShots] = useState<Shot[]>([])
  const [look, setLook] = useState<ScanLook>('colour')
  const [ink, setInk] = useState<Ink>('normal')
  const [name, setName] = useState(() => scanName())
  const [searchable, setSearchable] = useState(false)
  const [which, setWhich] = useState<string | undefined>()
  const [cameras, setCameras] = useState<{ ids: string[]; at: number }>({ ids: [], at: 0 })
  const [zoom, setZoom] = useState(1)
  const [spot, setSpot] = useState<[number, number] | null>(null)
  const [paper, setPaper] = useState<Exclude<ScanPaper, 'card'>>('auto')
  const [problem, setProblem] = useState<CameraProblem | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [hidden, setHidden] = useState(document.hidden)
  const [camera, setCamera] = useState<Camera | null>(null)
  const [size, setSize] = useState<[number, number] | null>(null)
  const [outline, setOutline] = useState<Corners | null>(null)
  const [aim, setAim] = useState<{ aim: Aim; progress: number }>({ aim: 'looking', progress: 0 })
  const [lost, setLost] = useState(false)
  const [auto, setAuto] = useState(true)
  const [light, setLight] = useState(false)
  const [taking, setTaking] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const root = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const phone = useRef<HTMLInputElement>(null)
  const session = useRef<Scan | null>(null)
  const hand = useRef(steadyHand())
  const seen = useRef<Look>({ corners: null, guess: null, print: null, halves: null })
  const busy = useRef(false)
  const silent = useRef(0)
  /** What the loop below needs to know, without starting it afresh each time one of them changes. */
  const redo = shots.find((s) => s.id === again)
  const kind: Mode = redo ? redo.kind : mode
  const now = useRef({ auto, kind, shots, camera, again })
  now.current = { auto, kind, shots, camera, again: redo ? again : null }
  const scan = () => (session.current ??= startScan())

  useEffect(() => {
    const onHide = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      session.current?.end()
      for (const s of now.current.shots) if (s.made) URL.revokeObjectURL(s.made.url)
    }
  }, [])

  // The camera is on only while the scanner is open and the tab can be seen.
  useEffect(() => {
    if (hidden) return
    let wanted = true
    let mine: Camera | null = null
    setProblem(null)
    openCamera(() => {
      setProblem('busy')
      setCamera(null)
    }, which).then(
      (c) => {
        if (!wanted) return c.stop()
        mine = c
        setCamera(c)
        setZoom(1)
        void c.others().then((o) => wanted && setCameras(o))
        const v = video.current!
        v.srcObject = c.stream
        void v.play().catch(() => {}) // it also has autoplay; whichever comes first
      },
      (e) => {
        if (!wanted) return
        setWhich(undefined) // the one chosen may be gone
        setProblem(e instanceof CameraError ? e.problem : problemOf(e))
      },
    )
    return () => {
      wanted = false
      mine?.stop()
      setCamera(null)
      setLight(false)
      setOutline(null)
      if (video.current) video.current.srcObject = null
    }
  }, [attempt, hidden, which])

  // While pages are being looked over nothing is taken from the camera, though it stays ready to go on.
  const aiming = view.at === 'camera' && !!camera && !leaving
  useEffect(() => {
    camera?.stream.getVideoTracks().forEach((t) => (t.enabled = view.at === 'camera'))
  }, [camera, view.at])

  // Another app, or the phone's own camera screen, may have taken the camera. Coming back to this one asks for it again.
  useEffect(() => {
    if (view.at === 'camera' && problem === 'busy' && shots.length) setAttempt((n) => n + 1)
  }, [view.at])

  // What went wrong is said on the screen it went wrong on; over the camera it gives the line back to the aiming words.
  useEffect(() => {
    if (view.at === 'camera') setNotice(null)
    else setAgain(null) // going to look over the pages instead of taking one again
  }, [view.at])
  useEffect(() => {
    if (!notice || view.at !== 'camera') return
    const t = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(t)
  }, [notice, view.at])

  useEffect(() => {
    if (!aiming) return
    void video.current?.play().catch(() => {}) // a phone may have paused it meanwhile
    let wanted = true
    let timer: ReturnType<typeof setTimeout>
    let lastPicture = performance.now()
    const step = async () => {
      const v = video.current
      if (v && v.readyState >= 2 && v.videoWidth) (lastPicture = performance.now()), (silent.current = 0)
      else if (performance.now() - lastPicture > SILENT_MS) {
        if (silent.current++ < SILENT_TRIES) return setAttempt((n) => n + 1)
        silent.current = 0
        now.current.camera?.stop()
        setProblem('silent')
        return setCamera(null)
      }
      if (v && v.readyState >= 2 && v.videoWidth && !busy.current) {
        const s = await scan().look(v, now.current.kind === 'book').catch(() => null)
        if (!wanted) return
        if (s && !busy.current) {
          seen.current = s
          setOutline(s.corners)
          const r = hand.current.see({ ...s, at: performance.now() })
          setAim((a) => (a.aim === r.aim && a.progress === r.progress ? a : r))
          if (r.aim === 'shoot' && now.current.auto) await shoot()
        }
      }
      if (wanted) timer = setTimeout(() => void step(), LOOK_EVERY_MS)
    }
    void step()
    return () => {
      wanted = false
      clearTimeout(timer)
    }
  }, [aiming])

  /** Takes a picture of what the camera sees now. */
  const shoot = async () => {
    const [v, c] = [video.current, now.current.camera]
    if (busy.current || !v?.videoWidth || !c) return
    busy.current = true
    setTaking(true)
    const live = seen.current
    try {
      // The video's frame first: it is this very moment, held still. Then a full-size picture, where the browser has one.
      const frame = await frameOf(v)
      navigator.vibrate?.(25)
      const still = await c.still(Math.max(v.videoWidth, v.videoHeight))
      const book = now.current.kind === 'book'
      const larger = still && (await scan().find(still, book).catch(() => null))
      const useStill = !!larger && (!!larger.corners || !live.corners)
      const found = useStill ? larger : await scan().find(frame, book)
      const corners = found.corners ?? (useStill ? null : live.corners)
      const halves = found.halves ?? (useStill ? null : live.halves)
      const photo = useStill ? still : frame
      hand.current.took(live.corners, live.print)
      setAim({ aim: 'taken', progress: 1 })
      add(halves ? halves.map((c) => ({ photo, corners: c })) : [{ photo, corners: corners ?? found.guess, guessed: !corners && !!found.guess }])
    } catch (e) {
      setNotice(`Couldn’t take that picture: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      busy.current = false
      setTaking(false)
    }
  }

  const add = (taken: Taken[]) => {
    setNotice(null)
    const id = now.current.again
    if (id) {
      change(id, { ...taken[0], guessed: !!taken[0].guessed, turns: 0, take: now.current.shots.find((s) => s.id === id)!.take + 1 })
      setAgain(null)
      setView({ at: 'page', id })
      return
    }
    const k: Kind = now.current.kind === 'card' ? 'card' : 'page'
    const next = [...now.current.shots, ...taken.map((t): Shot => ({ id: newId(), kind: k, turns: 0, take: 0, ...t }))]
    now.current.shots = next
    setShots(next)
    // Both sides of a card are all there is to scan.
    if (k === 'card' && next.filter((s) => s.kind === 'card').length % 2 === 0) setView({ at: 'pages' })
  }

  const fromFiles = async (list: FileList | null) => {
    const taken: Taken[] = []
    const failed: string[] = []
    setTaking(true)
    for (const f of [...(list ?? [])]) {
      try {
        const r = await scan().find(f, now.current.kind === 'book')
        if (r.halves) taken.push(...r.halves.map((corners) => ({ photo: f, corners })))
        else taken.push({ photo: f, corners: r.corners ?? r.guess, guessed: !r.corners && !!r.guess })
      } catch (e) {
        failed.push(e instanceof ImageTooLargeError ? `${f.name} is too large to open safely here.` : `${f.name} couldn’t be opened as a photo.`)
      }
    }
    setTaking(false)
    if (taken.length) {
      if (!now.current.again) setView({ at: 'pages' })
      add(taken)
    }
    if (failed.length) setNotice(failed.length === 1 ? failed[0] : `${failed[0]} ${failed.length - 1} more couldn’t be opened either.`)
  }

  // Each photo is made into a page, and made again when its corners, its turn or the look of the pages change.
  const lookOf = (s: Shot) => s.look ?? look
  const inkOf = (s: Shot) => s.ink ?? ink
  const wantedKey = (s: Shot) => JSON.stringify([s.corners, s.turns, lookOf(s), inkOf(s), s.take, s.kind === 'card' ? 'card' : paper])
  const making = useRef(new Map<string, string>())
  useEffect(() => {
    for (const s of shots) {
      const key = wantedKey(s)
      if (s.made?.key === key || making.current.get(s.id) === key) continue
      making.current.set(s.id, key)
      const still = () => making.current.get(s.id) === key && now.current.shots.some((x) => x.id === s.id)
      const put = (change: Partial<Shot>) => setShots((all) => all.map((x) => (x.id === s.id ? { ...x, ...change } : x)))
      // Whitening is for paper: on a card it would bleach the photo and the colours, so those are kept unless grey is asked for.
      const job = { corners: s.corners, turns: s.turns, paper: s.kind === 'card' ? ('card' as const) : paper, look: s.kind === 'card' && lookOf(s) === 'colour' ? ('photo' as const) : lookOf(s), ink: INK[inkOf(s)] }
      scan()
        .make(s.photo, job)
        .then(
          (m) => {
            if (!still()) return
            const old = now.current.shots.find((x) => x.id === s.id)?.made?.url
            put({ made: { ...m, url: URL.createObjectURL(m.picture), key }, problem: undefined })
            if (old) setTimeout(() => URL.revokeObjectURL(old), 1000)
          },
          (e) => still() && put({ problem: e instanceof Error ? e.message : String(e) }),
        )
        .finally(() => making.current.get(s.id) === key && making.current.delete(s.id))
    }
  }, [shots, look, ink, paper])

  const change = (id: string, to: Partial<Shot>) => setShots((all) => all.map((s) => (s.id === id ? { ...s, ...to } : s)))
  const remove = (id: string) => {
    const s = shots.find((x) => x.id === id)
    if (s?.made) URL.revokeObjectURL(s.made.url)
    const left = shots.filter((x) => x.id !== id)
    now.current.shots = left
    setShots(left)
    setView(left.length ? { at: 'pages' } : { at: 'camera' })
    hand.current.again()
  }
  const move = (id: string, by: number) =>
    setShots((all) => {
      const at = all.findIndex((s) => s.id === id)
      const to = at + by
      if (to < 0 || to >= all.length) return all
      const next = [...all]
      ;[next[at], next[to]] = [next[to], next[at]]
      return next
    })

  const ready = shots.filter((s) => s.made && s.made.key === wantedKey(s))
  /** The earlier page this one looks just like, if any: it may have been scanned twice. */
  const twinOf = (s: Shot) => {
    const at = shots.indexOf(s)
    const mine = s.made?.print
    return mine ? shots.findIndex((o, i) => i < at && o.kind === s.kind && !!o.made?.print && alike(o.made.print, mine) > TWIN) + 1 : 0
  }
  /** What to look at again on a page, in a word or two. */
  const doubt = (s: Shot) => (!s.corners || s.guessed ? 'Check the corners' : twinOf(s) ? `Same as ${twinOf(s)}?` : s.made && dpiOf(s.made) < LOW_DPI ? 'Low detail' : '')
  const allReady = shots.length > 0 && ready.length === shots.length
  /** How many pages the scans will make: two sides of a card share one. */
  const cards = shots.filter((s) => s.kind === 'card').length
  const count = shots.length - cards + Math.ceil(cards / 2)

  const finish = async () => {
    setAdding(true)
    setNotice(null)
    try {
      const made: MadeShot[] = []
      let sides: MadeShot[] = []
      const together = async () => {
        if (sides.length) made.push(await cardSheet(sides))
        sides = []
      }
      for (const s of shots) {
        if (s.kind === 'page') {
          await together()
          made.push(s.made!)
        } else if (sides.push(s.made!) === 2) await together()
      }
      await together()
      const added = await addScans(made, name)
      const st = useStore.getState()
      close()
      if (searchable) return void readText(loadChoice(), added)
      st.notify(`Added ${pagesWord(made.length)}. They’re only in this tab until you save them.`, { action: { label: 'Make them searchable', run: () => useStore.getState().openTool('ocr') } })
    } catch (e) {
      setAdding(false)
      setNotice(`Couldn’t add the pages: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const back = () => {
    if (adding) return
    if (leaving) return setLeaving(false)
    if (view.at === 'camera' && again) {
      setAgain(null)
      return setView(redo ? { at: 'page', id: redo.id } : { at: 'pages' })
    }
    if (view.at === 'page') return setView(view.corners ? { at: 'page', id: view.id } : { at: 'pages' })
    if (shots.length) return setLeaving(true)
    close()
  }
  useDialog(root, back)
  useBackStep(back)

  // Each screen takes the focus from the one before it, whose buttons are gone.
  const shown = leaving ? 'leaving' : view.at
  const first = useRef(true)
  useEffect(() => {
    if (first.current) return void (first.current = false)
    const box = root.current!
    ;(box.querySelector<HTMLElement>(`[data-focus="${shown}"]`) ?? box).focus()
  }, [shown])

  // Photos can be dropped on the scanner, or pasted into it.
  const take = useRef(fromFiles)
  take.current = fromFiles
  useEffect(() => {
    const onDrop = (e: DragEvent) => void (e.dataTransfer?.files.length && take.current(e.dataTransfer.files))
    const onPaste = (e: ClipboardEvent) => void (e.clipboardData?.files.length && take.current(e.clipboardData.files))
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  const toggleLight = async () => {
    try {
      await camera!.setLight(!light)
      setLight(!light)
    } catch {
      setNotice('The light couldn’t be switched on.')
    }
  }
  // White paper on a white table may never be found, so after a while it says what to do instead.
  const looking = aiming && aim.aim === 'looking'
  useEffect(() => {
    setLost(false)
    if (!looking) return
    const t = setTimeout(() => setLost(true), LOST_MS)
    return () => clearTimeout(t)
  }, [looking])

  const zoomTo = async (times: number) => {
    try {
      await camera!.setZoom(times)
      setZoom(times)
    } catch {
      setNotice('The camera couldn’t come closer.')
    }
  }
  /** Pressing on the picture makes the camera look sharply there, on phones that can. */
  const focusAt = (e: MouseEvent) => {
    if (!camera?.focusAt || !size) return
    const b = video.current!.getBoundingClientRect()
    const k = Math.min(b.width / size[0], b.height / size[1])
    const [x, y] = [(e.clientX - b.left - (b.width - size[0] * k) / 2) / (size[0] * k), (e.clientY - b.top - (b.height - size[1] * k) / 2) / (size[1] * k)]
    if (x < 0 || y < 0 || x > 1 || y > 1) return
    setSpot([x, y])
    void camera.focusAt(x, y).catch(() => {})
  }
  useEffect(() => {
    if (!spot) return
    const t = setTimeout(() => setSpot(null), 900)
    return () => clearTimeout(t)
  }, [spot])

  // Nothing scanned is saved, so closing the tab asks first.
  const any = shots.length > 0
  useEffect(() => {
    if (!any) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [any])

  const chooseMode = (k: Mode) => {
    setMode(k)
    hand.current.again()
    setAim({ aim: 'looking', progress: 0 })
  }
  const pickers = (
    <>
      <input ref={phone} type="file" accept="image/*" capture="environment" className="hidden" aria-hidden="true" tabIndex={-1} onChange={(e) => (void fromFiles(e.currentTarget.files), (e.currentTarget.value = ''))} />
      <input ref={files} type="file" accept="image/*" multiple className="hidden" aria-hidden="true" tabIndex={-1} onChange={(e) => (void fromFiles(e.currentTarget.files), (e.currentTarget.value = ''))} />
    </>
  )
  const current = view.at === 'page' ? shots.find((s) => s.id === view.id) : undefined
  const lastMade = [...shots].reverse().find((s) => s.made)

  return (
    <div ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Scan with camera" className="fixed inset-0 z-50 flex flex-col bg-black text-white outline-none">
      {pickers}
      {/* The camera's screen stays in place under the others, so that going back to it is instant. On a phone held sideways
          the buttons go beside the picture, not under it. */}
      <div className={`flex min-h-0 flex-1 flex-col [@media(max-height:500px)]:flex-row ${view.at === 'camera' ? '' : 'invisible absolute inset-0'}`}>
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] [@media(max-height:500px)]:flex-col [@media(max-height:500px)]:pl-[max(0.75rem,env(safe-area-inset-left))]">
          <DarkButton label="Close" onClick={back}>
            <X />
          </DarkButton>
          <span className="ml-auto [@media(max-height:500px)]:mt-auto" />
          {cameras.ids.length > 1 && !problem && (
            <DarkButton label="Switch camera" onClick={() => setWhich(cameras.ids[(cameras.at + 1) % cameras.ids.length])}>
              <CameraSwitch />
            </DarkButton>
          )}
          {camera?.hasLight && (
            <DarkButton label="Light" pressed={light} onClick={() => void toggleLight()}>
              <Lamp />
            </DarkButton>
          )}
          <button type="button" aria-pressed={auto} onClick={() => setAuto(!auto)} className={`h-10 rounded-full border px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d] ${auto ? 'border-[#ffc83d] bg-[#ffc83d] text-black' : 'border-white/40'}`}>
            Auto {auto ? 'on' : 'off'}
          </button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden" onClick={focusAt}>
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            aria-label="What the camera sees"
            className={`absolute inset-0 h-full w-full object-contain ${problem ? 'hidden' : ''}`}
            onLoadedMetadata={(e) => setSize([e.currentTarget.videoWidth, e.currentTarget.videoHeight])}
            onResize={(e) => setSize([e.currentTarget.videoWidth, e.currentTarget.videoHeight])}
          />
          {size && outline && !problem && (
            <svg viewBox={`0 0 ${size[0]} ${size[1]}`} aria-hidden="true" data-outline="" className="pointer-events-none absolute inset-0 h-full w-full">
              <path
                d={`M${outline.map(([x, y]) => `${x * size[0]} ${y * size[1]}`).join('L')}Z`}
                fill={aim.aim === 'holding' || aim.aim === 'taken' ? 'rgb(255 200 61 / .22)' : 'none'}
                stroke="#ffc83d"
                strokeWidth="3"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {size && spot && (
            <svg viewBox={`0 0 ${size[0]} ${size[1]}`} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
              <circle cx={spot[0] * size[0]} cy={spot[1] * size[1]} r={Math.min(...size) * 0.07} fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          {camera && !problem && camera.mostZoom >= 2 && (
            <div role="group" aria-label="Zoom" className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              {[1, 2, 3].filter((t) => t <= camera.mostZoom).map((t) => (
                <button key={t} type="button" aria-pressed={zoom === t} aria-label={`${t} times`} onClick={() => void zoomTo(t)} className={`size-11 rounded-full text-sm font-bold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d] ${zoom === t ? 'bg-[#ffc83d] text-black' : 'bg-black/55'}`}>
                  {t}×
                </button>
              ))}
            </div>
          )}
          {taking && <div aria-hidden="true" className="scan-flash pointer-events-none absolute inset-0 bg-white" />}
          {problem ? (
            <div className="absolute inset-0 grid place-content-center justify-items-center gap-4 p-6 text-center">
              <CameraIcon className="size-9 text-white/60" />
              <p role="alert" className="max-w-[38ch]">
                {PROBLEMS[problem]}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {problem !== 'unsupported' && <LightButton onClick={() => setAttempt(attempt + 1)}>Try again</LightButton>}
                <LightButton onClick={() => phone.current!.click()} className="[@media(pointer:fine)]:hidden">
                  Use the phone’s camera app
                </LightButton>
                <LightButton onClick={() => files.current!.click()}>Choose photos</LightButton>
              </div>
            </div>
          ) : !camera ? (
            <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 p-6 text-center text-white/80">
              <LoaderCircle className="spin size-6" aria-hidden="true" />
              <p className="max-w-[34ch]">Your browser may ask to use the camera. What it sees stays on this device.</p>
            </div>
          ) : null}
        </div>
        <div className="shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 [@media(max-height:500px)]:flex [@media(max-height:500px)]:w-64 [@media(max-height:500px)]:flex-col [@media(max-height:500px)]:justify-center [@media(max-height:500px)]:pr-[max(1rem,env(safe-area-inset-right))]">
          <p role="status" aria-live="polite" className="mb-3 min-h-6 text-center font-semibold">
            {notice ?? (!camera || problem ? '' : taking ? 'Taking it' : !auto && (aim.aim === 'holding' || aim.aim === 'shoot') ? 'Ready. Press the button' : lost ? 'Can’t find the edges? Press the button anyway' : redo && aim.aim === 'looking' ? 'Bring that page back into view' : kind === 'card' && cards % 2 === 1 && aim.aim === 'looking' ? 'Now the other side of the card' : SAY[kind][aim.aim])}
          </p>
          <div className="mb-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            <div className="scan-seg">
              {redo ? <p className="grid h-10 place-items-center text-sm font-semibold text-[#ffc83d]">Taking {redo.kind === 'card' ? 'side' : 'page'} {shots.indexOf(redo) + 1} again</p> : <Segmented<Mode> label="What to scan" value={mode} onChange={chooseMode} options={[{ value: 'page', label: 'Pages' }, { value: 'book', label: 'Open book' }, { value: 'card', label: 'ID card' }]} />}
            </div>
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 [@media(max-height:500px)]:gap-2">
            <div className="justify-self-start">
              {shots.length > 0 ? (
                <button type="button" onClick={() => setView({ at: 'pages' })} aria-label={`Look over ${pagesWord(shots.length)}`} className="relative grid h-16 w-12 place-items-center rounded-md border-2 border-white/80 bg-white/10 outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d]">
                  {lastMade ? <img src={lastMade.made!.url} alt="" className="h-full w-full rounded-[3px] bg-white object-cover" /> : <LoaderCircle className="spin size-4" aria-hidden="true" />}
                  <span className="absolute -right-2.5 -top-2.5 grid h-6 min-w-6 place-items-center rounded-full bg-[#ffc83d] px-1.5 text-xs font-bold tabular-nums text-black">{shots.length}</span>
                </button>
              ) : (
                <DarkButton label="Choose photos" onClick={() => files.current!.click()}>
                  <Images />
                </DarkButton>
              )}
            </div>
            <button
              type="button"
              data-autofocus
              data-focus="camera"
              aria-label="Take the picture"
              disabled={!camera || taking}
              onClick={() => void shoot()}
              className="relative grid size-[4.75rem] place-items-center rounded-full outline-none transition-transform duration-100 focus-visible:ring-4 focus-visible:ring-[#ffc83d] active:scale-95 disabled:opacity-40"
            >
              <svg viewBox="0 0 76 76" aria-hidden="true" className="absolute inset-0 -rotate-90">
                <circle cx="38" cy="38" r="35" fill="none" stroke="rgb(255 255 255 / .45)" strokeWidth="4" />
                {auto && aim.aim === 'holding' && <circle cx="38" cy="38" r="35" fill="none" stroke="#ffc83d" strokeWidth="4" pathLength={1} strokeDasharray={`${aim.progress} 1`} />}
              </svg>
              <span className="size-[3.6rem] rounded-full bg-white" />
            </button>
            <div className="justify-self-end">
              {shots.length > 0 ? (
                <button type="button" onClick={() => setView({ at: 'pages' })} className="h-11 rounded-full bg-[#ffc83d] px-5 font-semibold text-black [@media(max-height:500px)]:px-3.5 outline-none focus-visible:ring-2 focus-visible:ring-white">
                  Done
                </button>
              ) : problem ? null : (
                <button type="button" onClick={() => phone.current!.click()} className="max-w-28 text-right text-sm font-semibold underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d] [@media(pointer:fine)]:hidden">
                  Use the phone’s camera app
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {view.at === 'pages' && (
        <Review title={shots.length ? `${pagesWord(count)} scanned` : 'Nothing scanned yet'} onBack={() => setView({ at: 'camera' })} backLabel="Scan more">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
            <div className="mx-auto max-w-4xl space-y-5">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <Segmented<ScanLook> label="Look" value={look} onChange={(v) => (setLook(v), setShots((all) => all.map((s) => ({ ...s, look: undefined }))))} options={LOOKS} />
                <Segmented<Ink> label="Writing" value={ink} onChange={(v) => (setInk(v), setShots((all) => all.map((s) => ({ ...s, ink: undefined }))))} options={INKS} />
                {shots.length > cards && (
                  <label className="flex items-center gap-2 text-sm font-semibold">
                    Page size
                    <select value={paper} onChange={(e) => setPaper(e.currentTarget.value as typeof paper)} className="h-10 rounded-lg border border-line bg-desk px-2.5 text-base font-medium">
                      {PAPERS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <ol className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {shots.map((s, i) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => setView({ at: 'page', id: s.id })} aria-label={`${s.kind === 'card' ? 'Card side' : 'Page'} ${i + 1}: put it right`} className="group block w-full rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ink">
                      <Picture shot={s} fresh={s.made?.key === wantedKey(s)} />
                      <span className="mt-1.5 flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-semibold tabular-nums">{s.kind === 'card' ? `Side ${i + 1}` : i + 1}</span>
                        <span className="text-muted">{doubt(s)}</span>
                      </span>
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" onClick={() => files.current!.click()} className="grid aspect-[1/1.414] w-full place-content-center justify-items-center gap-2 rounded-lg border-2 border-dashed border-line text-sm font-semibold text-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-ink">
                    <Plus className="size-6" />
                    Add photos
                  </button>
                </li>
              </ol>
              <div className="grid gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm font-semibold">
                  Name
                  <input value={name} maxLength={100} onChange={(e) => setName(e.currentTarget.value)} onFocus={(e) => e.currentTarget.select()} enterKeyHint="done" autoComplete="off" className="h-11 rounded-lg border border-line bg-desk px-3 text-base font-medium" />
                </label>
                <label className="flex min-h-11 items-start gap-2.5 text-sm sm:pt-7">
                  <input type="checkbox" checked={searchable} onChange={(e) => setSearchable(e.currentTarget.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]" />
                  <span>
                    <span className="font-semibold">Read the words, so they can be searched and copied</span>
                    <span className="block text-muted">In {languagesIn(loadChoice())}, on this device. Read text in scans has other languages.</span>
                  </span>
                </label>
              </div>
              {cards > 0 && <p className="text-sm text-muted">The two sides of a card go on one A4 page, at their real size. To cover its numbers, use Hide personal numbers once it’s added.</p>}
            </div>
          </div>
          <Foot notice={notice}>
            <Button onClick={() => setLeaving(true)} disabled={adding}>
              Throw away
            </Button>
            <Button variant="primary" disabled={!allReady || adding} onClick={() => void finish()}>
              {adding || !allReady ? <LoaderCircle className="spin" aria-hidden="true" /> : <Check />}
              {allReady ? `Add ${pagesWord(count)}` : 'Getting them ready'}
            </Button>
          </Foot>
        </Review>
      )}

      {view.at === 'page' && current && (
        <Review title={current.kind === 'card' ? 'Card' : `Page ${shots.indexOf(current) + 1} of ${shots.length}`} onBack={() => setView({ at: 'pages' })} backLabel="All pages">
          <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto overscroll-contain p-4 text-sm">
            {view.corners ? (
              <div className="grid justify-items-center gap-3">
                <CornerEditor url={view.corners.url} alt="The photo as taken" corners={view.corners.now} onChange={(c) => setView({ ...view, corners: { ...view.corners!, now: c } })} />
                <p className="text-muted">Drag the four corners onto the corners of the paper.</p>
              </div>
            ) : (
              <div className="grid justify-items-center gap-3">
                <Picture shot={current} fresh={current.made?.key === wantedKey(current)} large />
                <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2.5">
                  <Segmented<ScanLook> label="Look of this page" value={lookOf(current)} onChange={(v) => change(current.id, { look: v })} options={LOOKS} />
                  <Segmented<Ink> label="Writing on this page" value={inkOf(current)} onChange={(v) => change(current.id, { ink: v })} options={INKS} />
                </div>
                {(!current.corners || current.guessed) && <p className="max-w-[52ch] text-center text-muted">The edges of the paper are hard to make out here. Look at them with Corners.</p>}
                {twinOf(current) > 0 && <p className="max-w-[52ch] text-center text-muted">This looks the same as {twinOf(current)}. If it was scanned twice, delete one.</p>}
                {current.made && dpiOf(current.made) < LOW_DPI && (
                  <p className="max-w-[52ch] text-center text-muted">
                    About {dpiOf(current.made)} dots an inch, so small print may be hard to read. Come closer, or take it with the phone’s own camera app and add the photo.
                  </p>
                )}
              </div>
            )}
          </div>
          <Foot notice={current.problem ? `This page couldn’t be made: ${current.problem}` : notice}>
            {view.corners ? (
              <>
                <Button onClick={() => setView({ at: 'page', id: current.id })}>Cancel</Button>
                <Button
                  onClick={() => {
                    change(current.id, { corners: null, guessed: false })
                    setView({ at: 'page', id: current.id })
                  }}
                >
                  Whole photo
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    change(current.id, { corners: view.corners!.now, guessed: false })
                    setView({ at: 'page', id: current.id })
                  }}
                >
                  <Check />
                  Use these corners
                </Button>
              </>
            ) : (
              <>
                <IconButton label="Move earlier" disabled={shots[0] === current} onClick={() => move(current.id, -1)}>
                  <ChevronLeft />
                </IconButton>
                <IconButton label="Move later" disabled={shots[shots.length - 1] === current} onClick={() => move(current.id, 1)}>
                  <ChevronRight />
                </IconButton>
                <IconButton label="Turn" onClick={() => change(current.id, { turns: (current.turns + 1) % 4 })}>
                  <RotateCw />
                </IconButton>
                <IconButton label="Delete this page" onClick={() => remove(current.id)}>
                  <Trash2 />
                </IconButton>
                <Button
                  className="border border-line"
                  onClick={() => {
                    hand.current.again()
                    setAim({ aim: 'looking', progress: 0 })
                    setAgain(current.id)
                    setView({ at: 'camera' })
                  }}
                >
                  Retake
                </Button>
                <Button className="border border-line" onClick={() => setView({ at: 'page', id: current.id, corners: { url: URL.createObjectURL(current.photo), now: current.corners ?? START } })}>
                  Corners
                </Button>
              </>
            )}
          </Foot>
        </Review>
      )}

      {leaving && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-black/60 p-5" onMouseDown={(e) => e.target === e.currentTarget && setLeaving(false)}>
          <div role="alertdialog" aria-labelledby="scan-leave" className="solid w-full max-w-sm rounded-[var(--r-panel)] p-5 text-fg">
            <h2 id="scan-leave" className="display text-xl">
              Throw away {pagesWord(shots.length)}?
            </h2>
            <p className="mt-1.5 text-sm text-muted">Nothing you’ve scanned is saved anywhere, so it can’t be brought back.</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button onClick={close}>Throw away</Button>
              <Button variant="primary" data-focus="leaving" onClick={() => setLeaving(false)}>
                Keep scanning
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const DarkButton = ({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={`grid size-11 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d] [&_svg]:size-5 ${pressed ? 'bg-[#ffc83d] text-black' : 'bg-white/15'}`}>
    {children}
  </button>
)
const LightButton = ({ onClick, className = '', children }: { onClick: () => void; className?: string; children: ReactNode }) => (
  <button type="button" onClick={onClick} className={`h-11 rounded-full bg-white px-5 font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-[#ffc83d] ${className}`}>
    {children}
  </button>
)

function Review({ title, onBack, backLabel, children }: { title: string; onBack: () => void; backLabel: string; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-desk-2 text-fg">
      <div className="flex shrink-0 items-center gap-3 border-b border-line bg-desk px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6">
        <Button onClick={onBack} className="!px-2.5">
          <ChevronLeft />
          {backLabel}
        </Button>
        <h2 className="ml-auto truncate font-semibold tabular-nums">{title}</h2>
      </div>
      {children}
    </div>
  )
}

const Foot = ({ notice, children }: { notice: string | null; children: ReactNode }) => (
  <div className="shrink-0 border-t border-line bg-desk px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-6">
    {notice && (
      <p role="alert" className="mb-2 text-sm font-medium">
        {notice}
      </p>
    )}
    <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
  </div>
)

function Picture({ shot, fresh, large }: { shot: Shot; fresh: boolean; large?: boolean }) {
  return (
    <span className={`relative grid place-items-center overflow-hidden rounded-lg border border-line bg-paper ${large ? 'min-h-40 min-w-40' : shot.kind === 'card' ? 'aspect-[1.586]' : 'aspect-[1/1.414]'}`}>
      {shot.made && <img src={shot.made.url} alt={large ? 'The page as it will be added' : ''} className={large ? 'block max-h-[62dvh] max-w-full [@media(max-height:500px)]:max-h-[50dvh]' : 'h-full w-full object-contain'} />}
      {!fresh && !shot.problem && (
        <span className="absolute inset-0 grid place-items-center bg-black/10">
          <LoaderCircle className="spin size-5 text-[var(--on-paper)]" aria-hidden="true" />
        </span>
      )}
    </span>
  )
}
