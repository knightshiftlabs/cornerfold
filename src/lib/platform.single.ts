// The one-file build's version of platform.ts: everything the app needs is inside the page. Workers start from
// blobs made from code in the page, pdf.js's character maps and fonts and Tesseract's engine and language data are
// read from <script type="application/octet-stream"> elements the build put there (see scripts/build-single.mjs),
// and nothing is fetched, so the file works opened straight from disk, offline, with no server.
import type { Hand } from './signature'
import pdfWorkerSource from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw'
import EngineWorker from './worker.ts?worker&inline'
import ProtectWorker from './protect.worker.ts?worker&inline'
import HeicWorker from './heic.worker.ts?worker&inline'
import ScanWorker from './scan.worker.ts?worker&inline'
import plain from '@fontsource/caveat/files/caveat-latin-400-normal.woff2?inline'
import flowing from '@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff2?inline'
import formal from '@fontsource/great-vibes/files/great-vibes-latin-400-normal.woff2?inline'
import quick from '@fontsource/homemade-apple/files/homemade-apple-latin-400-normal.woff2?inline'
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

export const standardFont = (name: string) => embedded(`pdfjs/standard_fonts/${name}`)
export const typeface = (name: string) => embedded(`type/${name}`)

export const engineWorker = () => new EngineWorker()
export const scanWorker = () => new ScanWorker()
export const protectWorker = () => new ProtectWorker()
export const heicWorker = () => new HeicWorker()

export const signatureFontUrl = async (hand: Hand) => ({ plain, flowing, formal, quick })[hand]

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
    const [core, worker] = await Promise.all([ocrFile(file, 'Automatic language detection'), embedded('ocr/worker.min.js')])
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

/**
 * In the lite copy, the languages not built in: where the site serves each, and the SHA-256 fingerprint it must have.
 * The full copy has none (every language is inside it).
 */
type Remote = { base: string; sha256: Record<string, string> }
let remote: Remote | null | undefined
function remoteLanguages(): Remote | null {
  if (remote === undefined) {
    const el = document.getElementById('cf:ocr/remote.json')
    remote = el ? (JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(el.textContent ?? ''), (c) => c.charCodeAt(0)))) as Remote) : null
  }
  return remote
}

/** A file the build put in the page, or, in the lite copy, one it left out and downloads instead. */
const ocrFile = (file: string, name: string) => (document.getElementById(`cf:ocr/${file}`) ? embedded(`ocr/${file}`) : download(file, name))

/** The languages built into this copy, or null when every language is (the full copy). */
export function builtInLanguages(): string[] | null {
  if (!remoteLanguages()) return null
  return [...document.querySelectorAll('script[id^="cf:ocr/"][id$=".traineddata.gz"]')].map((el) => el.id.slice('cf:ocr/'.length, -'.traineddata.gz'.length)).filter((c) => c !== 'osd')
}

const downloaded = new Map<string, Promise<Uint8Array>>()

/**
 * A file the lite copy does not carry (a language, or automatic detection's model and engine): downloaded from the
 * site once per visit, and used only if its fingerprint matches the one written into this file.
 */
function download(file: string, name: string) {
  let p = downloaded.get(file)
  if (!p) {
    p = (async () => {
      const r = remoteLanguages()
      const want = r?.sha256[file]
      if (!r || !want) throw new Error(`${name} is missing from this file. ${DAMAGED(name)}`)
      const res = await fetch(`${r.base}${file}`).catch(() => null)
      if (!res?.ok) throw new Error(`Couldn’t download ${name} from cornerfold.org. This lite copy has only English and Hindi built in, and downloads other languages the first time they are used. Check the connection and try again, or use the full copy, which has every language inside it`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (!globalThis.crypto?.subtle || hex(await crypto.subtle.digest('SHA-256', bytes as BufferSource)) !== want)
        throw new Error(`The ${name} data downloaded from cornerfold.org didn’t match the fingerprint inside this file, so it wasn’t used. A newer Cornerfold may have changed it: get a fresh copy of this file`)
      return bytes
    })()
    downloaded.set(file, p)
    p.catch(() => downloaded.delete(file))
  }
  return p
}

/** Language data, as Tesseract takes it directly (so it never looks for a file). */
export async function ocrLanguages(codes: readonly string[]) {
  const { languageByCode } = await import('./ocrLanguages')
  return Promise.all(
    codes.map(async (code) => ({
      code,
      data: await ocrFile(`${code}.traineddata.gz`, code === 'osd' ? 'Automatic language detection' : (languageByCode(code)?.name ?? code)),
    })),
  )
}
