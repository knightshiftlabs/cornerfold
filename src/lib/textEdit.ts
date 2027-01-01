// Changes what a line of a page says, in the page's own drawing steps: the old words are taken out of the file, not
// covered. textLines.ts reads the line, textPlan.ts works out what stays and what is written, and this writes it. Any
// doubt about which step is which, and nothing is changed. Runs in the export engine, which has the PDF library.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString, StandardFonts, type PDFDocument, type PDFFont, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import { tokens } from './actualText'
import { contentText } from './leftOut'
import type { FontLook, Line } from './textLines'
import { planChange, type StandardFace, type Swap } from './textPlan'

export interface TextChange {
  line: Line
  fonts: Record<string, FontLook>
  /** How many steps write on the page, as counted when the line was read. */
  shows: number
  to: string
}
export type TextOutcome =
  | { status: 'ok'; bytes: Uint8Array; missing: string[]; longer: number }
  | { status: 'same' }
  /** Letters neither the page's font nor a standard one has. */
  | { status: 'letters'; missing: string[] }
  /** The page isn't put together in a way that can be changed safely. */
  | { status: 'cannot' }

const N = PDFName.of
const MOST_CONTENT = 32 * 1024 * 1024
const SHOWS = new Set(['Tj', 'TJ', "'", '"'])
const FACES: Record<StandardFace, StandardFonts> = {
  Helvetica: StandardFonts.Helvetica,
  'Helvetica-Bold': StandardFonts.HelveticaBold,
  'Helvetica-Italic': StandardFonts.HelveticaOblique,
  'Helvetica-BoldItalic': StandardFonts.HelveticaBoldOblique,
  Times: StandardFonts.TimesRoman,
  'Times-Bold': StandardFonts.TimesRomanBold,
  'Times-Italic': StandardFonts.TimesRomanItalic,
  'Times-BoldItalic': StandardFonts.TimesRomanBoldItalic,
  Courier: StandardFonts.Courier,
  'Courier-Bold': StandardFonts.CourierBold,
  'Courier-Italic': StandardFonts.CourierOblique,
  'Courier-BoldItalic': StandardFonts.CourierBoldOblique,
}

const bytesOf = (s: string) => (s[0] === '(' ? PDFString.of(s.slice(1, -1)).asBytes() : PDFHexString.of(s.slice(1, -1)).asBytes())
const hex = (codes: readonly number[], wide: number) => `<${codes.map((c) => c.toString(16).padStart(wide * 2, '0')).join('')}>`
const num = (n: number) => (+n.toFixed(3)).toString()
const plain = (s: string) => s.replace(/\s+/g, ' ').trim()

/** How many bytes each letter takes, if these bytes are these letters. */
function bytesEach(bytes: Uint8Array, codes: readonly number[]): 1 | 2 | null {
  if (bytes.length === codes.length && codes.every((c, i) => c === bytes[i])) return 1
  if (bytes.length === codes.length * 2 && codes.every((c, i) => c === bytes[2 * i] * 256 + bytes[2 * i + 1])) return 2
  return null
}

interface FontAt {
  name: string
  size: string
}

/** The page's steps with some of them changed, or null when they aren't where they should be. */
export function rewrite(content: string, swaps: readonly Swap[], shows: number, write: (face: StandardFace, text: string) => { name: string; codes: string }, says: (list: string) => { id?: string } | null, setsFont: (state: string) => boolean = () => false): string | null {
  const want = new Map(swaps.map((s) => [s.k, s]))
  const edits: { from: number; to: number; text: string }[] = []
  let k = 0
  let args: { text: string; from: number; kind: string }[] = []
  let font: FontAt | null = null
  const saved: (FontAt | null)[] = []
  /** The stretches open now that say what their writing says: those words would outlive the change. */
  const open: ({ from: number; to: number; tag: string; id?: string } | null)[] = []
  const silence = new Set<NonNullable<(typeof open)[number]>>()
  for (const t of tokens(content)) {
    if (t.kind !== 'word' || /^[+-]?[\d.]/.test(t.text) || t.text === 'true' || t.text === 'false' || t.text === 'null') {
      args.push({ text: content.slice(t.from, t.to), from: t.from, kind: t.kind === 'dict' && t.says !== null ? 'saying' : t.kind })
      continue
    }
    const op = t.text
    if (op === 'q') saved.push(font)
    else if (op === 'Q') font = saved.length ? saved.pop()! : font
    else if (op === 'Tf' && args.length >= 2) font = { name: args.at(-2)!.text, size: args.at(-1)!.text }
    // This can set a font too, which then can't be gone back to by its name.
    else if (op === 'gs' && args.length && setsFont(args.at(-1)!.text.slice(1))) font = null
    else if (op === 'BMC') open.push(null)
    else if (op === 'BDC') {
      const [tag, list] = args.slice(-2)
      const named = list?.kind === 'name' ? says(list.text.slice(1)) : null
      const id = named?.id ?? /\/MCID\s+(\d+)/.exec(list?.text ?? '')?.[1]
      open.push(tag && (list?.kind === 'saying' || named) ? { from: tag.from, to: t.to, tag: tag.text, id } : null)
    } else if (op === 'EMC') open.pop()
    else if (SHOWS.has(op)) {
      const swap = want.get(k++)
      if (swap) {
        const strings = args.filter((a) => a.kind === 'string')
        const bytes = new Uint8Array(strings.flatMap((a) => [...bytesOf(a.text)]))
        const wide = bytesEach(bytes, swap.codes)
        if (!wide || !args.length) return null
        const first = args[op === '"' ? args.length - 3 : op === "'" || op === 'Tj' ? args.length - 1 : 0]
        if (!first) return null
        let out = op === "'" ? 'T* ' : op === '"' ? `${args.at(-3)!.text} Tw ${args.at(-2)!.text} Tc T* ` : ''
        let list: string[] = []
        const flush = () => {
          if (list.length) out += `[${list.join(' ')}] TJ `
          list = []
        }
        for (const p of swap.parts) {
          if ('keep' in p) list.push(hex(swap.codes.slice(...p.keep), wide))
          else if ('codes' in p) list.push(hex(p.codes, wide))
          else if ('move' in p) list.push(num(p.move))
          else {
            if (!font) return null
            flush()
            const w = write(p.standard, p.text)
            out += `${w.name} ${font.size} Tf ${w.codes} Tj ${font.name} ${font.size} Tf `
          }
        }
        flush()
        edits.push({ from: first.from, to: t.to, text: out || ' ' })
        for (const o of open) if (o) silence.add(o)
      }
    }
    args = []
  }
  if (k !== shows || edits.length !== swaps.length) return null
  for (const o of silence) edits.push({ from: o.from, to: o.to, text: o.id === undefined ? `${o.tag} BMC` : `${o.tag} <</MCID ${o.id}>> BDC` })
  const text: string[] = []
  let at = 0
  for (const e of edits.sort((a, b) => a.from - b.from)) {
    if (e.from < at) return null // two changes to one place
    text.push(content.slice(at, e.from), e.text)
    at = e.to
  }
  return text.join('') + content.slice(at)
}

/** What a page may use by name, as its own copy, so that no other page sharing it is touched. */
function ownResources(page: PDFPage): PDFDict {
  const { context } = page.doc
  const had = page.node.Resources()
  const own = had ? had.clone(context) : context.obj({})
  page.node.set(N('Resources'), own)
  return own
}

/** The tags of a page can say what its writing says too (for screen readers); one that says the old words is made silent. */
function silenceTags(doc: PDFDocument, old: string) {
  const line = plain(old)
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || !o.has(N('S')) || !(o.has(N('K')) || o.has(N('P')))) continue
    for (const key of ['ActualText', 'Alt', 'E'].map(N)) {
      const said = o.lookup(key)
      if (!(said instanceof PDFString || said instanceof PDFHexString)) continue
      const text = plain(said.decodeText())
      if (text && (line.includes(text) || text.includes(line))) o.delete(key)
    }
  }
}

export async function changeText(doc: PDFDocument, index: number, change: TextChange): Promise<Exclude<TextOutcome, { status: 'ok' }> | { status: 'ok'; missing: string[]; longer: number }> {
  const page = doc.getPages()[index]
  const contents = page?.node.get(N('Contents'))
  const content = contentText(doc, contents, MOST_CONTENT)
  if (content === null || !content || change.line.fixed) return { status: 'cannot' }
  const faces = new Map<StandardFace, PDFFont>()
  const faceOf = (face: StandardFace) => {
    let f = faces.get(face)
    if (!f) faces.set(face, (f = doc.embedStandardFont(FACES[face])))
    return f
  }
  const sets = new Map<StandardFace, Set<number>>()
  const wide = (face: StandardFace, text: string) => {
    const f = faceOf(face)
    if (!sets.has(face)) sets.set(face, new Set(f.getCharacterSet()))
    // Letter by letter: pairs aren't moved closer together when written.
    return [...text].every((c) => sets.get(face)!.has(c.codePointAt(0)!)) ? [...text].reduce((w, c) => w + f.widthOfTextAtSize(c, 1), 0) : null
  }
  const plan = planChange(change.line, change.fonts, change.to, wide)
  if (!plan) return { status: 'same' }
  if ('lost' in plan) return { status: 'letters', missing: plan.lost }

  const own = ownResources(page)
  const fonts = own.lookup(N('Font'))
  const mine = fonts instanceof PDFDict ? fonts.clone(doc.context) : doc.context.obj({})
  const names = new Map<StandardFace, string>()
  const write = (face: StandardFace, text: string) => {
    let name = names.get(face)
    if (!name) {
      for (let i = 1; mine.has(N((name = `CfText${i}`))); i++);
      names.set(face, name)
      mine.set(N(name), faceOf(face).ref)
      own.set(N('Font'), mine)
    }
    return { name: `/${name}`, codes: faceOf(face).encodeText(text).toString() }
  }
  const lists = own.lookup(N('Properties'))
  const says = (name: string) => {
    const list = lists instanceof PDFDict ? lists.lookup(N(name)) : undefined
    const text = list instanceof PDFDict ? list.lookup(N('ActualText')) : undefined
    if (!(text instanceof PDFString || text instanceof PDFHexString)) return null
    return { id: list instanceof PDFDict ? list.lookup(N('MCID'))?.toString() : undefined }
  }
  const states = own.lookup(N('ExtGState'))
  const setsFont = (name: string) => {
    const state = states instanceof PDFDict ? states.lookup(N(name)) : undefined
    return state instanceof PDFDict && state.has(N('Font'))
  }
  const next = rewrite(content, plan.swaps, change.shows, write, says, setsFont)
  if (next === null) return { status: 'cannot' }
  // Lists that say what the old writing said, and are no longer asked for, would still be in the file.
  if (lists instanceof PDFDict) {
    const kept = lists.clone(doc.context)
    const asked = new Set(next.match(/\/[^\s()<>[\]{}/%]+/g))
    for (const key of lists.keys()) if (says(key.decodeText()) && !asked.has(key.toString())) kept.delete(key)
    own.set(N('Properties'), kept)
  }
  const data = new Uint8Array(next.length)
  for (let i = 0; i < next.length; i++) data[i] = next.charCodeAt(i)
  const old: PDFObject[] = [contents!]
  const list = doc.context.lookup(contents)
  if (list instanceof PDFArray) old.push(...list.asArray())
  page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(data)))
  const shared = new Set(doc.getPages().flatMap((p) => refsOf(doc, p.node.get(N('Contents')))))
  for (const o of old) if (o instanceof PDFRef && !shared.has(o)) doc.context.delete(o)
  page.node.delete(N('Thumb'))
  page.node.delete(N('PieceInfo'))
  silenceTags(doc, change.line.text)
  return { status: 'ok', missing: plan.missing, longer: plan.longer }
}
function refsOf(doc: PDFDocument, contents: PDFObject | undefined): PDFObject[] {
  if (!contents) return []
  const list = doc.context.lookup(contents)
  return [contents, ...(list instanceof PDFArray ? list.asArray() : [])]
}
