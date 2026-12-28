// Pages that aren't in an export (deleted, split off, or redacted, which are replaced by a picture) must leave nothing
// behind in it. Copying a page copies whatever it points at, and pages point at each other in many ways: a button that
// jumps to another page, a reply to a note on one, an article that runs across several, or one list of drawings that
// all pages share. Any of those would bring a page left out along, unseen in the new file but there to be found.
//
// So this doesn't look for such pointers. While pages are copied, every page left out is emptied, with its notes and
// fields, and whatever points at one finds nothing there. Then what the copied pages carry but don't use is taken off.
// None of it happens when every page of a file is copied: then there is nothing to keep back.
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFObjectCopier, PDFPage, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream,
  type PDFObject,
} from '@cantoo/pdf-lib'
import { Unzlib } from 'fflate'

const N = PDFName.of
const [CONTENTS, ANNOTS] = [N('Contents'), N('Annots')] // looked up for every page of a file, for every part it is split into
const listOf = (doc: PDFDocument, o: PDFObject | undefined): PDFObject[] => {
  const v = doc.context.lookup(o)
  return v instanceof PDFArray ? v.asArray() : []
}

/** The numbered parts that belong to one page: itself, its content and its notes and fields. */
function partsOf(doc: PDFDocument, page: PDFPage): PDFRef[] {
  const contents = page.node.get(CONTENTS)
  const parts = [page.ref]
  for (const o of [contents, ...listOf(doc, contents), ...listOf(doc, page.node.get(ANNOTS))]) if (o instanceof PDFRef) parts.push(o)
  return parts
}

/** Copies these pages of a file, and nothing of its other pages. Returns them in the order asked for. */
export async function copyOnly(out: PDFDocument, src: PDFDocument, indices: readonly number[]): Promise<PDFPage[]> {
  const pages = src.getPages()
  const wanted = new Set(indices)
  if (pages.every((_, i) => wanted.has(i))) return out.copyPages(src, [...indices])
  await src.flush()

  // From here to the end of the copying nothing waits, so no other job can meet the emptied pages.
  const ctx = src.context
  const kept = new Set([...wanted].flatMap((i) => partsOf(src, pages[i]))) // the PDF writer has one object for each number
  const emptied = new Map<PDFRef, PDFObject>()
  const empty = (ref: PDFRef) => {
    const o = ctx.lookup(ref)
    if (kept.has(ref) || !o || o === PDFNull) return
    emptied.set(ref, o)
    ctx.assign(ref, PDFNull)
  }
  let copied: PDFPage[]
  try {
    pages.forEach((page, i) => !wanted.has(i) && partsOf(src, page).forEach(empty))
    const copier = PDFObjectCopier.for(ctx, out.context)
    copied = indices.map((i) => {
      const node = copier.copy(pages[i].node)
      return PDFPage.of(node, out.context.register(node), out)
    })
  } finally {
    for (const [ref, o] of emptied) ctx.assign(ref, o)
  }
  const done = new Set<PDFObject>()
  for (const page of copied) tidy(out, page, done)
  dropPrivate(out, copied)
  return copied
}

/** What a page needs to look and work as it did. The rest is about other pages, or private to the app that made it. */
const PAGE_KEYS = new Set(['Type', 'Parent', 'Resources', 'MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Contents', 'Rotate', 'Group', 'Annots', 'Tabs', 'UserUnit', 'StructParents', 'Dur', 'Trans'].map(N))
/** Notes that apps leave themselves anywhere in a file, which can hold a whole document, and pointers into its tags. */
const PRIVATE = ['PieceInfo', 'Metadata', 'LastModified', 'SD', 'AF', 'OPI'].map(N)

function tidy(doc: PDFDocument, page: PDFPage, done: Set<PDFObject>) {
  const ctx = doc.context
  for (const key of page.node.keys()) if (!PAGE_KEYS.has(key)) page.node.delete(key)

  const annots = listOf(doc, page.node.get(ANNOTS))
  const here: PDFObject[] = []
  const actions = new Map<PDFObject, boolean>()
  for (const ref of annots) {
    const a = ctx.lookup(ref)
    if (!(a instanceof PDFDict)) continue
    // A reply whose note is gone stands on its own; the window of a note that is gone goes with it.
    const gone = (key: string) => a.has(N(key)) && !isThere(ctx.lookup(a.get(N(key))))
    if (gone('IRT')) for (const k of ['IRT', 'RT']) a.delete(N(k))
    if (a.get(N('Subtype')) === N('Popup') && gone('Parent')) continue
    if (gone('Popup')) a.delete(N('Popup'))
    for (const k of ['A', 'PA']) leadsSomewhere(doc, a, k, actions)
    const more = ctx.lookup(a.get(N('AA')))
    if (more instanceof PDFDict) for (const k of more.keys()) leadsSomewhere(doc, more, k.decodeText(), actions)
    here.push(ref)
  }
  if (here.length !== annots.length) page.node.set(ANNOTS, ctx.obj(here))

  trimResources(doc, page, done)
}

function dropPrivate(doc: PDFDocument, pages: readonly PDFPage[]) {
  const ctx = doc.context
  const seen = new Set<PDFObject>()
  const stack: PDFObject[] = pages.map((p) => p.node)
  while (stack.length) {
    const o = ctx.lookup(stack.pop())
    if (!o || seen.has(o)) continue
    seen.add(o)
    const d = o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined
    if (d) {
      for (const k of PRIVATE) d.delete(k)
      for (const v of d.values()) stack.push(v)
    } else if (o instanceof PDFArray) stack.push(...o.asArray())
  }
}
const isThere = (o: PDFObject | undefined) => !!o && o !== PDFNull

/**
 * Takes a jump to a page that is gone out of a chain of actions, and keeps the rest of the chain. `known` holds the
 * actions already looked at, true for the ones that stay: a chain can lead back to itself, or fan out without end.
 */
function leadsSomewhere(doc: PDFDocument, holder: PDFDict, key: string, known: Map<PDFObject, boolean>, depth = 0) {
  const ctx = doc.context
  const ok = (o: PDFObject | undefined) => {
    const a = ctx.lookup(o)
    if (!(a instanceof PDFDict) || depth > 32) return false
    const before = known.get(a)
    if (before !== undefined) return before
    known.set(a, true)
    const stays = check(a)
    known.set(a, stays)
    return stays
  }
  const check = (a: PDFDict) => {
    if (a.get(N('S')) === N('GoTo')) {
      const d = ctx.lookup(a.get(N('D')))
      if (d instanceof PDFArray && !isThere(ctx.lookup(d.get(0)))) return false
    }
    if (a.has(N('Next'))) leadsSomewhere(doc, a, 'Next', known, depth + 1)
    return true
  }
  const v = holder.get(N(key))
  const all = ctx.lookup(v)
  if (!isThere(all)) return
  if (all instanceof PDFArray) {
    const left = all.asArray().filter(ok)
    if (left.length) holder.set(N(key), ctx.obj(left))
    else holder.delete(N(key))
  } else if (!ok(v)) holder.delete(N(key))
}

// ---- What a page's drawing uses ------------------------------------------------------------------------------

/** The kinds of thing a content stream uses by name. */
const KINDS = ['ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'XObject', 'Font', 'Properties'].map(N)
/** Used without being named: they stand in for plain colours. */
const UNNAMED = new Set(['DefaultGray', 'DefaultRGB', 'DefaultCMYK'].map(N))
/** More content than this on one page isn't drawing; such a stream is taken to use everything it was given. */
const MOST_CONTENT = 256 * 1024 * 1024
/** Packed bytes unpacked at a time: at most about a thousand times as many come out. */
const PIECE = 8192
/** The most that is unpacked in one go, for content packed in other ways than the usual one. */
const MOST_AT_ONCE = 512 * 1024
const SHRINKS = new Set(['FlateDecode', 'Fl', 'LZWDecode', 'LZW', 'RunLengthDecode', 'RL'].map(N))
const NAME = /\/([^\s()<>[\]{}/%]*)/g

/** Reads every name written in a content stream into `names`; false when it can't be read. */
function readNames(stream: PDFObject | undefined, names: Set<PDFName>) {
  // A page says the same few names over and over: each is looked up once.
  const written = new Set<string>()
  const read = readStream(stream, (text) => {
    for (const m of text.matchAll(NAME)) written.add(m[1])
  }, 300)
  for (const name of written) names.add(N(name))
  return read
}

/** A page's content as text, or null when it can't be read or is longer than `most` letters. */
export function contentText(doc: PDFDocument, contents: PDFObject | undefined, most: number): string | null {
  const list = doc.context.lookup(contents)
  let text = ''
  for (const o of list instanceof PDFArray ? list.asArray() : [contents]) if (!readStream(doc.context.lookup(o), (t) => (text += t), 0, most - text.length)) return null
  return text.length > most ? null : text
}

/**
 * Unpacks a content stream and hands it over piece by piece, each starting with the last few letters (`again`) of the one
 * before. False when it can't be read, or comes to more than `limit`.
 */
function readStream(stream: PDFObject | undefined, scan: (text: string) => void, again: number, limit = MOST_CONTENT): boolean {
  if (!isThere(stream)) return true
  if (!(stream instanceof PDFStream)) return false
  if (!(stream instanceof PDFRawStream)) return scan(`${latin1((stream as unknown as { getUnencodedContents?: () => Uint8Array }).getUnencodedContents?.() ?? stream.getContents())}\n`), true
  const each = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((x) => stream.dict.context.lookup(x)) : o ? [o] : [])
  // The PDF writer unpacks these without undoing the way they were foretold, which would garble every name in them.
  for (const p of each(stream.dict.lookup(N('DecodeParms')))) {
    const how = p instanceof PDFDict ? p.lookup(N('Predictor')) : undefined
    if (how instanceof PDFNumber && how.asNumber() > 1) return false
  }
  const filters = each(stream.dict.lookup(N('Filter')))
  if (filters.length === 1 && (filters[0] === N('FlateDecode') || filters[0] === N('Fl'))) {
    // Unpacked a little at a time, so that a stream made to unpack to gigabytes never does. The end is never announced:
    // one that is cut short then gives what it has, which is what a reader shows of it too.
    let size = 0
    let rest = ''
    try {
      const unpack = new Unzlib((chunk) => {
        if ((size += chunk.length) > limit) throw new Error('too much')
        const text = rest + latin1(chunk)
        // A name can be cut in two by the end of a piece: the last few letters are read again with the next one.
        const cut = Math.max(0, text.length - again)
        scan(text)
        rest = text.slice(cut)
      })
      for (let i = 0; i < stream.contents.length; i += PIECE) unpack.push(stream.contents.subarray(i, i + PIECE), false)
      scan('\n')
      return true
    } catch {
      return false
    }
  }
  // Other ways of packing are unpacked in one go, so only what can't come to much: small, and not packed twice over.
  if (stream.contents.length > MOST_AT_ONCE || filters.filter((f) => SHRINKS.has(f as PDFName)).length > 1) return false
  try {
    const all = decodePDFRawStream(stream).decode()
    if (all.length > limit) return false
    scan(`${latin1(all)}\n`)
    return true
  } catch {
    return false
  }
}
const latin1 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192) as unknown as number[])
  return s
}

/**
 * Gives a page, and every drawing in it, a list of its own with only what it uses, in place of one shared with other
 * pages. `done` holds the drawings already seen to, which pages may share.
 */
function trimResources(doc: PDFDocument, page: PDFPage, done: Set<PDFObject>) {
  const ctx = doc.context
  const dictOf = (o: PDFObject | undefined) => {
    const v = ctx.lookup(o)
    return v instanceof PDFDict ? v : undefined
  }

  const trim = (holder: PDFDict, contents: PDFObject[], keepFonts = false) => {
    const own = dictOf(holder.get(N('Resources')))
    if (!own) return
    const names = new Set<PDFName>()
    let known = true
    const read = new Set<PDFObject>()
    const scan = (o: PDFObject | undefined) => {
      const s = ctx.lookup(o)
      if (!s || read.has(s)) return
      read.add(s)
      if (!readNames(s, names)) known = false
    }
    contents.forEach(scan)
    const used = (kind: PDFName) => (dictOf(own.get(kind))?.entries() ?? []).filter(([k]) => !known || names.has(k) || UNNAMED.has(k) || (keepFonts && kind === N('Font')))
    // A drawing with no list of its own uses this one, so what it names counts too, and what that names in turn.
    for (let before = -1; before !== read.size; ) {
      before = read.size
      for (const kind of [N('XObject'), N('Pattern')])
        for (const [, v] of used(kind)) {
          const s = ctx.lookup(v)
          if (s instanceof PDFStream && s.dict.get(N('Subtype')) !== N('Image') && !dictOf(s.dict.get(N('Resources')))) scan(v)
        }
      for (const [, v] of used(N('Font'))) {
        const font = dictOf(v)
        if (font?.get(N('Subtype')) === N('Type3') && !dictOf(font.get(N('Resources')))) for (const [, glyph] of dictOf(font.get(N('CharProcs')))?.entries() ?? []) scan(glyph)
      }
    }

    const left = ctx.obj({}) as PDFDict
    const procs = own.get(N('ProcSet'))
    if (procs) left.set(N('ProcSet'), procs)
    for (const kind of KINDS) {
      const entries = used(kind)
      if (!entries.length) continue
      const d = ctx.obj({}) as PDFDict
      for (const [k, v] of entries) d.set(k, v)
      left.set(kind, d)
      for (const [, v] of entries) inside(v)
    }
    holder.set(N('Resources'), left)
  }

  /** The drawings within one thing a page uses: the thing itself, a font's drawn letters, or the mask of a setting. */
  const inside = (o: PDFObject | undefined) => {
    const v = ctx.lookup(o)
    if (!v || done.has(v)) return
    done.add(v)
    if (v instanceof PDFStream) return trim(v.dict, [v])
    if (!(v instanceof PDFDict)) return
    if (v.get(N('Subtype')) === N('Type3')) trim(v, dictOf(v.get(N('CharProcs')))?.values() ?? [])
    const mask = dictOf(v.get(N('SMask')))
    if (mask) inside(mask.get(N('G')))
  }

  const contents = page.node.get(CONTENTS)
  trim(page.node, ctx.lookup(contents) instanceof PDFArray ? listOf(doc, contents) : contents ? [contents] : [])
  for (const ref of listOf(doc, page.node.get(ANNOTS))) {
    const looks = dictOf(dictOf(ref)?.get(N('AP')))
    for (const [, v] of looks?.entries() ?? []) {
      const look = ctx.lookup(v)
      for (const o of look instanceof PDFDict ? look.values() : [v]) {
        const s = ctx.lookup(o)
        // A field's fonts stay: they are what its text is written in when an answer changes.
        if (s instanceof PDFStream && !done.has(s)) done.add(s), trim(s.dict, [s], true)
      }
    }
  }
}
