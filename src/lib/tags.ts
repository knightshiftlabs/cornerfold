// Tags (the structure tree): which words are a heading, a list or a table, what a picture shows, and the order to read
// it all in. Screen readers depend on them. They are kept in the document, not on its pages, so copying pages loses
// them. This rebuilds them for the pages a new file has, taking nothing from a page that was left out.
//
// A screen reader reads only what is tagged in a tagged file. So a new file is tagged only when every page with
// something on it came from a tagged one; otherwise it is left untagged, and readers work the order out themselves.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObjectCopier, PDFOperator, PDFPage, PDFRef, PDFString, type PDFObject } from '@cantoo/pdf-lib'
import type { Mark } from './marks'
import type { Placed } from './structure'

const N = PDFName.of
/** More than this and the tree is not something a person made; the file is exported without tags rather than slowly. */
const MOST_ELEMENTS = 300_000
const MOST_MCID = 100_000
const DEEPEST = 200
/** What an element says about itself. Links to other elements and pages are rebuilt, never copied. */
const PLAIN = ['S', 'Alt', 'ActualText', 'E', 'T', 'Lang', 'ID', 'A', 'C']
/** Words about all that an element covers, which may be more than what is left of it here. */
const WORDS = new Set(['Alt', 'ActualText', 'E', 'T', 'ID'])

class Untaggable extends Error {}

const dict = (doc: PDFDocument, o: PDFObject | undefined) => {
  const v = doc.context.lookup(o)
  return v instanceof PDFDict ? v : undefined
}
const listOf = (doc: PDFDocument, o: PDFObject | undefined): PDFObject[] => {
  const v = doc.context.lookup(o)
  return v instanceof PDFArray ? v.asArray() : v ? [o!] : []
}
const treeOf = (doc: PDFDocument) => dict(doc, doc.catalog.get(N('StructTreeRoot')))
const isBlank = (page: PDFPage) => {
  const c = page.node.lookup(N('Contents'))
  const annots = page.node.lookup(N('Annots'))
  return (!c || (c instanceof PDFArray && !c.size())) && !(annots instanceof PDFArray && annots.size())
}

/** Whether every page with something on it came from a tagged file. */
export const allTagged = (from: readonly ({ doc: PDFDocument; index: number } | undefined)[]) =>
  from.some((f) => f && treeOf(f.doc)) && from.every((f) => f && (treeOf(f.doc) || isBlank(f.doc.getPage(f.index))))

type Span = [first: number, last: number]
const spans = new WeakMap<PDFDocument, Map<PDFDict, Span>>()
/**
 * The first and last page each element touches, worked out once per file. Splitting a long file into single pages
 * builds as many trees as pages, and this lets each skip the elements that have nothing to do with it.
 */
function spansOf(doc: PDFDocument, tree: PDFDict) {
  const known = spans.get(doc)
  if (known) return known
  const out = new Map<PDFDict, Span>()
  const index = new Map(doc.getPages().map((p, i) => [p.ref.toString(), i]))
  let made = 0
  const walk = (kid: PDFObject, on: number | undefined, depth: number): Span | null => {
    const node = doc.context.lookup(kid)
    if (!(node instanceof PDFDict)) return on === undefined ? null : [on, on]
    if (depth > DEEPEST || ++made > MOST_ELEMENTS) throw new Untaggable()
    const own = node.get(N('Pg'))
    const page = own instanceof PDFRef ? index.get(own.toString()) : on
    let span: Span | null = page === undefined ? null : [page, page]
    for (const k of listOf(doc, node.get(N('K')))) {
      const s = walk(k, page, depth + 1)
      if (s) span = span ? [Math.min(span[0], s[0]), Math.max(span[1], s[1])] : s
    }
    if (span) out.set(node, span)
    return span
  }
  for (const kid of listOf(doc, tree.get(N('K')))) walk(kid, undefined, 0)
  spans.set(doc, out)
  return out
}

/** Something drawn on a page here, wrapped so that it can be given a tag of its own. */
export interface Drawn {
  page: PDFPage
  /** Written into the page as it is saved, so the number can be filled in later; without tags it stays empty. */
  props: PDFDict
  type: string
  alt?: string
}
/** A form field or a note made here, to be given a tag of its own. */
export interface MadeField {
  page: PDFPage
  widget: PDFRef
  label: string
  note?: boolean
}

/** What a mark is to someone who can't see it; null when it is only decoration. */
const meaning = (m: Mark): { type: string; alt?: string } | null =>
  m.kind === 'text' ? { type: 'P' } : m.kind === 'image' ? { type: 'Figure', alt: 'Signature or picture added to the page' } : m.kind === 'tick' ? { type: 'Figure', alt: 'Tick' } : m.kind === 'cross' ? { type: 'Figure', alt: 'Cross' } : m.kind === 'pen' && m.arrow ? { type: 'Figure', alt: 'Arrow' } : null

/** Wraps what `draw` puts on the page as decoration (page numbers, watermarks), which screen readers skip. */
export async function asArtifact(page: PDFPage, draw: () => Promise<void> | void) {
  page.pushOperators(PDFOperator.of('BMC' as never, [N('Artifact')] as never))
  await draw()
  page.pushOperators(PDFOperator.of('EMC' as never))
}

/** Draws one mark, wrapped so that carryTags can give it a number of its own once the page's numbers are known. */
export async function drawTagged(page: PDFPage, m: Mark, draw: () => Promise<void>): Promise<Drawn | null> {
  const what = meaning(m)
  if (!what) {
    await asArtifact(page, draw)
    return null
  }
  const props = page.doc.context.obj({}) as PDFDict
  page.pushOperators(PDFOperator.of('BDC' as never, [N(what.type), props] as never))
  await draw()
  page.pushOperators(PDFOperator.of('EMC' as never))
  return { page, props, ...what }
}

/**
 * Writes the tags of `out`'s pages from the files they came from. Pages that follow one another in their file are done
 * together, so a paragraph or table running over a page break stays one. Returns whether the file is tagged.
 */
export function carryTags(out: PDFDocument, placed: readonly Placed[], drawn: readonly Drawn[] = [], made: readonly MadeField[] = []): boolean {
  const ctx = out.context
  const clear = () => {
    for (const page of out.getPages()) {
      page.node.delete(N('StructParents'))
      const annots = page.node.lookup(N('Annots'))
      if (annots instanceof PDFArray) for (const a of annots.asArray()) dict(out, a)?.delete(N('StructParent'))
    }
  }
  const giveUp = () => (clear(), false)
  if (!allTagged(placed.map((p) => p.from))) return giveUp()
  try {
    const nums: [number, PDFObject][] = []
    /** The element each piece of a page belongs to, by the piece's number. */
    const pieces = new Map<PDFPage, Map<number, PDFRef>>()
    const annotations: { ref: PDFRef; element: PDFRef }[] = []
    const ids = new Map<string, { id: PDFObject; ref: PDFRef }>()
    const maps = { RoleMap: new Map<string, PDFObject>(), ClassMap: new Map<string, PDFObject>() }
    const docRef = ctx.nextRef()
    const tops: PDFRef[] = []
    let count = 0

    // Runs of pages that follow one another in the same file.
    const runs: { doc: PDFDocument; pages: Map<string, PDFPage>; first: number; last: number }[] = []
    let last: { id: string; index: number } | null = null
    for (const { page, from } of placed) {
      if (!from || !treeOf(from.doc)) continue
      if (!last || last.id !== from.id || from.index <= last.index) runs.push({ doc: from.doc, pages: new Map(), first: from.index, last: from.index })
      const run = runs[runs.length - 1]
      run.pages.set(from.doc.getPage(from.index).ref.toString(), page)
      run.last = from.index
      last = { id: from.id, index: from.index }
    }

    for (const run of runs) {
      const { doc } = run
      const tree = treeOf(doc)!
      const copier = PDFObjectCopier.for(doc.context, ctx)
      for (const key of ['RoleMap', 'ClassMap'] as const)
        for (const [name, value] of dict(doc, tree.get(N(key)))?.entries() ?? []) {
          const known = maps[key].get(name.toString())
          const copy = copier.copy(doc.context.lookup(value) ?? value)
          // The same name meaning two things in two files can't be said in one.
          if (known && String(known) !== String(copy)) throw new Untaggable()
          maps[key].set(name.toString(), copy)
        }
      // Annotations are found again by the number that ties them to the tree, which the copy still carries.
      const annots = new Map<PDFPage, Map<number, PDFRef>>()
      for (const page of run.pages.values()) {
        const found = new Map<number, PDFRef>()
        for (const a of listOf(out, page.node.get(N('Annots')))) {
          const n = dict(out, a)?.get(N('StructParent'))
          if (a instanceof PDFRef && n instanceof PDFNumber) found.set(n.asNumber(), a)
        }
        annots.set(page, found)
      }
      const reach = spansOf(doc, tree)
      // How many pages before each one were left out of the new file, to tell whether an element covers any.
      const here = new Set(placed.flatMap((p) => (p.from?.doc === doc ? [p.from.index] : [])))
      const left = [0]
      for (let i = 0; i < doc.getPageCount(); i++) left.push(left[i] + (here.has(i) ? 0 : 1))
      const open = new Set<PDFObject>()
      const piece = (page: PDFPage | undefined, id: PDFObject | undefined, element: PDFRef): PDFObject | null => {
        if (!page || !(id instanceof PDFNumber)) return null
        const n = id.asNumber()
        if (!Number.isInteger(n) || n < 0 || n > MOST_MCID) throw new Untaggable()
        if (!pieces.has(page)) pieces.set(page, new Map())
        pieces.get(page)!.set(n, element)
        return ctx.obj({ Type: 'MCR', Pg: page.ref, MCID: n })
      }
      const walk = (kid: PDFObject, on: PDFPage | undefined, parent: PDFRef, depth: number): PDFObject | null => {
        const node = doc.context.lookup(kid)
        if (node instanceof PDFNumber) return piece(on, node, parent)
        if (!(node instanceof PDFDict)) return null
        const span = reach.get(node)
        if (!span || span[0] > run.last || span[1] < run.first) return null
        if (depth > DEEPEST || open.has(node) || ++count > MOST_ELEMENTS) throw new Untaggable()
        const own = node.get(N('Pg'))
        const page = own instanceof PDFRef ? run.pages.get(own.toString()) : on
        const kind = node.get(N('Type'))?.toString()
        if (kind === '/MCR') {
          // Words kept inside a drawing used by the page: their numbers belong to the drawing, which this doesn't follow.
          if (node.has(N('Stm')) && page) throw new Untaggable()
          return piece(page, node.get(N('MCID')), parent)
        }
        if (kind === '/OBJR') {
          const n = dict(doc, node.get(N('Obj')))?.get(N('StructParent'))
          const ref = page && n instanceof PDFNumber ? annots.get(page)!.get(n.asNumber()) : undefined
          if (!ref) return null
          annotations.push({ ref, element: parent })
          return ctx.obj({ Type: 'OBJR', Pg: page!.ref, Obj: ref })
        }
        open.add(node)
        const ref = ctx.nextRef()
        const kids = listOf(doc, node.get(N('K'))).flatMap((k) => walk(k, page, ref, depth + 1) ?? [])
        open.delete(node)
        // An element with nothing on these pages goes, and with it any words it holds about a page left out. An empty
        // table cell stays, or the ones after it would move into its column.
        const cell = /^\/T[DH]$/.test(String(node.get(N('S')))) && page
        if (!kids.length && !cell) return null
        const el = ctx.obj({ Type: 'StructElem', P: parent, K: kids })
        const partly = left[span[1] + 1] > left[span[0]]
        for (const key of PLAIN) {
          if (partly && WORDS.has(key)) continue
          const v = doc.context.lookup(node.get(N(key)))
          if (v) el.set(N(key), copier.copy(v))
        }
        const id = el.get(N('ID'))
        if (id instanceof PDFString || id instanceof PDFHexString) {
          const name = id.decodeText()
          if (ids.has(name)) el.delete(N('ID'))
          else ids.set(name, { id, ref })
        }
        ctx.assign(ref, el)
        return ref
      }
      for (const kid of listOf(doc, tree.get(N('K')))) {
        const top = walk(kid, undefined, docRef, 0)
        if (!(top instanceof PDFRef)) continue
        const lang = doc.context.lookup(doc.catalog.get(N('Lang')))
        const el = ctx.lookup(top, PDFDict)
        if (lang && !el.has(N('Lang'))) el.set(N('Lang'), copier.copy(lang))
        tops.push(top)
      }
    }
    if (!tops.length) return giveUp()

    // What was typed or signed here comes last, each with the next free number on its page.
    for (const d of drawn) {
      if (!pieces.has(d.page)) pieces.set(d.page, new Map())
      const used = pieces.get(d.page)!
      let n = 0
      for (const k of used.keys()) n = Math.max(n, k + 1)
      const ref = ctx.nextRef()
      ctx.assign(ref, ctx.obj({ Type: 'StructElem', S: d.type, P: docRef, K: [{ Type: 'MCR', Pg: d.page.ref, MCID: n }], ...(d.alt ? { Alt: PDFString.of(d.alt) } : {}) }))
      used.set(n, ref)
      tops.push(ref)
      d.props.set(N('MCID'), PDFNumber.of(n))
    }

    // Form fields and notes made here, in the order they are gone through.
    for (const f of made) {
      const ref = ctx.nextRef()
      ctx.assign(ref, ctx.obj({ Type: 'StructElem', S: f.note ? 'Annot' : 'Form', P: docRef, Alt: PDFHexString.fromText(f.label), K: [{ Type: 'OBJR', Pg: f.page.ref, Obj: f.widget }] } as never))
      tops.push(ref)
      annotations.push({ ref: f.widget, element: ref })
    }

    clear()
    let next = 0
    for (const [page, found] of pieces) {
      const row: PDFObject[] = []
      for (const [n, ref] of found) row[n] = ref
      page.node.set(N('StructParents'), PDFNumber.of(next))
      nums.push([next++, ctx.obj(Array.from(row, (r) => r ?? PDFNull))])
    }
    for (const { ref, element } of annotations) {
      ctx.lookup(ref, PDFDict).set(N('StructParent'), PDFNumber.of(next))
      nums.push([next++, element])
    }
    const root = ctx.obj({ Type: 'StructTreeRoot', K: [docRef], ParentTree: { Nums: nums.flatMap(([n, o]) => [PDFNumber.of(n), o]) }, ParentTreeNextKey: next })
    for (const key of ['RoleMap', 'ClassMap'] as const)
      if (maps[key].size) {
        const map = ctx.obj({}) as PDFDict
        for (const [name, v] of maps[key]) map.set(N(name.slice(1)), v)
        root.set(N(key), map)
      }
    if (ids.size) {
      const sorted = [...ids].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v)
      root.set(N('IDTree'), ctx.obj({ Kids: [{ Limits: [sorted[0].id, sorted[sorted.length - 1].id], Names: sorted.flatMap(({ id, ref }) => [id, ref]) }] }))
    }
    const rootRef = ctx.register(root)
    ctx.assign(docRef, ctx.obj({ Type: 'StructElem', S: 'Document', P: rootRef, K: tops }))
    out.catalog.set(N('StructTreeRoot'), rootRef)
    out.catalog.set(N('MarkInfo'), ctx.obj({ Marked: true }))
    const lang = runs[0].doc.context.lookup(runs[0].doc.catalog.get(N('Lang')))
    if (lang instanceof PDFString || lang instanceof PDFHexString) out.catalog.set(N('Lang'), lang)
    return true
  } catch (e) {
    // Tags are worth keeping, never worth failing an export over. What was made so far is removed as unused.
    if (!(e instanceof Untaggable)) console.warn('Tags were not carried over', e)
    return giveUp()
  }
}
