// The scanner's work on this side: handing pictures to its worker, and turning what was scanned into pages.
import { forgetSources, mergeWith } from './engine'
import { UNKNOWN_PICTURE_PIXELS, admit, decodeBudget } from './imageLimits'
import { openPdf } from './pdf'
import { scanWorker } from './platform'
import type { MadePage, PageJob } from './scanPage'
import type { Corners } from './flattenPhoto'
import type { ScanAsk } from './scan.worker'
import { newId, useStore, type Page, type Source } from './store'

/** Larger pictures are made this size first. It is A4 at a little over 350 dots an inch. */
const LONGEST = 4200
/** How large a look at the video needs to be to find the paper in it. */
const LOOK = 480

export interface MadeShot {
  picture: Blob
  width: number
  height: number
  /** The page's size in points. */
  points: [number, number]
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture couldn’t be saved'))), 'image/jpeg', quality))

/** Draws on a canvas of this size, uses it, and always gives its memory back. */
async function onCanvas<T>(width: number, height: number, use: (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => T | Promise<T>): Promise<T> {
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    return await use(canvas.getContext('2d', { willReadFrequently: true })!, canvas)
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** What the camera shows right now, at its full size, as a photo with no details of the device or place in it. */
export const frameOf = (video: HTMLVideoElement) =>
  onCanvas(video.videoWidth, video.videoHeight, (ctx, canvas) => {
    ctx.drawImage(video, 0, 0)
    return toJpeg(canvas, 0.93)
  })

type Answer = { id: number; look?: { corners: Corners | null; print: Float32Array | null }; page?: MadePage; error?: string }

/** One scanning session: its worker, started with it and ended with it. */
export function startScan() {
  let worker: Worker | null = null
  let last = 0
  const waiting = new Map<number, { done: (a: Answer) => void; fail: (e: Error) => void }>()
  const end = (why: Error) => {
    worker?.terminate()
    worker = null
    for (const w of waiting.values()) w.fail(why)
    waiting.clear()
  }
  const ask = (a: { picture: ImageData } & ({ what: 'look' } | { what: 'page'; job: PageJob })) =>
    new Promise<Answer>((done, fail) => {
      if (!worker) {
        worker = scanWorker()
        worker.onmessage = (e: MessageEvent<Answer>) => {
          const w = waiting.get(e.data.id)
          waiting.delete(e.data.id)
          if (e.data.error) w?.fail(new Error(e.data.error))
          else w?.done(e.data)
        }
        worker.onerror = worker.onmessageerror = () => end(new Error('The scanner stopped. Close it and open it again.'))
      }
      const id = ++last
      waiting.set(id, { done, fail })
      const { data, width, height } = a.picture
      worker.postMessage({ ...a, id, picture: { data, width, height } } as ScanAsk, [data.buffer])
    })

  /** Photos are made into pages one after another: two at once could take more memory than a phone's tab has. */
  let turn: Promise<unknown> = Promise.resolve()

  return {
    /** Where the paper is in the video now, and what is on it. */
    look: async (video: HTMLVideoElement) => {
      const [w, h] = [video.videoWidth, video.videoHeight]
      const k = Math.min(1, LOOK / Math.max(w, h))
      const size = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))] as const
      const picture = await onCanvas(...size, (ctx) => {
        ctx.drawImage(video, 0, 0, ...size)
        return ctx.getImageData(0, 0, ...size)
      })
      return (await ask({ what: 'look', picture })).look!
    },
    /** Where the paper is in a photo. */
    find: (photo: Blob) => decoded(photo, 1000, async (picture) => (await ask({ what: 'look', picture })).look!),
    make: (photo: Blob, job: Omit<PageJob, 'longest'>): Promise<MadeShot> => {
      const next = turn.then(() =>
        decoded(photo, LONGEST, async (picture) => {
          const page = (await ask({ what: 'page', picture, job: { ...job, longest: Math.max(picture.width, picture.height) } })).page!
          return onCanvas(page.width, page.height, async (ctx, canvas) => {
            ctx.putImageData(new ImageData(page.data, page.width, page.height), 0, 0)
            return { picture: await toJpeg(canvas, job.look === 'mono' ? 0.75 : 0.88), width: page.width, height: page.height, points: page.points }
          })
        }),
      )
      turn = next.catch(() => {})
      return next
    },
    end: () => end(new Error('The scanner was closed')),
  }
}
export type Scan = ReturnType<typeof startScan>

/**
 * Opens a photo at up to `longest` dots, upright, uses its pixels, and lets it go. A photo picked from the phone may be
 * any file at all, so its size is read from its header first, as it is for every picture (imageLimits.ts).
 */
async function decoded<T>(photo: Blob, longest: number, use: (picture: ImageData) => Promise<T>): Promise<T> {
  const pixels = admit(new Uint8Array(await photo.arrayBuffer())) ?? UNKNOWN_PICTURE_PIXELS
  return decodeBudget.use(pixels, async () => {
    const bmp = await createImageBitmap(photo, { imageOrientation: 'from-image' })
    const k = Math.min(1, longest / Math.max(bmp.width, bmp.height))
    const size = [Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k))] as const
    const picture = await onCanvas(...size, (ctx) => {
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bmp, 0, 0, ...size)
      bmp.close()
      return ctx.getImageData(0, 0, ...size)
    })
    return use(picture)
  })
}

const A4: [number, number] = [595.28, 841.89]
/** Dots an inch on the sheet a card's two sides are put on. */
const SHEET_DPI = 300

/** The two sides of a card on one A4 sheet, at their real size, one above the other. */
export async function cardSheet(sides: readonly MadeShot[]): Promise<MadeShot> {
  const dots = (points: number) => Math.round((points / 72) * SHEET_DPI)
  const [width, height] = [dots(A4[0]), dots(A4[1])]
  const picture = await onCanvas(width, height, async (ctx, canvas) => {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingQuality = 'high'
    const gap = dots(48)
    const tall = sides.map((s) => dots(s.points[1]))
    let y = Math.max(dots(72), Math.round((height * 0.42 - tall.reduce((a, b) => a + b, 0) / 2 - (gap * (sides.length - 1)) / 2)))
    for (const [i, s] of sides.entries()) {
      const bmp = await createImageBitmap(s.picture)
      const w = dots(s.points[0])
      ctx.drawImage(bmp, Math.round((width - w) / 2), y, w, tall[i])
      bmp.close()
      y += tall[i] + gap
    }
    return toJpeg(canvas, 0.9)
  })
  return { picture, width, height, points: A4 }
}

/** "Scan 25 Dec 2026", in the person's own time. */
export const scanName = (now = new Date()) => `Scan ${now.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][now.getMonth()]} ${now.getFullYear()}`

/** Adds the scans to the document as one new file, after the pages already there. */
export async function addScans(made: readonly MadeShot[]) {
  const name = scanName()
  const parts: Record<string, Source> = {}
  const pages: Page[] = []
  for (const m of made) {
    const id = newId()
    parts[id] = { id, name, kind: 'image', mime: 'image/jpeg', bytes: new Uint8Array(await m.picture.arrayBuffer()), pageCount: 1, width: m.width, height: m.height, pointSize: m.points }
    pages.push({ id: newId(), sourceId: id, index: 0, rotation: 0 })
  }
  // Each has a size of its own, so they become one PDF, like every other page here that isn't a loose photo.
  const bytes = (await mergeWith(pages, parts, 'scan')).files[0].bytes
  forgetSources(Object.keys(parts))
  const id = newId()
  const doc = await openPdf(id, bytes)
  useStore.getState().addPages([{ id, name, kind: 'pdf', bytes, pageCount: doc.numPages }], pages.map((_, index) => ({ id: newId(), sourceId: id, index, rotation: 0 })))
}
