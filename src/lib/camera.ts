// The camera, for Scan with camera. It is asked for only when someone opens the scanner, never with the microphone, and
// it is off again as soon as the scanner closes or the tab is hidden. What it sees stays in this tab: frames are looked
// at to find the paper, and only the pictures that are taken are kept, until they are added or thrown away.

export type CameraProblem = 'denied' | 'none' | 'busy' | 'silent' | 'unsupported'
export class CameraError extends Error {
  constructor(readonly problem: CameraProblem) {
    super(`camera: ${problem}`)
  }
}

const PROBLEMS: Record<string, CameraProblem> = {
  NotAllowedError: 'denied',
  SecurityError: 'denied',
  NotFoundError: 'none',
  OverconstrainedError: 'none',
  NotReadableError: 'busy',
  AbortError: 'busy',
}
export const problemOf = (e: unknown): CameraProblem => PROBLEMS[(e as Error)?.name] ?? 'unsupported'

/** What Cornerfold uses of ImageCapture, which TypeScript doesn't describe and Safari and Firefox don't have. */
interface StillCamera {
  getPhotoCapabilities(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }>
  takePhoto(o?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>
}
interface Range {
  min: number
  max: number
}
type PhoneTrack = { getCapabilities?: () => { torch?: boolean; zoom?: Range; focusMode?: string[] }; getSettings?: () => { zoom?: number; deviceId?: string }; applyConstraints(c: object): Promise<void> }

export interface Camera {
  stream: MediaStream
  /** Whether it has a light that can be switched on, as most phones' back cameras do and laptops' don't. */
  hasLight: boolean
  setLight: (on: boolean) => Promise<void>
  /** How many times closer it can come than it starts out, or 1 where the browser can't. */
  mostZoom: number
  setZoom: (times: number) => Promise<void>
  /** Looks sharply at one spot (as fractions of the picture) and then goes on by itself; null where the browser can't. */
  focusAt: ((x: number, y: number) => Promise<void>) | null
  /** The cameras there are to choose from, and which this is. */
  others: () => Promise<{ ids: string[]; at: number }>
  /** A picture at the camera's full size, or null where the browser only gives what the video shows. */
  still: (videoLongest: number) => Promise<Blob | null>
  stop: () => void
}

/** How long a full-size picture may take before the video's own frame is used instead. */
const STILL_LIMIT_MS = 4000
/** How long it keeps to a spot that was pressed. */
const FOCUS_MS = 4000

/** Opens the back camera, at the largest size it offers. `onLost` is called if it is taken away (unplugged, or used by another app). */
export async function openCamera(onLost: () => void, which?: string, devices = navigator.mediaDevices as MediaDevices | undefined): Promise<Camera> {
  if (!devices?.getUserMedia) throw new CameraError('unsupported')
  const stream = await devices
    .getUserMedia({ audio: false, video: { ...(which ? { deviceId: { exact: which } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 3840 }, height: { ideal: 2160 } } })
    .catch((e: unknown) => {
      throw new CameraError(problemOf(e))
    })
  const [track] = stream.getVideoTracks()
  if (!track) throw new CameraError('none')
  let open = true
  track.addEventListener('ended', () => open && onLost())
  const phone = track as unknown as PhoneTrack
  const can = phone.getCapabilities?.() ?? {}
  const start = phone.getSettings?.().zoom || can.zoom?.min || 1
  let refocus: ReturnType<typeof setTimeout> | undefined
  const Still = (globalThis as { ImageCapture?: new (t: MediaStreamTrack) => StillCamera }).ImageCapture
  const camera = Still ? new Still(track) : null
  return {
    stream,
    hasLight: !!can.torch,
    setLight: (on) => phone.applyConstraints({ advanced: [{ torch: on }] }),
    mostZoom: can.zoom ? Math.max(1, can.zoom.max / start) : 1,
    setZoom: (times) => phone.applyConstraints({ advanced: [{ zoom: Math.min(can.zoom?.max ?? 1, start * times) }] }),
    focusAt: can.focusMode?.includes('single-shot')
      ? async (x, y) => {
          clearTimeout(refocus)
          await phone.applyConstraints({ advanced: [{ pointsOfInterest: [{ x, y }], focusMode: 'single-shot' }] })
          if (can.focusMode?.includes('continuous')) refocus = setTimeout(() => open && void phone.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}), FOCUS_MS)
        }
      : null,
    others: async () => {
      const ids = ((await devices.enumerateDevices?.().catch(() => [])) ?? []).filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId)
      return { ids, at: Math.max(0, ids.indexOf(phone.getSettings?.().deviceId ?? '')) }
    },
    still: async (videoLongest) => {
      if (!camera || !open) return null
      let late: ReturnType<typeof setTimeout> | undefined
      try {
        const take = async () => {
          const c = await camera.getPhotoCapabilities()
          const longest = Math.max(c.imageWidth?.max ?? 0, c.imageHeight?.max ?? 0)
          // Not worth the wait, or the moment's delay in which a hand can move, unless it is clearly larger.
          return longest > videoLongest * 1.25 ? await camera.takePhoto({ imageWidth: c.imageWidth?.max, imageHeight: c.imageHeight?.max }) : null
        }
        return await Promise.race([take(), new Promise<null>((r) => (late = setTimeout(() => r(null), STILL_LIMIT_MS)))])
      } catch {
        return null // the frame already in hand is used
      } finally {
        clearTimeout(late)
      }
    },
    stop: () => {
      open = false
      clearTimeout(refocus)
      for (const t of stream.getTracks()) t.stop()
    },
  }
}
