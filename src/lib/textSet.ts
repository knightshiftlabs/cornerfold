// Setting text the way an Excel or PowerPoint file means it, without its fonts. PDFs may use a few standard fonts that
// every program has; the font a file names is stood in for by the nearest of them, drawn at the size that makes its small
// letters as tall, and squeezed or stretched so every run is exactly as wide as it was. Lines then break where they did.
// Text in scripts those fonts lack (Hindi, Chinese, Arabic and the rest) is drawn with the device's own (scriptText.ts).
import { StandardFontEmbedder, StandardFonts, type PDFDocument, type PDFFont } from '@cantoo/pdf-lib'
import type { Notes } from './blocks'
import { cleanText, runs } from './letters'
import type { Colour } from './officeColour'
import { WIDTHS } from './fontWidths'
import { measure as deviceWidth, type Look } from './scriptText'
import { unsymbolled } from './symbols'
import { twinOf, type Family } from './typeNames'
import type { Cut, Shelf } from './typefaces'

export interface Style {
  font: string
  /** In points. */
  size: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  colour: Colour
  shift?: 'up' | 'down'
  /** Added after each letter, in points. */
  spacing?: number
  /** Letters this many times as wide as they are. */
  stretch?: number
}

type Kind = 'sans' | 'serif' | 'mono'
interface Face {
  kind: Kind
  /** How large the stand-in is drawn for its small letters to be as tall. */
  look: number
  /** How wide it is, next to the stand-in at the same size. */
  wide: number
  /** How far it reaches above and below the line, for its size. */
  above: number
  below: number
}
const face = (kind: Kind, look: number, wide: number, above: number, below: number): Face => ({ kind, look, wide, above, below })
const SANS = face('sans', 1, 1, 0.905, 0.245)
const SERIF = face('serif', 1, 1, 0.891, 0.259)
const MONO = face('mono', 1, 1, 0.833, 0.3)
const FACES: Record<string, Face> = {
  calibri: face('sans', 0.905, 0.91, 0.952, 0.269), 'calibri light': face('sans', 0.905, 0.905, 0.952, 0.269), carlito: face('sans', 0.905, 0.91, 0.952, 0.269),
  cambria: face('serif', 1.015, 1.035, 0.95, 0.222), caladea: face('serif', 1.015, 1.035, 0.95, 0.222),
  aptos: face('sans', 0.98, 1.0, 0.939, 0.282), 'aptos display': face('sans', 0.98, 0.98, 0.939, 0.282), 'aptos narrow': face('sans', 0.98, 0.9, 0.939, 0.282),
  'segoe ui': face('sans', 0.95, 0.99, 1.079, 0.251), tahoma: face('sans', 1.03, 0.98, 1, 0.207), verdana: face('sans', 1.03, 1.125, 1.005, 0.21), 'trebuchet ms': face('sans', 0.99, 0.97, 0.939, 0.222),
  'century gothic': face('sans', 1.02, 1.07, 1.006, 0.22), 'arial narrow': face('sans', 1, 0.82, 0.936, 0.212), 'gill sans mt': face('sans', 0.86, 0.9, 0.918, 0.23), 'franklin gothic book': face('sans', 0.98, 0.95, 0.89, 0.24),
  candara: face('sans', 0.89, 0.94, 0.953, 0.267), corbel: face('sans', 0.89, 0.92, 0.953, 0.267), 'open sans': face('sans', 1.01, 1.04, 1.069, 0.293), roboto: face('sans', 1, 1, 0.928, 0.244), lato: face('sans', 0.96, 0.96, 0.987, 0.213),
  montserrat: face('sans', 0.98, 1.13, 0.968, 0.251), poppins: face('sans', 1.03, 1.1, 1.05, 0.35), 'source sans pro': face('sans', 0.92, 0.935, 0.984, 0.273), 'noto sans': face('sans', 1.01, 1.04, 1.069, 0.293), 'arial black': face('sans', 1, 1.12, 1.1, 0.31), impact: face('sans', 1.2, 0.87, 1.009, 0.21),
  'lucida sans unicode': face('sans', 1.02, 1.05, 1.096, 0.441), 'lucida sans': face('sans', 1.02, 1.05, 0.967, 0.211), 'lucida grande': face('sans', 1.02, 1.05, 0.967, 0.211),
  georgia: face('serif', 1.05, 1.075, 0.917, 0.219), garamond: face('serif', 0.87, 0.9, 0.862, 0.263), 'book antiqua': face('serif', 1, 1.06, 0.923, 0.283), 'palatino linotype': face('serif', 1.02, 1.06, 1.05, 0.283), constantia: face('serif', 1, 1.03, 0.953, 0.267), 'century schoolbook': face('serif', 1.02, 1.1, 0.985, 0.215), 'bookman old style': face('serif', 1.05, 1.17, 0.93, 0.24),
  symbol: SERIF, consolas: face('mono', 1, 0.916, 0.743, 0.257), 'courier new': MONO, courier: MONO, 'lucida console': face('mono', 1.05, 1.004, 0.79, 0.21), 'cascadia code': face('mono', 1, 0.976, 0.93, 0.23), menlo: face('mono', 1.1, 1.003, 0.93, 0.24), monaco: face('mono', 1.1, 1, 1, 0.25),
}
/** The nearest of the standard fonts for a name, going by what is known of it, or else by the name. */
export function faceOf(name: string): Face {
  const n = name.toLowerCase().trim()
  const known = FACES[n] ?? FACES[n.replace(/ (light|semilight|semibold|medium|black|thin|display|text|regular|bold)$/, '')]
  if (known) return known
  if (/mono|\bcode|consol|courier|typewriter/.test(n)) return MONO
  if (/times|serif(?<!sans.?serif)|roman|garamond|georgia|book|palat|century|didot|bodoni|baskerville|caslon|minion|song|ming|mincho|playfair|merriweather|slab|rockwell|lora/.test(n) && !/sans|gothic/.test(n)) return SERIF
  return SANS
}

export interface Set {
  /** What is drawn: the letters themselves, or how the device draws them. */
  text: string
  /** The letters as the font numbers them, in the way a PDF writes them. */
  codes: string
  device?: Look
  font: Pick<PDFFont, 'ref'>
  /** The size the stand-in is drawn at, how much it is squeezed (1: not at all), and how wide the run is, in points. */
  size: number
  squeeze: number
  width: number
  spacing: number
  /** Its letters are numbered in two bytes each, which a PDF's own wider spaces don't work with. */
  wide?: boolean
}

const FILES: Record<Kind, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
}

const HEAVY = /\b(black|heavy|impact|extrabold)\b/i
/** Arrows, mathematics, boxes and the like, which look at home in any font. */
const SIGN = /[\u2010-\u2044\u20a0-\u20bf\u2100-\u27bf\u2b00-\u2bff]/
/** What may be in one of the two fonts of signs: a quick look first. */
const SIGNS = /[\u0391-\u03d6\u2032\u2033\u2044\u2111-\u27be\u2308-\u232a]/

type Font = Pick<PDFFont, 'ref' | 'getCharacterSet' | 'widthOfTextAtSize' | 'encodeText'>
/** One of the two fonts of signs. Unlike the others it says what each of its letters means, or a tick would be copied as a "3". */
function signFont(doc: PDFDocument, name: StandardFonts.Symbol | StandardFonts.ZapfDingbats): Font {
  const it = StandardFontEmbedder.for(name as never)
  const signs = it.encoding.supportedCodePoints
  const lines = signs.map((c) => `<${it.encodeText(String.fromCodePoint(c)).asString()}> <${c.toString(16).padStart(4, '0')}>`)
  const groups = Array.from({ length: Math.ceil(lines.length / 100) }, (_, i) => lines.slice(i * 100, i * 100 + 100)).map((g) => `${g.length} beginbfchar\n${g.join('\n')}\nendbfchar`)
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Signs def /CMapType 2 def\n1 begincodespacerange <00> <FF> endcodespacerange\n${groups.join('\n')}\nendcmap CMapName currentdict /CMap defineresource pop end end`
  const ctx = doc.context
  const ref = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: name, ToUnicode: ctx.register(ctx.flateStream(cmap)) }))
  return { ref, getCharacterSet: () => [...signs], widthOfTextAtSize: (t, size) => it.widthOfTextAtSize(t, size), encodeText: (t) => it.encodeText(t) }
}

interface Letters {
  font: Font
  /** Each letter's width at size 1, and its number in the font. */
  letters: Map<string, { w: number; code: string }>
}

/** The standard fonts one document uses, each put in when it is first needed, and how wide their letters are. */
export class Type {
  private fonts = new Map<StandardFonts, Letters>()
  private shown: globalThis.Set<number> | undefined
  private cache = new Map<string, number>()
  readonly notes: Notes = { replaced: 0, pictures: 0 }
  constructor(
    readonly doc: PDFDocument,
    /** Open fonts to draw with. Without them, or where they lack a letter, the standard ones are used. */
    private shelf?: Shelf,
  ) {}
  /** Puts the fonts in the document. Nothing can be written after it. */
  finish() {
    this.shelf?.finish()
  }

  private fontFor(kind: Kind, s: Partial<Style>) {
    const heavy = s.bold || HEAVY.test(s.font ?? '')
    const f = this.file(FILES[kind][(heavy ? 1 : 0) + (s.italic ? 2 : 0)])
    this.shown ??= new globalThis.Set(f.font.getCharacterSet())
    return f
  }
  private file(file: StandardFonts) {
    let f = this.fonts.get(file)
    if (!f) this.fonts.set(file, (f = { font: file === StandardFonts.Symbol || file === StandardFonts.ZapfDingbats ? signFont(this.doc, file) : this.doc.embedStandardFont(file), letters: new Map() }))
    return f
  }

  /** How wide `text` is in the stand-in at size 1, letter by letter, as a PDF draws it (which knows no kerning). */
  private letter(f: Letters, ch: string) {
    let one = f.letters.get(ch)
    if (!one) f.letters.set(ch, (one = { w: f.font.widthOfTextAtSize(ch, 1000) / 1000, code: f.font.encodeText(ch).asString() }))
    return one
  }
  private standIn(f: Letters, text: string) {
    let w = 0
    for (const ch of text) w += this.letter(f, ch).w
    return w
  }

  /** `text` as it will be drawn, piece by piece: what the standard fonts have, and what the device draws instead. */
  set(said: string, s: Style): Set[] {
    const text = unsymbolled(said, s.font)
    if (!this.shelf) return this.standard(text, s)
    const own = twinOf(s.font)
    const f = faceOf(s.font)
    const heavy = !!s.bold || HEAVY.test(s.font)
    // First the font that is as wide as the one it stands for, then the plain one of its kind. Signs may come from a third.
    const cut = (family: Family) => this.shelf!.cut(family, heavy, !!s.italic)
    const [first, second, signs] = [cut(own ?? f.kind), cut(f.kind), cut('sans')]
    const out: Set[] = []
    let from: Cut | null = null
    let run = ''
    const settle = () => {
      if (run) out.push(...(from ? [this.open(run, s, from, from.family === own)] : this.standard(run, s)))
      run = ''
    }
    for (const ch of text.normalize('NFC')) {
      const c = ch.codePointAt(0)!
      // A space goes with what it stands in.
      const next: Cut | null = ch === ' ' && run ? from : first.has(c) ? first : second.has(c) ? second : SIGN.test(ch) && signs.has(c) ? signs : null
      if (next !== from && run) settle()
      from = next
      run += ch
    }
    settle()
    return out
  }
  /** Letters from an open font: one exactly as wide as the font it stands for, or one made to be. */
  private open(text: string, s: Style, cut: Cut, twin: boolean): Set {
    const f = twin ? { look: 1, wide: 1 } : faceOf(s.font)
    const size = s.shift ? s.size * 0.66 : s.size
    const spacing = s.spacing ?? 0
    let [own, n, codes] = [0, 0, '']
    for (const ch of text) {
      const c = ch.codePointAt(0)!
      own += cut.width(c)
      codes += cut.code(c)
      n++
    }
    const squeeze = (f.wide / f.look) * (s.stretch ?? 1)
    return { text, codes, font: { ref: cut.ref }, size: size * f.look, squeeze, spacing, width: own * size * f.look * squeeze + spacing * n, wide: true }
  }
  private standard(text: string, s: Style): Set[] {
    // Arrows, ticks, Greek letters in a formula: every PDF program has two fonts of those as well.
    if (SIGNS.test(text)) return this.pieces(text).flatMap((p) => (p.sign ? this.signs(p.text, p.sign, s) : this.words(p.text, s)))
    return this.words(text, s)
  }
  /** `text`, split where the letters end and the signs begin. */
  private pieces(text: string) {
    const out: { text: string; sign?: StandardFonts }[] = []
    this.fontFor('sans', {})
    // A word in Greek is Greek, not mathematics.
    const words = /[\u0384-\u0390\u03aa-\u03b0\u03ca-\u03ce\u1f00-\u1fff]|[Α-ω]{4}/.test(text)
    for (const part of text) {
      const c = part.codePointAt(0)!
      const sign = this.shown!.has(c) || (words && /[Α-ω]/.test(part)) ? undefined : this.signSet(StandardFonts.Symbol).has(c) ? StandardFonts.Symbol : this.signSet(StandardFonts.ZapfDingbats).has(c) ? StandardFonts.ZapfDingbats : undefined
      const last = out.at(-1)
      if (last && last.sign === sign) last.text += part
      else out.push({ text: part, sign })
    }
    return out
  }
  private sets = new Map<StandardFonts, globalThis.Set<number>>()
  private signSet(file: StandardFonts) {
    let set = this.sets.get(file)
    if (!set) this.sets.set(file, (set = new globalThis.Set(this.file(file).font.getCharacterSet())))
    return set
  }
  private signs(text: string, file: StandardFonts, s: Style): Set {
    const font = this.file(file)
    const size = s.shift ? s.size * 0.66 : s.size
    return { text, codes: [...text].map((ch) => this.letter(font, ch).code).join(''), font: font.font, size, squeeze: 1, spacing: s.spacing ?? 0, width: this.standIn(font, text) * size + (s.spacing ?? 0) * [...text].length }
  }
  private words(text: string, s: Style): Set[] {
    const f = faceOf(s.font)
    const font = this.fontFor(f.kind, s)
    const size = s.shift ? s.size * 0.66 : s.size
    const spacing = s.spacing ?? 0
    return runs(text, this.shown!).map((r) => {
      const n = [...r.text].length
      if (r.device) {
        const device: Look = { size, color: [s.colour[0], s.colour[1], s.colour[2]], bold: s.bold, italic: s.italic, serif: f.kind === 'serif' }
        return { text: r.text, codes: '', device, font: font.font, size, squeeze: 1, spacing: 0, width: deviceWidth(r.text, device) }
      }
      const drawn = cleanText(r.text, this.shown!, this.notes)
      const own = this.standIn(font, drawn) * size * f.look
      const meant = this.meant(drawn, s, f, font) * size * (s.stretch ?? 1)
      return { text: drawn, codes: [...drawn].map((ch) => this.letter(font, ch).code).join(''), font: font.font, size: size * f.look, squeeze: own ? meant / own : 1, spacing, width: meant + spacing * n }
    })
  }

  /** How wide `text` is in the font the file names, at size 1. */
  private meant(text: string, s: Style, f: Face, font: Letters) {
    const table = WIDTHS[/calibri|carlito/i.test(s.font) ? 'Calibri' : /cambria|caladea/i.test(s.font) ? 'Cambria' : '']?.[s.bold ? 1 : 0]
    if (!table) return this.standIn(font, text) * f.wide
    let w = 0
    for (const ch of text) {
      // An accent doesn't change a letter's width.
      const code = ch.charCodeAt(0) < 127 ? ch.charCodeAt(0) : ch.normalize('NFD').charCodeAt(0)
      w += table[code - 32] !== undefined ? table[code - 32] / 1000 : this.standIn(font, ch) * f.wide
    }
    return w
  }

  width(text: string, s: Style): number {
    if (text.length > 100) return this.set(text, s).reduce((a, r) => a + r.width, 0)
    const key = `${s.font}|${s.size}|${s.bold ? 1 : 0}${s.italic ? 1 : 0}${s.shift ?? ''}|${s.spacing ?? 0}|${s.stretch ?? 1}|${text}`
    let w = this.cache.get(key)
    if (w === undefined) {
      w = this.set(text, s).reduce((a, r) => a + r.width, 0)
      if (this.cache.size > 50_000) this.cache.clear()
      this.cache.set(key, w)
    }
    return w
  }
}

export interface Span {
  text: string
  style: Style
  /** Where it leads, when it is a link. */
  link?: string
}
export interface Line {
  spans: (Span & { width: number })[]
  width: number
  /** How far its tallest letters reach above and below the line they stand on. */
  above: number
  below: number
}

const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/
/**
 * Breaks spans into lines no wider than `width` allows, at spaces and after hyphens, and inside a word only when one alone
 * is too wide. `width` may differ from line to line. A line break written in the text is "\n".
 */
export function breakLines(type: Type, spans: Span[], width: number | ((line: number) => number), wrap = true): Line[] {
  const room = typeof width === 'number' ? () => width : width
  const lines: Line[] = []
  let line: Line = { spans: [], width: 0, above: 0, below: 0 }
  const reach = (s: Style) => {
    const f = faceOf(s.font)
    line.above = Math.max(line.above, f.above * s.size)
    line.below = Math.max(line.below, f.below * s.size)
  }
  const push = (next?: Style) => {
    // Spaces at the end of a line hang over its edge.
    for (let last = line.spans.at(-1); last && /\s$/.test(last.text); last = line.spans.at(-1)) {
      const text = last.text.replace(/\s+$/, '')
      const w = text ? type.width(text, last.style) : 0
      line.width -= last.width - w
      if (text) {
        last.text = text
        last.width = w
        break
      }
      line.spans.pop()
    }
    lines.push(line)
    line = { spans: [], width: 0, above: 0, below: 0 }
    if (next) reach(next)
  }
  const put = (span: Span, text: string, w: number) => {
    const last = line.spans.at(-1)
    if (last && last.style === span.style && last.link === span.link) (last.text += text), (last.width += w)
    else line.spans.push({ ...span, text, width: w })
    line.width += w
    reach(span.style)
  }
  if (spans[0]) reach(spans[0].style)
  // A word may go on from one span into the next (half of it bold), so what is kept together is gathered first.
  let word: { span: Span; text: string; w: number }[] = []
  let wordWidth = 0
  const settle = () => {
    if (!word.length) return
    const bare = wordWidth - trailing(word)
    if (wrap && line.spans.length && line.width + bare > room(lines.length) + 0.01) push(word[0].span.style)
    if (wrap && bare > room(lines.length) + 0.01) {
      for (const { span, text } of word) {
        for (const ch of text) {
          const w = type.width(ch, span.style)
          if (line.spans.length && line.width + w > room(lines.length) + 0.01 && ch.trim()) push(span.style)
          put(span, ch, w)
        }
      }
    } else for (const { span, text, w } of word) put(span, text, w)
    word = []
    wordWidth = 0
  }
  const trailing = (parts: typeof word) => {
    const last = parts.at(-1)!
    const kept = last.text.trimEnd()
    return kept === last.text ? 0 : last.w - (kept ? type.width(kept, last.span.style) : 0)
  }
  for (const span of spans) {
    for (const part of span.text.split(/(\n)/)) {
      if (part === '\n') {
        settle()
        push(span.style)
        continue
      }
      for (const text of part.match(/[^\s-]*-+(?=\S)|[^\s]+\s*|\s+/g) ?? []) {
        for (const bit of WIDE.test(text) ? [...text] : [text]) {
          const w = type.width(bit, span.style)
          word.push({ span, text: bit, w })
          wordWidth += w
          if (/[\s-]$/.test(bit) || WIDE.test(bit)) settle()
        }
      }
    }
  }
  settle()
  if (line.spans.length || !lines.length || spans.at(-1)?.text.endsWith('\n')) push()
  return lines
}
