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
type LightTrack = { getCapabilities?: () => { torch?: boolean }; applyConstraints(c: object): Promise<void> }

export interface Camera {
  stream: MediaStream
  /** Whether it has a light that can be switched on, as most phones' back cameras do and laptops' don't. */
  hasLight: boolean
  setLight: (on: boolean) => Promise<void>
  /** A picture at the camera's full size, or null where the browser only gives what the video shows. */
  still: (videoLongest: number) => Promise<Blob | null>
  stop: () => void
}

/** How long a full-size picture may take before the video's own frame is used instead. */
const STILL_LIMIT_MS = 4000

/** Opens the back camera, at the largest size it offers. `onLost` is called if it is taken away (unplugged, or used by another app). */
export async function openCamera(onLost: () => void, devices = navigator.mediaDevices as MediaDevices | undefined): Promise<Camera> {
  if (!devices?.getUserMedia) throw new CameraError('unsupported')
  const stream = await devices
    .getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
    .catch((e: unknown) => {
      throw new CameraError(problemOf(e))
    })
  const [track] = stream.getVideoTracks()
  if (!track) throw new CameraError('none')
  let open = true
  track.addEventListener('ended', () => open && onLost())
  const light = track as unknown as LightTrack
  const Still = (globalThis as { ImageCapture?: new (t: MediaStreamTrack) => StillCamera }).ImageCapture
  const camera = Still ? new Still(track) : null
  return {
    stream,
    hasLight: !!light.getCapabilities?.().torch,
    setLight: (on) => light.applyConstraints({ advanced: [{ torch: on }] }),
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
      for (const t of stream.getTracks()) t.stop()
    },
  }
}
