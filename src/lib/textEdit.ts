// Changes the writing of a page in the page's own drawing steps: what a line says, where it stands, and how it looks. The
// old words are taken out of the file, not covered. textLines.ts reads the lines, textPlan.ts works out what stays and
// what is written, and this writes it. A line that only says something else is changed where it stands. One that is moved
// or looks different is taken out of its place and written again at the end of the page, with everything that made it
// look as it did: there, nothing the page cuts off or lays on top can hide it. Any doubt about which step is which, and
// nothing is changed. Runs in the export engine, which has the PDF library.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFString, StandardFonts, type PDFDocument, type PDFFont, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import { tokens } from './actualText'
import { contentText } from './leftOut'
import { isBold, isItalic, times, undone, type FontLook, type Line, type Matrix, type Show } from './textLines'
import { rgbOf } from './textLook'
import { changesOf, planChange, planLook, type Part, type Restyle, type StandardFace } from './textPlan'

export interface TextChange {
  lines: Line[]
  fonts: Record<string, FontLook>
  /** How many steps write on the page, as counted when the lines were read, and how the page was seen then. */
  shows: number
  view: Matrix
  /** What the line says from now on, if something else; only for one line. Empty takes the lines out. */
  to?: string
  style?: Restyle
}
interface Changed {
  status: 'ok'
  /** Letters the page's font doesn't have, for which another was used. */
  missing: string[]
  /** How much longer the line became, in points. */
  longer: number
  /** The line is in a standard font now, because the page has none like it that looks as asked. */
  standard?: boolean
}
type Unchanged =
  | { status: 'same' }
  /** Letters neither the page's font nor a standard one has. */
  | { status: 'letters'; missing: string[] }
  /** The page isn't put together in a way that can be changed safely. */
  | { status: 'cannot' }
export type TextOutcome = (Changed & { bytes: Uint8Array }) | Unchanged

const N = PDFName.of
const MOST_CONTENT = 32 * 1024 * 1024
/** What keeping track of a page's look may cost, in settings copied: far beyond what any program writes. */
const MOST_COPIED = 30_000_000
const MOST_MCID = 100_000
const SHOWS = new Set(['Tj', 'TJ', "'", '"'])
/** How thick the outline that makes letters bold is, and how far they lean, for their size: about as browsers do it. */
const THICK = 0.045
const LEAN = 0.2126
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
/** As exact as the page had it, and never as 1e-7, which a PDF can't say. */
const exact = (n: number) => (Math.abs(n) < 1e-9 ? '0' : (+n.toPrecision(9)).toFixed(12).replace(/\.?0+$/, ''))
const plain = (s: string) => s.replace(/\s+/g, ' ').trim()
/** A move along the line, in steps that old readers can count to as well. */
function moves(n: number): string {
  const out: string[] = []
  for (; Math.abs(n) > 30_000 && out.length < 1000; n -= Math.sign(n) * 30_000) out.push(num(Math.sign(n) * 30_000))
  return [...out, num(n)].join(' ')
}

/** How many bytes each letter takes, if these bytes are these letters. */
function bytesEach(bytes: Uint8Array, codes: readonly number[]): 1 | 2 | null {
  if (bytes.length === codes.length && codes.every((c, i) => c === bytes[i])) return 1
  if (bytes.length === codes.length * 2 && codes.every((c, i) => c === bytes[2 * i] * 256 + bytes[2 * i + 1])) return 2
  return null
}

/** A marked stretch of the page: a tag, what it says if it says so, and the steps that write in it. */
interface Span {
  from: number
  to: number
  tag: string
  /** What the file says the writing in it says, as it is put there. */
  says?: string
  id?: number
  first: number
  last: number
  up: Span | null
  /** The nearest around a step, itself counted in: the one with a number, the one that speaks, and the layer. */
  numbered: Span | null
  speaking: Span | null
  layer: string
}
/** A writing step, as found on the page. */
interface Found {
  from: number
  to: number
  /** What the step does besides writing: going to the next line. */
  before: string
  /** What it writes with, as it is put there. */
  raw: string
  wide: 1 | 2
  font: { name: string; size: string } | null
  /** Everything set for it: colours, spacing and so on, in the order it was. */
  look: ReadonlyMap<string, string>
  masked: boolean
  span: Span | null
}
interface Survey {
  steps: Map<number, Found>
  /** What the page calls the font of some steps. */
  names: Map<number, string>
  /** Where each step begins. */
  places: number[]
  /** What the page leaves open at its end. */
  depth: number
  text: boolean
  open: number
  /** Ends of something that never began. */
  idle: [number, number][]
  topId: number
}
/** What the page's own lists and settings, which it asks for by name, say. */
interface Named {
  list: (name: string) => { says?: string; id?: number } | null
  state: (name: string) => 'font' | 'mask' | 'unmask' | null
}

/** The settings that go with writing, and the ones each puts out of use. */
const FILL = ['g', 'rg', 'k', 'cs', 'sc', 'scn']
const STROKE = FILL.map((op) => op.toUpperCase())
const SETS: Record<string, string[]> = { Tc: [], Tw: [], Tz: [], Ts: [], Tr: [], w: [], J: [], j: [], M: [], d: [], ri: [], sc: ['scn'], scn: ['sc'], SC: ['SCN'], SCN: ['SC'] }
for (const family of [FILL, STROKE]) for (const op of family.slice(0, 4)) SETS[op] = family

/** Goes through the page's steps once and notes all about the ones asked for; null when they aren't where they should be. */
export function survey(content: string, wanted: ReadonlyMap<number, readonly number[]>, fonts: ReadonlySet<number>, named: Named): Survey | null {
  const out: Survey = { steps: new Map(), names: new Map(), places: [], depth: 0, text: false, open: 0, idle: [], topId: -1 }
  let args: { text: string; from: number; to: number; kind: string }[] = []
  let now: { font: Found['font']; look: Map<string, string>; masked: boolean } = { font: null, look: new Map(), masked: false }
  /** Whether what is set now is also kept for later, and must be copied before it changes. */
  let shared = false
  let copied = 0
  const saved: (typeof now)[] = []
  let span: Span | null = null
  let opened = 0
  const set = (key: string, text: string, drop: readonly string[] = []) => {
    if (shared) {
      now = { ...now, look: new Map(now.look) }
      copied += now.look.size + 1
      shared = false
    }
    for (const d of drop) now.look.delete(d)
    now.look.delete(key)
    now.look.set(key, text)
  }
  for (const t of tokens(content)) {
    if (t.kind !== 'word' || /^[+-]?[\d.]/.test(t.text) || t.text === 'true' || t.text === 'false' || t.text === 'null') {
      args.push({ text: content.slice(t.from, t.to), from: t.from, to: t.to, kind: t.kind === 'dict' && t.says !== null ? 'saying' : t.kind })
      continue
    }
    const op = t.text
    const k = out.places.length
    if (op === 'q') {
      saved.push(now)
      now = { ...now }
      shared = true
    } else if (op === 'Q') {
      if (!saved.length) out.idle.push([t.from, t.to])
      else {
        now = saved.pop()!
        shared = true
      }
    } else if (op === 'BT' || op === 'ET') out.text = op === 'BT'
    else if (op === 'Tf' && args.length >= 2) now = { ...now, font: { name: args.at(-2)!.text, size: args.at(-1)!.text } }
    else if (op === 'gs' && args.length) {
      const name = args.at(-1)!.text
      set(`gs ${name}`, `${name} gs`)
      const does = named.state(name.slice(1))
      // This can set a font too, which then can't be gone back to by its name.
      if (does === 'font') now.font = null
      else if (does) now.masked = does === 'mask'
    } else if (Object.hasOwn(SETS, op) && args.length) set(op, `${content.slice(args[0].from, args.at(-1)!.to)} ${op}`, SETS[op])
    else if (op === 'BMC' || op === 'BDC') {
      const [tag, list] = op === 'BMC' ? [args.at(-1), undefined] : args.slice(-2)
      const from = list?.kind === 'name' ? named.list(list.text.slice(1)) : null
      const id = from?.id ?? (list && list.kind !== 'name' ? Number(/\/MCID\s+(\d+)/.exec(list.text)?.[1] ?? NaN) : NaN)
      const s: Span = { from: (tag ?? t).from, to: t.to, tag: tag?.text ?? '/Span', first: k, last: Infinity, up: span, numbered: null, speaking: null, layer: span?.layer ?? '' }
      if (list?.kind === 'saying') s.says = list.text
      else if (from?.says) s.says = `<</ActualText ${from.says}>>`
      if (Number.isSafeInteger(id) && id >= 0) {
        s.id = id
        out.topId = Math.max(out.topId, id)
      }
      s.numbered = s.id !== undefined ? s : (span?.numbered ?? null)
      s.speaking = s.says !== undefined ? s : (span?.speaking ?? null)
      if (tag?.text === '/OC' && list) s.layer = `${s.layer}${tag.text} ${list.text} BDC `
      if (s.layer.length > 2000) return null
      span = s
      opened++
    } else if (op === 'EMC') {
      if (span) {
        span.last = k
        span = span.up
        opened--
      } else out.idle.push([t.from, t.to])
    } else if (SHOWS.has(op)) {
      if (fonts.has(k) && now.font) out.names.set(k, now.font.name)
      const codes = wanted.get(k)
      if (codes) {
        const whole = op === 'TJ' ? args.findLastIndex((a) => a.text === '[') : args.length - 1
        const first = args[op === '"' ? args.length - 3 : whole]
        if (!first) return null
        const bytes = new Uint8Array(args.slice(whole).filter((a) => a.kind === 'string').flatMap((a) => [...bytesOf(a.text)]))
        const wide = bytesEach(bytes, codes)
        if (!wide) return null
        if (op === '"') {
          set('Tw', `${args.at(-3)!.text} Tw`)
          set('Tc', `${args.at(-2)!.text} Tc`)
        }
        out.steps.set(k, {
          from: first.from,
          to: t.to,
          before: op === "'" ? 'T* ' : op === '"' ? `${args.at(-3)!.text} Tw ${args.at(-2)!.text} Tc T* ` : '',
          raw: `${content.slice(args[whole].from, args.at(-1)!.to)} ${op === 'TJ' ? 'TJ' : 'Tj'}`,
          wide,
          font: now.font,
          look: now.look,
          masked: now.masked,
          span,
        })
        shared = true
      } else if (op === '"' && args.length >= 3) {
        set('Tw', `${args.at(-3)!.text} Tw`)
        set('Tc', `${args.at(-2)!.text} Tc`)
      }
      out.places.push(t.from)
    }
    if (copied > MOST_COPIED) return null
    args = []
  }
  out.depth = saved.length
  out.open = opened
  return out.steps.size === wanted.size ? out : null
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

const asNumber = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined)
/**
 * Writing that is taken out of a tagged stretch of the page and written elsewhere on it gets a number of its own, next to
 * the old one in the heading, paragraph or cell it belongs to, so that a screen reader still reads it there.
 */
function tagAgain(doc: PDFDocument, page: PDFPage, old: number, atLeast: number): number | null {
  const tree = doc.catalog.lookup(N('StructTreeRoot'))
  const nums = tree instanceof PDFDict ? (tree.lookup(N('ParentTree')) as PDFDict | undefined)?.lookup?.(N('Nums')) : undefined
  const mine = asNumber(page.node.lookup(N('StructParents')))
  if (!(nums instanceof PDFArray) || mine === undefined) return null
  let list: PDFObject | undefined
  for (let i = 0; i + 1 < nums.size() && !list; i += 2) if (asNumber(nums.lookup(i)) === mine) list = nums.lookup(i + 1)
  if (!(list instanceof PDFArray) || old >= list.size()) return null
  const owner = list.get(old)
  const element = doc.context.lookup(owner)
  const id = Math.max(list.size(), atLeast)
  if (!(element instanceof PDFDict) || id > MOST_MCID) return null
  const had = element.lookup(N('K'))
  const kids = had instanceof PDFArray ? had.clone(doc.context) : doc.context.obj(element.has(N('K')) ? [element.get(N('K'))!] : [])
  const is = (kid: PDFObject) => {
    const o = doc.context.lookup(kid)
    return asNumber(o) === old || (o instanceof PDFDict && asNumber(o.lookup(N('MCID'))) === old)
  }
  const at = kids.asArray().findIndex(is)
  if (at < 0) return null
  kids.insert(at + 1, doc.context.obj({ Type: 'MCR', Pg: page.ref, MCID: id }))
  element.set(N('K'), kids)
  while (list.size() < id) list.push(PDFNull)
  list.push(owner)
  return id
}

/** What begins and ends the part of the page that was there before, once lines are written anew behind it. */
const HEAD = '%Cf\nq\n'
const BLOCK = /%Cf\{\n[\s\S]*?%Cf\}\n/g

export async function changeText(doc: PDFDocument, index: number, change: TextChange): Promise<Changed | Unchanged> {
  const page = doc.getPages()[index]
  const contents = page?.node.get(N('Contents'))
  const content = contentText(doc, contents, MOST_CONTENT)
  const { lines, fonts, style = {} } = change
  const gone = change.to === ''
  const said = change.to?.replace(/[\t\n\r\u00a0]+/g, ' ')
  const back = undone(change.view)
  if (!content || !lines.length || !back || (change.to && lines.length > 1)) return { status: 'cannot' }
  // Writing at a slant, or in a script whose letters join, can be taken out, moved and coloured, but not be spelled anew.
  if (lines.some((l) => l.fixed && !(l.fixed === 'turned' || l.fixed === 'script'))) return { status: 'cannot' }
  const other = said !== undefined && !gone && said !== lines[0].text
  if (other && lines[0].fixed) return { status: 'cannot' }

  const faces = new Map<StandardFace, PDFFont>()
  const faceOf = (face: StandardFace) => {
    let f = faces.get(face)
    if (!f) faces.set(face, (f = doc.embedStandardFont(FACES[face])))
    return f
  }
  const sets = new Map<StandardFace, Set<number>>()
  const standardWidth = (face: StandardFace, text: string) => {
    const f = faceOf(face)
    if (!sets.has(face)) sets.set(face, new Set(f.getCharacterSet()))
    // Letter by letter: pairs aren't moved closer together when written.
    return [...text].every((c) => sets.get(face)!.has(c.codePointAt(0)!)) ? [...text].reduce((w, c) => w + f.widthOfTextAtSize(c, 1), 0) : null
  }

  // What the page asks for by name.
  const own = ownResources(page)
  const had = own.lookup(N('Font'))
  const states = own.lookup(N('ExtGState'))
  const lists = own.lookup(N('Properties'))
  const entry = (from: PDFObject | undefined, name: string) => {
    const o = from instanceof PDFDict ? from.lookup(N(name)) : undefined
    return o instanceof PDFDict ? o : undefined
  }
  const named: Named = {
    list: (name) => {
      const list = entry(lists, name)
      const text = list?.lookup(N('ActualText'))
      return list ? { says: text instanceof PDFString || text instanceof PDFHexString ? text.toString() : undefined, id: asNumber(list.lookup(N('MCID'))) } : null
    },
    state: (name) => {
      const state = entry(states, name)
      const mask = state?.lookup(N('SMask'))
      return state?.has(N('Font')) ? 'font' : mask instanceof PDFDict ? 'mask' : mask ? 'unmask' : null
    },
  }

  const wanted = new Map(lines.flatMap((l) => l.shows.map((s) => [s.k, s.codes] as const)))
  const found = survey(content, wanted, new Set(Object.values(fonts).map((f) => f.k)), named)
  if (!found || found.places.length !== change.shows) return { status: 'cannot' }
  const fontName = (id: string) => found.names.get(fonts[id]?.k)
  /** How many bytes a letter takes in a font, where that is sure. */
  const bytesIn = (id: string): 1 | 2 | null => {
    const dict = entry(had, (fontName(id) ?? '/').slice(1))
    if (!dict) return null
    return dict.lookup(N('Subtype')) !== N('Type0') ? 1 : /^\/Identity-[HV]$/.test(String(dict.lookup(N('Encoding')))) ? 2 : null
  }

  // What is written in place of each step, and behind the page.
  const mine = had instanceof PDFDict ? had.clone(doc.context) : doc.context.obj({})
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
  /** Steps that write these parts one after another, in the step's own font but where another is asked for. */
  const partsText = (parts: readonly Part[], step: Found, codes: readonly number[]): string | null => {
    let out = ''
    let list: string[] = []
    const flush = () => {
      if (list.length) out += `[${list.join(' ')}] TJ `
      list = []
    }
    for (const p of parts) {
      if ('keep' in p) list.push(hex(codes.slice(...p.keep), step.wide))
      else if ('move' in p) list.push(moves(p.move))
      else if (!('font' in p) && 'codes' in p) list.push(hex(p.codes, step.wide))
      else {
        if (!step.font) return null
        flush()
        const w = 'font' in p ? { name: fontName(p.font)!, codes: hex(p.codes, bytesIn(p.font)!) } : write(p.standard, p.text)
        out += `${w.name} ${step.font.size} Tf ${w.codes} Tj ${step.font.name} ${step.font.size} Tf `
      }
    }
    flush()
    return out
  }

  const edits: { from: number; to: number; text: string }[] = []
  const blocks: string[] = []
  const missing = new Set<string>()
  let [longer, standard, lifted] = [0, false, false]
  /** The steps of which nothing stays where it was. */
  const taken = new Set<number>()
  const silent = new Set<Span>()
  const rewritten: { line: Line; write: (block: { id?: number }) => string | null; first: Found }[] = []

  for (const line of lines) {
    const want = { bold: style.bold ?? line.bold, italic: style.italic ?? line.italic, family: style.family }
    const { scale, color: colored, looks, any } = changesOf(line, style)
    if (!(scale > 0.01 && scale < 200)) return { status: 'cannot' }
    const lift = !gone && any
    if (!gone && !lift && !other) continue
    const steps = line.shows.map((s) => found.steps.get(s.k)!)

    if (!gone && !lift) {
      const plan = planChange(line, fonts, said!, standardWidth)
      if (!plan) continue
      if ('lost' in plan) return { status: 'letters', missing: plan.lost }
      for (const c of plan.missing) missing.add(c)
      longer = plan.longer
      for (const swap of plan.swaps) {
        const step = found.steps.get(swap.k)!
        const text = partsText(swap.parts, step, swap.codes)
        if (text === null) return { status: 'cannot' }
        edits.push({ from: step.from, to: step.to, text: step.before + text || ' ' })
        for (let s = step.span?.speaking ?? null; s; s = s.up?.speaking ?? null) silent.add(s)
      }
      continue
    }

    for (const [i, s] of line.shows.entries()) {
      // What goes on where this line ended goes on there still.
      const room = i === steps.length - 1 && line.followed ? `[${moves((-(s.end - s.start) / s.em) * 1000)}] TJ ` : ''
      edits.push({ from: steps[i].from, to: steps[i].to, text: steps[i].before + room || ' ' })
      taken.add(s.k)
    }
    if (gone) continue

    // Written anew: each step with its own letters, or the line as a whole.
    if (steps.some((s) => s.masked || !s.font)) return { status: 'cannot' }
    const plan = looks ? planLook(line, fonts, said ?? line.text, want, standardWidth, (id) => !!bytesIn(id)) : { own: true as const }
    if ('lost' in plan) return plan.lost.length ? { status: 'letters', missing: plan.lost } : { status: 'cannot' }
    const seen: Matrix = [scale, 0, 0, scale, line.x * (1 - scale) + (style.dx ?? 0), line.y * (1 - scale) + (style.dy ?? 0)]
    const move = times(times(change.view, seen), back)
    interface Piece {
      show: Show
      step: Found
      text: string
      /** The font it starts in, when that isn't the step's own. */
      look: Map<string, string>
      tm: Matrix
      says?: Span
    }
    const pieces: Piece[] = []
    const lookOf = (show: Show, step: Found, anew: boolean): Pick<Piece, 'look' | 'tm'> => {
      const look = new Map(step.look)
      const font = fonts[show.font]
      const drawn = Number(/^\s*([0-7])\s+Tr$/.exec(look.get('Tr') ?? '')?.[1] ?? 0) & 3
      if (colored) {
        const color = rgbOf(style.color!).map(exact).join(' ')
        for (const op of FILL) look.delete(op)
        look.set('rg', `${color} rg`)
        if (drawn) {
          for (const op of STROKE) look.delete(op)
          look.set('RG', `${color} RG`)
        }
      }
      // A standard font is as wide as it is, whatever the page does to fit its own.
      if (anew && standard) for (const op of ['Tc', 'Tw', 'Tz']) look.delete(op)
      const thick = !anew && want.bold && !isBold(font.name)
      if (thick && want.bold !== line.bold) {
        for (const op of STROKE) look.delete(op)
        for (const op of FILL) if (look.has(op)) look.set(op.toUpperCase(), look.get(op)!.replace(/[a-z]+$/, (o) => o.toUpperCase()))
        look.set('w', `${exact(THICK * Math.abs(show.size) * Math.hypot(show.tm[2], show.tm[3]))} w`)
        look.set('Tr', '2 Tr')
      } else if (looks && drawn === 2 && !thick) look.delete('Tr')
      let tm = show.tm
      const m = times(times(show.tm, show.ctm), change.view)
      const leans = line.fixed !== 'turned' && Math.abs(m[2]) > 0.1 * Math.abs(m[3])
      if (looks && leans && (anew || !want.italic)) tm = times([1, 0, -m[2] / m[0], 1, 0, 0], tm)
      else if (!anew && want.italic && !line.italic && !isItalic(font.name)) tm = times([1, 0, LEAN, 1, 0, 0], tm)
      return { look, tm }
    }
    if (!plan.own) {
      standard ||= plan.standard
      const n = Math.max(0, line.shows.findIndex((s) => s.codes.length))
      const [show, step] = [line.shows[n], steps[n]]
      const text = partsText([{ move: (-(line.x - show.start) / show.em) * 1000 }, ...plan.parts], step, [])
      if (text === null) return { status: 'cannot' }
      pieces.push({ show, step, text, ...lookOf(show, step, true) })
      longer = Math.max(longer, plan.wide * scale - line.w)
    } else if (other) {
      const swaps = planChange(line, fonts, said!, standardWidth, true)
      if (swaps && 'lost' in swaps) return { status: 'letters', missing: swaps.lost }
      if (!swaps) return { status: 'cannot' }
      for (const c of swaps.missing) missing.add(c)
      for (const [i, show] of line.shows.entries()) {
        const text = partsText(swaps.swaps[i].parts, steps[i], show.codes)
        if (text === null) return { status: 'cannot' }
        if (text) pieces.push({ show, step: steps[i], text, ...lookOf(show, steps[i], false) })
      }
      longer = (line.w + swaps.longer) * scale - line.w
    } else {
      for (const [i, show] of line.shows.entries()) pieces.push({ show, step: steps[i], text: `${steps[i].raw} `, ...lookOf(show, steps[i], false), says: steps[i].span?.speaking ?? undefined })
      longer = Math.max(longer, line.w * (scale - 1))
    }
    lifted = true
    rewritten.push({
      line,
      first: steps[0],
      write: ({ id }) => {
        const out: string[] = []
        let set = ''
        let says: Span | undefined
        for (const p of pieces) {
          const around = `${times(p.show.ctm, move).map(exact).join(' ')} cm ${[...p.look.values()].join(' ')}`
          // What a stretch of the page says it says goes along, if all of it does.
          const speaks = p.says && countIn(taken, p.says.first, p.says.last) === Math.min(p.says.last, found.places.length) - p.says.first ? p.says : undefined
          if (out.length && (around !== set || speaks !== says)) out.push('ET Q')
          if (speaks !== says && says) out.push('EMC')
          if (speaks !== says && speaks) out.push(`${speaks.tag} ${speaks.says!.replace(/\/MCID\s+\d+/, '')} BDC`)
          if (around !== set || speaks !== says || !out.length) out.push(`q ${around} BT`)
          out.push(`${p.step.font!.name} ${p.step.font!.size} Tf ${p.tm.map(exact).join(' ')} Tm ${p.text.trim()}`)
          ;[set, says] = [around, speaks]
        }
        out.push(`ET Q${says ? ' EMC' : ''}`)
        const { span } = steps[0]
        const layer = span?.layer ?? ''
        const tag = id !== undefined ? `${span?.numbered?.tag ?? '/P'} <</MCID ${id}>> BDC ` : span?.tag === '/Artifact' ? '/Artifact BMC ' : ''
        return `%Cf{\n${layer}${tag}${out.join('\n')}\n${'EMC '.repeat((layer.match(/BDC /g)?.length ?? 0) + (tag ? 1 : 0))}\n%Cf}\n`
      },
    })
  }
  if (!edits.length) return { status: 'same' }
  // Once the page is framed as a whole, an end of something that never began would end the frame.
  if (lifted) for (const [from, to] of found.idle) edits.push({ from, to, text: '' })

  for (const k of taken) for (let s = found.steps.get(k)!.span?.speaking ?? null; s; s = s.up?.speaking ?? null) silent.add(s)
  for (const s of silent) edits.push({ from: s.from, to: s.to, text: s.id === undefined ? `${s.tag} BMC` : `${s.tag} <</MCID ${s.id}>> BDC` })
  // A line that was written anew before, and is again, leaves nothing behind.
  const free = new Map<number, number>()
  for (const b of content.matchAll(BLOCK)) {
    const [from, to] = [b.index, b.index + b[0].length]
    const [first, last] = [below(found.places, from), below(found.places, to)]
    if (last === first || countIn(taken, first, last) !== last - first) continue
    for (let i = edits.length - 1; i >= 0; i--) if (edits[i].from >= from && edits[i].to <= to) edits.splice(i, 1)
    edits.push({ from, to, text: '' })
    const id = found.steps.get(first)!.span?.numbered?.id
    if (id !== undefined) free.set(first, id)
  }
  let atLeast = found.topId + 1
  for (const r of rewritten) {
    const old = r.first.span?.numbered?.id
    let id = free.get(r.line.shows[0].k)
    if (id === undefined && old !== undefined) {
      id = tagAgain(doc, page, old, atLeast) ?? undefined
      if (id !== undefined) atLeast = id + 1
    }
    const text = r.write({ id })
    if (text === null) return { status: 'cannot' }
    blocks.push(text)
  }

  const text: string[] = []
  let at = 0
  for (const e of edits.sort((a, b) => a.from - b.from)) {
    if (e.from < at) return { status: 'cannot' } // two changes to one place
    text.push(content.slice(at, e.from), e.text)
    at = e.to
  }
  text.push(content.slice(at))
  // What is written behind the page starts from nothing: no turn, colour or frame of the page's is left over.
  if (lifted && !(content.startsWith(HEAD) && !found.depth && !found.text && !found.open)) {
    text.unshift(HEAD)
    text.push('\n', found.text ? 'ET\n' : '', 'EMC\n'.repeat(found.open), 'Q\n'.repeat(found.depth + 1))
  }
  const next = [...text, ...blocks].join('')

  // Lists that say what the old writing said, and are no longer asked for, would still be in the file.
  if (lists instanceof PDFDict) {
    const kept = lists.clone(doc.context)
    const asked = new Set(next.match(/\/[^\s()<>[\]{}/%]+/g))
    for (const key of lists.keys()) if (named.list(key.decodeText())?.says && !asked.has(key.toString())) kept.delete(key)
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
  if (gone || other) for (const l of lines) silenceTags(doc, l.text)
  return { status: 'ok', missing: [...missing], longer, ...(standard ? { standard } : {}) }
}
function refsOf(doc: PDFDocument, contents: PDFObject | undefined): PDFObject[] {
  if (!contents) return []
  const list = doc.context.lookup(contents)
  return [contents, ...(list instanceof PDFArray ? list.asArray() : [])]
}
/** How many of a sorted list are below a number. */
function below(list: readonly number[], n: number) {
  let [lo, hi] = [0, list.length]
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid] < n) lo = mid + 1
    else hi = mid
  }
  return lo
}
function countIn(steps: ReadonlySet<number>, first: number, last: number) {
  let n = 0
  for (const k of steps) if (k >= first && k < last) n++
  return n
}
