// List and heading numbers in Word files, worked out the way Word does. A Word file doesn't store "1.2.3" or "(b)":
// it stores rules (numbering.xml) and which paragraphs follow them, and Word counts as it goes. mammoth only says
// whether a list is numbered, so the reader works the labels out here and writes each one into its paragraph, between
// marks, before mammoth reads the file (wordRead.ts takes it back out as the paragraph's marker).

/** Brackets a label written into a paragraph: label at its start. */
export const LABEL_MARK = ''

interface Level {
  start: number
  format: string
  text: string
  /** Lower levels start again after this level: 0 means never, otherwise after a level up to this (1-based). */
  restart?: number
  /** "Legal" numbering: every number in the label is written as a plain number. */
  legal: boolean
  /** The paragraph style this level belongs to (headings numbered through their style). */
  style?: string
}

interface List {
  abstract: string
  levels: Map<number, Level>
  /** Starting numbers this list sets for itself, by level. */
  starts: Map<number, number>
}

const W = (e: Element | null | undefined, name: string) => e?.getAttribute(`w:${name}`) || null
const childEl = (e: Element | null | undefined, name: string) => (e ? (Array.from(e.childNodes).find((c) => c.nodeName === name) as Element | undefined) : undefined)
const childEls = (e: Element | null | undefined, name: string) => (e ? (Array.from(e.childNodes).filter((c) => c.nodeName === name) as Element[]) : [])
const val = (e: Element | null | undefined, name: string) => W(childEl(e, name), 'val')

function readLevel(lvl: Element): Level {
  const start = Number(val(lvl, 'w:start') ?? 1)
  const restart = val(lvl, 'w:lvlRestart')
  return {
    start: Number.isFinite(start) ? start : 1,
    format: val(lvl, 'w:numFmt') ?? 'decimal',
    text: val(lvl, 'w:lvlText') ?? '',
    restart: restart === null ? undefined : Number(restart),
    legal: !!childEl(lvl, 'w:isLgl') && val(lvl, 'w:isLgl') !== '0',
    style: val(lvl, 'w:pStyle') ?? undefined,
  }
}

/** Every list the numbering part defines, by its number (w:numId). */
export function readLists(numbering: Document | null): Map<string, List> {
  const lists = new Map<string, List>()
  if (!numbering) return lists
  const abstracts = new Map<string, Map<number, Level>>()
  const links = new Map<string, string>() // an abstract list that only points at a style's list: its style
  const owners = new Map<string, string>() // the abstract list that defines a style's list, by that style
  for (const a of Array.from(numbering.getElementsByTagName('w:abstractNum'))) {
    const levels = new Map<number, Level>()
    for (const lvl of childEls(a, 'w:lvl')) levels.set(Number(W(lvl, 'ilvl') ?? 0), readLevel(lvl))
    abstracts.set(W(a, 'abstractNumId') ?? '', levels)
    const link = val(a, 'w:numStyleLink')
    if (link) links.set(W(a, 'abstractNumId') ?? '', link)
    const owns = val(a, 'w:styleLink')
    if (owns) owners.set(owns, W(a, 'abstractNumId') ?? '')
  }
  for (const n of Array.from(numbering.getElementsByTagName('w:num'))) {
    const abstract = val(n, 'w:abstractNumId') ?? ''
    const levels = new Map(abstracts.get(abstract) ?? [])
    const starts = new Map<number, number>()
    for (const o of childEls(n, 'w:lvlOverride')) {
      const i = Number(W(o, 'ilvl') ?? 0)
      const s = val(o, 'w:startOverride')
      if (s !== null && Number.isFinite(Number(s))) starts.set(i, Number(s))
      const lvl = childEl(o, 'w:lvl')
      if (lvl) levels.set(i, readLevel(lvl))
    }
    lists.set(W(n, 'numId') ?? '', { abstract, levels, starts })
  }
  // A list defined as "the list of style X" takes its levels from the list that style uses.
  for (const list of lists.values()) {
    if (list.levels.size || !links.has(list.abstract)) continue
    const owner = owners.get(links.get(list.abstract)!)
    // It counts on from that list too.
    if (owner !== undefined) Object.assign(list, { abstract: owner, levels: new Map(abstracts.get(owner) ?? []) })
  }
  return lists
}

/** The numbering each paragraph style brings, following "based on" styles. */
export function readStyleNumbering(styles: Document | null): Map<string, { numId?: string; ilvl?: number }> {
  const out = new Map<string, { numId?: string; ilvl?: number }>()
  if (!styles) return out
  const byId = new Map<string, Element>()
  for (const s of Array.from(styles.getElementsByTagName('w:style'))) if (W(s, 'type') === 'paragraph') byId.set(W(s, 'styleId') ?? '', s)
  const resolve = (id: string, seen = new Set<string>()): { numId?: string; ilvl?: number } => {
    if (seen.has(id)) return {}
    seen.add(id)
    const s = byId.get(id)
    if (!s) return {}
    const numPr = childEl(childEl(s, 'w:pPr'), 'w:numPr')
    const based = val(s, 'w:basedOn')
    const inherited = based ? resolve(based, seen) : {}
    const numId = val(numPr, 'w:numId') ?? inherited.numId
    const ilvl = val(numPr, 'w:ilvl')
    return { numId, ilvl: ilvl !== null ? Number(ilvl) : inherited.ilvl }
  }
  for (const id of byId.keys()) {
    const n = resolve(id)
    if (n.numId) out.set(id, n)
  }
  return out
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
function roman(n: number) {
  let out = ''
  for (const [v, s] of ROMAN) while (n >= v) (out += s), (n -= v)
  return out
}
/** a, b, … z, aa, bb, … as Word writes letters past z. After thirty of a letter it is written in figures: a list can start at two billion. */
function letters(n: number) {
  if (n < 1 || n > 26 * 30) return String(n)
  const letter = String.fromCharCode(97 + ((n - 1) % 26))
  return letter.repeat(Math.floor((n - 1) / 26) + 1)
}
function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

/** A number written in one of Word's number formats. */
export function formatNumber(n: number, format: string): string {
  switch (format) {
    case 'none':
      return ''
    case 'lowerLetter':
      return letters(n)
    case 'upperLetter':
      return letters(n).toUpperCase()
    case 'lowerRoman':
      return n > 0 && n < 4000 ? roman(n) : String(n)
    case 'upperRoman':
      return n > 0 && n < 4000 ? roman(n).toUpperCase() : String(n)
    case 'decimalZero':
      return n < 10 && n >= 0 ? `0${n}` : String(n)
    case 'ordinal':
      return ordinal(n)
    case 'decimalEnclosedCircle':
      return n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : String(n)
    case 'decimalFullWidth':
      return String(n).replace(/\d/g, (d) => String.fromCodePoint(0xff10 + Number(d)))
    default:
      return String(n) // decimal, and formats spelled out in words, which are rare in lists
  }
}

/**
 * Bullets as Word stores them are often a letter in the Symbol or Wingdings font (private code points such as
 * U+F0B7). These are the ones lists use, as the characters they look like.
 */
const BULLETS: Record<number, string> = {
  0xf0b7: '•', 0xf0a7: '▪', 0xf06e: '■', 0xf0a8: '◆', 0xf076: '❖', 0xf0d8: '➢', 0xf0fc: '✓', 0xf0e0: '➢', 0xf071: '❑',
  0xf06f: '□', 0xf0a1: '○', 0xf0b2: '◊', 0xf0de: '➔', 0xf0e8: '➔', 0xf0f0: '⇨', 0xf0aa: '★', 0xf0ab: '★', 0xf09f: '•', 0xf02d: '–',
}
export function bulletText(text: string): string {
  const out = [...text].map((c) => {
    const cp = c.codePointAt(0)!
    if (cp >= 0xe000 && cp <= 0xf8ff) return BULLETS[cp] ?? '•'
    return c === 'o' && text.trim() === 'o' ? '◦' : c
  })
  return out.join('').trim() || '•'
}

/**
 * Works out the label of every numbered paragraph in a document, in order, and writes it at the paragraph's start
 * between LABEL_MARKs. Counters run per list (per abstract list unless a list sets its own start), lower levels start
 * again after a higher one, and a level's text such as "%1.%2." takes each level's current number.
 */
export function writeLabels(doc: Document, lists: Map<string, List>, styleNumbering: Map<string, { numId?: string; ilvl?: number }>) {
  const counters = new Map<string, (number | undefined)[]>()
  let written = 0
  for (const p of Array.from(doc.getElementsByTagName('w:p'))) {
    const pPr = childEl(p, 'w:pPr')
    const numPr = childEl(pPr, 'w:numPr')
    const style = val(pPr, 'w:pStyle')
    const fromStyle = style ? styleNumbering.get(style) : undefined
    const numId = val(numPr, 'w:numId') ?? fromStyle?.numId
    if (!numId || numId === '0') continue
    const list = lists.get(numId)
    if (!list) continue
    let ilvl = val(numPr, 'w:ilvl') !== null ? Number(val(numPr, 'w:ilvl')) : fromStyle?.ilvl
    if (ilvl === undefined && style) ilvl = [...list.levels.entries()].find(([, l]) => l.style === style)?.[0]
    ilvl = Math.min(Math.max(ilvl ?? 0, 0), 8)
    const level = list.levels.get(ilvl)
    if (!level) continue
    // A list that sets its own start counts for itself; otherwise lists sharing their rules carry on each other.
    const key = list.starts.size ? `num:${numId}` : `abs:${list.abstract}`
    const count = counters.get(key) ?? []
    counters.set(key, count)
    const startOf = (i: number) => list.starts.get(i) ?? list.levels.get(i)?.start ?? 1
    count[ilvl] = count[ilvl] === undefined ? startOf(ilvl) : count[ilvl]! + 1
    // Lower levels start again, unless their own rule says they carry on past this level.
    for (let deeper = ilvl + 1; deeper < 9; deeper++) {
      const r = list.levels.get(deeper)?.restart
      if (r === 0) continue
      if (r === undefined || ilvl < r) count[deeper] = undefined
    }
    let label: string
    if (level.format === 'bullet') label = bulletText(level.text)
    else
      label = level.text.replace(/%([1-9])/g, (_, k) => {
        const i = Number(k) - 1
        const l = list.levels.get(i)
        const n = count[i] ?? startOf(i)
        return formatNumber(n, level.legal && i < ilvl ? 'decimal' : l?.format === 'bullet' ? 'decimal' : (l?.format ?? 'decimal'))
      })
    if (level.format === 'none' && !/%/.test(level.text)) label = level.text
    const r = doc.createElementNS(p.namespaceURI ?? NS, 'w:r')
    const t = doc.createElementNS(p.namespaceURI ?? NS, 'w:t')
    t.setAttribute('xml:space', 'preserve')
    t.appendChild(doc.createTextNode(`${LABEL_MARK}${label}${LABEL_MARK}`))
    r.appendChild(t)
    p.insertBefore(r, pPr ? pPr.nextSibling : p.firstChild)
    written++
  }
  return written
}
const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
