import { specialKind } from './pdfKind'
import { ZipTooLargeError } from './safeZip'
import type { UnlockResult } from './unlock'
import { useStore, type Page, type Source } from './store'
import { isCancelled, throwIfCancelled } from './cancel'
import { MOST_PAGES, OFFICE_TROUBLE, TOO_LONG, type OfficeTrouble } from './fileTrouble'
import type { Office } from './officeNotes'
import { EngineError, openPdf, releaseSource } from './pdf'
import { contains, plain } from './bytes'
import { stage } from './motion'
import { getWorker, layoutInWorker, officeInWorker, readWebInWorker, unlockInWorker, unlockOfficeInWorker } from './engine'
import { askRestricted, questionsFor } from './passwords'
import { stripJpegMetadata } from './jpeg'
import { NoDecoderError, decodePicture } from './heic'
import { imageType } from './imageType'
import { ImageTooLargeError, UNKNOWN_PICTURE_PIXELS, admit, decodeBudget } from './imageLimits'

const uid = () => crypto.randomUUID()
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

const isImage = (f: File) => imageType(f) !== ''
const OFFICE: [Office, RegExp, RegExp][] = [
  ['word', /\.do[ct][xm]$/i, /wordprocessingml\.(document|template)|ms-word\.(document|template)\.macro/],
  ['excel', /\.xl[st][xm]$/i, /spreadsheetml\.(sheet|template)|ms-excel\.(sheet|template)\.macro/],
  ['powerpoint', /\.p(pt|ps|ot)[xm]$/i, /presentationml\.(presentation|slideshow|template)|ms-powerpoint\.(presentation|slideshow|template)\.macro/],
]
/** Which of Office's programs a file is for. Its name decides, or else what the browser says it is. */
const officeKind = (f: File): Office | undefined => (OFFICE.find(([, name]) => name.test(f.name)) ?? OFFICE.find(([, , type]) => type.test(f.type) && !isPdf(f)))?.[0]
/** Their older formats (.doc, .xls and .ppt, before 2007), which can't be read here. */
const oldOffice = (f: File): Office | undefined => (/\.do[ct]$/i.test(f.name) || f.type === 'application/msword' ? 'word' : /\.xl[st]b?$/i.test(f.name) || f.type === 'application/vnd.ms-excel' ? 'excel' : /\.p(pt|ps|ot)$/i.test(f.name) || f.type === 'application/vnd.ms-powerpoint' ? 'powerpoint' : undefined)
/** A saved web page: 'archive' holds its pictures as well (.mhtml). Its name decides, or else what the browser says it is. */
const webKind = (f: File): 'page' | 'archive' | undefined => (/\.(html?|xhtml|xht)$/i.test(f.name) ? 'page' : /\.(mhtml?|mht)$/i.test(f.name) ? 'archive' : isPdf(f) ? undefined : /^(text\/html|application\/xhtml\+xml)/.test(f.type) ? 'page' : /^multipart\/related|^application\/x-mimearchive/.test(f.type) ? 'archive' : undefined)
/**
 * A file's name without its extension, made safe to reuse in the names of the files Cornerfold hands back (a download,
 * or the entries inside a zip). A browser's File.name is normally just a base name, but a crafted one could carry a
 * path ("../../x") or characters that break an archive or a save dialog, and that name flows into every export. So the
 * separators, the parts that walk up a tree, the control characters and the characters some systems forbid in a name
 * are taken out here, once, at the door. Letters of any language and digits are kept, so an everyday name in any script
 * is left as it is.
 */
export const stem = (name: string) =>
  name
    .replace(/\.[^.]+$/, '') // drop the extension
    .replace(/[/\\]/g, ' ') // path separators: never part of one name
    .replace(/[\x00-\x1f\x7f<>:"|?*]/g, '') // control characters, and ones Windows forbids in a name
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '') // marks that turn the reading order round, to make one kind of file look like another
    .replace(/\.+/g, (d) => (d.length > 1 ? '' : d)) // "..", and longer runs, can walk up a tree; a single dot is fine
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '') // a leading dot hides the file; a trailing dot or space is dropped by Windows
    .slice(0, 100)
    .trimEnd() || 'file'

class UnlockDeclined extends Error {} // the person chose to skip a locked file
class UnsupportedProtectionError extends Error {}
class EmptyError extends Error {}
/** An Office file that can't be opened, with what to say about it. */
class OfficeError extends Error {}
class UnsupportedImageError extends Error {
  constructor(
    readonly heic: boolean,
    /** The part that opens such photos couldn't be fetched. */
    readonly missing = false,
  ) {
    super()
  }
}
class TooManyPagesError extends Error {
  /** How many it says it has. */
  constructor(readonly pages: number) {
    super()
  }
}
const atMost = <T extends { numPages: number }>(id: string, doc: T): T => {
  if (doc.numPages <= MOST_PAGES) return doc
  releaseSource(id)
  throw new TooManyPagesError(doc.numPages)
}
const isHeic = (f: File) => /hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name)

/** How many files are read at once. Reading all of them together would hold every one in memory at the same time. */
const READ_AT_ONCE = 3

/** Like Promise.all over a list, but with at most `limit` running at a time. Results keep the list's order. */
async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        results[i] = await work(items[i])
      }
    }),
  )
  return results
}

/** Names the files that can't be used, so someone who dropped a whole folder knows which ones. */
export function notUsable(names: string[]) {
  if (names.length === 1) return `${names[0]} isn’t a PDF, an image, a Word, Excel or PowerPoint file or a saved web page.`
  if (names.length === 2) return `${names[0]} and ${names[1]} aren’t PDFs, images, Word, Excel or PowerPoint files or saved web pages.`
  return `${names[0]} and ${names.length - 1} more files aren’t PDFs, images, Word, Excel or PowerPoint files or saved web pages.`
}

export async function ingestFiles(files: File[]) {
  const st = useStore.getState()
  const usable = files.filter((f) => isPdf(f) || isImage(f) || officeKind(f) || oldOffice(f) || webKind(f))
  const skipped = files.filter((f) => !usable.includes(f)).map((f) => f.name)

  if (!usable.length) {
    if (skipped.length) st.notify(notUsable(skipped), { tone: 'error' })
    return
  }

  st.setBusy(usable.length === 1 ? 'Reading file' : `Reading ${usable.length} files`)
  const problems: string[] = []
  const signed: string[] = []
  const repaired: string[] = []
  const archival: string[] = []
  const forms: string[] = []
  const portfolios: string[] = []
  const declined: string[] = []
  /** What Office files lost on the way, said once their pages are in. */
  const officeNotes: string[] = []
  const results = await mapLimit(usable, READ_AT_ONCE, (f) =>
    readFile(f, officeNotes).catch((e: unknown) => {
      if (e instanceof UnlockDeclined) declined.push(f.name)
      else problems.push(describe(f, e))
      return null
    }),
  )
  st.setBusy(null)

  const sources: Source[] = []
  const pages: Page[] = []
  for (const r of results) {
    if (!r) continue
    sources.push(r.source)
    pages.push(...r.pages)
    if (r.signed) signed.push(r.fileName)
    if (r.repaired) repaired.push(r.repaired)
    if (r.archival) archival.push(r.fileName)
    if (r.special) (r.special === 'form' ? forms : portfolios).push(r.fileName)
  }
  const open = st.pages.length
  if (pages.length && open + pages.length > MOST_PAGES) {
    for (const s of sources) releaseSource(s.id)
    const added = `${pages.length.toLocaleString('en')} ${pages.length === 1 ? 'page' : 'pages'}`
    return st.notify(`${open ? `Adding ${added} to the ${open.toLocaleString('en')} open here` : `${added} together`} would be more than Cornerfold can have open at once (the limit is ${MOST_PAGES.toLocaleString('en')}), so nothing was added. Work on fewer files at a time.`, { tone: 'error' })
  }
  if (pages.length) {
    stage(pages.map((p) => p.id))
    st.addPages(sources, pages)
    getWorker() // normally already running; started at load
  }

  const cautions = [...repaired.slice(0, 2), ...(repaired.length > 2 ? [`${repaired.length - 2} more files were repaired too.`] : []), ...describeCautions({ forms, portfolios, signed, archival })]
  if (problems.length) {
    st.notify([problems.length === 1 ? problems[0] : `${problems[0]} ${problems.length - 1} more couldn’t be added.`, ...cautions].join(' '), { tone: 'error' })
  } else if (cautions.length) {
    st.notify(cautions.join(' '), { tone: 'error' })
  } else if (declined.length) {
    st.notify(`${declined.length === 1 ? declined[0] : `${declined.length} files`} ${declined.length === 1 ? 'was' : 'were'} skipped because ${declined.length === 1 ? 'it’s' : 'they’re'} still locked.`)
  } else if (skipped.length) {
    st.notify(notUsable(skipped), { tone: 'error' })
  } else if (officeNotes.length) {
    st.notify(officeNotes.length === 1 ? officeNotes[0] : `${officeNotes[0]} ${officeNotes.length - 1} more ${officeNotes.length === 2 ? 'file' : 'files'} lost something too.`)
  }
}

/** What to know before working on files that are more than their pages, the most serious first. */
export function describeCautions({ forms, portfolios, signed, archival }: Record<'forms' | 'portfolios' | 'signed' | 'archival', string[]>): string[] {
  const are = (names: string[], one: string, many: string) => (names.length === 1 ? `${names[0]} ${one}` : `${names.length} of these files ${many}`)
  return [
    forms.length && `${are(forms, 'is an XFA form, which', 'are XFA forms, which')} only Adobe Acrobat or Reader can show. The page you see here is a stand-in: open the form in Adobe Reader and print it to PDF first.`,
    portfolios.length && `${are(portfolios, 'is a PDF portfolio', 'are PDF portfolios')}: the page here is only its cover. The documents attached to it stay attached, but Cornerfold doesn’t open them.`,
    signed.length && `${are(signed, 'is', 'are')} digitally signed. Any change, even compressing, will make the signature invalid, though the pages will look the same.`,
    archival.length && `${are(archival, 'is marked as PDF/A', 'are marked as PDF/A')}, for archiving. What you export is an ordinary PDF, so keep the original if you need that.`,
  ].filter((c): c is string => !!c)
}

type Read = { source: Source; pages: Page[]; signed: boolean; archival?: boolean; special?: 'form' | 'portfolio' | null; repaired?: string; fileName: string }

async function readFile(f: File, officeNotes: string[] = []): Promise<Read> {
  const id = uid()
  if (!f.size) throw new EmptyError()
  const office = officeKind(f) ?? oldOffice(f)
  const web = webKind(f)
  if (office || web) {
    // Laid out as a PDF, then added like any other.
    const { bytes, note } = await (web ? convertWeb(f, web === 'archive') : convertOffice(f, office!))
    if (note) officeNotes.push(note)
    const doc = atMost(id, await openPdf(id, bytes))
    return {
      source: { id, name: stem(f.name), kind: 'pdf', bytes, pageCount: doc.numPages },
      pages: Array.from({ length: doc.numPages }, (_, index) => ({ id: uid(), sourceId: id, index, rotation: 0 })),
      signed: false,
      fileName: f.name,
    }
  }
  if (isPdf(f)) {
    const original = new Uint8Array(await f.arrayBuffer())
    // Protected PDFs are opened with the password the person types, into a copy with no password and no restrictions.
    let bytes = contains(original, '/Encrypt') ? await unlockFile(f.name, original) : original
    let repaired: string | undefined
    // A file whose list of pages says it has none may still have them: it is treated as damaged, and they are looked for.
    const opened = async (b: Uint8Array) => {
      const doc = await openPdf(id, b)
      if (doc.numPages > 0) return doc
      releaseSource(id)
      throw new Error('no pages')
    }
    const doc = await opened(bytes).catch(async (e) => {
      // Not a PDF at all, or the reader itself didn't start: nothing to repair.
      if (e instanceof EngineError || !contains(bytes, ' obj')) throw e
      const { describeRepair, repairPdf } = await import('./repair')
      const fixed = await repairPdf(bytes, opened)
      if (!fixed) throw e
      bytes = fixed.bytes
      repaired = describeRepair(f.name, { ...fixed, pages: fixed.opened.numPages })
      return fixed.opened
    })
    atMost(id, doc)
    return {
      source: { id, name: stem(f.name), kind: 'pdf', bytes, pageCount: doc.numPages, ...(bytes !== original ? { copy: repaired ? ('repaired' as const) : ('unlocked' as const) } : {}) },
      pages: Array.from({ length: doc.numPages }, (_, index) => ({ id: uid(), sourceId: id, index, rotation: 0 })),
      signed: contains(bytes, '/ByteRange'), // every digital signature records the byte range it covers
      archival: contains(bytes, 'pdfaid:part'), // how a file says it is PDF/A
      special: await specialKind(doc).catch(() => null),
      repaired,
      fileName: f.name,
    }
  }
  let img
  try {
    img = await normalizeImage(f)
  } catch (e) {
    if (e instanceof ImageTooLargeError) throw e
    throw new UnsupportedImageError(isHeic(f), e instanceof NoDecoderError)
  }
  return {
    source: { id, name: stem(f.name), kind: 'image', pageCount: 1, ...img },
    pages: [{ id: uid(), sourceId: id, index: 0, rotation: 0 }],
    signed: false,
    fileName: f.name,
  }
}

/** A part of the app that loads when it is needed; it can't be fetched once a newer version has replaced it. */
const part = <T>(loading: Promise<T>) =>
  loading.catch((): never => {
    throw new EngineError()
  })

/** An Office file as a PDF, and what it lost on the way. What reads each kind loads only when the first one arrives. */
async function convertOffice(f: File, kind: Office): Promise<{ bytes: Uint8Array; note: string | null }> {
  const { whyNot, describeOffice } = await part(import('./officeNotes'))
  const no = (why: Parameters<typeof whyNot>[2]) => new OfficeError(whyNot(f.name, kind, why))
  if (!officeKind(f)) throw no('old')
  let bytes = new Uint8Array(await f.arrayBuffer())
  const old = (await part(import('./package'))).isOldOffice(bytes)
  if (old && !old.locked) throw no('old')
  if (old) bytes = await unlockOfficeFile(f.name, bytes, () => no('locked'))
  if (kind === 'word') {
    // The file is read here; the engine lays it out with the PDF library it already has.
    const { readWord, describeNotes } = await part(import('./wordRead'))
    const read = await readWord(bytes).catch((e: unknown) => {
      throw no(e instanceof ZipTooLargeError ? 'bomb' : 'bad')
    })
    const made = await layoutInWorker(read.blocks, read.setup).catch((e: unknown) => {
      throw e instanceof Error && e.message === TOO_LONG ? no('long') : isCancelled(e) ? e : no('bad')
    })
    return { bytes: made.bytes, note: describeNotes(f.name, made.notes) }
  }
  const made = await officeInWorker(kind, bytes, stem(f.name)).catch((e: unknown) => {
    if (isCancelled(e) || !(e instanceof Error)) throw e
    if (/import|module script/i.test(e.message)) throw new EngineError() // its code couldn't be fetched
    throw no(e.message === TOO_LONG ? 'long' : e.message.startsWith(OFFICE_TROUBLE) ? (e.message.slice(OFFICE_TROUBLE.length) as OfficeTrouble) : 'bad')
  })
  return { bytes: made.bytes, note: describeOffice(f.name, kind, made.notes) }
}

/** A saved web page as a PDF to read. Nothing in it is run, and nothing it points to is fetched (webRead.ts). */
async function convertWeb(f: File, archive: boolean): Promise<{ bytes: Uint8Array; note: string | null }> {
  const { withPictures, describeWebPage, NOT_WEB } = await part(import('./webPage'))
  const read = await readWebInWorker(new Uint8Array(await f.arrayBuffer()), archive)
    .then((page) =>
      withPictures(page, async (bytes, type) => {
        throwIfCancelled()
        const p = await normalizeImage(new File([plain(bytes)], 'picture', { type: type.startsWith('image/') ? type : 'image/png' })).catch(() => null)
        return p && { bytes: p.bytes, type: p.mime, width: p.width, height: p.height }
      }),
    )
    .catch((e: unknown) => {
      if (isCancelled(e) || !(e instanceof Error)) throw e
      if (/import|module script/i.test(e.message)) throw new EngineError() // its code couldn't be fetched
      throw e.message === NOT_WEB ? new OfficeError(`Couldn’t find anything to read in ${f.name}. It may be empty, damaged, or a page that only works on the web.`) : e
    })
  const made = await layoutInWorker(read.blocks, read.setup).catch((e: unknown) => {
    throw e instanceof Error && e.message === TOO_LONG ? new OfficeError(`${f.name} comes to more pages than Cornerfold can open (the limit is ${MOST_PAGES.toLocaleString('en')}).`) : e
  })
  return { bytes: made.bytes, note: describeWebPage(f.name, read.absent + made.notes.pictures, made.notes.replaced) }
}

/** Excel locks workbooks marked "read-only recommended" with this one, and opens them without a word. */
const EXCELS_OWN = 'VelvetSweatshop'

/** The same for an Office file. */
async function unlockOfficeFile(name: string, bytes: Uint8Array, cannot: () => Error): Promise<Uint8Array<ArrayBuffer>> {
  const attempt = async (password: string) => {
    const tried = await unlockOfficeInWorker(bytes, password).catch((e: unknown) => {
      throw e instanceof Error && /import|module script/i.test(e.message) ? new EngineError() : e
    })
    if (tried.status === 'unsupported') throw cannot()
    return tried.status === 'ok' ? (tried.bytes as Uint8Array<ArrayBuffer>) : null
  }
  // Tried first, which also tells whether a password would help at all.
  const open = await attempt(EXCELS_OWN)
  if (open) return open
  return questionsFor(name, async (ask) => {
    for (let wrong = false; ; wrong = true) {
      const password = await ask.password(wrong)
      if (password === null) throw new UnlockDeclined()
      const opened = await attempt(password)
      if (opened) return opened
    }
  })
}

/**
 * Returns the bytes of an unprotected copy. Files that open without a password and restrict nothing are
 * used as they are. A file that opens without one but withholds permissions (common for bank statements)
 * needs the person's agreement first. A file that needs a password asks for it, as often as it takes.
 */
async function unlockFile(name: string, bytes: Uint8Array): Promise<Uint8Array> {
  let result = await unlockInWorker(bytes, '')
  if (result.status === 'not-encrypted') return bytes
  if (result.status === 'ok') {
    if (result.restricted && !(await askRestricted(name))) throw new UnlockDeclined()
    return result.bytes
  }
  // All tries for this file are one turn, so the dialog stays up while each password is checked.
  const first = result
  return questionsFor(name, async (ask) => {
    let tried: UnlockResult = first
    let wrong = false
    while (tried.status === 'password-needed' || tried.status === 'wrong-password') {
      const password = await ask.password(wrong)
      if (password === null) throw new UnlockDeclined()
      tried = await unlockInWorker(bytes, password)
      if (tried.status === 'ok') return tried.bytes
      wrong = true
    }
    throw new UnsupportedProtectionError()
  })
}

/**
 * Opens a PDF to compare against, without adding it to the pages: unlocked the same way as an added file. The
 * caller releases it (releaseSource) when done.
 */
export async function openForCompare(f: File): Promise<Source> {
  if (!isPdf(f)) throw new NotAPdfError()
  return (await readFile(f)).source
}

class NotAPdfError extends Error {}

/** What went wrong reading a file, in words for the person. */
export function describeFileProblem(f: File, e: unknown) {
  if (e instanceof NotAPdfError) return `${f.name} isn’t a PDF. Only PDFs can be compared.`
  if (e instanceof UnlockDeclined) return `${f.name} wasn’t opened.`
  return describe(f, e)
}

function describe(f: File, e: unknown) {
  if (e instanceof EmptyError) return `${f.name} is empty.`
  if (e instanceof OfficeError) return e.message
  if (e instanceof TooManyPagesError) return `${f.name} says it has ${e.pages.toLocaleString('en')} pages, more than Cornerfold can open (the limit is ${MOST_PAGES.toLocaleString('en')}). Split it in another program first.`
  if (e instanceof ImageTooLargeError) return `${f.name} is ${Math.round(e.pixels / 1e6)} megapixels, more than Cornerfold can open safely here (the limit is ${Math.round(e.limit / 1e6)}). Make it smaller first and add it again.`
  if (e instanceof UnsupportedProtectionError) return `${f.name} uses a kind of protection Cornerfold can’t open, such as one that needs a certificate.`
  if (e instanceof UnsupportedImageError)
    return e.missing
      ? `The part of Cornerfold that opens iPhone photos (HEIC) couldn’t be loaded. It is fetched from this site the first time one is added, so check your connection, then add ${f.name} again.`
      : e.heic
      ? `${f.name} couldn’t be opened as a HEIC photo. It may be damaged. Share it as a JPEG instead and add that.`
      : `${f.name} is in an image format this browser can’t open. Try a JPEG or PNG.`
  if (e instanceof EngineError) return 'Cornerfold was updated while this tab was open. Reload the page, then add your files again.'
  return `Couldn’t read ${f.name}. It is damaged beyond what Cornerfold can repair, or it isn’t really a PDF.`
}


/**
 * PNGs go in as they are (the PDF writer keeps only their pixels). An upright JPEG goes in without being
 * re-encoded, but first loses the hidden details a photo carries: camera, date, GPS location, previews and
 * comments. Rotated phone photos (EXIF orientation), JPEGs that can't be cleaned that way, and other formats
 * are redrawn upright, which drops those details too.
 */
/** Whether a picture has see-through parts, judged from a small copy of it. */
function hasTransparency(bmp: ImageBitmap) {
  const scale = Math.min(1, 256 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * scale))
  c.height = Math.max(1, Math.round(bmp.height * scale))
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  const alpha = ctx.getImageData(0, 0, c.width, c.height).data
  c.width = c.height = 0
  for (let i = 3; i < alpha.length; i += 4) if (alpha[i] < 250) return true
  return false
}

/** A picture as a PNG or JPEG without hidden details, whatever it was: for pages, and for logos and pictures put on them. */
export async function normalizeImage(f: File) {
  const buf = await f.arrayBuffer()
  // The size is in the file's header, so a picture that claims to be enormous is refused before anything is decoded,
  // and the ones that are let through take turns, so only a few million pixels are being decoded at any moment.
  const pixels = admit(new Uint8Array(buf)) ?? UNKNOWN_PICTURE_PIXELS
  return decodeBudget.use(pixels, () => decodeImage(f, buf))
}

async function decodeImage(f: File, buf: ArrayBuffer) {
  const type = imageType(f)
  const jpeg = type === 'image/jpeg'
  const png = type === 'image/png'
  const cleaned = jpeg ? stripJpegMetadata(new Uint8Array(buf)) : null

  if (png || (cleaned && jpegOrientation(buf) <= 1)) {
    const bmp = await createImageBitmap(new Blob([buf], { type }))
    const { width, height } = bmp
    bmp.close()
    return { bytes: cleaned ?? new Uint8Array(buf), mime: type as 'image/png' | 'image/jpeg', width, height }
  }

  const bmp = await decodePicture(new Blob([buf], { type }))
  const canvas = document.createElement('canvas')
  let keepAlpha = false
  try {
    // Other formats (WebP, AVIF, GIF, BMP) become JPEG, as a photo saved as PNG would be many times larger,
    // unless they have see-through parts, which only PNG keeps. An animated GIF gives its first frame.
    keepAlpha = !jpeg && hasTransparency(bmp)
    canvas.width = bmp.width
    canvas.height = bmp.height
    const ctx = canvas.getContext('2d')!
    if (!keepAlpha) {
      ctx.fillStyle = '#fff' // anything faintly see-through sits on white paper, not black
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(bmp, 0, 0)
  } finally {
    bmp.close() // whether or not drawing worked
  }
  const mime = keepAlpha ? 'image/png' : 'image/jpeg'
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Encode failed'))), mime, 0.92))
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: mime as 'image/png' | 'image/jpeg', width: canvas.width, height: canvas.height }
}

export function jpegOrientation(buf: ArrayBuffer): number {
  try {
    const v = new DataView(buf)
    if (v.getUint16(0) !== 0xffd8) return 1
    let off = 2
    while (off + 4 < v.byteLength) {
      const marker = v.getUint16(off)
      if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) {
        const tiff = off + 10
        const little = v.getUint16(tiff) === 0x4949
        const ifd = tiff + v.getUint32(tiff + 4, little)
        const count = v.getUint16(ifd, little)
        for (let i = 0; i < count; i++) {
          const entry = ifd + 2 + i * 12
          if (v.getUint16(entry, little) === 0x0112) return v.getUint16(entry + 8, little)
        }
        return 1
      }
      if ((marker & 0xff00) !== 0xff00) return 1
      off += 2 + v.getUint16(off + 2)
    }
  } catch {
    /* malformed header: treat as upright */
  }
  return 1
}
