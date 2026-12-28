// What a PDF carries besides its pages: bookmarks, page labels ("iii", "A-4"), attached files and links between
// pages. When pages are merged, split or rearranged, these are rebuilt for the pages that are actually there, and
// anything that points at a page that was left out goes, so the new file holds no trace of pages it doesn't have.

import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObjectCopier, PDFPage, PDFRawStream, PDFRef, PDFStream, PDFString,
  type PDFObject,
} from '@cantoo/pdf-lib'

const N = PDFName.of

/** One page of the new file: where it came from, if it came from a PDF. */
export interface Placed {
  page: PDFPage
  from?: { id: string; doc: PDFDocument; index: number; name: string }
}

export interface CarryOptions {
  /** Pages were redacted: bookmark titles and attached files could still hold what was covered, so neither is kept. */
  redacted?: boolean
}

const keyOf = (r: PDFRef) => `${r.objectNumber} ${r.generationNumber}`
const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '')

// ---- Reading the source ------------------------------------------------------------------------------------

/**
 * The pages of a source document by object, to turn a destination into a page number. Worked out once for each file
 * (its pages never change), not again for every part it is split into.
 */
const indexes = new WeakMap<PDFDocument, Map<string, number>>()
function pageIndexOf(doc: PDFDocument) {
  let m = indexes.get(doc)
  if (!m) indexes.set(doc, (m = new Map(doc.getPages().map((p, i) => [keyOf(p.ref), i]))))
  return m
}

/**
 * Every entry of a tree that names or numbers things (destinations, attached files, page labels), in order. Each part of
 * it is read once: a small file can list the same part again and again, level upon level, and never come to an end.
 */
function entriesOf(doc: PDFDocument, root: PDFObject | undefined, key: 'Names' | 'Nums'): [PDFObject, PDFObject][] {
  const out: [PDFObject, PDFObject][] = []
  const seen = new Set<PDFObject>()
  const stack: PDFObject[] = root ? [root] : []
  while (stack.length) {
    const node = doc.context.lookup(stack.pop())
    if (!(node instanceof PDFDict) || seen.has(node)) continue
    seen.add(node)
    const list = doc.context.lookup(node.get(N(key)))
    if (list instanceof PDFArray) for (let i = 0; i + 1 < list.size(); i += 2) out.push([list.get(i), list.get(i + 1)])
    const kids = doc.context.lookup(node.get(N('Kids')))
    if (kids instanceof PDFArray) for (let i = kids.size() - 1; i >= 0; i--) stack.push(kids.get(i))
  }
  return out
}
const nameTree = (doc: PDFDocument, root: PDFObject | undefined) => entriesOf(doc, root, 'Names').map(([k, v]): [string, PDFObject] => [text(k), v])

/** A destination as a page number and how to show it ([/XYZ left top zoom], [/Fit], ...), or null. */
function resolveDest(doc: PDFDocument, dest: PDFObject | undefined, pages: Map<string, number>, named: () => Map<string, PDFObject>): { index: number; view: PDFObject[] } | null {
  let d = doc.context.lookup(dest)
  if (d instanceof PDFString || d instanceof PDFHexString || d instanceof PDFName) {
    const name = d instanceof PDFName ? d.decodeText() : d.decodeText()
    d = doc.context.lookup(named().get(name))
  }
  if (d instanceof PDFDict) d = doc.context.lookup(d.get(N('D')))
  if (!(d instanceof PDFArray) || !d.size()) return null
  const target = d.get(0)
  const index = target instanceof PDFRef ? pages.get(keyOf(target)) : target instanceof PDFNumber ? target.asNumber() : undefined
  if (index === undefined) return null
  // The view settings are plain names and numbers, safe to carry over as they are.
  const view = d.asArray().slice(1).filter((v) => v instanceof PDFName || v instanceof PDFNumber || v === PDFNull)
  return { index, view }
}

function namedDests(doc: PDFDocument) {
  let cache: Map<string, PDFObject> | null = null
  return () => {
    if (cache) return cache
    cache = new Map(nameTree(doc, (doc.catalog.lookupMaybe(N('Names'), PDFDict) as PDFDict | undefined)?.get(N('Dests'))))
    const old = doc.context.lookup(doc.catalog.get(N('Dests')))
    if (old instanceof PDFDict) for (const [k, v] of old.entries()) cache.set(k.decodeText(), v)
    return cache
  }
}

interface SourceInfo {
  doc: PDFDocument
  name: string
  pages: Map<string, number>
  named: () => Map<string, PDFObject>
}

// ---- Links between pages -----------------------------------------------------------------------------------

/**
 * Points each link in the new file at the page it means there, or removes it when that page was left out. Copying
 * a page copies whatever its links point at, whole pages included, so this runs before anything unreachable is
 * dropped (see dropUnreachable). Form fields are told which page they now sit on.
 */
function relink(out: PDFDocument, placed: Placed[], where: (id: string, index: number) => PDFRef | undefined, infos: Map<string, SourceInfo>) {
  for (const { page, from } of placed) {
    const annots = page.node.lookup(N('Annots'))
    if (!(annots instanceof PDFArray)) continue
    const info = from ? infos.get(from.id) : undefined
    const srcAnnots = from ? from.doc.getPage(from.index).node.lookup(N('Annots')) : undefined
    const keep: PDFObject[] = []
    annots.asArray().forEach((ref, i) => {
      const a = out.context.lookup(ref)
      if (!(a instanceof PDFDict)) return
      const subtype = a.get(N('Subtype'))?.toString()
      if (a.has(N('P'))) a.set(N('P'), page.ref)
      if (subtype === '/Popup') {
        // A popup belongs to a note on the same page, which is copied with it.
        keep.push(ref)
        return
      }
      const action = out.context.lookup(a.get(N('A')))
      const goTo = action instanceof PDFDict && action.get(N('S'))?.toString() === '/GoTo'
      if (subtype !== '/Link' || (!a.has(N('Dest')) && !goTo)) {
        keep.push(ref)
        return
      }
      // Resolve against the source, where the destination still means what its author meant.
      const srcA = srcAnnots instanceof PDFArray && info ? info.doc.context.lookup(srcAnnots.get(i)) : undefined
      const srcAction = srcA instanceof PDFDict ? info!.doc.context.lookup(srcA.get(N('A'))) : undefined
      const srcDest = srcA instanceof PDFDict ? (srcA.get(N('Dest')) ?? (srcAction instanceof PDFDict ? srcAction.get(N('D')) : undefined)) : undefined
      const resolved = info && srcDest ? resolveDest(info.doc, srcDest, info.pages, info.named) : null
      const target = resolved && from ? where(from.id, resolved.index) : undefined
      if (!target || !resolved) return // its page is not in this file: the link goes
      a.delete(N('A'))
      a.set(N('Dest'), out.context.obj([target, ...resolved.view]))
      keep.push(ref)
    })
    if (keep.length) page.node.set(N('Annots'), out.context.obj(keep))
    else page.node.delete(N('Annots'))
  }
}

// ---- Bookmarks ---------------------------------------------------------------------------------------------

interface Mark {
  title: PDFObject
  target?: { ref: PDFRef; view: PDFObject[] }
  closed: boolean
  color?: PDFObject
  style?: PDFObject
  kids: Mark[]
}

/** A source's bookmarks, each pointing at its page in the new file; ones whose page is gone keep their place only if a bookmark under them survives. */
function readOutline(info: SourceInfo, id: string, where: (id: string, index: number) => PDFRef | undefined): Mark[] {
  const { doc } = info
  const outlines = doc.context.lookup(doc.catalog.get(N('Outlines')))
  if (!(outlines instanceof PDFDict)) return []
  const seen = new Set<string>()
  const walk = (first: PDFObject | undefined, depth: number): Mark[] => {
    const marks: Mark[] = []
    let ref = first
    let guard = 0
    while (ref instanceof PDFRef && guard++ < 10_000 && depth < 64) {
      if (seen.has(keyOf(ref))) break // a loop in a broken file
      seen.add(keyOf(ref))
      const item = doc.context.lookup(ref)
      if (!(item instanceof PDFDict)) break
      const action = doc.context.lookup(item.get(N('A')))
      const dest = item.get(N('Dest')) ?? (action instanceof PDFDict && action.get(N('S'))?.toString() === '/GoTo' ? action.get(N('D')) : undefined)
      const resolved = dest ? resolveDest(doc, dest, info.pages, info.named) : null
      const page = resolved ? where(id, resolved.index) : undefined
      const kids = walk(item.get(N('First')), depth + 1)
      const count = item.get(N('Count'))
      const title = item.get(N('Title'))
      if ((page || kids.length) && (title instanceof PDFString || title instanceof PDFHexString))
        marks.push({
          title,
          target: page && resolved ? { ref: page, view: resolved.view } : undefined,
          closed: count instanceof PDFNumber && count.asNumber() < 0,
          color: item.get(N('C')),
          style: item.get(N('F')),
          kids,
        })
      ref = item.get(N('Next'))
    }
    return marks
  }
  return walk(outlines.get(N('First')), 0)
}

/** Writes bookmarks into the new file; returns how many there are, open ones counted. */
function writeOutline(out: PDFDocument, marks: Mark[]) {
  const ctx = out.context
  const root = ctx.obj({ Type: 'Outlines' }) as PDFDict
  const rootRef = ctx.register(root)
  const writeLevel = (items: Mark[], parent: PDFRef): { first: PDFRef; last: PDFRef; visible: number } => {
    const refs = items.map(() => ctx.nextRef())
    let visible = 0
    items.forEach((m, i) => {
      const d = ctx.obj({ Title: m.title, Parent: parent }) as PDFDict
      if (i > 0) d.set(N('Prev'), refs[i - 1])
      if (i < items.length - 1) d.set(N('Next'), refs[i + 1])
      if (m.target) d.set(N('Dest'), ctx.obj([m.target.ref, ...m.target.view]))
      if (m.color instanceof PDFArray) d.set(N('C'), ctx.obj(m.color.asArray().filter((x) => x instanceof PDFNumber)))
      if (m.style instanceof PDFNumber) d.set(N('F'), m.style)
      visible++
      if (m.kids.length) {
        const sub = writeLevel(m.kids, refs[i])
        d.set(N('First'), sub.first)
        d.set(N('Last'), sub.last)
        d.set(N('Count'), PDFNumber.of(m.closed ? -sub.visible : sub.visible))
        if (!m.closed) visible += sub.visible
      }
      ctx.assign(refs[i], d)
    })
    return { first: refs[0], last: refs[refs.length - 1], visible }
  }
  const top = writeLevel(marks, rootRef)
  root.set(N('First'), top.first)
  root.set(N('Last'), top.last)
  root.set(N('Count'), PDFNumber.of(top.visible))
  out.catalog.set(N('Outlines'), rootRef)
  return top.visible
}

// ---- Page labels -------------------------------------------------------------------------------------------

interface Label {
  style?: string // '/D', '/r', '/R', '/a', '/A', or none (prefix only)
  prefix: string
  n: number
}

/** Each page's label in a source, from its number tree; null when it has none. */
function readLabels(doc: PDFDocument): ((index: number) => Label) | null {
  const tree = doc.context.lookup(doc.catalog.get(N('PageLabels')))
  if (!(tree instanceof PDFDict)) return null
  const ranges: { start: number; style?: string; prefix: string; first: number }[] = []
  for (const [start, value] of entriesOf(doc, tree, 'Nums')) {
    const spec = doc.context.lookup(value)
    if (!(start instanceof PDFNumber) || !(spec instanceof PDFDict)) continue
    const st = spec.get(N('St'))
    ranges.push({ start: start.asNumber(), style: spec.get(N('S'))?.toString(), prefix: text(spec.get(N('P'))), first: st instanceof PDFNumber ? st.asNumber() : 1 })
  }
  if (!ranges.length) return null
  ranges.sort((a, b) => a.start - b.start)
  return (index) => {
    let r = ranges[0]
    for (const x of ranges) if (x.start <= index) r = x
    if (r.start > index) return { style: '/D', prefix: '', n: index + 1 }
    return { style: r.style, prefix: r.prefix, n: r.first + index - r.start }
  }
}

/** Labels for the new file's pages, as few ranges as reproduce them exactly. */
function writeLabels(out: PDFDocument, labels: Label[]) {
  const nums: PDFObject[] = []
  labels.forEach((l, i) => {
    const prev = labels[i - 1]
    if (prev && prev.style === l.style && prev.prefix === l.prefix && l.n === prev.n + 1) return
    const spec = out.context.obj({}) as PDFDict
    if (l.style) spec.set(N('S'), N(l.style.slice(1)))
    if (l.prefix) spec.set(N('P'), PDFHexString.fromText(l.prefix))
    if (l.n !== 1) spec.set(N('St'), PDFNumber.of(l.n))
    nums.push(PDFNumber.of(i), spec)
  })
  out.catalog.set(N('PageLabels'), out.context.obj({ Nums: nums }))
}

// ---- Attached files ----------------------------------------------------------------------------------------

function attachments(info: SourceInfo): [string, PDFObject][] {
  const names = info.doc.catalog.lookupMaybe(N('Names'), PDFDict) as PDFDict | undefined
  return nameTree(info.doc, names?.get(N('EmbeddedFiles')))
}

// ---- Putting it together -----------------------------------------------------------------------------------

export interface Carried {
  bookmarks: number
  labels: boolean
  attachments: number
  linksRemoved: number
}

/**
 * Rebuilds links, bookmarks, page labels and attached files for the pages of `out`, from the documents they came
 * from. Call after every page is in place, and before drawing marks or stamps (which add nothing of this kind).
 */
export function carryStructure(out: PDFDocument, placed: Placed[], opts: CarryOptions = {}): Carried {
  const infos = new Map<string, SourceInfo>()
  for (const p of placed)
    if (p.from && !infos.has(p.from.id)) infos.set(p.from.id, { doc: p.from.doc, name: p.from.name, pages: pageIndexOf(p.from.doc), named: namedDests(p.from.doc) })
  // Where a source page ended up: its first copy in the new file.
  const at = new Map<string, PDFRef>()
  for (const { page, from } of placed) if (from && !at.has(`${from.id}:${from.index}`)) at.set(`${from.id}:${from.index}`, page.ref)
  const where = (id: string, index: number) => at.get(`${id}:${index}`)

  const before = placed.reduce((n, { page }) => n + ((page.node.lookup(N('Annots')) as PDFArray | undefined)?.size?.() ?? 0), 0)
  relink(out, placed, where, infos)
  const after = placed.reduce((n, { page }) => n + ((page.node.lookup(N('Annots')) as PDFArray | undefined)?.size?.() ?? 0), 0)
  const result: Carried = { bookmarks: 0, labels: false, attachments: 0, linksRemoved: before - after }

  // Page labels: only when some source has them; pages from sources without keep their own page numbers.
  const labelers = new Map([...infos].map(([id, i]) => [id, readLabels(i.doc)]))
  if ([...labelers.values()].some(Boolean)) {
    writeLabels(out, placed.map(({ from }, i) => (from ? (labelers.get(from.id)?.(from.index) ?? { style: '/D', prefix: '', n: from.index + 1 }) : { style: '/D', prefix: '', n: i + 1 })))
    result.labels = true
  }
  if (opts.redacted) return result

  // Bookmarks: one source's as they are; several sources' each under an entry named after its file.
  const order = [...new Set(placed.flatMap((p) => (p.from ? [p.from.id] : [])))]
  const perSource = order.map((id) => ({ id, marks: readOutline(infos.get(id)!, id, where) })).filter((s) => s.marks.length)
  if (perSource.length === 1) result.bookmarks = writeOutline(out, perSource[0].marks)
  else if (perSource.length > 1)
    result.bookmarks = writeOutline(
      out,
      perSource.map(({ id, marks }) => {
        const first = placed.find((p) => p.from?.id === id)!
        return { title: PDFHexString.fromText(infos.get(id)!.name), target: { ref: first.page.ref, view: [N('Fit')] }, closed: false, kids: marks }
      }),
    )

  // Attached files, from every source, with a number added where two share a name.
  const files: [string, PDFObject][] = []
  const taken = new Set<string>()
  for (const id of order) {
    const info = infos.get(id)!
    const copier = PDFObjectCopier.for(info.doc.context, out.context)
    for (const [name, spec] of attachments(info)) {
      let unique = name || 'attachment'
      for (let k = 2; taken.has(unique); k++) unique = name.replace(/(\.[^.]*)?$/, ` (${k})$1`)
      taken.add(unique)
      const value = info.doc.context.lookup(spec)
      if (!(value instanceof PDFDict)) continue
      files.push([unique, out.context.register(copier.copy(value))])
    }
  }
  if (files.length) {
    files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const names = (out.catalog.lookupMaybe(N('Names'), PDFDict) as PDFDict | undefined) ?? (out.context.obj({}) as PDFDict)
    names.set(N('EmbeddedFiles'), out.context.obj({ Names: files.flatMap(([n, r]) => [PDFHexString.fromText(n), r]) }))
    out.catalog.set(N('Names'), names)
    result.attachments = files.length
  }
  return result
}

/**
 * Takes out of the form every field part (widget) that isn't on a page of this file. Copying a page copies its
 * fields' parents, and a parent lists all its parts, on pages left out too: those parts point at their own pages,
 * which would otherwise come along. Fields left with no part on any page go too.
 */
export function pruneFields(out: PDFDocument) {
  const acro = out.catalog.lookup(N('AcroForm'))
  if (!(acro instanceof PDFDict)) return
  const onPages = new Set<string>()
  for (const page of out.getPages()) {
    const annots = page.node.lookup(N('Annots'))
    if (annots instanceof PDFArray) for (const r of annots.asArray()) if (r instanceof PDFRef) onPages.add(keyOf(r))
  }
  // Each part is looked at once, however many times and in however many places it is listed.
  const known = new Map<string, boolean>()
  const live = (ref: PDFObject, depth: number): boolean => {
    if (!(ref instanceof PDFRef) || depth > 32) return false
    const key = keyOf(ref)
    if (!known.has(key)) known.set(key, false), known.set(key, alive(ref, depth))
    return known.get(key)!
  }
  const alive = (ref: PDFRef, depth: number): boolean => {
    const node = out.context.lookup(ref)
    if (!(node instanceof PDFDict)) return false
    const kids = out.context.lookup(node.get(N('Kids')))
    if (!(kids instanceof PDFArray)) return onPages.has(keyOf(ref))
    const kept = kids.asArray().filter((k) => live(k, depth + 1))
    if (kept.length) node.set(N('Kids'), out.context.obj(kept))
    return kept.length > 0
  }
  const fields = out.context.lookup(acro.get(N('Fields')))
  if (!(fields instanceof PDFArray)) return
  acro.set(N('Fields'), out.context.obj(fields.asArray().filter((f) => live(f, 0))))
}

/**
 * Removes every object nothing in the file points to. Copying a page copies everything it refers to, and some of
 * that (pages a link pointed at, fields of a form left behind) may end up unused; PDF writers keep unused objects
 * unless told otherwise, and they can hold the text of pages the new file is not meant to have.
 */
export function dropUnreachable(doc: PDFDocument) {
  const ctx = doc.context
  const reached = new Set<string>()
  const stack: PDFObject[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt].filter(Boolean) as PDFObject[]
  while (stack.length) {
    const o = stack.pop()!
    if (o instanceof PDFRef) {
      const k = keyOf(o)
      if (reached.has(k)) continue
      reached.add(k)
      const v = ctx.lookup(o)
      if (v) stack.push(v)
    } else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v)
    else if (o instanceof PDFArray) for (const v of o.asArray()) stack.push(v)
    else if (o instanceof PDFStream || o instanceof PDFRawStream) for (const [, v] of o.dict.entries()) stack.push(v)
  }
  let dropped = 0
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!reached.has(keyOf(ref))) {
      ctx.delete(ref)
      dropped++
    }
  }
  return dropped
}
