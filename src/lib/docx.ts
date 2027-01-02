// Reads a Word document (.docx) into paragraphs, tables and sections (flow.ts), with everything a style, a list, a table's
// own style and the file's theme add to what the text itself says. Nothing in the file is run, and no address in it is
// followed: a picture kept elsewhere is left out.
import { drawChart } from './chart'
import type { Scene } from './drawing'
import { readDrawing, type Shapes } from './docxDrawing'
import { readMath } from './docxMath'
import { autoWidths, type Wanted } from './flowTable'
import { boxer } from './flowLayout'
import type { Block, Cell, Edge, Float, Flowing, Inline, Link, Look, Note, Para, Row, Section, Tab, Table, Thing, Turn } from './flow'
import type { Region } from './numberFormat'
import { BLACK, WHITE, hex, mixed, readTheme, tinted, type Colour, type Theme } from './officeColour'
import { BadOfficeError, type Package } from './package'
import type { Pictures, Seg } from './paint'
import type { Type } from './textSet'
import { formatNumber } from './numerals'
import { flag, kid, kids, num, within, type Node } from './xml'

/** Parts a newer Word wrote twice: the new way, which is understood here, and the old. */
export const KNOWS: ReadonlySet<string> = new Set(['wps', 'wpg', 'wpc', 'w14', 'w15'])

const twips = (s: string | undefined, or = 0) => {
  if (s === undefined || s === '') return or
  // Newer files may say a length with its unit.
  const m = /^(-?[\d.]+)(pt|in|cm|mm|pc|pi)$/.exec(s)
  if (m) return Number(m[1]) * { pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12, pi: 12 }[m[2] as 'pt']
  const n = num(s, NaN)
  return Number.isFinite(n) ? n / 20 : or
}
/** The most space Word lets anyone ask for, in points. */
const MOST_SPACE = 1584
const val = (n: Node | undefined, name: string) => kid(n, name)?.attrs.val
/** A switch is on when it is there, unless it says it isn't. */
const on = (n: Node | undefined) => (n ? flag(n.attrs.val, true) : undefined)

// ---- What styles and the text say ----

interface RunSay {
  font?: string
  /** For letters from right to left and the like, and for Chinese, Japanese and Korean. */
  other?: string
  east?: string
  size?: number
  otherSize?: number
  bold?: boolean
  italic?: boolean
  /** The same for Arabic, Hebrew, Hindi and the like. */
  otherBold?: boolean
  otherItalic?: boolean
  caps?: boolean
  small?: boolean
  strike?: boolean
  twice?: boolean
  hidden?: boolean
  under?: Look['under'] | null
  colour?: Colour | 'auto'
  back?: Colour | null
  shade?: Colour | null
  shift?: 'up' | 'down' | null
  raise?: number
  spacing?: number
  stretch?: number
  rtl?: boolean
  ring?: Edge | null
  style?: string
}
interface ParaSay {
  align?: string
  left?: number
  right?: number
  first?: number
  before?: number
  after?: number
  /** As a web page would have it: 14 points, and the larger of two neighbours. */
  looseBefore?: boolean
  looseAfter?: boolean
  lines?: Para['lines']
  tabs?: Tab[]
  cleared?: number[]
  edges?: Partial<Record<'top' | 'bottom' | 'left' | 'right' | 'between', Edge | null>>
  back?: Colour | null
  keepNext?: boolean
  keepLines?: boolean
  widow?: boolean
  newPage?: boolean
  rtl?: boolean
  heading?: number
  list?: string
  depth?: number
  tight?: boolean
  ruled?: boolean
}
const TOGGLES = ['bold', 'italic', 'otherBold', 'otherItalic', 'caps', 'small', 'strike', 'twice', 'hidden'] as const

const HIGHLIGHTS: Record<string, string> = { yellow: 'ffff00', green: '00ff00', cyan: '00ffff', magenta: 'ff00ff', blue: '0000ff', red: 'ff0000', darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000', darkYellow: '808000', darkGray: '808080', lightGray: 'c0c0c0', black: '000000', white: 'ffffff' }
const LINES: Record<string, Edge['kind']> = { double: 'double', triple: 'triple', dotted: 'dotted', dashed: 'dashed', dashSmallGap: 'dashed', dotDash: 'dashed', dotDotDash: 'dashed', wave: 'single', doubleWave: 'double' }
const THEMED: Record<string, string> = { text1: 'dk1', dark1: 'dk1', background1: 'lt1', light1: 'lt1', text2: 'dk2', dark2: 'dk2', background2: 'lt2', light2: 'lt2', hyperlink: 'hlink', followedHyperlink: 'folHlink' }

interface StyleSheet {
  kind: string
  name: string
  based?: string
  p?: Node
  r?: Node
  node: Node
}
interface Level {
  start: number
  format: string
  text: string
  then: 'tab' | 'space' | 'nothing'
  align: 'left' | 'center' | 'right'
  p?: Node
  r?: Node
  legal: boolean
  /** The level whose coming starts this one again; 0 for none. */
  again?: number
}

/** What is going on round the text being read. */
interface Around {
  /** The part of the file it is in, for its links. */
  part: string
  /** What a table's style says of its text. */
  table?: { p: ParaSay; r: RunSay }
  /** What letters of no colour are seen against, and the colour they have in a shape that gives them one. */
  ground?: Colour
  colour?: Colour
  /** The fields that were begun and not ended yet, one in another. */
  fields: Field[]
  /** What the note being read is called in the text. */
  sign?: string
  /** How wide the text is, for tables that go by it. */
  room: number
}
interface Field {
  code: string
  /** A box to tick or a list to choose from, in an older form. */
  form?: Node
  /** What it says is being written down now. */
  said: boolean
  number?: { what: 'page' | 'pages' | 'section' | 'place'; name?: string; format?: string }
  shown?: boolean
  link?: Link
}

export class Docx {
  private main: string
  private styles = new Map<string, StyleSheet>()
  private usual: Record<string, string | undefined> = {}
  private base: { p: ParaSay; r: RunSay } = { p: {}, r: {} }
  private levels = new Map<string, { list: string; levels: Map<number, Level>; starts: Map<number, number> }>()
  private counts = new Map<string, number[]>()
  private begun = new Set<string>()
  private theme: Theme
  private notes: Record<'foot' | 'end', { part?: string; byId: Map<string, Node>; count: number; format: string; first: number }>
  private ends: Note[] = []
  /** The notes being read just now. */
  private open = new Set<Node>()
  private every = 36
  /** Since 2013 a table's edge stands at the margin; before, its text did. */
  private modern: boolean
  missed = 0
  /** Changes were being tracked, and are shown as if they had all been accepted. */
  tracked = false
  /** Remarks beside the text, which aren't shown. */
  comments = 0
  /** The colour of its paper, when Word was told to show one. */
  private coloured: boolean
  readonly shapes: Shapes

  constructor(
    readonly file: Package,
    readonly type: Type,
    readonly pictures: Pictures,
    readonly region: Region,
  ) {
    this.main = file.first('', 'officeDocument') ?? 'word/document.xml'
    const at = (kind: string, usual: string) => file.first(this.main, kind) ?? `word/${usual}`
    const theme = file.first(this.main, 'theme')
    this.theme = { ...readTheme(file.xml(theme)), part: theme }
    this.readStyles(file.xml(at('styles', 'styles.xml')))
    this.readLists(file.xml(at('numbering', 'numbering.xml')))
    const settings = file.xml(at('settings', 'settings.xml'))
    this.every = twips(val(settings, 'defaultTabStop'), 36) || 36
    const mode = kids(kid(settings, 'compat'), 'compatSetting').find((c) => c.attrs.name === 'compatibilityMode')?.attrs.val
    this.modern = num(mode, 12) >= 15
    this.evenToo = on(kid(settings, 'evenAndOddHeaders')) ?? false
    this.coloured = on(kid(settings, 'displayBackgroundShape')) ?? false
    this.added = on(kid(settings, 'compat', 'doNotUseHTMLParagraphAutoSpacing')) ?? false
    this.loose = this.added ? 5 : 14
    const noted = (kind: 'foot' | 'end') => {
      const part = file.first(this.main, `${kind}notes`)
      const pr = kid(settings, `${kind}notePr`)
      const root = file.xml(part, KNOWS)
      return { part, byId: new Map(kids(root, `${kind}note`).filter((n) => !/separator|notice/i.test(n.attrs.type ?? '')).map((n) => [n.attrs['r:id'], n])), count: 0, format: val(pr, 'numFmt') ?? (kind === 'foot' ? 'decimal' : 'lowerRoman'), first: num(val(pr, 'numStart'), 1) }
    }
    this.notes = { foot: noted('foot'), end: noted('end') }
    this.shapes = { box: boxer(type), blocks: (content, part, looks, room) => this.blocks(content.kids, { part, fields: [], ...looks, room }), missed: () => void this.missed++ }
  }
  private evenToo: boolean
  private added: boolean
  /** What a space comes to that is left to the program, as a web page would have it. */
  private loose: number

  // ---- Styles ----

  private readStyles(xml: Node | undefined) {
    for (const s of kids(xml, 'style')) {
      const id = s.attrs.styleId
      if (!id) continue
      this.styles.set(id, { kind: s.attrs.type ?? 'paragraph', name: val(s, 'name') ?? id, based: val(s, 'basedOn'), p: kid(s, 'pPr'), r: kid(s, 'rPr'), node: s })
      if (flag(s.attrs.default)) this.usual[s.attrs.type ?? 'paragraph'] = id
    }
    const d = kid(xml, 'docDefaults')
    this.base = { p: this.paraSay(kid(d, 'pPrDefault', 'pPr')), r: this.runSay(kid(d, 'rPrDefault', 'rPr')) }
  }
  private chains = new Map<string, StyleSheet[]>()
  /** A style with those it is based on, the first of them first. */
  private chain(id: string | undefined, kind: string): StyleSheet[] {
    const from = id !== undefined && this.styles.get(id)?.kind === kind ? id : this.usual[kind]
    if (from === undefined) return []
    let out = this.chains.get(from)
    if (!out) {
      out = []
      const seen = new Set<string>()
      for (let at: string | undefined = from; at !== undefined && !seen.has(at); at = this.styles.get(at)?.based) {
        seen.add(at)
        const s = this.styles.get(at)
        if (s) out.unshift(s)
      }
      this.chains.set(from, out)
    }
    return out
  }

  private colour(n: Node | undefined, name = 'val', theme = 'themeColor'): Colour | 'auto' | undefined {
    if (!n) return undefined
    const own = hex(n.attrs[name])
    if (own) return own
    const themed = n.attrs[theme]
    const c = themed && this.theme.colours[THEMED[themed] ?? themed]
    if (c) {
      const part = (s: string | undefined) => (s ? parseInt(s, 16) / 255 : undefined)
      const suffix = theme === 'themeColor' ? 'theme' : 'themeFill'
      const [tint, shade] = [part(n.attrs[`${suffix}Tint`]), part(n.attrs[`${suffix}Shade`])]
      return tint !== undefined ? tinted(c, 1 - tint) : shade !== undefined ? tinted(c, shade - 1) : c
    }
    return n.attrs[name] === 'auto' ? 'auto' : undefined
  }
  /** A colour laid behind something: plain, or a pattern seen from so far away that it is one. */
  private shade(n: Node | undefined): Colour | null | undefined {
    if (!n) return undefined
    const kind = n.attrs.val ?? 'clear'
    if (kind === 'nil') return null
    const fill = this.colour(n, 'fill', 'themeFill')
    const front = this.colour(n, 'color')
    const share = kind === 'solid' ? 1 : /^pct(\d+)$/.test(kind) ? Number(kind.slice(3)) / 100 : kind === 'clear' ? 0 : 0.35
    if (!share) return fill === 'auto' || fill === undefined ? null : fill
    return mixed(fill === 'auto' || !fill ? WHITE : fill, front === 'auto' || !front ? BLACK : front, Math.min(1, share))
  }
  private edge(n: Node | undefined): Edge | null | undefined {
    if (!n) return undefined
    const kind = n.attrs.val ?? 'nil'
    if (kind === 'nil' || kind === 'none') return null
    const c = this.colour(n, 'color')
    const look = LINES[kind] ?? 'single'
    const one = Math.min(12, Math.max(0.25, num(n.attrs.sz, 4) / 8))
    return { width: look === 'double' ? one * 3 : look === 'triple' ? one * 5 : one, colour: c === 'auto' || !c ? BLACK : c, kind: look, space: num(n.attrs.space) }
  }

  private runSays = new WeakMap<Node, RunSay>()
  private runSay(n: Node | undefined): RunSay {
    if (!n) return {}
    const kept = this.runSays.get(n)
    if (kept) return kept
    const s: RunSay = {}
    for (const k of n.kids) {
      const v = k.attrs.val
      switch (k.name) {
        case 'rStyle': s.style = v; break // prettier-ignore
        case 'rFonts': {
          const themed = (t: string | undefined) => (t ? (/^major/.test(t) ? this.theme.fonts.major : this.theme.fonts.minor) || undefined : undefined)
          s.font = themed(k.attrs.asciiTheme ?? k.attrs.hAnsiTheme) ?? k.attrs.ascii ?? k.attrs.hAnsi ?? s.font
          s.east = k.attrs.eastAsia ?? s.east
          s.other = k.attrs['r:cs'] ?? k.attrs.cs ?? s.other
          break
        }
        case 'sz': s.size = num(v) / 2 || undefined; break // prettier-ignore
        case 'szCs': s.otherSize = num(v) / 2 || undefined; break // prettier-ignore
        case 'b': s.bold = on(k); break // prettier-ignore
        case 'i': s.italic = on(k); break // prettier-ignore
        case 'bCs': s.otherBold = on(k); break // prettier-ignore
        case 'iCs': s.otherItalic = on(k); break // prettier-ignore
        case 'caps': s.caps = on(k); break // prettier-ignore
        case 'smallCaps': s.small = on(k); break // prettier-ignore
        case 'strike': s.strike = on(k); break // prettier-ignore
        case 'dstrike': s.twice = on(k); break // prettier-ignore
        case 'vanish': s.hidden = on(k); break // prettier-ignore
        case 'u': {
          const c = this.colour(k, 'color')
          const kind = v === undefined || v === 'none' ? undefined : /^(double|wavyDouble)$/.test(v) ? 'double' : /^wav/.test(v) ? 'wave' : /^dott/.test(v) ? 'dotted' : /dash|dotDash|dotDotDash/i.test(v) ? 'dashed' : v === 'thick' ? 'thick' : 'single'
          s.under = kind ? { kind, ...(c && c !== 'auto' ? { colour: c } : {}), ...(v === 'words' ? { words: true } : {}) } : null
          break
        }
        case 'color': s.colour = this.colour(k); break // prettier-ignore
        case 'highlight': s.back = v === 'none' ? null : hex(HIGHLIGHTS[v ?? '']); break // prettier-ignore
        case 'shd': s.shade = this.shade(k); break // prettier-ignore
        case 'vertAlign': s.shift = v === 'superscript' ? 'up' : v === 'subscript' ? 'down' : null; break // prettier-ignore
        case 'position': s.raise = num(v) / 2; break // prettier-ignore
        case 'spacing': s.spacing = twips(v); break // prettier-ignore
        case 'w': s.stretch = Math.min(6, Math.max(0.01, num(v?.replace('%', ''), 100) / 100)); break // prettier-ignore
        case 'rtl': s.rtl = on(k); break // prettier-ignore
        case 'bdr': s.ring = this.edge(k); break // prettier-ignore
      }
    }
    this.runSays.set(n, s)
    return s
  }

  private paraSays = new WeakMap<Node, ParaSay>()
  private paraSay(n: Node | undefined): ParaSay {
    if (!n) return {}
    const kept = this.paraSays.get(n)
    if (kept) return kept
    const s: ParaSay = {}
    for (const k of n.kids) {
      const a = k.attrs
      switch (k.name) {
        case 'jc': s.align = a.val; break // prettier-ignore
        case 'ind':
          if ((a.left ?? a.start) !== undefined) s.left = twips(a.left ?? a.start)
          if ((a.right ?? a.end) !== undefined) s.right = twips(a.right ?? a.end)
          if (a.hanging !== undefined) s.first = -twips(a.hanging)
          else if (a.firstLine !== undefined) s.first = twips(a.firstLine)
          break
        case 'spacing':
          if (a.before !== undefined) s.before = Math.min(MOST_SPACE, twips(a.before))
          if (a.after !== undefined) s.after = Math.min(MOST_SPACE, twips(a.after))
          if (a.beforeAutospacing !== undefined) s.looseBefore = flag(a.beforeAutospacing)
          if (a.afterAutospacing !== undefined) s.looseAfter = flag(a.afterAutospacing)
          if (a.line !== undefined) s.lines = a.lineRule === 'exact' ? { points: Math.max(1, twips(a.line)) } : a.lineRule === 'atLeast' ? { points: Math.max(0, twips(a.line)), least: true } : { times: Math.min(20, Math.max(0.06, num(a.line, 240) / 240)) }
          break
        case 'tabs':
          for (const t of kids(k, 'tab')) {
            const at = twips(t.attrs.pos)
            if (t.attrs.val === 'clear') (s.cleared ??= []).push(at)
            else (s.tabs ??= []).push({ at, align: t.attrs.val === 'center' || t.attrs.val === 'right' || t.attrs.val === 'decimal' || t.attrs.val === 'bar' ? t.attrs.val : t.attrs.val === 'end' ? 'right' : 'left', leader: ({ dot: '.', hyphen: '-', underscore: '_', heavy: '_', middleDot: '·' } as const)[t.attrs.leader as 'dot'] })
          }
          break
        case 'pBdr':
          s.edges = Object.fromEntries((['top', 'bottom', 'left', 'right', 'between'] as const).flatMap((side) => { const e = this.edge(kid(k, side)); return e === undefined ? [] : [[side, e]] })) // prettier-ignore
          break
        case 'shd': s.back = this.shade(k); break // prettier-ignore
        case 'keepNext': s.keepNext = on(k); break // prettier-ignore
        case 'keepLines': s.keepLines = on(k); break // prettier-ignore
        case 'widowControl': s.widow = on(k); break // prettier-ignore
        case 'pageBreakBefore': s.newPage = on(k); break // prettier-ignore
        case 'bidi': s.rtl = on(k); break // prettier-ignore
        case 'contextualSpacing': s.tight = on(k); break // prettier-ignore
        case 'snapToGrid': s.ruled = on(k); break // prettier-ignore
        case 'outlineLvl': s.heading = num(a.val, 9) < 9 ? num(a.val) + 1 : 0; break // prettier-ignore
        case 'numPr':
          if (kid(k, 'numId')) s.list = val(k, 'numId')
          if (kid(k, 'ilvl')) s.depth = num(val(k, 'ilvl'))
          break
      }
    }
    this.paraSays.set(n, s)
    return s
  }

  /** What one thing says laid over what another said before it. */
  private over<T extends object>(under: T, top: T): T {
    const out = { ...under }
    for (const [k, v] of Object.entries(top)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
    return out
  }
  private overPara(under: ParaSay, top: ParaSay): ParaSay {
    const out = this.over(under, top)
    if (top.tabs || top.cleared) {
      const gone = (t: Tab) => [...(top.cleared ?? []), ...(top.tabs ?? []).map((x) => x.at)].some((at) => Math.abs(at - t.at) < 0.5)
      out.tabs = [...(under.tabs ?? []).filter((t) => !gone(t)), ...(top.tabs ?? [])].sort((a, b) => a.at - b.at)
    }
    if (top.edges) out.edges = { ...under.edges, ...top.edges }
    // A space that is said in points takes the place of one left to the program, and the other way round.
    if (top.before !== undefined && top.looseBefore === undefined) out.looseBefore = false
    if (top.after !== undefined && top.looseAfter === undefined) out.looseAfter = false
    return out
  }

  private runStyles = new Map<string, RunSay>()
  /** What a style with all it is based on says of letters. */
  private styleRun(id: string | undefined, kind: 'paragraph' | 'character'): RunSay {
    if (kind === 'character' && (id === undefined || this.styles.get(id)?.kind !== kind)) return {}
    const key = `${kind} ${id ?? ''}`
    let s = this.runStyles.get(key)
    if (!s) this.runStyles.set(key, (s = this.chain(id, kind).reduce((a, c) => this.over(a, this.runSay(c.r)), {} as RunSay)))
    return s
  }

  /** The looks of some letters: of a paragraph of this style, with what they say themselves. */
  private look(own: RunSay, style: string | undefined, a: Around, text = ''): Look & { hidden?: boolean; caps?: boolean; small?: boolean } {
    const levels = [a.table?.r ?? {}, this.styleRun(style, 'paragraph'), this.styleRun(own.style, 'character')]
    let s = levels.reduce((u, t) => this.over(u, t), this.base.r)
    // A style that makes bold what is bold already makes it plain again.
    for (const t of TOGGLES) {
      const set = levels.filter((l) => l[t] !== undefined)
      if (set.length) s[t] = set.filter((l) => l[t]).length % 2 === 1
    }
    s = this.over(s, own)
    const east = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(text)
    const other = s.rtl || /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text)
    const back = s.back ?? s.shade ?? undefined
    const ground = back ?? a.ground
    // Letters of no colour of their own are black, or white on something dark.
    const colour = s.colour && s.colour !== 'auto' ? s.colour : (a.colour ?? (ground && 0.299 * ground[0] + 0.587 * ground[1] + 0.114 * ground[2] < 0.24 ? WHITE : BLACK))
    return {
      font: (east ? (s.east ?? s.font) : other ? (s.other ?? s.font) : s.font) || 'Times New Roman',
      size: Math.max(1, (other ? (s.otherSize ?? s.size) : s.size) ?? 10),
      ...((other ? s.otherBold : s.bold) ? { bold: true } : {}),
      ...((other ? s.otherItalic : s.italic) ? { italic: true } : {}),
      ...(s.strike || s.twice ? { strike: true } : {}),
      ...(s.twice ? { twice: true } : {}),
      colour,
      ...(back ? { back } : {}),
      ...(s.under ? { under: s.under } : {}),
      ...(s.shift ? { shift: s.shift } : {}),
      ...(s.raise ? { raise: s.raise } : {}),
      ...(s.spacing ? { spacing: s.spacing } : {}),
      ...(s.stretch && s.stretch !== 1 ? { stretch: s.stretch } : {}),
      ...(s.ring ? { ring: s.ring } : {}),
      ...(s.hidden ? { hidden: true } : {}),
      ...(s.caps ? { caps: true } : {}),
      ...(s.small ? { small: true } : {}),
    }
  }

  // ---- Lists ----

  private readLists(xml: Node | undefined) {
    const level = (l: Node): Level => {
      const suff = val(l, 'suff')
      const jc = val(l, 'lvlJc')
      return { start: num(val(l, 'start'), 1), format: val(l, 'numFmt') ?? 'decimal', text: kid(l, 'lvlPicBulletId') ? '•' : (kid(l, 'lvlText')?.attrs.val ?? ''), then: suff === 'space' || suff === 'nothing' ? suff : 'tab', align: jc === 'right' || jc === 'end' ? 'right' : jc === 'center' ? 'center' : 'left', p: kid(l, 'pPr'), r: kid(l, 'rPr'), legal: on(kid(l, 'isLgl')) ?? false, again: kid(l, 'lvlRestart') ? num(val(l, 'lvlRestart')) : undefined }
    }
    const lists = new Map<string, Node>()
    for (const a of kids(xml, 'abstractNum')) lists.set(a.attrs.abstractNumId, a)
    const styled = new Map([...lists.values()].filter((a) => kid(a, 'styleLink')).map((a) => [val(a, 'styleLink'), a]))
    for (const n of kids(xml, 'num')) {
      let list = lists.get(val(n, 'abstractNumId') ?? '')
      // A list may only name the style that says what it looks like.
      const named = val(list, 'numStyleLink')
      if (named !== undefined) list = styled.get(named) ?? list
      if (!list) continue
      const levels = new Map(kids(list, 'lvl').map((l) => [num(l.attrs.ilvl), level(l)]))
      const starts = new Map<number, number>()
      for (const o of kids(n, 'lvlOverride')) {
        const i = num(o.attrs.ilvl)
        const own = kid(o, 'lvl')
        if (own) levels.set(i, level(own))
        if (kid(o, 'startOverride')) starts.set(i, num(val(o, 'startOverride'), 1))
      }
      this.levels.set(n.attrs.numId, { list: list.attrs.abstractNumId, levels, starts })
    }
  }
  /** The next number of a list, as it is written. */
  private label(list: string, depth: number): { level: Level; text: string } | null {
    const l = this.levels.get(list)
    const level = l?.levels.get(depth)
    if (!l || !level) return null
    let counts = this.counts.get(l.list)
    if (!counts) this.counts.set(l.list, (counts = []))
    // One that says where it starts does so the first time it is met.
    if (!this.begun.has(list)) {
      this.begun.add(list)
      for (const [i, start] of l.starts) counts[i] = start - 1
      if (l.starts.size) counts.length = Math.max(...l.starts.keys()) + 1
    }
    counts[depth] = counts[depth] === undefined ? level.start : counts[depth] + 1
    for (let i = depth + 1; i < Math.max(counts.length, 9); i++) {
      const again = l.levels.get(i)?.again
      if (again === 0 || (again !== undefined && depth >= again)) continue
      delete counts[i]
    }
    if (level.format === 'bullet' || level.format === 'none') return { level, text: level.format === 'none' ? level.text.replace(/%\d/g, '') : level.text }
    const text = level.text.replace(/%([1-9])/g, (_, d: string) => {
      const i = Number(d) - 1
      const at = l.levels.get(i)
      const n = counts[i] ?? at?.start ?? 1
      return formatNumber(n, level.legal ? 'decimal' : (at?.format ?? 'decimal'))
    })
    return { level, text }
  }

  // ---- Paragraphs ----

  private paraStyles = new Map<string, { say: ParaSay; numbered: ParaSay }>()
  /** What a style says of a paragraph, with its list's own indents laid under those of the style that names the list. */
  private stylePara(id: string | undefined): ParaSay {
    const key = id ?? ''
    let kept = this.paraStyles.get(key)
    if (!kept) {
      let say: ParaSay = {}
      for (const s of this.chain(id, 'paragraph')) {
        const own = this.paraSay(s.p)
        if (own.list !== undefined || own.depth !== undefined) {
          const list = own.list ?? say.list
          const level = list !== undefined ? this.levels.get(list)?.levels.get(own.depth ?? say.depth ?? 0) : undefined
          if (level) say = this.overPara(say, this.paraSay(level.p))
        }
        say = this.overPara(say, own)
      }
      kept = { say, numbered: say }
      this.paraStyles.set(key, kept)
    }
    return kept.say
  }

  /** One paragraph, and what stands beside it. Nothing for one that is hidden. */
  private para(n: Node, a: Around, held: Float[] = []): Para | null {
    const pPr = kid(n, 'pPr')
    const style = val(pPr, 'pStyle') ?? this.usual.paragraph
    const own = this.paraSay(pPr)
    let say = this.overPara(this.overPara(this.base.p, a.table?.p ?? {}), this.stylePara(style))
    const list = own.list ?? say.list
    const depth = Math.min(8, own.depth ?? say.depth ?? 0)
    const numbered = list !== undefined && list !== '0'
    if (numbered && (own.list !== undefined || own.depth !== undefined)) say = this.overPara(say, this.paraSay(this.levels.get(list)?.levels.get(depth)?.p))
    say = this.overPara(say, own)
    const around: Around = say.back ? { ...a, ground: say.back } : a
    const mark = this.runSay(kid(pPr, 'rPr'))
    const end = this.look(mark, style, around)
    const inline: Inline[] = held.map((float) => ({ kind: 'float', float }))
    this.runs(n, style, around, inline, undefined)
    const seen = inline.some((i) => i.kind !== 'mark')
    if (end.hidden && !seen) return null
    const label = numbered ? this.label(list, depth) : null
    const sheets = this.chain(style, 'paragraph')
    const heading = say.heading ?? headingOf(sheets)
    const align = { center: 'center', right: 'right', end: 'right', both: 'justify', justify: 'justify', lowKashida: 'justify', mediumKashida: 'justify', highKashida: 'justify', distribute: 'spread', thaiDistribute: 'justify' }[say.align ?? ''] as Para['align'] | undefined
    // Indents that would put it off the page are taken for a mistake.
    if (!a.table && (say.left ?? 0) > a.room) say = { ...say, left: 0, right: 0, first: 0 }
    const edges = say.edges && Object.fromEntries(Object.entries(say.edges).filter(([, e]) => e))
    const p: Para = {
      kind: 'para',
      inline,
      end,
      align: align ?? 'left',
      // Since Word 2013 the spaces of a justified line shrink a little when that gets one more word on it.
      ...(align === 'justify' && this.modern ? { give: 0.2 } : {}),
      left: say.left ?? 0,
      right: say.right ?? 0,
      first: say.first ?? 0,
      before: say.looseBefore ? this.loose : (say.before ?? 0),
      after: say.looseAfter ? this.loose : (say.after ?? 0),
      ...(say.looseBefore || say.looseAfter ? { soft: { before: say.looseBefore, after: say.looseAfter } } : {}),
      ...(numbered ? { list } : {}),
      style,
      ...(say.tight ? { tight: style ?? 'usual' } : {}),
      lines: say.lines ?? { times: 1 },
      tabs: say.tabs ?? [],
      every: this.every,
      ...(edges && Object.keys(edges).length ? { edges } : {}),
      ...(say.back ? { back: say.back } : {}),
      ...(say.keepNext ? { keepNext: true } : {}),
      ...(say.keepLines ? { keepLines: true } : {}),
      ...(say.widow === false ? { loose: true } : {}),
      ...(say.newPage ? { newPage: true } : {}),
      ...(say.rtl ? { rtl: true } : {}),
      ...(heading ? { heading } : {}),
      ...(say.ruled === false ? { ruled: false } : {}),
    }
    if (label && (label.text || label.level.then !== 'nothing')) {
      const look = this.look(this.over({ ...mark, under: undefined, style: mark.style }, this.runSay(label.level.r)), style, around, label.text)
      const plain = { ...look, ...(mark.under === undefined && !this.runSay(label.level.r).under ? { under: undefined } : {}) }
      p.label = { inline: [{ kind: 'text', text: look.caps ? label.text.toUpperCase() : label.text, look: plain }], align: label.level.align, then: label.level.then, look: plain }
    }
    return p
  }

  /** Everything in a paragraph, or in something inside one. */
  private runs(n: Node, style: string | undefined, a: Around, out: Inline[], link: Link | undefined) {
    for (const k of n.kids) {
      switch (k.name) {
        case 'r':
          this.run(k, style, a, out, a.fields.findLast((f) => f.link)?.link ?? link)
          break
        case 'hyperlink': {
          const at = this.file.rels(a.part).get(k.attrs['r:id'] ?? '')
          this.runs(k, style, a, out, at?.outside ? { url: at.target + (k.attrs.anchor ? `#${k.attrs.anchor}` : '') } : k.attrs.anchor ? { to: k.attrs.anchor } : link)
          break
        }
        case 'fldSimple': {
          const f: Field = { code: k.attrs.instr ?? '', said: true }
          fieldOf(f)
          a.fields.push(f)
          this.runs(k, style, a, out, link)
          if (f.number && !f.shown) out.push({ kind: 'number', ...f.number, said: '', look: this.look({}, style, a) })
          a.fields.pop()
          break
        }
        case 'bookmarkStart':
          if (k.attrs.name) out.push({ kind: 'mark', name: k.attrs.name })
          break
        case 'oMath':
        case 'oMathPara': {
          const look = this.look({}, style, a)
          const size = mathSize(k) ?? look.size
          const made = readMath(k, { ...look, size, font: 'Cambria Math' }, this.type)
          if (made) out.push({ kind: 'thing', thing: made, below: made.below, look })
          break
        }
        case 'sdt':
          this.runs(kid(k, 'sdtContent') ?? { ...k, kids: [] }, style, a, out, link)
          break
        // Text taken out while changes were tracked isn't part of the document any more.
        case 'del':
        case 'moveFrom':
          this.tracked = true
          break
        case 'pPr':
        case 'rPr':
          break
        case 'ins':
        case 'moveTo':
          this.tracked = true
          this.runs(k, style, a, out, link)
          break
        default:
          if (k.kids.length) this.runs(k, style, a, out, link)
      }
    }
  }

  private run(r: Node, style: string | undefined, a: Around, out: Inline[], link: Link | undefined) {
    const own = this.runSay(kid(r, 'rPr'))
    const plain = this.look(own, style, a)
    if (plain.hidden) return
    const text = (said: string, from: Partial<RunSay> = {}) => {
      if (!said) return
      const field = a.fields.at(-1)
      if (field && !field.said) return
      // What a page's number was when the file was saved gives way to what it is.
      const counted = a.fields.find((f) => f.number)
      const look = this.look({ ...own, ...from }, style, a, said)
      if (counted) {
        if (!counted.shown) out.push({ kind: 'number', ...counted.number!, said, look, link })
        else {
          const last = out.findLast((i) => i.kind === 'number')
          if (last?.kind === 'number') last.said += said
        }
        counted.shown = true
        return
      }
      if (look.small && !look.caps) {
        for (const bit of said.match(/\p{Ll}+|[^\p{Ll}]+/gu) ?? []) out.push({ kind: 'text', text: bit.toUpperCase(), look: /\p{Ll}/u.test(bit) ? { ...look, size: look.size * 0.8 } : look, link })
        return
      }
      out.push({ kind: 'text', text: look.caps ? said.toUpperCase() : said, look, link })
    }
    for (const k of r.kids) {
      // Inside a field, before it says anything, there is only its name.
      const unsaid = a.fields.length > 0 && !a.fields.at(-1)!.said
      switch (k.name) {
        case 't': {
          const said = k.attrs.space === 'preserve' ? k.text : k.text.trim()
          said.split(/(\t)/).forEach((part) => (part === '\t' ? out.push({ kind: 'tab', look: plain, link }) : text(part.replace(/[\r\n]+/g, ' '))))
          break
        }
        case 'tab':
          if (!unsaid) out.push({ kind: 'tab', look: plain, link })
          break
        case 'ptab':
          out.push({ kind: 'tab', look: plain, to: k.attrs.alignment === 'center' || k.attrs.alignment === 'right' ? k.attrs.alignment : 'left' })
          break
        case 'br':
          if (!unsaid) out.push({ kind: 'break', what: k.attrs.type === 'page' ? 'page' : k.attrs.type === 'column' ? 'column' : 'line', look: plain })
          break
        case 'cr':
          out.push({ kind: 'break', what: 'line', look: plain })
          break
        case 'noBreakHyphen':
          text('\u2011')
          break
        case 'softHyphen':
          text('\u00ad')
          break
        case 'sym': {
          const code = parseInt(k.attrs.char ?? '', 16)
          if (code) text(String.fromCodePoint(Math.min(0x10ffff, code)), { font: k.attrs.font, other: k.attrs.font, east: k.attrs.font })
          break
        }
        case 'pgNum':
          out.push({ kind: 'number', what: 'page', said: '', look: plain })
          break
        case 'fldChar': {
          const kind = k.attrs.fldCharType
          if (kind === 'begin') a.fields.push({ code: '', said: false, form: kid(k, 'ffData') })
          const f = a.fields.at(-1)
          if (!f) break
          if (kind === 'separate') {
            f.said = true
            fieldOf(f)
          } else if (kind === 'end') {
            if (!f.said) fieldOf(f)
            if (f.form) this.formField(f.form, text, out, plain)
            if (f.number && !f.shown) out.push({ kind: 'number', ...f.number, said: '', look: plain, link })
            a.fields.pop()
          }
          break
        }
        case 'instrText':
          if (a.fields.length) a.fields.at(-1)!.code += k.text
          break
        case 'drawing':
        case 'pict':
        case 'object':
          if (!unsaid) this.drawing(k, a, out, plain, link)
          break
        case 'footnoteReference':
        case 'endnoteReference': {
          const kind = k.name === 'footnoteReference' ? 'foot' : 'end'
          const list = this.notes[kind]
          const n = list.byId.get(k.attrs['r:id'] ?? '')
          // A note that points to itself would have no end.
          if (!n || !list.part || this.open.has(n)) break
          this.open.add(n)
          const custom = flag(k.attrs.customMarkFollows)
          const sign = custom ? '' : formatNumber(list.first + list.count++, list.format)
          const note: Note = { sign, blocks: this.blocks(n.kids, { part: list.part, fields: [], sign, room: a.room }) }
          this.open.delete(n)
          if (kind === 'end') this.ends.push(note)
          const look = plain.shift ? plain : { ...plain, shift: 'up' as const }
          if (kind === 'foot') out.push({ kind: 'note', note, look })
          else if (sign) out.push({ kind: 'text', text: sign, look })
          break
        }
        case 'commentReference':
          this.comments++
          break
        case 'footnoteRef':
        case 'endnoteRef':
          if (a.sign) text(a.sign)
          break
        case 'ruby':
          this.ruby(k, style, a, out, link)
          break
      }
    }
  }

  private formField(form: Node, text: (said: string) => void, out: Inline[], look: Look) {
    const list = kid(form, 'ddList')
    if (list) return text(kids(list, 'listEntry')[num(val(list, 'result') ?? val(list, 'default'))]?.attrs.val ?? '')
    const box = kid(form, 'checkBox')
    if (!box) return
    const ticked = on(kid(box, 'checked')) ?? on(kid(box, 'default')) ?? false
    out.push({ kind: 'thing', look, below: 0, thing: tickBox(num(val(box, 'size')) / 2 || look.size, ticked, look.colour) })
  }

  /** Chinese or Japanese with how it is read written small over it. */
  private ruby(n: Node, style: string | undefined, a: Around, out: Inline[], link: Link | undefined) {
    const said = (name: string) => {
      const list: Inline[] = []
      this.runs(kid(n, name) ?? { ...n, kids: [] }, style, a, list, link)
      return list.filter((i) => i.kind === 'text')
    }
    const [base, over] = [said('rubyBase'), said('rt')]
    const wide = (list: typeof base) => list.reduce((t, i) => t + this.type.width(i.text, i.look), 0)
    if (!over.length || !base.length) return out.push(...base)
    const [w, small] = [wide(base), wide(over)]
    const look = base[0].look
    const size = over[0].look.size
    const raise = num(val(kid(n, 'rubyPr'), 'hpsRaise')) / 2 || look.size
    const full = Math.max(w, small)
    out.push({
      kind: 'thing',
      look,
      link,
      below: look.size * 0.22,
      thing: {
        w: full,
        h: raise + size * 0.9 + look.size * 0.22,
        draw: async (pen, box) => {
          const line = box.y + box.h - look.size * 0.22
          for (const [list, room, y] of [[base, w, line], [over, small, line - raise]] as const) {
            let x = box.x + (full - room) / 2
            for (const i of list) x = await pen.text(i.text, i.look, x, y)
          }
        },
      },
    })
  }

  // ---- Drawings ----

  private scene(part: string): Omit<Scene, 'pen'> {
    return { file: this.file, part, theme: this.theme, type: this.type, pictures: this.pictures, text: [], field: (_, said) => said, chart: drawChart, region: this.region, missed: () => void this.missed++ }
  }
  private drawing(n: Node, a: Around, out: Inline[], look: Look, link: Link | undefined) {
    for (const d of readDrawing(n, this.scene(a.part), this.shapes, a.room, look)) {
      const url = d.link !== undefined ? this.file.rels(a.part).get(d.link) : undefined
      const to = url?.outside ? { url: url.target } : link
      if ('float' in d) out.push({ kind: 'float', float: d.float })
      else out.push({ kind: 'thing', thing: d.thing, look, link: to })
    }
  }

  // ---- Tables ----

  private table(n: Node, a: Around): Table | null {
    const pr = kid(n, 'tblPr')
    const sheets = this.chain(val(pr, 'tblStyle'), 'table')
    const own = [...sheets.map((s) => kid(s.node, 'tblPr')), pr]
    const last = <T>(f: (p: Node | undefined) => T | undefined) => own.map(f).findLast((v) => v !== undefined)
    const look = tableLook(kid(pr, 'tblLook'))
    const bands = [num(last((p) => val(p, 'tblStyleRowBandSize')), 1) || 1, num(last((p) => val(p, 'tblStyleColBandSize')), 1) || 1]
    const rowNodes: Node[] = []
    const gather = (x: Node) => {
      for (const k of x.kids) {
        if (k.name === 'tr') rowNodes.push(k)
        else if (k.name === 'sdt') gather(kid(k, 'sdtContent') ?? { ...k, kids: [] })
        else if (k.name === 'ins' || k.name === 'customXml' || k.name === 'smartTag') gather(k)
      }
    }
    gather(n)
    const rows = rowNodes.filter((r) => !on(kid(r, 'trPr', 'hidden')) && !kid(r, 'trPr', 'del'))
    if (rowNodes.some((r) => kid(r, 'trPr', 'del') ?? kid(r, 'trPr', 'ins'))) this.tracked = true
    if (!rows.length) return null
    const grid = kids(kid(n, 'tblGrid'), 'gridCol').map((g) => twips(g.attrs.w))
    // Each row's cells, by the column they begin in.
    const cellsOf = (x: Node): Node[] => x.kids.flatMap((k) => (k.name === 'tc' ? [k] : k.name === 'sdt' ? cellsOf(kid(k, 'sdtContent') ?? { ...k, kids: [] }) : k.name === 'customXml' || k.name === 'ins' ? cellsOf(k) : []))
    interface Placed {
      n: Node
      pr?: Node
      at: number
      across: number
      merge?: 'new' | 'on'
    }
    const placed: Placed[][] = rows.map((r) => {
      let at = num(val(kid(r, 'trPr'), 'gridBefore'))
      const list: Placed[] = []
      for (const c of cellsOf(r)) {
        const tc = kid(c, 'tcPr')
        const across = Math.min(200, Math.max(1, num(val(tc, 'gridSpan'), 1)))
        const h = kid(tc, 'hMerge')
        if (h && h.attrs.val !== 'restart' && list.length) {
          list.at(-1)!.across += across
          at += across
          continue
        }
        const v = kid(tc, 'vMerge')
        list.push({ n: c, pr: tc, at, across, ...(v ? { merge: v.attrs.val === 'restart' ? 'new' : 'on' } : {}) })
        at += across
      }
      return list
    })
    const columns = Math.max(grid.length, ...placed.map((r) => (r.length ? r.at(-1)!.at + r.at(-1)!.across : 0)))
    if (!columns || columns > 1000) return null
    // What every cell keeps clear, unless it says something else.
    const margins = { t: 0, r: 5.4, b: 0, l: 5.4 }
    for (const p of own) {
      const m = kid(p, 'tblCellMar')
      for (const [side, ...names] of [['t', 'top'], ['r', 'right', 'end'], ['b', 'bottom'], ['l', 'left', 'start']] as const) {
        const x = names.map((name) => kid(m, name)).find(Boolean)
        if (x) margins[side] = x.attrs.type === 'dxa' || x.attrs.type === undefined ? twips(x.attrs.w) : margins[side]
      }
    }
    const lines = own.reduce((all, p) => {
      const b = kid(p, 'tblBorders')
      for (const [side, ...names] of [['top', 'top'], ['bottom', 'bottom'], ['left', 'left', 'start'], ['right', 'right', 'end'], ['h', 'insideH'], ['v', 'insideV']] as const) {
        const e = this.edge(names.map((name) => kid(b, name)).find(Boolean))
        if (e !== undefined) all[side] = e
      }
      return all
    }, {} as Partial<Record<'top' | 'bottom' | 'left' | 'right' | 'h' | 'v', Edge | null>>)
    const shade = last((p) => this.shade(kid(p, 'shd')))
    const gap = twips(last((p) => kid(p, 'tblCellSpacing')?.attrs.w)) * 2

    const made: Row[] = rows.map((r, k) => {
      const trPr = kid(r, 'trPr')
      const tall = kid(trPr, 'trHeight')
      const ex = kid(r, 'tblPrEx')
      const cells: Cell[] = []
      for (const c of placed[k]) {
        if (c.merge === 'on') {
          // The cell above goes on through this one; without one above, it is a cell like any other.
          const above = placed[k - 1]?.find((x) => x.at === c.at && x.merge)
          if (above) continue
        }
        let down = 1
        if (c.merge) while (k + down < rows.length && placed[k + down].some((x) => x.at === c.at && x.merge === 'on')) down++
        const first = { row: k === 0, col: c.at === 0 }
        const end = { row: k + down >= rows.length, col: c.at + c.across >= columns }
        const conditions = partsOf(look, k, c.at, rows.length, columns, c.across, bands)
        const styled = conditions.flatMap((name) => sheets.flatMap((s) => kids(s.node, 'tblStylePr').filter((t) => t.attrs.type === name).map((node) => ({ name, node }))))
        // The lines of the table, then those of the part of it this cell is in, then its own.
        const edges: Cell['edges'] = { top: first.row ? lines.top : lines.h, bottom: end.row ? lines.bottom : lines.h, left: first.col ? lines.left : lines.v, right: end.col ? lines.right : lines.v }
        const apply = (b: Node | undefined, inner?: string) => {
          if (!b) return
          const at = (name: string, ...more: string[]) => this.edge([name, ...more].map((x) => kid(b, x)).find(Boolean))
          // In a part of several rows or columns, its outer lines are only round it.
          const [rowPart, colPart] = [inner === 'firstRow' || inner === 'lastRow' || !!inner?.endsWith('Horz'), inner === 'firstCol' || inner === 'lastCol' || !!inner?.endsWith('Vert')]
          const say = { top: at('top'), bottom: at('bottom'), left: at('left', 'start'), right: at('right', 'end'), h: at('insideH'), v: at('insideV') }
          const set = (side: 'top' | 'bottom' | 'left' | 'right', e: Edge | null | undefined) => e !== undefined && (edges[side] = e)
          set('top', !inner || rowPart || first.row ? say.top : say.h)
          set('bottom', !inner || rowPart || end.row ? say.bottom : say.h)
          set('left', !inner || colPart || first.col ? say.left : say.v)
          set('right', !inner || colPart || end.col ? say.right : say.v)
        }
        for (const s of styled) apply(kid(s.node, 'tcPr', 'tcBorders') ?? kid(s.node, 'tblPr', 'tblBorders'), s.name)
        if (ex) apply(kid(ex, 'tblBorders'))
        const exact = c.pr && kid(c.pr, 'tcBorders')
        if (exact) apply({ ...exact, kids: exact.kids.filter((x) => !/^inside/.test(x.name)) })
        // A cell of several rows ends with what its last part says.
        if (down > 1) {
          const foot = this.edge(kid(placed[k + down - 1].find((x) => x.at === c.at)?.pr, 'tcBorders', 'bottom'))
          if (foot !== undefined) edges.bottom = foot
        }
        const shades = [shade, ...sheets.map((s) => this.shade(kid(s.node, 'tcPr', 'shd'))), ...styled.map((s) => this.shade(kid(s.node, 'tcPr', 'shd'))), this.shade(kid(c.pr, 'shd'))]
        const back = shades.findLast((x) => x !== undefined) ?? undefined
        const pad = { ...margins }
        const mar = kid(c.pr, 'tcMar')
        for (const [side, ...names] of [['t', 'top'], ['r', 'right', 'end'], ['b', 'bottom'], ['l', 'left', 'start']] as const) {
          const x = names.map((name) => kid(mar, name)).find(Boolean)
          if (x) pad[side] = twips(x.attrs.w)
        }
        const text = { p: sheets.reduce((u, s) => this.overPara(u, this.paraSay(s.p)), {} as ParaSay), r: sheets.reduce((u, s) => this.over(u, this.runSay(s.r)), {} as RunSay) }
        for (const s of styled) {
          text.p = this.overPara(text.p, this.paraSay(kid(s.node, 'pPr')))
          text.r = this.over(text.r, this.runSay(kid(s.node, 'rPr')))
        }
        const stand = [...sheets.map((s) => val(kid(s.node, 'tcPr'), 'vAlign')), ...styled.map((s) => val(kid(s.node, 'tcPr'), 'vAlign')), val(c.pr, 'vAlign')].findLast((x) => x !== undefined)
        const way = val(c.pr, 'textDirection')
        const room = Math.max(10, grid.slice(c.at, c.at + c.across).reduce((t, w) => t + w, 0) - pad.l - pad.r || a.room / columns)
        const blocks = this.blocks(c.n.kids, { ...a, table: text, ground: back ?? a.ground, fields: a.fields, room })
        // A cell has to end with a paragraph. After a table in it, an empty one is only there for that, and takes no room.
        if (blocks.at(-2)?.kind === 'table' && hollow(blocks.at(-1)!)) blocks.pop()
        // A space left to the program is none at the edge of a cell.
        const [top, foot] = [blocks[0], blocks.at(-1)]
        if (top?.kind === 'para' && top.soft?.before) top.before = 0
        if (foot?.kind === 'para' && foot.soft?.after) foot.after = 0
        cells.push({ at: c.at, across: c.across, down, blocks, pad, ...(back ? { back } : {}), edges, stand: stand === 'center' || stand === 'bottom' ? stand : 'top', ...(way === 'btLr' || way === 'tbLrV' ? { turn: 270 as const } : way === 'tbRl' || way === 'tbRlV' ? { turn: 90 as const } : {}) })
      }
      const first = cells[0]?.blocks[0]
      return {
        cells,
        ...(tall && num(tall.attrs.val) ? { height: { points: twips(tall.attrs.val), exact: tall.attrs.hRule === 'exact' } } : {}),
        ...(on(kid(trPr, 'tblHeader')) ? { head: true } : {}),
        ...(on(kid(trPr, 'cantSplit')) ? { whole: true } : {}),
        ...(first?.kind === 'para' && first.keepNext ? { keepNext: true } : {}),
      }
    })

    const widths = this.widths(placed, made, grid, columns, last((p) => kid(p, 'tblW')), last((p) => val(p, 'tblLayout') ?? kid(p, 'tblLayout')?.attrs.type) === 'fixed', a.room)
    const indent = last((p) => kid(p, 'tblInd'))
    const jc = last((p) => val(p, 'jc'))
    const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : 'left'
    const left = align === 'left' ? (indent && /^dxa$/.test(indent.attrs.type ?? 'dxa') ? twips(indent.attrs.w) : 0) - (this.modern ? 0 : margins.l) : 0
    return { kind: 'table', widths, rows: made, left, align, gap, ...(on(kid(pr, 'bidiVisual')) ? { rtl: true } : {}) }
  }

  /** How wide each column is: as the cells say, or the table, or as what is in them asks for. */
  private widths(placed: { pr?: Node; at: number; across: number }[][], rows: readonly Row[], grid: number[], columns: number, whole: Node | undefined, fixed: boolean, room: number, ): number[] {
    const total = whole?.attrs.type === 'dxa' ? twips(whole.attrs.w) : whole?.attrs.type === 'pct' || /%$/.test(whole?.attrs.w ?? '') ? (room * (/%$/.test(whole!.attrs.w) ? num(whole!.attrs.w.slice(0, -1)) / 100 : num(whole!.attrs.w) / 5000)) : 0
    const said = new Array<number | undefined>(columns)
    for (const r of placed)
      for (const c of r) {
        if (c.across > 1 || said[c.at]) continue
        const w = kid(c.pr, 'tcW')
        const points = w?.attrs.type === 'dxa' || (w && w.attrs.type === undefined) ? twips(w.attrs.w) : w?.attrs.type === 'pct' ? ((total || room) * num(w.attrs.w.replace('%', ''))) / (/%$/.test(w.attrs.w) ? 100 : 5000) : 0
        if (points > 0) said[c.at] = points
      }
    let widths = Array.from({ length: columns }, (_, i) => said[i] ?? grid[i] ?? 0)
    const known = widths.every((w) => w > 0)
    // A table that fits itself to what is in it gives no column less than its longest word needs.
    const fits = !fixed && rows.length <= 1000
    const wanted: Wanted[] = known && !fits ? [] : rows.flatMap((r) => r.cells.map((c) => ({ at: c.at, across: c.across, ...this.wishes(c.blocks, c.pad.l + c.pad.r) })))
    // Nothing is said of some of them: they are as wide as what is in them asks for.
    if (!known) widths = autoWidths(wanted, columns, total || room, widths)
    const add = (list: readonly number[]) => list.reduce((t, w) => t + w, 0)
    let sum = add(widths)
    if (total > 0 && Math.abs(sum - total) > total * 0.02) widths = widths.map((w) => (w * total) / sum)
    // One that is left to the program isn't let out of its column, unless it was saved that way.
    else if (!fixed && !total && sum > room + 12 && Math.abs(sum - add(grid)) > 6) widths = widths.map((w) => (w * room) / sum)
    if (!known || !fits) return widths
    sum = add(widths)
    const least = new Array<number>(columns).fill(0)
    for (const c of wanted) if (c.across === 1) least[c.at] = Math.max(least[c.at], c.least)
    let lacks = 0
    for (const [i, w] of widths.entries()) if (least[i] > w + 1) lacks += least[i] - w
    if (!lacks) return widths
    const grown = widths.map((w, i) => (least[i] > w + 1 ? least[i] : w))
    // What they need more comes from the room beside the table, if it may grow, and then from the other columns.
    const over = total ? lacks : Math.max(0, sum + lacks - Math.max(sum, room))
    const spare = widths.map((w, i) => Math.max(0, grown[i] > w ? 0 : w - least[i]))
    const share = Math.min(1, over / (add(spare) || 1))
    return grown.map((w, i) => w - spare[i] * share)
  }
  /** How narrow a cell can be for its longest word, and how wide it would be if no line broke. */
  private wishes(blocks: readonly Block[], pad: number): { least: number; most: number } {
    let [least, most] = [0, 0]
    for (const b of blocks) {
      if (b.kind === 'table') {
        const w = b.widths.reduce((t, x) => t + x, 0)
        ;[least, most] = [Math.max(least, w), Math.max(most, w)]
        continue
      }
      const sides = b.left + b.right
      let [line, word] = [sides + Math.max(0, b.first), 0]
      const put = (w: number) => ((line += w), (word += w), (least = Math.max(least, word + sides)))
      for (const i of [...(b.label?.inline ?? []), ...b.inline]) {
        if (i.kind === 'break') {
          most = Math.max(most, line)
          ;[line, word] = [sides, 0]
        } else if (i.kind === 'text') {
          for (const part of i.text.match(/[^ -]+-*|[ -]+/g) ?? []) {
            if (part[0] === ' ') line += this.type.width(part, i.look)
            else put(this.type.width(part, i.look))
            if (/[ -]$/.test(part)) word = 0
          }
        } else if (i.kind === 'thing') put(i.thing.w)
        else if (i.kind === 'tab') [line, word] = [line + 36, 0]
      }
      most = Math.max(most, line)
    }
    return { least: least + pad, most: most + pad + 0.5 }
  }

  // ---- Everything in order ----

  blocks(nodes: readonly Node[], a: Around): Block[] {
    const out: Block[] = []
    let marks: string[] = []
    /** What stands by itself belongs to the next paragraph. */
    let held: Float[] = []
    let frame: { say: string; pr: Node; blocks: Block[] } | undefined
    const close = () => {
      if (frame) held.push(frameOf(frame.pr, frame.blocks))
      frame = undefined
    }
    const walk = (list: readonly Node[]) => {
      for (const n of list) {
        if (n.name === 'p') {
          const pr = kid(n, 'pPr', 'framePr')
          const framed = pr && (pr.attrs.dropCap !== 'none' || pr.attrs.w !== undefined || pr.attrs.hAnchor !== undefined || pr.attrs.vAnchor !== undefined)
          if (framed) {
            const say = JSON.stringify(pr.attrs)
            if (frame && frame.say !== say) close()
            frame ??= { say, pr, blocks: [] }
            const p = this.para(n, a)
            if (p) frame.blocks.push(p)
            continue
          }
          close()
          const p = this.para(n, a, held)
          if (!p) continue
          held = []
          if (marks.length) p.inline.unshift(...marks.map((name): Inline => ({ kind: 'mark', name })))
          marks = []
          out.push(p)
        } else if (n.name === 'tbl') {
          close()
          const t = this.table(n, a)
          if (!t) continue
          const loose = floatingTable(kid(n, 'tblPr', 'tblpPr'), t, a.room)
          if (loose) held.push(loose)
          else out.push(t)
        } else if (n.name === 'bookmarkStart' && n.attrs.name) marks.push(n.attrs.name)
        else if (n.name === 'sdt') walk(kid(n, 'sdtContent')?.kids ?? [])
        else if (n.name === 'altChunk') this.missed++
        else if (n.name === 'oMathPara' || n.name === 'oMath') {
          const p = this.para({ name: 'p', attrs: {}, text: '', kids: [n] }, a, held)
          held = []
          if (p) out.push({ ...p, align: 'center' })
        } else if (!/^(sectPr|del|moveFrom|tcPr|.*Pr)$/.test(n.name) && n.kids.length) walk(n.kids)
      }
    }
    walk(nodes)
    close()
    if (held.length) {
      const last = out.findLast((b): b is Para => b.kind === 'para')
      if (last) last.inline.push(...held.map((float): Inline => ({ kind: 'float', float })))
      else out.push({ ...EMPTY, end: this.look({}, undefined, a), inline: held.map((float) => ({ kind: 'float', float })) })
    }
    return out
  }

  // ---- Sections ----

  private edgeBlocks = new Map<string, Block[]>()
  private section(pr: Node | undefined, before: Section | undefined): Section {
    const at = (name: string) => kid(pr, name)
    const sz = at('pgSz')?.attrs
    let size: [number, number] = before?.size ?? [612, 792]
    const [w, h] = [twips(sz?.w, size[0]), twips(sz?.h, size[1])]
    if (w > 30 && h > 30 && w < 14_400 && h < 14_400) size = [w, h]
    const mar = at('pgMar')?.attrs
    const m = (k: string, or: number) => twips(mar?.[k], or)
    const gutter = m('gutter', 0)
    const sides = { left: Math.max(0, m('left', before?.margins.left ?? 72)) + gutter, right: Math.max(0, m('right', before?.margins.right ?? 72)) }
    // Margins that leave nothing between them are taken for a mistake.
    if (size[0] - sides.left - sides.right < 20) sides.left = sides.right = size[0] * 0.1
    const [top, bottom] = [m('top', before?.margins.top ?? 72), m('bottom', before?.margins.bottom ?? 72)]
    const body = size[0] - sides.left - sides.right
    const cols = at('cols')
    const count = Math.min(45, Math.max(1, Math.round(num(cols?.attrs.num, 1))))
    const gap = Math.min(twips(cols?.attrs.space, 36), body / 2)
    const own = kids(cols, 'col')
    let columns = count > 1 ? Array.from({ length: count }, (_, i) => ({ width: (body - gap * (count - 1)) / count, gap: i < count - 1 ? gap : 0 })) : []
    if (count > 1 && own.length >= count && !flag(cols!.attrs.equalWidth, true)) columns = own.slice(0, count).map((c, i) => ({ width: Math.max(10, twips(c.attrs.w, body / count)), gap: i < count - 1 ? twips(c.attrs.space) : 0 }))
    const heads: Section['heads'] = { ...before?.heads }
    const feet: Section['feet'] = { ...before?.feet }
    for (const [name, into] of [['headerReference', heads], ['footerReference', feet]] as const)
      for (const ref of kids(pr, name)) {
        const turn: Turn = ref.attrs.type === 'first' ? 'first' : ref.attrs.type === 'even' ? 'even' : 'usual'
        const part = this.file.linked(this.main, ref.attrs['r:id'])
        if (!part) continue
        // Two sections may share one, and each has text of its own width.
        const key = `${part} ${Math.round(body)}`
        if (!this.edgeBlocks.has(key)) this.edgeBlocks.set(key, this.blocks(this.file.xml(part, KNOWS)?.kids ?? [], { part, fields: [], room: body }))
        into[turn] = this.edgeBlocks.get(key)
      }
    const type = val(pr, 'type')
    const nums = at('pgNumType')?.attrs
    const grid = at('docGrid')?.attrs
    const bd = at('pgBorders')
    const lines = bd && Object.fromEntries((['top', 'bottom', 'left', 'right'] as const).flatMap((side) => { const e = this.edge(kid(bd, side)); return e ? [[side, e]] : [] })) // prettier-ignore
    const stand = val(pr, 'vAlign')
    return {
      size,
      margins: { top: Math.abs(top), bottom: Math.abs(bottom), ...sides },
      firm: { top: top < 0, bottom: bottom < 0 },
      header: Math.max(0, m('header', before?.header ?? 36)),
      footer: Math.max(0, m('footer', before?.footer ?? 36)),
      start: type === 'continuous' ? 'here' : type === 'evenPage' ? 'even' : type === 'oddPage' ? 'odd' : type === 'nextColumn' ? 'column' : 'page',
      ...(nums?.start !== undefined ? { restart: num(nums.start, 1) } : {}),
      ...(nums?.fmt ? { format: nums.fmt } : {}),
      titled: on(at('titlePg')) ?? false,
      columns,
      ruled: flag(cols?.attrs.sep),
      heads,
      feet,
      ...(lines && Object.keys(lines).length ? { edges: { lines, from: bd.attrs.offsetFrom === 'page' ? 'page' : 'text', on: bd.attrs.display === 'firstPage' ? 'first' : bd.attrs.display === 'notFirstPage' ? 'others' : 'all' } } : {}),
      ...(grid && (grid.type === 'lines' || grid.type === 'linesAndChars') && num(grid.linePitch) ? { pitch: twips(grid.linePitch) } : {}),
      stand: stand === 'center' ? 'center' : stand === 'bottom' ? 'bottom' : 'top',
      blocks: [],
    }
  }

  read(): Flowing {
    const root = this.file.xml(this.main, KNOWS)
    // One is all a file should have. Programs that put files together have been seen to write several.
    const bodies = kids(root, 'body')
    if (!bodies.length) throw new BadOfficeError()
    const parts: { nodes: Node[]; pr: Node | undefined }[] = []
    let nodes: Node[] = []
    const gather = (list: readonly Node[]) => {
      for (const n of list) {
        if (n.name === 'sdt' && [...within(n, 'sectPr')].length) {
          gather(kid(n, 'sdtContent')?.kids ?? [])
          continue
        }
        if (n.name === 'sectPr') continue
        nodes.push(n)
        const pr = n.name === 'p' ? kid(n, 'pPr', 'sectPr') : undefined
        if (!pr) continue
        parts.push({ nodes, pr })
        nodes = []
      }
    }
    for (const body of bodies) {
      gather(body.kids)
      parts.push({ nodes, pr: kid(body, 'sectPr') })
      nodes = []
    }
    const sections: Section[] = []
    const fields: Field[] = []
    for (const [i, p] of parts.entries()) {
      const s = this.section(p.pr, sections.at(-1))
      const room = s.columns[0]?.width ?? s.size[0] - s.margins.left - s.margins.right
      s.blocks = this.blocks(p.nodes, { part: this.main, fields, room })
      // The paragraph that only holds the end of a section takes no room.
      const last = s.blocks.at(-1)
      if (i < parts.length - 1 && s.blocks.length > 1 && last?.kind === 'para' && !last.inline.length && !last.label && kid(p.nodes.at(-1), 'pPr', 'sectPr')) s.blocks.pop()
      sections.push(s)
    }
    if (this.ends.length) {
      const end = sections.at(-1)!
      const line: Para = { ...EMPTY, end: this.look({ size: 4 }, undefined, { part: this.main, fields: [], room: 0 }), right: Math.max(0, (end.columns[0]?.width ?? end.size[0] - end.margins.left - end.margins.right) - 144), before: 12, edges: { top: { width: 0.5, colour: BLACK, kind: 'single' } } }
      end.blocks.push(line, ...this.ends.flatMap((n) => n.blocks))
    }
    const back = this.coloured ? this.colour(kid(root, 'background'), 'color') : undefined
    return { sections, evenToo: this.evenToo, added: this.added, looseCells: !this.modern, ...(back && back !== 'auto' ? { back } : {}) }
  }
}

const EMPTY: Omit<Para, 'end'> = { kind: 'para', inline: [], align: 'left', left: 0, right: 0, first: 0, before: 0, after: 0, lines: { times: 1 }, tabs: [], every: 36 }

const hollow = (b: Block) => b.kind === 'para' && !b.inline.some((i) => i.kind !== 'mark') && !b.label && !b.edges

/** Word's own headings by their names, for files whose styles don't say the level. */
function headingOf(sheets: readonly StyleSheet[]): number | undefined {
  for (const s of sheets.toReversed()) {
    const m = /^heading ([1-9])$/i.exec(s.name)
    if (m) return Number(m[1])
  }
  return undefined
}

/** What a field is, by the name it was given. */
function fieldOf(f: Field) {
  const code = f.code.trim()
  const name = /^\w+/.exec(code)?.[0].toUpperCase()
  const format = /\\\*\s*"?(\w+)/.exec(code)?.[1]
  const how = format && { roman: 'lowerRoman', ROMAN: 'upperRoman', alphabetic: 'lowerLetter', ALPHABETIC: 'upperLetter', Arabic: 'decimal' }[format]
  const extra = how ? { format: how } : {}
  if (name === 'PAGE') f.number = { what: 'page', ...extra }
  else if (name === 'NUMPAGES') f.number = { what: 'pages', ...extra }
  else if (name === 'SECTIONPAGES') f.number = { what: 'section', ...extra }
  else if (name === 'PAGEREF') {
    const to = /^PAGEREF\s+"?([^\s"\\]+)/i.exec(code)?.[1]
    if (to) f.number = { what: 'place', name: to }
    if (to && /\\h/i.test(code)) f.link = { to }
  } else if (name === 'HYPERLINK') {
    const url = /^HYPERLINK\s+(?:\\[^l]\s+)*"([^"]*)"/i.exec(code)?.[1]
    const to = /\\l\s+"([^"]*)"/i.exec(code)?.[1]
    if (url) f.link = { url: to ? `${url}#${to}` : url }
    else if (to) f.link = { to }
  } else if (name === 'REF' && /\\h/i.test(code)) {
    const to = /^REF\s+"?([^\s"\\]+)/i.exec(code)?.[1]
    if (to) f.link = { to }
  }
}

/** A box to tick, as large as letters of this size. */
function tickBox(size: number, ticked: boolean, colour: Colour): Thing {
  const [side, line] = [size * 0.74, Math.max(0.5, size * 0.055)]
  return {
    w: side + line * 3,
    h: side + line,
    draw(pen, { x, y }) {
      const [a, b] = [x + line * 1.5, y + line / 2]
      const cross: Seg[] = [['M', a, b], ['L', a + side, b + side], ['M', a + side, b], ['L', a, b + side]]
      pen.stroke([['M', a, b], ['L', a + side, b], ['L', a + side, b + side], ['L', a, b + side], ['Z'], ...(ticked ? cross : [])], { colour, width: line })
    },
  }
}

const mathSize = (n: Node) => {
  const sz = [...within(n, 'sz')][0]?.attrs.val
  return sz ? num(sz) / 2 : undefined
}

/** Which special parts of its table's style a table wears. */
function tableLook(n: Node | undefined) {
  const bits = n?.attrs.val !== undefined ? parseInt(n.attrs.val, 16) : 0x04a0
  const has = (name: string, bit: number) => (n?.attrs[name] !== undefined ? flag(n.attrs[name]) : !!(bits & bit))
  return { firstRow: has('firstRow', 0x20), lastRow: has('lastRow', 0x40), firstCol: has('firstColumn', 0x80), lastCol: has('lastColumn', 0x100), rows: !has('noHBand', 0x200), cols: !has('noVBand', 0x400) }
}
/** The parts of its table's style a cell is in, the weakest first. */
function partsOf(look: ReturnType<typeof tableLook>, r: number, c: number, rows: number, cols: number, across: number, [tall, wide]: number[]): string[] {
  const [top, foot, left, right] = [look.firstRow && r === 0, look.lastRow && r === rows - 1 && rows > 1, look.firstCol && c === 0, look.lastCol && c + across >= cols && cols > 1]
  const out = ['wholeTable']
  if (look.cols && !left && !right) out.push(Math.floor((c - (look.firstCol ? 1 : 0)) / wide) % 2 ? 'band2Vert' : 'band1Vert')
  if (look.rows && !top && !foot) out.push(Math.floor((r - (look.firstRow ? 1 : 0)) / tall) % 2 ? 'band2Horz' : 'band1Horz')
  if (left) out.push('firstCol')
  if (right) out.push('lastCol')
  if (top) out.push('firstRow')
  if (foot) out.push('lastRow')
  if (top && right) out.push('neCell')
  if (top && left) out.push('nwCell')
  if (foot && right) out.push('seCell')
  if (foot && left) out.push('swCell')
  return out
}

/** Paragraphs set in a frame: a large first letter, a number beside the text, an address. */
function frameOf(pr: Node, blocks: Block[]): Float {
  const a = pr.attrs
  const from = (s: string | undefined, or: 'page' | 'margin') => (s === 'margin' || s === 'page' ? s : s === 'text' ? undefined : or)
  const [across, down] = [from(a.hAnchor, 'page'), from(a.vAnchor, 'page')]
  const drop = a.dropCap === 'drop' || a.dropCap === 'margin'
  const room = { l: twips(a.hSpace), r: twips(a.hSpace), t: twips(a.vSpace), b: twips(a.vSpace) }
  const align = ({ left: 'left', inside: 'left', center: 'center', right: 'right', outside: 'right' } as const)[a.xAlign as 'left']
  return {
    w: a.w !== undefined ? twips(a.w) : undefined,
    h: a.h !== undefined && a.hRule !== undefined ? twips(a.h) : undefined,
    blocks,
    x: { from: drop ? 'column' : (across ?? 'column'), ...(align ? { align } : { at: a.dropCap === 'margin' ? -36 : twips(a.x) }) },
    y: { from: drop ? 'para' : (down ?? 'para'), ...(a.yAlign && a.yAlign !== 'inline' ? { align: a.yAlign === 'center' ? 'center' : a.yAlign === 'bottom' || a.yAlign === 'outside' ? 'bottom' : 'top' } : { at: twips(a.y) }) },
    wrap: a.dropCap === 'margin' || a.wrap === 'none' ? 'none' : a.wrap === 'notBeside' ? 'tops' : 'square',
    room,
    behind: false,
    order: 0,
  }
}

/** A table with text beside it. One as wide as its column, or a long one, stays in the text, where it can go on over pages. */
function floatingTable(pr: Node | undefined, t: Table, room: number): Float | null {
  if (!pr) return null
  const wide = t.widths.reduce((s, w) => s + w, 0)
  const a = pr.attrs
  const align = ({ left: 'left', inside: 'left', center: 'center', right: 'right', outside: 'right' } as const)[a.tblpXSpec as 'left']
  if (wide > room * 0.8 || t.rows.length > 40) {
    if (align) t.align = align
    else if (a.horzAnchor === 'text' || a.horzAnchor === 'margin') t.left = twips(a.tblpX)
    return null
  }
  const horz = a.horzAnchor === 'page' ? 'page' : a.horzAnchor === 'margin' ? 'margin' : 'column'
  const vert = a.vertAnchor === 'page' ? 'page' : a.vertAnchor === 'margin' ? 'margin' : 'para'
  return {
    w: wide,
    h: undefined,
    blocks: [{ ...t, left: 0, align: 'left' }],
    x: { from: horz, ...(align ? { align } : { at: twips(a.tblpX) }) },
    y: { from: vert, ...(a.tblpYSpec && a.tblpYSpec !== 'inline' ? { align: a.tblpYSpec === 'center' ? 'center' : a.tblpYSpec === 'bottom' ? 'bottom' : 'top' } : { at: twips(a.tblpY) }) },
    wrap: 'square',
    room: { l: twips(a.leftFromText), r: twips(a.rightFromText), t: twips(a.topFromText), b: twips(a.bottomFromText) },
    behind: false,
    order: 0,
  }
}
