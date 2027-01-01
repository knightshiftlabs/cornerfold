// The lines of writing on a page, letter by letter, for changing what they say (Edit text). Each letter knows which
// drawing step wrote it, so that the engine (textEdit.ts) can change that step and leave everything else as it is. Read
// from the list of drawing steps pdf.js makes; no browser needed.
type Matrix = [number, number, number, number, number, number]

export interface Letter {
  /** What it stands for: usually one letter, more for ones joined in one sign ("fi"). */
  char: string
  /** Its number in the font; -1 for a space that isn't written but left open between two words. */
  code: number
  /** Where it starts and how far it moves on, in points from the left of the page as seen. */
  x: number
  w: number
  /** The step that wrote it, among the line's own, and its place in that step. */
  show: number
  at: number
}
/** One step that writes, counted among the page's own (those inside drawings the page uses are not counted). */
export interface Show {
  k: number
  /** Where it starts and ends, in points, and whether something put it there, or it goes on where the last one ended. */
  start: number
  end: number
  placed: boolean
  /** Points for one letter size across, and what is added after each letter and each space. */
  em: number
  extra: number
  extraSpace: number
  font: string
  codes: number[]
}
export interface FontLook {
  name: string
  serif: boolean
  mono: boolean
  /** Its letters have numbers of their own, so that even a space gets no word spacing. */
  numbered: boolean
  /** How wide each letter known to be in the font is, in thousandths, and its number: by what it stands for. */
  letters: Record<string, [code: number, width: number]>
}
export interface Line {
  text: string
  x: number
  /** The line the letters stand on. */
  y: number
  w: number
  size: number
  letters: Letter[]
  shows: Show[]
  /** The step after the last goes on where that one ended, so it must still end there. */
  followed: boolean
  /** Why it can't be changed, if it can't: `inside` is writing in a drawing the page uses as a whole. */
  fixed?: 'script' | 'turned' | 'drawn' | 'inside'
}
export interface PageLines {
  lines: Line[]
  fonts: Record<string, FontLook>
  /** How many steps write on this page, to be sure both readers count alike. */
  shows: number
  /** Letters that are there but don't show, as over a scan. */
  hidden: number
}

interface PdfFont {
  name?: string
  isSerifFont?: boolean
  isMonospace?: boolean
  isType3Font?: boolean
  vertical?: boolean
  fontMatrix?: number[]
  composite?: boolean
  differences?: (string | undefined)[]
  defaultEncoding?: (string | undefined)[]
  widths?: Record<number, number>
  missingFile?: boolean
  toFontChar?: ArrayLike<unknown>
}
type Glyph = number | { originalCharCode?: number; unicode?: string; width?: number; isSpace?: boolean; isInFont?: boolean } | null

const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]]
/** Scripts written from the right, or whose letters join and change places: one letter can't be changed by itself. */
const JOINING = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/
const MOST_SHOWS = 60_000
/** The names fonts give the signs that aren't called by the sign itself. */
const NAMES: Record<string, string> = { space: ' ', period: '.', comma: ',', colon: ':', semicolon: ';', hyphen: '-', underscore: '_', slash: '/', parenleft: '(', parenright: ')', quotesingle: "'", quotedbl: '"', quoteright: '’', quoteleft: '‘', quotedblleft: '“', quotedblright: '”', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', percent: '%', ampersand: '&', at: '@', numbersign: '#', plus: '+', equal: '=', exclam: '!', question: '?', asterisk: '*', dollar: '$', sterling: '£', Euro: '€', yen: '¥', endash: '–', emdash: '—', bullet: '•', degree: '°', less: '<', greater: '>', bracketleft: '[', bracketright: ']', eacute: 'é', egrave: 'è', agrave: 'à', aacute: 'á', acircumflex: 'â', adieresis: 'ä', ccedilla: 'ç', ecircumflex: 'ê', edieresis: 'ë', iacute: 'í', icircumflex: 'î', ntilde: 'ñ', oacute: 'ó', ocircumflex: 'ô', odieresis: 'ö', uacute: 'ú', ucircumflex: 'û', udieresis: 'ü', germandbls: 'ß', copyright: '©', registered: '®', trademark: '™', ellipsis: '…', section: '§' }

/** Every letter of the font that is sure to be there, besides the ones seen in use. */
function knownLetters(font: PdfFont): FontLook['letters'] {
  const out: FontLook['letters'] = {}
  // A font cut down to the letters its file uses is marked so, and claims others too; one with numbers of its own can't be asked.
  if (/^[A-Z]{6}\+/.test(font.name ?? '') || font.composite || !font.defaultEncoding) return out
  for (let code = 32; code < 256; code++) {
    const name: string | undefined = font.differences?.[code] ?? font.defaultEncoding[code]
    if (!name) continue
    const char = name.length === 1 ? name : Object.hasOwn(NAMES, name) ? NAMES[name] : undefined
    const width = font.widths?.[code]
    // One whose file is there says which of them it draws.
    const drawn = font.missingFile || !font.toFontChar?.length || font.toFontChar[code] !== undefined
    if (char && width && drawn && !out[char]) out[char] = [code, width]
  }
  return out
}

export function readLines(steps: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }, OPS: Record<string, number>, view: readonly number[], fontOf: (id: string) => PdfFont | null): PageLines {
  const out: PageLines = { lines: [], fonts: {}, shows: 0, hidden: 0 }
  const looks = new Map<string, { font: PdfFont | null; unit: number }>()
  interface State {
    m: Matrix
    size: number
    font: string
    hscale: number
    charSpace: number
    wordSpace: number
    leading: number
    rise: number
    mode: number
  }
  let s: State = { m: view.slice(0, 6) as Matrix, size: 0, font: '', hscale: 1, charSpace: 0, wordSpace: 0, leading: 0, rise: 0, mode: 0 }
  const saved: State[] = []
  let text: Matrix = [1, 0, 0, 1, 0, 0]
  let lineAt: Matrix = text
  let placed = true
  let deep = 0
  let line: Line | null = null
  const move = (x: number, y: number) => {
    lineAt = times([1, 0, 0, 1, x, y], lineAt)
    text = lineAt
    placed = true
  }
  const setFont = (id: string, size: number) => {
    s.font = id
    s.size = size
    if (looks.has(id)) return
    const font = fontOf(id)
    looks.set(id, { font, unit: font?.fontMatrix?.[0] ?? 0.001 })
    out.fonts[id] = { name: font?.name ?? '', serif: !!font?.isSerifFont, mono: !!font?.isMonospace, numbered: !!font?.composite, letters: font ? knownLetters(font) : {} }
  }

  const show = (glyphs: Glyph[]) => {
    const k = deep ? -1 : out.shows++
    const look = looks.get(s.font)
    const m = times(text, s.m)
    const across = Math.hypot(m[0], m[1])
    // Level as seen: the view turns the page upside down, so letters stand up when their own up is the page's down.
    const level = Math.abs(m[1]) < 0.02 * Math.abs(m[0]) && m[0] > 0 && m[3] * s.size < 0
    const size = Math.abs(s.size) * Math.hypot(m[2], m[3])
    const y = m[5] + s.rise * m[3]
    const start = m[4]
    const em = s.size * s.hscale * across
    const now: Show = { k, start, end: start, placed, em, extra: s.charSpace * s.hscale * across, extraSpace: s.wordSpace * s.hscale * across, font: s.font, codes: [] }
    placed = false
    const letters: Letter[] = []
    let x = start
    let odd = !look?.font || !!look.font.isType3Font || !!look.font.vertical
    for (const g of glyphs) {
      if (typeof g === 'number') x -= (g / 1000) * em
      else if (g) {
        const w = (g.width ?? 0) * look!.unit * em + now.extra + (g.isSpace ? now.extraSpace : 0)
        const code = g.originalCharCode ?? -1
        if (code < 0) odd = true
        letters.push({ char: g.unicode || '\ufffd', code, x, w, show: 0, at: now.codes.length })
        now.codes.push(code)
        if (g.unicode && g.isInFont !== false && !odd && g.unicode !== '\ufffd') out.fonts[s.font].letters[g.unicode] ??= [code, (g.width ?? 0) * look!.unit * 1000]
        x += w
      }
    }
    now.end = x
    text = times([1, 0, 0, 1, across ? (x - start) / across : 0, 0], text)
    // Numbers a page can't mean are no place to stand.
    if (!letters.length || !(size >= 1.5) || ![start, x, y, size].every(Number.isFinite)) return
    if (s.mode === 3 || s.mode === 7) return void out.hidden++
    const last = line?.shows.at(-1)
    const gap = start - (last?.end ?? 0)
    const goesOn = line && last && last.k === (deep ? -1 : k - 1) && level && (!line.fixed || (deep && line.fixed === 'inside')) && Math.abs(line.y - y) < Math.max(0.6, size * 0.06) && gap > -size * 0.5 && gap < size * 1.5 && Math.abs(line.size - size) < size * 0.35
    if (!goesOn) {
      line = { text: '', x: letters[0].x, y, w: 0, size, letters: [], shows: [], followed: false }
      out.lines.push(line)
    }
    const l = line!
    const n = l.shows.push(now) - 1
    for (const g of letters) {
      // Words set apart without a space being written: the space that reads there.
      const before = l.letters.at(-1)
      const open = before ? g.x - (before.x + before.w) : 0
      if (before && open > size * 0.17 && before.char.trim() && g.char.trim()) l.letters.push({ char: ' ', code: -1, x: before.x + before.w, w: open, show: n, at: -1 })
      l.letters.push({ ...g, show: n })
    }
    if (!level) l.fixed = 'turned'
    else if (odd) l.fixed = 'drawn'
    else if (deep) l.fixed = 'inside'
  }

  const { fnArray, argsArray } = steps
  for (let i = 0; i < fnArray.length && out.shows < MOST_SHOWS; i++) {
    const args = (argsArray[i] ?? []) as unknown[]
    const n = args as number[]
    // What notes and form fields look like is drawn after the page, and is no part of it.
    if (fnArray[i] === OPS.beginAnnotation) break
    switch (fnArray[i]) {
      case OPS.save: saved.push({ ...s }); break // prettier-ignore
      case OPS.restore: s = saved.pop() ?? s; break // prettier-ignore
      case OPS.transform: s.m = times(n as unknown as Matrix, s.m); break // prettier-ignore
      case OPS.beginText: text = lineAt = [1, 0, 0, 1, 0, 0]; placed = true; break // prettier-ignore
      case OPS.setCharSpacing: s.charSpace = n[0]; break // prettier-ignore
      case OPS.setWordSpacing: s.wordSpace = n[0]; break // prettier-ignore
      case OPS.setHScale: s.hscale = n[0] / 100; break // prettier-ignore
      case OPS.setLeading: s.leading = -n[0]; break // prettier-ignore
      case OPS.setTextRise: s.rise = n[0]; break // prettier-ignore
      case OPS.setTextRenderingMode: s.mode = n[0]; break // prettier-ignore
      case OPS.setFont: setFont(String(args[0]), n[1]); break // prettier-ignore
      case OPS.setGState:
        for (const [k, v] of (args[0] as [string, unknown][] | null) ?? []) if (k === 'Font' && Array.isArray(v)) setFont(String(v[0]), Number(v[1]))
        break
      case OPS.moveText: move(n[0], n[1]); break // prettier-ignore
      case OPS.setLeadingMoveText: s.leading = n[1]; move(n[0], n[1]); break // prettier-ignore
      case OPS.nextLine: move(0, s.leading); break // prettier-ignore
      case OPS.setTextMatrix: {
        const m = (args.length >= 6 ? args : args[0]) as ArrayLike<number>
        text = lineAt = Array.from(m).slice(0, 6) as Matrix
        placed = true
        break
      }
      case OPS.showText: show(args[0] as Glyph[]); break // prettier-ignore
      case OPS.paintFormXObjectBegin: {
        saved.push({ ...s })
        deep++
        const m = args[0] as ArrayLike<number> | null
        if (m) s.m = times(Array.from(m) as Matrix, s.m)
        break
      }
      case OPS.paintFormXObjectEnd:
        s = saved.pop() ?? s
        deep--
        break
    }
  }
  for (const [i, l] of out.lines.entries()) {
    // Letters all set wide apart: the gaps are how the line is set, not spaces, but for the ones wider still.
    const left = (g: Letter) => g.code < 0 && g.at < 0
    const gaps = l.letters.filter(left)
    if (gaps.length > 2 && gaps.length > (l.letters.length - gaps.length) / 2) {
      const usual = gaps.map((g) => g.w).sort((a, b) => a - b)[gaps.length >> 1]
      l.letters = l.letters.filter((g) => !left(g) || g.w > usual * 1.6)
    }
    l.text = l.letters.map((g) => g.char).join('')
    const last = l.letters.at(-1)!
    l.w = last.x + last.w - l.x
    if (!l.fixed && JOINING.test(l.text)) l.fixed = 'script'
    else if (!l.fixed && l.text.includes('\ufffd')) l.fixed = 'drawn'
    const next = out.lines[i + 1]?.shows[0]
    l.followed = !!next && next.k === l.shows.at(-1)!.k + 1 && !next.placed
  }
  out.lines = out.lines.filter((l) => l.text.trim())
  return out
}
