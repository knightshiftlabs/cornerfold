// Loading a PDF the way readers see it. A PDF can be saved again and again by appending updates to the end of the
// file, and an update can delete an object: its index then marks that object as free. Every reader treats a free
// object as gone, so the preview shows the page without it. The PDF writer the engine uses (pdf-lib) keeps such
// objects on purpose (it needs them to append updates of its own), so a page that still points at one would come
// back in the export with the deleted content on it. Loading through here applies the file's own deletions first,
// so what is exported is what the person saw.
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFXRefStreamParser } from '@cantoo/pdf-lib'
import { unzlibSync } from 'fflate'

type LoadOptions = Parameters<typeof PDFDocument.load>[1]

// Copying pages from one document to another (every export, split and compression does) clones each stream, and
// pdf-lib's clone copies the stream's bytes. For a scanned file that is a second copy of every photo, held at the
// same time as the first. Nothing changes a stream's bytes in place (pdf-lib replaces them with updateContents, and
// Cornerfold only ever adds or replaces streams), so the copy can share them: same output, about one file-size
// less memory per export.
//
// Reading a file is the same: pdf-lib copies every stream out of the file's bytes, which are kept anyway. Its byte
// reader isn't exported, so it is reached through a parser made for one byte, and made to hand out views of the
// file instead of copies. The views keep the file's bytes alive, which the engine does anyway while a file is open.
const ByteStream = (PDFObjectParser.forBytes(new Uint8Array(1), PDFContext.create()) as unknown as { bytes: { constructor: { prototype: { bytes: Uint8Array; slice(s: number, e: number): Uint8Array } } } }).bytes.constructor
ByteStream.prototype.slice = function (start, end) {
  return this.bytes.subarray(start, end)
}
PDFRawStream.prototype.clone = function (this: PDFRawStream, context) {
  return PDFRawStream.of(this.dict.clone(context), this.contents, this.transform)
}

// The library also lists every entry of an index stream while reading a file, and then uses none of them. It takes the
// number and size of the entries from the file as they are, so a damaged or hostile one saying "a hundred billion"
// kept it counting until the job's time limit. Leaving the list out changes nothing else.
PDFXRefStreamParser.prototype['parseEntries' as never] = (() => []) as never

/** PDFDocument.load, then the file's own deletions applied (see above). */
export async function loadPdf(bytes: Uint8Array, options: LoadOptions = {}) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ...options })
  const deleted = deletedObjectNumbers(doc, bytes)
  if (deleted.size) for (const [ref] of doc.context.enumerateIndirectObjects()) if (deleted.has(ref.objectNumber)) doc.context.delete(ref)
  return doc
}

/**
 * The file as a string with one character per byte, for the searches below. Bytes above 127 become "?": only the
 * plain-ASCII words of the file's structure are searched for. TextDecoder('latin1') is really windows-1252, which
 * turns some bytes into characters above 255 and so makes a string twice the file's size.
 */
export function asciiText(bytes: Uint8Array) {
  const parts: string[] = []
  const CHUNK = 0x8000
  const buf = new Uint8Array(CHUNK)
  for (let at = 0; at < bytes.length; at += CHUNK) {
    const part = bytes.subarray(at, at + CHUNK)
    for (let i = 0; i < part.length; i++) buf[i] = part[i] < 128 ? part[i] : 63
    parts.push(String.fromCharCode.apply(null, buf.subarray(0, part.length) as unknown as number[]))
  }
  return parts.join('')
}

const cache = new WeakMap<Uint8Array, Set<number>>()

/**
 * The objects an update in the file deleted after they were written. Each index section is read where it sits in the
 * file. An object counts as deleted only when the last entry for it marks it free and that entry comes after the
 * object itself in the file, which is what an appended update that deletes it looks like. Anything less clear (an
 * object packed in an object stream, or the out-of-order index at the start of a linearized file) is left as pdf-lib
 * read it.
 */
export function deletedObjectNumbers(doc: PDFDocument, bytes: Uint8Array): Set<number> {
  const known = cache.get(bytes)
  if (known) return known
  const text = asciiText(bytes)
  const last = new Map<number, { at: number; free: boolean }>()
  const note = (num: number, at: number, free: boolean) => {
    const seen = last.get(num)
    if (!seen || at >= seen.at) last.set(num, { at, free })
  }

  // Classic index tables: "xref", then subsections of "first count", each followed by entries ending in n or f.
  const table = /(?<![A-Za-z])xref\s+/g
  const head = /(\d+)\s+(\d+)[ \t]*[\r\n]+/y
  const row = /\s*\d{10}\s+\d{5}\s+([nf])/y
  for (let m; (m = table.exec(text)); ) {
    const at = m.index
    head.lastIndex = table.lastIndex
    for (let sub; (sub = head.exec(text)); ) {
      const first = Number(sub[1])
      const count = Number(sub[2])
      row.lastIndex = head.lastIndex
      let i = 0
      for (let r; i < count && (r = row.exec(text)); i++) note(first + i, at, r[1] === 'f')
      if (i < count) break // a damaged table: keep what was read
      head.lastIndex = row.lastIndex
      while (head.lastIndex < text.length && /\s/.test(text[head.lastIndex])) head.lastIndex++
    }
  }

  // Index streams (PDF 1.5 and later). pdf-lib's own reader skips the predictors these are usually stored with, so
  // they are decoded here.
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of('Type')) !== PDFName.of('XRef')) continue
    const at = text.lastIndexOf(`${ref.objectNumber} ${ref.generationNumber} obj`)
    if (at < 0) continue
    try {
      for (const e of xrefStreamEntries(obj)) note(e.num, at, e.free)
    } catch {
      // An index stream that cannot be read adds nothing.
    }
  }

  // Where each object was last written out in full ("12 0 obj").
  const written = new Map<number, number>()
  const header = /(?<!\d)(\d+)\s+\d+\s+obj\b/g
  for (let h; (h = header.exec(text)); ) written.set(Number(h[1]), h.index)

  const deleted = new Set<number>()
  for (const [num, { at, free }] of last) {
    const w = written.get(num)
    if (free && num !== 0 && w !== undefined && w < at) deleted.add(num)
  }
  cache.set(bytes, deleted)
  // A regular expression remembers the last text it searched (RegExp.lastMatch and friends), which would keep this
  // file-sized string alive for as long as the engine runs. One small search lets it go.
  ;/./.exec('.')
  return deleted
}

const num = (dict: PDFDict, key: string) => dict.lookup(PDFName.of(key), PDFNumber)?.asNumber()

/** The entries of an index stream: which object numbers it lists, and whether each is free (type 0). */
export function xrefStreamEntries(stream: PDFRawStream): { num: number; free: boolean }[] {
  const { dict } = stream
  const filter = dict.lookup(PDFName.of('Filter'))
  const filters = filter instanceof PDFArray ? filter.asArray() : filter ? [filter] : []
  if (filters.some((f) => f !== PDFName.of('FlateDecode'))) return [] // never seen in practice; not guessed at
  let data = filters.length ? unzlibSync(stream.getContents()) : stream.getContents()
  const W = dict.lookup(PDFName.of('W'), PDFArray).asArray().map((w) => (w as PDFNumber).asNumber())
  const width = W.reduce((a, b) => a + b, 0)
  if (width < 1 || W.some((w) => !Number.isInteger(w) || w < 0)) return []
  const parms = dict.lookup(PDFName.of('DecodeParms'))
  const predictor = parms instanceof PDFDict ? num(parms, 'Predictor') ?? 1 : 1
  if (predictor >= 10) data = unpredictPng(data, parms instanceof PDFDict ? num(parms, 'Columns') ?? width : width)
  else if (predictor !== 1) return []
  const index = dict.lookup(PDFName.of('Index'))
  const ranges = index instanceof PDFArray ? index.asArray().map((n) => (n as PDFNumber).asNumber()) : [0, num(dict, 'Size') ?? 0]
  const read = (at: number, n: number) => {
    let v = 0
    for (let i = 0; i < n; i++) v = v * 256 + data[at + i]
    return v
  }
  const out: { num: number; free: boolean }[] = []
  let row = 0
  for (let r = 0; r + 1 < ranges.length; r += 2) {
    for (let i = 0; i < ranges[r + 1]; i++, row++) {
      const at = row * width
      if (at + width > data.length) return out
      const type = W[0] === 0 ? 1 : read(at, W[0])
      out.push({ num: ranges[r] + i, free: type === 0 })
    }
  }
  return out
}

/** Undoes the PNG predictors (a filter byte before each row): none, sub, up, average and Paeth. */
function unpredictPng(data: Uint8Array, columns: number) {
  if (!Number.isInteger(columns) || columns < 1) return new Uint8Array(0)
  const stride = columns + 1
  const rows = Math.floor(data.length / stride)
  const out = new Uint8Array(rows * columns)
  for (let r = 0; r < rows; r++) {
    const kind = data[r * stride]
    for (let c = 0; c < columns; c++) {
      const x = data[r * stride + 1 + c]
      const left = c > 0 ? out[r * columns + c - 1] : 0
      const up = r > 0 ? out[(r - 1) * columns + c] : 0
      const upLeft = r > 0 && c > 0 ? out[(r - 1) * columns + c - 1] : 0
      let v = x
      if (kind === 1) v = x + left
      else if (kind === 2) v = x + up
      else if (kind === 3) v = x + ((left + up) >> 1)
      else if (kind === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft)
        v = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)
      }
      out[r * columns + c] = v & 0xff
    }
  }
  return out
}
