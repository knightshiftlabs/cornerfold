// A stand-in for the phone's camera: a video of whatever photo the test holds in front of it. It replaces only the
// browser's getUserMedia, so everything after it (the video, the looks at it, the pictures) is the real thing, in every
// browser. scan-camera.spec.ts uses Chrome's own pretend camera as well, for the part this replaces.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { FILES } from './global-setup'

interface Stand {
  show: (jpeg: string | null) => Promise<void>
  asked: MediaStreamConstraints[]
  live: () => number
  told: MediaTrackConstraints[]
  can?: object
  refuse?: string
}
declare global {
  interface Window {
    __camera: Stand
  }
}

export async function pretendCamera(page: Page, refuse?: string, can?: object) {
  await page.addInitScript(([refuse, can, how]) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1500
    canvas.height = 2000
    const x = canvas.getContext('2d', how.includes('read') ? { willReadFrequently: true } : {})!
    let photo: ImageBitmap | null = null
    let n = 0
    const draw = () => {
      if (photo) x.drawImage(photo, 0, 0)
      else (x.fillStyle = '#5b4030'), x.fillRect(0, 0, 1500, 2000)
      // A dot that changes, off the paper: a video whose picture never changes may send no frames at all.
      x.fillStyle = n++ % 2 ? '#4a3428' : '#4b3529'
      x.fillRect(0, 0, 6, 6)
    }
    const streams: MediaStream[] = []
    window.__camera = {
      asked: [],
      told: [],
      can,
      refuse,
      live: () => streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length,
      show: async (jpeg) => {
        photo = jpeg ? await createImageBitmap(new Blob([Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0))])) : null
        draw()
      },
    }
    if (how.includes('dom')) {
      const put = () => { canvas.style.cssText = 'position:fixed;left:0;top:0;width:3px;height:4px;pointer-events:none;z-index:99999'; document.documentElement.append(canvas) }
      if (document.documentElement) put()
      else addEventListener('DOMContentLoaded', put)
    }
    if (how.includes('swap')) {
      const held = (v: unknown) => (v instanceof HTMLVideoElement && v.srcObject && streams.includes(v.srcObject as MediaStream) ? canvas : v)
      for (const c of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
        const real = c.prototype.drawImage as (...a: unknown[]) => void
        ;(c.prototype as { drawImage: unknown }).drawImage = function (this: unknown, from: unknown, ...rest: unknown[]) { return real.call(this, held(from), ...rest) }
      }
      const bitmap = window.createImageBitmap as (...a: unknown[]) => Promise<ImageBitmap>
      ;(window as { createImageBitmap: unknown }).createImageBitmap = (from: unknown, ...rest: unknown[]) => bitmap(held(from), ...rest)
    }
    const frames: MediaStreamTrack[] = []
    setInterval(() => { draw(); if (how.includes('ask')) for (const t of frames) (t as unknown as { requestFrame?: () => void }).requestFrame?.() }, 60)
    // On the prototype: Safari's engine makes `navigator.mediaDevices` afresh now and then, losing what was put on it.
    MediaDevices.prototype.getUserMedia = async (asked) => {
      window.__camera.asked.push(asked!)
      if (window.__camera.refuse) throw new DOMException('', window.__camera.refuse)
      const s = canvas.captureStream(how.includes('zero') ? 0 : 15)
      const [track] = s.getVideoTracks()
      frames.push(track)
      const plain = track.applyConstraints.bind(track)
      // What Android phones say their cameras can do.
      if (window.__camera.can) track.getCapabilities = () => window.__camera.can as MediaTrackCapabilities
      track.applyConstraints = async (c) => (window.__camera.can ? void window.__camera.told.push(c!) : plain(c))
      streams.push(s)
      return s
    }
    // Chrome would offer full-size pictures of the canvas; the scanner then uses the video's own, as elsewhere.
    delete (window as { ImageCapture?: unknown }).ImageCapture
  }, [refuse, can, process.env.CAM ?? ''] as const)
  const show = (name: string | null) => page.evaluate((j) => window.__camera.show(j), name && readFileSync(join(FILES, name)).toString('base64'))
  return { told: () => page.evaluate(() => JSON.stringify(window.__camera.told)), show, asked: () => page.evaluate(() => window.__camera.asked), live: () => page.evaluate(() => window.__camera.live()), allow: () => page.evaluate(() => void (window.__camera.refuse = undefined)) }
}
