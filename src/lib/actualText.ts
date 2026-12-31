// What a page's writing says, where the file spells it out. In Hindi and other Indian scripts letters join and change
// places, so the shapes drawn are not the letters typed; programs such as LibreOffice and Chrome therefore put the
// real letters beside them ("ActualText"). pdf.js, which reads the words for the rest of Cornerfold, passes over those.
// Runs in the export engine, which has the PDF library.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFStream, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib'
import { contentText } from './leftOut'

/**
 * One marked stretch of a page, in the order they open: its tag, and what it says if the file says so. `tail` is how wide
 * its last sign is, for the letters' size, when pdf.js takes that sign for a space and leaves it out.
 */
export type Mark = [tag: string, says: string | null, tail?: number]

const N = PDFName.of
/** More drawing than this on a page, or more marks, is no page of writing. */
const MOST_CONTENT = 32 * 1024 * 1024
/** What each drawing within a page counts for besides its own length, so that thousands of empty ones come to an end too. */
const EACH_DRAWING = 500
const MOST_MARKS = 200_000
/** What writes words on the page. */
const SHOWS = new Set(['Tj', 'TJ', "'", '"'])
const SPACE = '\0\t\n\f\r '
const ENDS = `${SPACE}()<>[]{}/%`

type Token = { kind: 'name' | 'string' | 'word' | 'other'; text: string } | { kind: 'dict'; says: string | null }

const decode = (s: PDFString | PDFHexString) => {
  try {
    return s.decodeText()
  } catch {
    return null
  }
}

/** The pieces of a content stream one after another; dictionaries as a whole, with only what they say. */
export function* tokens(s: string): Generator<Token & { from: number; to: number }> {
  let i = 0
  const skip = () => {
    for (; i < s.length; i++) {
      if (s[i] === '%') while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++
      else if (!SPACE.includes(s[i])) break
    }
  }
  const one = (): Token | null => {
    skip()
    if (i >= s.length) return null
    const c = s[i]
    const from = i
    if (c === '(') {
      let depth = 0
      for (; i < s.length; i++) {
        if (s[i] === '\\') i++
        else if (s[i] === '(') depth++
        else if (s[i] === ')' && !--depth) break
      }
      return { kind: 'string', text: s.slice(from, ++i) }
    }
    if (c === '<' && s[i + 1] === '<') {
      i += 2
      let says: string | null = null
      let key = ''
      // Deeper dictionaries are gone through as well, but only what this one says counts.
      for (let t = one(); t && !(t.kind === 'other' && t.text === '>>'); t = one()) {
        if (key === 'ActualText' && t.kind === 'string') says = decode(t.text[0] === '(' ? PDFString.of(t.text.slice(1, -1)) : PDFHexString.of(t.text.slice(1, -1)))
        key = t.kind === 'name' ? t.text : ''
      }
      return { kind: 'dict', says }
    }
    if (c === '<') {
      const end = s.indexOf('>', i)
      i = end < 0 ? s.length : end + 1
      return { kind: 'string', text: s.slice(from, i) }
    }
    if (c === '>' && s[i + 1] === '>') return (i += 2), { kind: 'other', text: '>>' }
    if (c === '/') {
      for (i++; i < s.length && !ENDS.includes(s[i]); i++);
      return { kind: 'name', text: s.slice(from + 1, i).replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))) }
    }
    if (ENDS.includes(c)) return i++, { kind: 'other', text: c }
    for (; i < s.length && !ENDS.includes(s[i]); i++);
    const text = s.slice(from, i)
    if (text === 'ID') {
      // The bytes of a picture written into the page, up to the word that ends them.
      const end = /[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ]|$)/g
      end.lastIndex = i
      i = end.exec(s) ? end.lastIndex : s.length
    }
    return { kind: 'word', text }
  }
  for (;;) {
    skip()
    const from = i
    const t = one()
    if (!t) return
    yield { ...t, from, to: Math.min(i, s.length) }
  }
}

/** Numbers a sign can have in its font that are a tab, a new line or a space where they stand for letters. */
const BLANK = new Set([9, 10, 11, 12, 13, 32])
/**
 * How wide the last sign of a piece of writing is, for its size, if pdf.js will take it for a space: its number is one
 * of those above, and the font doesn't say what it is. Fonts cut down by LibreOffice number their signs from one, so
 * every one with more than eight has some.
 */
function blankTail(doc: PDFDocument, font: PDFDict, shown: string, known: Map<PDFDict, Map<number, number>>): number {
  const bytes = shown[0] === '(' ? PDFString.of(shown.slice(1, -1)).asBytes() : PDFHexString.of(shown.slice(1, -1)).asBytes()
  const first = font.lookup(N('DescendantFonts'))
  const inner = first instanceof PDFArray ? first.lookup(0) : undefined
  const code = inner ? bytes[bytes.length - 2] * 256 + bytes[bytes.length - 1] : bytes[bytes.length - 1]
  if (!BLANK.has(code)) return 0
  let tails = known.get(font)
  if (!tails) known.set(font, (tails = new Map()))
  let tail = tails.get(code)
  if (tail === undefined) tails.set(code, (tail = widthOf(doc, font, inner, code)))
  return tail
}
/** How wide a sign is, for its size; 0 when the font says which letter it is. Worked out once for each sign: it can mean unpacking a long list. */
function widthOf(doc: PDFDocument, font: PDFDict, inner: PDFObject | undefined, code: number): number {
  const says = contentText(doc, font.get(N('ToUnicode')), 2_000_000)
  if (says && new RegExp(`<0*${code.toString(16)}>\\s*<`, 'i').test(says)) return 0
  const number = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined)
  if (!inner) {
    const widths = font.lookup(N('Widths'))
    return (widths instanceof PDFArray ? (number(widths.lookup(code - (number(font.lookup(N('FirstChar'))) ?? 0))) ?? 0) : 0) / 1000
  }
  if (!(inner instanceof PDFDict)) return 0
  // Either "from [w w w]" or "from to w", over and over.
  const w = inner.lookup(N('W'))
  if (w instanceof PDFArray)
    for (let i = 0; i + 1 < w.size(); ) {
      const [from, next] = [number(w.lookup(i)) ?? 0, w.lookup(i + 1)]
      if (next instanceof PDFArray) {
        if (code >= from && code < from + next.size()) return (number(next.lookup(code - from)) ?? 0) / 1000
        i += 2
      } else {
        if (code >= from && code <= (number(next) ?? -1)) return (number(w.lookup(i + 2)) ?? 0) / 1000
        i += 3
      }
    }
  return (number(inner.lookup(N('DW'))) ?? 1000) / 1000
}

/** Every marked stretch of a page, the drawings it uses included, in the order pdf.js meets them. Null when it can't be told. */
export function marksOn(doc: PDFDocument, index: number): Mark[] | null {
  const page = doc.getPages()[index]
  const out: Mark[] = []
  let room = MOST_CONTENT
  /** The stretches open now, and the outermost of them that says something. */
  const open: Mark[] = []
  let saying = -1
  let font: PDFDict | undefined
  const tails = new Map<PDFDict, Map<number, number>>()
  const walk = (contents: PDFObject | undefined, resources: PDFDict | undefined, inside: readonly PDFObject[]): boolean => {
    const text = contentText(doc, contents, room)
    if (text === null) return false
    room -= text.length + EACH_DRAWING
    const list = (kind: string) => resources?.lookup(N(kind))
    let [before, last]: (Token | null)[] = [null, null]
    let shown = ''
    for (const t of tokens(text)) {
      if (t.kind === 'word' && (t.text === 'BMC' || t.text === 'BDC')) {
        const tag = t.text === 'BMC' ? last : before
        let says: string | null = null
        if (t.text === 'BDC' && last?.kind === 'dict') says = last.says
        else if (t.text === 'BDC' && last?.kind === 'name') {
          const known = list('Properties')
          const d = known instanceof PDFDict ? known.lookup(N(last.text)) : undefined
          const s = d instanceof PDFDict ? d.lookup(N('ActualText')) : undefined
          if (s instanceof PDFString || s instanceof PDFHexString) says = decode(s)
        }
        const mark: Mark = [tag?.kind === 'name' ? tag.text : '', says]
        out.push(mark)
        if (says !== null && saying < 0) saying = open.length
        open.push(mark)
        if (out.length > MOST_MARKS) return false
      } else if (t.kind === 'word' && t.text === 'EMC') {
        open.pop()
        if (open.length <= saying) saying = -1
      } else if (t.kind === 'word' && t.text === 'Tf' && before?.kind === 'name') {
        const fonts = list('Font')
        const f = fonts instanceof PDFDict ? fonts.lookup(N(before.text)) : undefined
        font = f instanceof PDFDict ? f : undefined
      } else if (t.kind === 'word' && SHOWS.has(t.text) && saying >= 0 && font && shown) {
        const tail = blankTail(doc, font, shown, tails)
        if (tail) open[saying][2] = tail
        else open[saying].length = 2
      } else if (t.kind === 'word' && t.text === 'Do' && last?.kind === 'name') {
        const drawings = list('XObject')
        const ref = drawings instanceof PDFDict ? drawings.get(N(last.text)) : undefined
        const form = doc.context.lookup(ref)
        if (form instanceof PDFStream && form.dict.lookup(N('Subtype')) === N('Form')) {
          if (inside.includes(form) || inside.length > 20) return false
          const own = form.dict.lookup(N('Resources'))
          if (!walk(ref, own instanceof PDFDict ? own : resources, [...inside, form])) return false
        }
      }
      if (t.kind === 'string') shown = t.text
      else if (t.kind === 'word' && !/^[-+.\d]/.test(t.text)) shown = ''
      ;[before, last] = [last, t]
    }
    return true
  }
  const resources = page.node.Resources()
  return walk(page.node.get(N('Contents')), resources, []) && out.some(([, says]) => says) ? out : null
}
