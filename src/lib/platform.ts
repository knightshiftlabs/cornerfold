// Where the app gets its workers, engine data and fonts from. This is the website's version: files served from
// cornerfold.org itself (see vite.config.ts). The one-file build (npm run build:single) swaps this module for
// platform.single.ts, which carries all of it inside the page instead, so the page also works opened from disk.
import type { Hand } from './signature'
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

/** True only in the one-file build. */
export const SINGLE = false

/** Where a link to one of the site's pages points. On the website that is the page itself. */
export const site = (path: string) => path

export const pdfjsWorker = () => new Worker(pdfWorkerUrl, { type: 'module' })

/**
 * Where pdf.js finds its character maps (Chinese, Japanese and Korean text in the standard encodings) and standard
 * fonts, on this site (see vite.config.ts). Without the maps, such text is neither drawn nor read.
 */
export const PDFJS_DATA = {
  cMapUrl: `${__PDFJS_DIR__}/cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${__PDFJS_DIR__}/standard_fonts/`,
  // Decoders for JPEG 2000 and JBIG2 pictures and for ICC colour profiles, and the CMYK profile used to show print colours.
  wasmUrl: `${__PDFJS_DIR__}/wasm/`,
  iccUrl: `${__PDFJS_DIR__}/iccs/`,
}

const fontAt = async (path: string) => {
  // With no connection there is only what was kept. Asking for more would fail as well, and noisily.
  if (!navigator.onLine && !(await globalThis.caches?.match(path, { ignoreSearch: true }))) throw new Error('This font isn’t kept on this device.')
  const r = await fetch(path)
  // A network can answer with a page of its own and still say all is well.
  if (!r.ok || /html/i.test(r.headers.get('content-type') ?? '')) throw new Error('A font it needs couldn’t be loaded. Check your connection and try again.')
  return new Uint8Array(await r.arrayBuffer())
}
/** One of those standard fonts, by its file's name. */
export const standardFont = (name: string) => fontAt(`${PDFJS_DATA.standardFontDataUrl}${name}`)
/** One of the open fonts Office files are drawn with (typefaces.ts), by its file's name. */
export const typeface = (name: string) => fontAt(`${__TYPE_DIR__}/${name}`)

export const engineWorker = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
export const scanWorker = () => new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })
export const protectWorker = () => new Worker(new URL('./protect.worker.ts', import.meta.url), { type: 'module' })
export const heicWorker = () => new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' })

/** The handwriting fonts for typed signatures, each loaded when it is first looked at. */
export const signatureFontUrl = (hand: Hand) =>
  ({
    plain: () => import('@fontsource/caveat/files/caveat-latin-400-normal.woff2?url'),
    flowing: () => import('@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff2?url'),
    formal: () => import('@fontsource/great-vibes/files/great-vibes-latin-400-normal.woff2?url'),
    quick: () => import('@fontsource/homemade-apple/files/homemade-apple-latin-400-normal.woff2?url'),
  })[hand]().then((m) => m.default)

/** How text recognition's worker finds its engine and language data. `legacy` is the older half used to detect scripts. */
export async function ocrOptions(_legacy: boolean) {
  return {
    workerPath: `${__OCR_DIR__}/worker.min.js`,
    corePath: __OCR_DIR__,
    langPath: __OCR_DIR__,
    // A worker started from this site's own file, not from a blob: address, which the security policy forbids.
    workerBlobURL: false,
    // The service worker keeps these files; Tesseract keeping a second copy in IndexedDB would only take space.
    cacheMethod: 'none' as const,
    gzip: true,
  }
}

/** The languages built into this copy: on the website, none are, and null says every language is available. */
export const builtInLanguages = (): string[] | null => null

/** The languages to hand Tesseract: on the website, just their codes, and it fetches the data from /ocr/. */
export async function ocrLanguages(codes: readonly string[]): Promise<string | { code: string; data: Uint8Array }[]> {
  return codes.join('+')
}
