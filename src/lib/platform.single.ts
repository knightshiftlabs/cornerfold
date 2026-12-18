// The one-file build's version of platform.ts: everything the app needs is inside the page. Workers start from
// blobs made from code in the page, pdf.js's character maps and fonts and Tesseract's engine and language data are
// read from <script type="application/octet-stream"> elements the build put there (see scripts/build-single.mjs),
// and nothing is fetched, so the file works opened straight from disk, offline, with no server.
import pdfWorkerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'
import EngineWorker from './worker.ts?worker&inline'
import ProtectWorker from './protect.worker.ts?worker&inline'
import fontDataUrl from '@fontsource/caveat/files/caveat-latin-400-normal.woff2?inline'
import { relaxedSimd, simd } from 'wasm-feature-detect'

export const SINGLE = true

/** Pages of the website, which this file does not carry: links to them go to the site. */
export const site = (path: string) => `https://cornerfold.org${path}`

const DAMAGED = (name: string) =>
  `${name} in this file is damaged, so part of it cannot run. The file was probably cut short or changed when it was copied or downloaded. Get a fresh copy of the file (compare its checksum with the one on the release page).`

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')

/** The bytes of a file the build put in the page (checked against the checksum the build wrote beside it, then gunzipped when it was stored compressed). */
export async function embedded(name: string): Promise<Uint8Array> {
  const el = document.getElementById(`cf:${name}`)
  if (!el) throw new Error(`${name} is missing from this file. ${DAMAGED(name)}`)
  let raw: Uint8Array
  try {
    raw = Uint8Array.from(atob(el.textContent ?? ''), (c) => c.charCodeAt(0))
  } catch {
    throw new Error(DAMAGED(name))
  }
  const want = el.getAttribute('data-sha256')
  // Browsers offer the checksum function on pages opened from disk too; where one does not, the data is used as it is.
  if (want && globalThis.crypto?.subtle && hex(await crypto.subtle.digest('SHA-256', raw as BufferSource)) !== want) throw new Error(DAMAGED(name))
  if (el.getAttribute('data-encoding') !== 'gzip') return raw
  try {
    const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    throw new Error(DAMAGED(name))
  }
}

const blobUrl = (bytes: Uint8Array, type: string) => URL.createObjectURL(new Blob([bytes as BlobPart], { type }))

// pdf.js's worker is a module that ends by exporting its handler. As a classic script (the only kind a blob can start
// as a worker in a page opened from disk) that last statement is dropped; the worker sets itself up without it. Its
// JPEG 2000 and JBIG2 decoders also read `import.meta.url`, which only a module has; the worker's own address does.
let pdfWorkerBlob: string | null = null
export const pdfjsWorker = () => {
  pdfWorkerBlob ??= URL.createObjectURL(new Blob([pdfWorkerSource.replace(/export\s*\{[^}]*\};?\s*$/, '').replaceAll('import.meta.url', 'self.location.href')], { type: 'text/javascript' }))
  return new Worker(pdfWorkerBlob)
}

/**
 * pdf.js asks for a character map, a standard font or a picture decoder by name; this answers from the page. (Colour
 * profiles can only be fetched from an address, so in this copy CMYK and ICC colours use pdf.js's simpler conversion.)
 */
class PageData {
  async fetch({ kind, filename }: { kind: 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'; filename: string }) {
    const dir = kind === 'cMapUrl' ? 'cmaps' : kind === 'standardFontDataUrl' ? 'standard_fonts' : 'wasm'
    return embedded(`pdfjs/${dir}/${filename}`)
  }
}
export const PDFJS_DATA = { BinaryDataFactory: PageData, useWorkerFetch: false, cMapPacked: true } as unknown as Record<string, unknown>

export const engineWorker = () => new EngineWorker()
export const protectWorker = () => new ProtectWorker()

export const signatureFontUrl = async () => fontDataUrl

const made = new Map<string, Promise<string>>()
const once = (key: string, make: () => Promise<string>) => {
  if (!made.has(key)) made.set(key, make())
  return made.get(key)!
}

export async function ocrOptions(legacy: boolean) {
  const [fast, faster] = [await simd(), await relaxedSimd()]
  const file = `tesseract-core${faster ? '-relaxedsimd' : fast ? '-simd' : ''}${legacy ? '' : '-lstm'}.wasm.js`
  // A blob address cannot be handed to Tesseract as the engine's location (it only takes a folder, or a file whose
  // name ends in ".js"), so the engine and Tesseract's worker are joined into one worker script. The worker sees the
  // engine is already there and does not look for it.
  const workerPath = await once(file, async () => {
    const [core, worker] = await Promise.all([embedded(`ocr/${file}`), embedded('ocr/worker.min.js')])
    // Joined byte by byte into one buffer (spreading several megabytes into a list first would need many times the memory).
    const gap = new TextEncoder().encode('\n;\n')
    const joined = new Uint8Array(core.length + gap.length + worker.length)
    joined.set(core, 0)
    joined.set(gap, core.length)
    joined.set(worker, core.length + gap.length)
    return blobUrl(joined, 'text/javascript')
  })
  return { workerPath, workerBlobURL: false, cacheMethod: 'none' as const, gzip: true }
}

/** Language data, as Tesseract takes it directly (so it never looks for a file). */
export async function ocrLanguages(codes: readonly string[]) {
  return Promise.all(codes.map(async (code) => ({ code, data: await embedded(`ocr/${code}.traineddata.gz`) })))
}
