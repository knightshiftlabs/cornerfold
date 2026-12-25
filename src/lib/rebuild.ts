// Damaged PDFs, written out afresh. A PDF has an index saying where each of its parts is; when that is wrong, or the start
// or end of the file is missing (a download cut short), most readers give up. This one ignores the index, finds the
// parts by reading through the file, and puts together a new one. When the list of pages is gone too, every page that
// can still be found is gathered up. Runs in the engine's worker. (qpdf, which locks files here, can do this as well,
// but not in the build used here: its error handling was left out, and repairing depends on it.)
import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNumber, PDFParser, PDFRawStream, PDFRef, PDFWriter, type PDFContext, type PDFObject } from '@cantoo/pdf-lib'
import { asciiText } from './loadPdf'

const N = PDFName.of
/** What a page may leave to the page tree above it. */
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate']

export interface Rebuilt {
  bytes: Uint8Array
  pages: number
  /** Pages found whose words and drawings are gone. */
  empty: number
  /** The file's own list of pages was gone or incomplete, so some pages may be missing. */
  gathered: boolean
}

const utf8 = new TextEncoder()
const START = utf8.encode('%PDF-1.7\n')

/** Each numbered part of the file ("12 0 obj … endobj"), found by reading through it, with its ending put back if cut off. */
function partsOf(bytes: Uint8Array): Uint8Array[] {
  const text = asciiText(bytes)
  const out: Uint8Array[] = []
  const next = /(?<!\d)\d{1,10}\s{1,8}\d{1,5}\s{1,8}obj\b/g
  // A word that isn't there is looked for once, not once for every part.
  const gone = new Set<string>()
  const find = (word: string, from: number) => {
    if (gone.has(word)) return -1
    const at = text.indexOf(word, from)
    if (at < 0) gone.add(word)
    return at
  }
  for (let m; (m = next.exec(text)); ) {
    const start = m.index
    const from = next.lastIndex
    let end = find('endobj', from)
    let tail = ''
    const stream = text.slice(from, Math.min(from + 20_000, end < 0 ? text.length : end)).search(/\bstream\r?\n/)
    if (stream >= 0) {
      const close = find('endstream', from + stream)
      if (close < 0) [end, tail] = [text.length, '\nendstream\nendobj']
      else {
        end = find('endobj', close)
        if (end < 0 || end > close + 60) [end, tail] = [close + 9, '\nendobj']
        else end += 6
      }
    } else if (end < 0) {
      next.lastIndex = from
      const following = next.exec(text)
      ;[end, tail] = [following ? following.index : text.length, '\nendobj']
    } else end += 6
    out.push(utf8.encode('\n'), bytes.subarray(start, end), utf8.encode(`${tail}\n`))
    next.lastIndex = Math.max(end, from)
  }
  return out
}

const join = (parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) all.set(p, at), (at += p.length)
  return all
}
const parse = (parts: Uint8Array[]) => PDFParser.forBytesWithOptions(join([START, ...parts]), Infinity, false).parseDocument()

/** The file in `bytes` put together again, or null when no page with anything on it can be found. */
export async function rebuildPdf(bytes: Uint8Array): Promise<Rebuilt | null> {
  // What is left of a locked file can't be read without the parts that say how it was locked.
  if (/\/Encrypt\b/.test(asciiText(bytes))) return null
  const parts = partsOf(bytes)
  if (!parts.length) return null
  let ctx: PDFContext
  try {
    ctx = await parse(parts)
  } catch {
    // One part spoils the rest: each is tried alone, and only those that can be read are kept.
    const good: Uint8Array[] = []
    for (let i = 0; i < parts.length; i += 3) {
      const three = parts.slice(i, i + 3)
      if (await parse(three).then(() => true, () => false)) good.push(...three)
    }
    if (!good.length) return null
    ctx = await parse(good)
  }
  const typed = (o: PDFObject | undefined, type: string) => (o instanceof PDFDict && ctx.lookup(o.get(N('Type'))) === N(type) ? o : undefined)
  const at = (o: PDFObject | undefined) => ctx.lookup(o)

  // The order the file's own page tree gives, as far as it is still there, then any other pages as they come.
  const order: PDFRef[] = []
  const seen = new Set<string>()
  const add = (ref: PDFRef) => {
    if (!seen.has(String(ref))) seen.add(String(ref)), order.push(ref)
  }
  const visited = new Set<string>()
  const walk = (ref: PDFObject, depth: number) => {
    if (!(ref instanceof PDFRef) || depth > 60) return
    const node = at(ref)
    if (typed(node, 'Page')) {
      seen.add(String(ref))
      return void order.push(ref) // a list may name the same page twice, and means it
    }
    if (visited.has(String(ref))) return
    visited.add(String(ref))
    const kids = node instanceof PDFDict ? at(node.get(N('Kids'))) : undefined
    if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(k, depth + 1)
  }
  const objects = ctx.enumerateIndirectObjects()
  // The last list of contents in the file is the newest.
  const catalog = objects.filter(([, o]) => typed(o, 'Catalog')).at(-1)
  if (catalog) walk((catalog[1] as PDFDict).get(N('Pages'))!, 0)
  const listed = order.length
  const trees = objects.filter(([, o]) => typed(o, 'Pages'))
  if (!listed) for (const [ref, o] of trees) if (!at((o as PDFDict).get(N('Parent')))) walk(ref, 0)
  if (!listed) for (const [ref, o] of objects) if (typed(o, 'Page')) add(ref)
  if (!order.length) return null

  let empty = 0
  const treeRef = ctx.nextRef()
  for (const ref of order) {
    const page = ctx.lookup(ref, PDFDict)
    let above: PDFObject | undefined = at(page.get(N('Parent')))
    for (let hops = 0; above instanceof PDFDict && hops < 60; hops++) {
      for (const key of INHERITED) {
        const v = above.get(N(key))
        if (v && !page.has(N(key))) page.set(N(key), v)
      }
      above = at(above.get(N('Parent')))
    }
    const box = at(page.get(N('MediaBox')))
    if (!(box instanceof PDFArray) || box.size() !== 4 || !box.asArray().every((n) => at(n) instanceof PDFNumber)) page.set(N('MediaBox'), ctx.obj([0, 0, 595.28, 841.89]))
    if (!(at(page.get(N('Resources'))) instanceof PDFDict)) page.set(N('Resources'), ctx.obj({}))
    const contents = at(page.get(N('Contents')))
    const parts = (contents instanceof PDFArray ? contents.asArray().map(at) : [contents]).filter((s) => s instanceof PDFRawStream && s.contents.length)
    if (!parts.length) empty++
    page.set(N('Parent'), treeRef)
  }
  // Nothing on any page is not a rescue.
  if (empty === order.length) return null
  ctx.assign(treeRef, ctx.obj({ Type: 'Pages', Kids: order, Count: order.length }))
  // With its own list of pages, the file keeps its bookmarks, form and other extras; otherwise there is nothing to hang them on.
  if (listed) {
    const root = catalog![1] as PDFDict
    root.set(N('Pages'), treeRef)
    ctx.trailerInfo.Root = catalog![0]
  } else ctx.trailerInfo.Root = ctx.register(ctx.obj({ Type: 'Catalog', Pages: treeRef }))
  if (ctx.trailerInfo.Info && !at(ctx.trailerInfo.Info)) ctx.trailerInfo.Info = undefined
  // The old index, and the packed parts already unpacked, would only mislead a reader of the new file.
  for (const [ref, o] of objects) if (o instanceof PDFRawStream && [N('XRef'), N('ObjStm')].includes(o.dict.get(N('Type')) as PDFName)) ctx.delete(ref)
  // Pages the list names but that are not in the file: the list itself says how many there should be.
  const count = listed ? at((trees[0]?.[1] as PDFDict | undefined)?.get(N('Count'))) : undefined
  const short = count instanceof PDFNumber && trees.length === 1 && count.asNumber() > listed
  const write = () => PDFWriter.forContext(ctx, Infinity).serializeToBuffer()
  let made = await write()
  // Parts that couldn't be read are kept as they are, for a reader that may do better. But one cut off in the middle can
  // take in the part written after it, the list of pages even, so the result is read back, and they go if it did.
  const whole = await PDFDocument.load(made, { updateMetadata: false }).then((d) => d.getPageCount() === order.length).catch(() => false)
  if (!whole) {
    for (const [ref, o] of ctx.enumerateIndirectObjects()) if (o instanceof PDFInvalidObject) ctx.delete(ref)
    made = await write()
  }
  return { bytes: made, pages: order.length, empty, gathered: !listed || short }
}
