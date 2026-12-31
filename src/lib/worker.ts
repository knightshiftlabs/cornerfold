/// <reference lib="webworker" />
// Heavy lifting runs here so the UI never stutters while a 300-page PDF is being built.
import { drawSheets } from './sheetDraw'
import { rebuildPdf } from './rebuild'
import { disarm } from './disarm'
import { carryLayers, markLayers } from './layers'
import { allTagged, carryTags, drawTagged, type Drawn } from './tags'
import { unlockPdf } from './unlock'
import { DEFAULT_PAPER, placeImage, type Paper } from './paper'
import { applyStamps, type Stamps } from './stamp'
import { drawMarks, markContext } from './markDraw'
import { addFields, type FieldPlace } from './formMake'
import type { FieldValue, Mark, MarkImage } from './marks'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFObjectCopier, PDFRef, PDFString, degrees, type PDFImage, type PDFPage, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList } from '@cantoo/pdf-lib'
import { zipSync } from 'fflate'
import { checkZipBudget } from './exportBudget'
import type { DocDetails } from './details'
import { writeDetails } from './detailsWrite'
import { Compressor, PRESETS, budgetsFor, type Codec } from './compress'
import { plain } from './bytes'
import { loadPdf } from './loadPdf'
import { own } from './fileTrouble'
import { copyOnly } from './leftOut'
import { marksOn } from './actualText'
import { otherViews } from './otherViews'
import { carryStructure, dropUnreachable, pruneFields, type Placed } from './structure'
import { layOut } from './wordLayout'
import { setDeviceText } from './fieldText'
import { unsupportedCharacters } from './stampText'
import { addTextLayer, writeWords } from './ocrLayer'
import type { PlacedWord } from './placeWords'
import { searchFont } from './scriptText'
import { changeText, type TextChange } from './textEdit'
import type { Block, Setup } from './wordRead'
import type { OfficeKind } from './officeToPdf'

interface WorkerSource {
  id: string
  kind: 'pdf' | 'image'
  pageCount: number
  bytes: Uint8Array
  mime?: string
  width?: number
  height?: number
  /** A redacted page's picture: the page is exactly this size, whatever the paper setting. */
  pointSize?: [number, number]
  /** Words to write over a redacted page's picture as invisible text (lib/redact.ts). */
  words?: PlacedWord[]
  /** The file's name, for the bookmark grouping its pages when several files are merged. */
  name?: string
}
interface JobPage {
  sourceId: string
  index: number
  rotation: number
  /** Fill and sign: text, signatures, ticks and crosses on this page. */
  marks?: Mark[]
}

/** Everything that shapes a document beyond its pages: the paper for photos, and form answers. */
interface Recipe {
  paper: Paper
  /** Form answers, by file, then by the field's full name. */
  fields?: Record<string, Record<string, FieldValue>>
  /** Turn form fields into plain page content, so answers can't be changed. */
  flatten?: boolean
  /** Title, author, subject and keywords the person chose to add. None are written otherwise. */
  details?: DocDetails
}
const PLAIN: Recipe = { paper: DEFAULT_PAPER }

/** Pictures used by marks, such as signatures, sent with each job that needs them. */
const markImages = new Map<string, MarkImage>()

const sources = new Map<string, WorkerSource>()
const parsed = new Map<string, Promise<PDFDocument>>()
const normalize = (deg: number) => ((deg % 360) + 360) % 360

function loadSource(id: string) {
  let doc = parsed.get(id)
  if (!doc) {
    const s = sources.get(id)
    if (!s) throw new Error('Source missing in worker')
    doc = loadPdf(s.bytes)
    parsed.set(id, doc)
  }
  return doc
}

/** How far the job has come, from 0 to 1, told to the page as it goes. Set for each job; between jobs it goes nowhere. */
let tell: (part: number) => void = () => {}

async function build(pages: JobPage[], recipe: Recipe = PLAIN) {
  return (await assemble(pages, recipe)).save()
}

/** The pages in order, as a document that can still be drawn on before it is saved. */
/**
 * A file's document, with its form answers filled in when there are any. Filling changes the document, so it
 * is done on a fresh copy, never on the one kept for later jobs.
 */
async function sourceFor(id: string, recipe: Recipe) {
  const answers = recipe.fields?.[id]
  if (!answers || !Object.keys(answers).length) return loadSource(id)
  const s = sources.get(id)
  if (!s) throw new Error('Source missing in worker')
  const doc = await loadPdf(s.bytes)
  await fillForm(doc, answers)
  return doc
}

/** Sets each answered field. Answers for fields the file doesn't have are ignored. */
async function fillForm(doc: PDFDocument, answers: Record<string, FieldValue>) {
  const form = doc.getForm()
  for (const field of form.getFields()) {
    const value = own(answers, field.getName())
    if (value === undefined) continue
    if (field instanceof PDFTextField) {
      const text = String(value)
      // Answers in scripts the form's font can't write get their look drawn with the device's fonts.
      if (unsupportedCharacters(text.replace(/\n/g, '')).length) await setDeviceText(doc, field, text)
      else field.setText(text)
    }
    else if (field instanceof PDFCheckBox) (value === true ? field.check() : field.uncheck())
    else if ((field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList) && typeof value === 'string' && value) {
      // Some PDFs name each radio option; others store options by position, and pdf.js then reports "0", "1".
      const options = field.getOptions()
      const chosen = options.includes(value) ? value : /^\d+$/.test(value) ? options[Number(value)] : undefined
      if (chosen === undefined) continue
      field.select(chosen)
      if (!(field instanceof PDFRadioGroup) && unsupportedCharacters(chosen).length) await setDeviceText(doc, field, chosen)
    }
  }
  // Redraw what each field shows now. The library otherwise does this only when a document is saved, and this
  // one never is: its pages are copied, so they would carry the old look, and locking would bake that in.
  form.updateFieldAppearances()
}

async function assemble(pages: JobPage[], recipe: Recipe) {
  // No producer/creator stamps, and source metadata (author, etc.) is not carried over.
  const out = await PDFDocument.create({ updateMetadata: false })
  writeDetails(out, recipe.details)

  // Copy each source's pages in one call so shared fonts and images are embedded once.
  const wanted = new Map<string, number[]>()
  for (const p of pages) {
    if (sources.get(p.sourceId)?.kind !== 'pdf') continue
    if (!wanted.has(p.sourceId)) wanted.set(p.sourceId, [])
    wanted.get(p.sourceId)!.push(p.index)
  }
  const copies = new Map<string, PDFPage[]>()
  const docsUsed = new Map<string, PDFDocument>()
  // Copying is the first half of the way, drawing on the pages brings it to four fifths, and the rest is writing the file.
  let brought = 0
  for (const [sid, indices] of wanted) {
    const src = await sourceFor(sid, recipe)
    docsUsed.set(sid, src)
    markLayers(src) // so that a hidden layer is still hidden in the new file
    const copied = await copyOnly(out, src, indices)
    indices.forEach((ix, i) => {
      const k = `${sid}:${ix}`
      if (!copies.has(k)) copies.set(k, [])
      copies.get(k)!.push(copied[i])
    })
    tell(((brought += indices.length) / pages.length) * 0.5)
  }

  const images = new Map<string, PDFImage>()
  let marking: ReturnType<typeof markContext> | undefined
  const ctx = async () => {
    marking ??= markContext(out, markImages)
    await marking.ready
    return marking
  }
  const placed: Placed[] = []
  // Answers locked into the page, and pages turned into pictures by a redaction, have no tags to match, so those files get none.
  const taggable = !recipe.flatten && !pages.some((p) => p.sourceId.startsWith('redacted-')) && allTagged(pages.map((p) => (docsUsed.has(p.sourceId) ? { doc: docsUsed.get(p.sourceId)!, index: p.index } : undefined)))
  const drawn: Drawn[] = []
  const fields: FieldPlace[] = []
  for (const [i, p] of pages.entries()) {
    tell(0.5 + (i / pages.length) * 0.3)
    const s = sources.get(p.sourceId)!
    let page: PDFPage
    if (s.kind === 'pdf') {
      page = out.addPage(copies.get(`${p.sourceId}:${p.index}`)!.shift()!)
      placed.push({ page, from: { id: s.id, doc: docsUsed.get(s.id)!, index: p.index, name: s.name ?? 'Document' } })
    } else {
      let img = images.get(s.id)
      if (!img) {
        img = s.mime === 'image/jpeg' ? await out.embedJpg(s.bytes) : await out.embedPng(s.bytes)
        images.set(s.id, img)
      }
      // 96 dpi pixels to PDF points, then onto the paper chosen for photos
      const { page: size, box } = s.pointSize ? { page: s.pointSize, box: { x: 0, y: 0, width: s.pointSize[0], height: s.pointSize[1] } } : placeImage(s.width! * 0.75, s.height! * 0.75, recipe.paper)
      page = out.addPage(size)
      page.drawImage(img, box)
      if (s.words?.length) writeWords(page, searchFont(out), s.words)
      placed.push({ page })
    }
    // Marks go on before Cornerfold's own turn, so they turn with the page's content.
    const marks = p.marks?.filter((m) => m.kind !== 'field' || (fields.push({ page, mark: m, turned: normalize(page.getRotation().angle) }), false))
    if (marks?.length) {
      if (taggable) {
        for (const m of marks) {
          const d = await drawTagged(page, m, async () => drawMarks(page, [m], await ctx()))
          if (d) drawn.push(d)
        }
      } else await drawMarks(page, marks, await ctx())
    }
    if (normalize(p.rotation)) page.setRotation(degrees(normalize(page.getRotation().angle + p.rotation)))
  }
  // Links, bookmarks, page labels and attached files, rebuilt for the pages that are here. A redacted page arrives
  // as a picture (lib/redact.ts); bookmark titles and attachments could hold what it covered, so then neither is kept.
  carryStructure(out, placed, { redacted: pages.some((p) => p.sourceId.startsWith('redacted-')) })
  await rebuildForm(out, [...wanted.keys()])
  pruneFields(out)
  if (recipe.flatten) out.getForm().flatten()
  // Fields made here come last: locking the answers above is not meant for the blanks someone else will fill in, and
  // none of the fields the pages brought is renamed to make room for them.
  const made = fields.length ? await addFields(out, fields) : []
  carryTags(out, taggable ? placed : [], drawn, made)
  disarm(out)
  // Nothing from a page that isn't in this file stays in it, even where nothing points to it any more.
  dropUnreachable(out)
  carryLayers(out)
  return out
}

/** A page's size as it is seen, in points: turned pages have their width and height swapped. */
async function visualSize(p: JobPage): Promise<[number, number]> {
  const s = sources.get(p.sourceId)
  if (!s) throw new Error('Source missing in worker')
  let width = s.pointSize?.[0] ?? (s.width ?? 0) * 0.75
  let height = s.pointSize?.[1] ?? (s.height ?? 0) * 0.75
  let turn = p.rotation
  if (s.kind === 'pdf') {
    const page = (await loadSource(s.id)).getPage(p.index)
    ;({ width, height } = page.getSize())
    turn += page.getRotation().angle
  }
  return normalize(turn) % 180 ? [height, width] : [width, height]
}

const A4: [number, number] = [595.28, 841.89]

/** An empty page, the same size as the page it will sit next to (A4 when there is none). */
async function blankPage(like: JobPage | undefined) {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.addPage(like ? await visualSize(like) : A4)
  return doc.save()
}

/**
 * Splits pages into consecutive parts that each stay under `maxBytes`. A page on its own is a safe upper
 * limit for what it adds to a part (parts share fonts and images, so they come out smaller than the sum),
 * which keeps every part under the limit without building each one twice. A page that is over the limit
 * by itself gets a part of its own.
 */
async function packBySize(pages: JobPage[], maxBytes: number, recipe: Recipe) {
  const groups: number[][] = []
  let current: number[] = []
  let size = 0
  let oversize = 0
  for (let i = 0; i < pages.length; i++) {
    const alone = (await build([pages[i]], recipe)).length
    if (alone > maxBytes) oversize++
    if (current.length && size + alone > maxBytes) {
      groups.push(current)
      current = []
      size = 0
    }
    current.push(i)
    size += alone
  }
  if (current.length) groups.push(current)
  return { groups, oversize }
}

/**
 * Copying pages brings their form fields along, but not the document-level form that makes
 * them editable. Rebuild it from the fields that actually landed in the output.
 */
async function rebuildForm(out: PDFDocument, sourceIds: string[]) {
  const N = PDFName.of
  const roots: PDFRef[] = []
  const seen = new Set<string>()
  for (const page of out.getPages()) {
    const annots = page.node.lookup(N('Annots'))
    if (!(annots instanceof PDFArray)) continue
    for (let i = 0; i < annots.size(); i++) {
      const first = annots.get(i)
      if (!(first instanceof PDFRef)) continue
      const widget = out.context.lookup(first)
      if (!(widget instanceof PDFDict) || widget.get(N('Subtype'))?.toString() !== '/Widget') continue
      // Climb to the top of the field tree; that's what the form lists.
      let ref: PDFRef = first
      let node: PDFDict = widget
      for (let hops = 0; hops < 32; hops++) {
        const parent = node.get(N('Parent'))
        if (!(parent instanceof PDFRef)) break
        const next = out.context.lookup(parent)
        if (!(next instanceof PDFDict)) break
        ref = parent
        node = next
      }
      const key = `${ref.objectNumber} ${ref.generationNumber}`
      if (!seen.has(key)) {
        seen.add(key)
        roots.push(ref)
      }
    }
  }
  if (!roots.length) return

  // Fields that share a name are one field to a PDF viewer: typing in one changes the other. Two copies of the
  // same form (two applicants, say) must stay independent, so later ones get a number: name, name_2, name_3.
  const used = new Set<string>()
  for (const ref of roots) {
    const field = out.context.lookup(ref)
    if (!(field instanceof PDFDict)) continue
    const title = field.get(N('T'))
    const name = title instanceof PDFString || title instanceof PDFHexString ? title.decodeText() : undefined
    if (name === undefined) continue
    let unique = name
    for (let n = 2; used.has(unique); n++) unique = `${name}_${n}`
    used.add(unique)
    if (unique !== name) field.set(N('T'), PDFHexString.fromText(unique))
  }

  const form = out.context.obj({ Fields: roots })
  // Carry over the first source form's default appearance and fonts, so fields stay editable.
  for (const sid of sourceIds) {
    const src = await loadSource(sid)
    const acro = src.catalog.lookup(N('AcroForm'))
    if (!(acro instanceof PDFDict)) continue
    const copier = PDFObjectCopier.for(src.context, out.context)
    for (const k of ['DA', 'Q', 'NeedAppearances']) {
      const v = acro.get(N(k))
      if (v) form.set(N(k), copier.copy(v))
    }
    // Only what answers are written with. Some programs list every drawing in the file here too.
    const shared = src.context.lookup(acro.get(N('DR')))
    if (shared instanceof PDFDict) {
      const resources = out.context.obj({}) as PDFDict
      for (const k of ['Font', 'Encoding', 'ProcSet']) {
        const v = shared.get(N(k))
        if (v) resources.set(N(k), copier.copy(v))
      }
      form.set(N('DR'), resources)
    }
    break
  }
  out.catalog.set(N('AcroForm'), out.context.register(form))
}

// ---- Compression ----

const browserCodec: Codec<ImageBitmap> = {
  decodeJpeg: (bytes) => createImageBitmap(new Blob([plain(bytes)], { type: 'image/jpeg' })),
  fromRGBA: (rgba, w, h) => createImageBitmap(new ImageData(plain(rgba), w, h)),
  async encodeJpeg(src, w, h, quality) {
    const canvas = new OffscreenCanvas(w, h)
    try {
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src, 0, 0, w, h)
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
      return new Uint8Array(await blob.arrayBuffer())
    } finally {
      canvas.width = canvas.height = 0 // give the canvas's pixels back now, not whenever the browser next collects garbage
    }
  },
  release: (bitmap) => bitmap.close(),
}

/** One compression session per page arrangement, so presets and size targets reuse decoded images. */
let session: { key: string; compressor: Promise<Compressor<ImageBitmap>> } | null = null

/** Ends the current session and frees the pictures it was keeping. */
function endSession() {
  const old = session
  session = null
  old?.compressor.then((c) => c.dispose(), () => {})
}

function compressorFor(pages: JobPage[], recipe: Recipe) {
  const key = JSON.stringify([pages, recipe, [...new Set(pages.flatMap((p) => p.marks ?? []).flatMap((m) => (m.kind === 'image' ? [m.imageId] : [])))]])
  if (session?.key !== key) {
    endSession()
    const compressor = (async () => {
        // A single, untouched PDF is compressed as-is, which keeps its bookmarks and form fields.
        const first = sources.get(pages[0]?.sourceId)
        const untouched =
          first?.kind === 'pdf' &&
          pages.length === first.pageCount &&
          pages.every((p, i) => p.sourceId === first.id && p.index === i && normalize(p.rotation) === 0 && !p.marks?.length) &&
          !recipe.flatten &&
          !recipe.details && // details are written into a rebuilt copy, as every other export does
          !Object.keys(recipe.fields?.[first.id] ?? {}).length
        const base = untouched ? first.bytes : await build(pages, recipe)
        const c = new Compressor(base, browserCodec, budgetsFor((navigator as { deviceMemory?: number }).deviceMemory), recipe.details)
        await c.init()
        return c
      })()
    // If it can't be set up, forget it, so asking again starts afresh instead of repeating the same failure.
    compressor.catch(() => {
      if (session?.compressor === compressor) session = null
    })
    session = { key, compressor }
  }
  return session!.compressor
}

self.onmessage = async (e: MessageEvent) => {
  if (e.data.op === 'forget') {
    for (const sid of e.data.ids as string[]) {
      sources.delete(sid)
      parsed.delete(sid)
    }
    endSession()
    return
  }
  if (e.data.op === 'text-layer') {
    const { id, bytes, layers } = e.data as { id: number; bytes: Uint8Array; layers: PlacedWord[][] }
    try {
      const layered = await addTextLayer(bytes, layers, (b) => loadPdf(b))
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, layered }, [layered.buffer])
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (e.data.op === 'unlock-office') {
    const { id, bytes, password } = e.data as { id: number; bytes: Uint8Array; password: string }
    try {
      const { unlockOffice } = await import('./officeLock')
      const opened = await unlockOffice(bytes, password)
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, opened }, opened.status === 'ok' ? [opened.bytes.buffer] : [])
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (e.data.op === 'archive') {
    const { id, bytes, fonts } = e.data as { id: number; bytes: Uint8Array; fonts: Parameters<typeof import('./archive').toArchive>[1] }
    try {
      const { toArchive } = await import('./archive')
      const archived = await toArchive(await loadPdf(bytes), fonts, crypto.randomUUID().replace(/-/g, ''))
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, archived }, archived.status === 'ok' ? [archived.bytes.buffer] : [])
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (e.data.op === 'edit-text') {
    const { id, bytes, change } = e.data as { id: number; bytes: Uint8Array; change: TextChange }
    try {
      const doc = await loadPdf(bytes)
      const done = await changeText(doc, 0, change)
      const edited = done.status === 'ok' ? { ...done, bytes: await doc.save() } : done
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, edited }, edited.status === 'ok' ? [edited.bytes.buffer] : [])
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (e.data.op === 'rebuild') {
    const { id, bytes } = e.data as { id: number; bytes: Uint8Array }
    const rebuilt = await rebuildPdf(bytes).catch(() => null)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, rebuilt }, rebuilt ? [rebuilt.bytes.buffer] : [])
    return
  }
  if (e.data.op === 'layout') {
    const { id, blocks, setup } = e.data as { id: number; blocks: Block[]; setup: Setup }
    try {
      const word = await layOut(blocks, setup)
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, word }, [word.bytes.buffer])
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (e.data.op === 'office') {
    const { id, kind, bytes, name } = e.data as { id: number; kind: OfficeKind; bytes: Uint8Array; name: string }
    try {
      const { officeToPdf } = await import('./officeToPdf')
      const office = await officeToPdf(kind, bytes, name)
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, office }, [office.bytes.buffer])
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (e.data.op === 'unlock') {
    const { id, bytes, password } = e.data as { id: number; bytes: Uint8Array; password: string }
    try {
      const unlock = await unlockPdf(bytes, password)
      const transfer = unlock.status === 'ok' ? [unlock.bytes.buffer] : []
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, unlock }, transfer)
    } catch (err) {
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  const { id, op, name, pages, sources: incoming, options, watched } = e.data as {
    id: number
    op: 'merge' | 'split' | 'compress' | 'blank' | 'stamp' | 'views' | 'marks'
    name: string
    pages: JobPage[]
    sources: WorkerSource[]
    /** Someone is watching how far it has come (the Export button). */
    watched?: boolean
    options?: { preset?: keyof typeof PRESETS; target?: number; groups?: number[][]; hidden?: number[]; maxBytes?: number; paper?: Paper; stamps?: Stamps; fields?: Recipe['fields']; flatten?: boolean; images?: MarkImage[]; details?: DocDetails }
  }
  const recipe: Recipe = { paper: options?.paper ?? DEFAULT_PAPER, fields: options?.fields, flatten: options?.flatten, details: options?.details }
  // Each job brings the signatures its pages use, so the engine holds only those, never ones from earlier jobs.
  markImages.clear()
  for (const img of options?.images ?? []) markImages.set(img.id, img)
  for (const s of incoming) sources.set(s.id, s)
  let told = 0
  const report = (part: number) => {
    if (part < told + 0.02) return // fifty steps are plenty, however many pages there are
    told = part
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, part })
  }
  tell = watched ? report : () => {}
  try {
    let files: { name: string; bytes: Uint8Array }[]
    let stats: { original: number; size: number; met: boolean } | undefined
    let info: { parts: number; oversize: number } | undefined
    let views: number[] | undefined
    let marks: ReturnType<typeof marksOn> | undefined
    if (op === 'marks') {
      files = []
      marks = marksOn(await loadSource(pages[0].sourceId), pages[0].index)
    } else if (op === 'views') {
      files = []
      views = otherViews(await loadSource(pages[0].sourceId), options?.hidden ?? [], pages.map((p) => p.index))
    } else if (op === 'blank') {
      files = [{ name, bytes: await blankPage(pages[0]) }]
    } else if (op === 'stamp') {
      const doc = await assemble(pages, recipe)
      await applyStamps(doc, options?.stamps ?? {})
      if (options?.stamps?.sheets) await drawSheets(doc, options.stamps.sheets)
      files = [{ name, bytes: await doc.save() }]
    } else if (op === 'compress') {
      const c = await compressorFor(pages, recipe)
      let bytes: Uint8Array
      let met = true
      if (options?.target) ({ bytes, met } = await c.fitUnder(options.target))
      else bytes = await c.run(PRESETS[options?.preset ?? 'balanced'])
      // Always send a copy: transferring would detach buffers the session keeps for reuse.
      bytes = bytes.slice()
      files = [{ name, bytes }]
      stats = { original: c.source.length, size: bytes.length, met }
    } else if (op === 'merge') {
      files = [{ name, bytes: await build(pages, recipe) }]
    } else {
      // One PDF per page by default; or one per group of pages; or as many pages per part as fit under a size.
      let groups = options?.groups ?? pages.map((_, i) => [i])
      let oversize = 0
      if (options?.maxBytes) ({ groups, oversize } = await packBySize(pages, options.maxBytes, recipe))
      const single = groups.every((g) => g.length === 1)
      const width = Math.max(2, String(groups.length).length)
      const entries: Record<string, Uint8Array> = {}
      let made = 0
      for (let i = 0; i < groups.length; i++) {
        const label = `${single ? 'p' : 'part-'}${String(i + 1).padStart(width, '0')}`
        const part = await build(groups[i].map((ix) => pages[ix]), recipe)
        entries[`${name}-${label}.pdf`] = part
        made += part.length
        // Stop as soon as it is clear the ZIP will not fit in memory, not after all the parts are built.
        checkZipBudget(i + 1, groups.length, made, 'Split into fewer, larger parts, or compress the file first.')
      }
      // PDFs are already compressed; store them as-is for speed.
      files = [{ name: `${name}-${single ? 'pages' : 'parts'}.zip`, bytes: zipSync(entries, { level: 0 }) }]
      info = { parts: groups.length, oversize }
    }
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, files, stats, info, views, marks }, files.map((f) => f.bytes.buffer))
  } catch (err) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  } finally {
    tell = () => {}
  }
}
