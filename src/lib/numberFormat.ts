// Numbers and dates written the way a cell's format says: "#,##0.00", "dd-mmm-yy", "[Red](0.0%)" and the rest of the small
// language Excel uses for it. What depends on where one is (12,34,567 or 1,234,567; day or month first) follows this
// device, as it does in Excel.

export interface Region {
  /** For the names of months and days. */
  locale: string
  /** Thousands in lakhs and crores: 12,34,567. */
  lakh: boolean
  group: string
  decimal: string
  /** The everyday short and long date. */
  short: string
  long: string
}
export const PLAIN_REGION: Region = { locale: 'en-US', lakh: false, group: ',', decimal: '.', short: 'm/d/yyyy', long: 'dddd, mmmm d, yyyy' }

/** Where this device is, going by its language, and by its clock where that says more: many in India keep American English. */
export function regionHere(language = navigator.language, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): Region {
  if (/-IN$/i.test(language) || (/^en(-US)?$/i.test(language) && /^Asia\/(Kolkata|Calcutta)$/.test(zone))) return { ...PLAIN_REGION, locale: /-IN$/i.test(language) ? language : 'en-IN', lakh: true, short: 'dd-mm-yyyy', long: 'dd mmmm yyyy' }
  try {
    const parts = new Intl.NumberFormat(language, { useGrouping: true, minimumFractionDigits: 1, numberingSystem: 'latn' } as Intl.NumberFormatOptions).formatToParts(1234567.8)
    const find = (type: string, or: string) => (parts.find((p) => p.type === type)?.value ?? or).replace(/[\u202f\u00a0]/g, ' ')
    const order = new Intl.DateTimeFormat(language, { year: 'numeric', month: 'numeric', day: 'numeric', numberingSystem: 'latn', calendar: 'gregory' } as Intl.DateTimeFormatOptions).formatToParts(new Date(2026, 10, 25))
    const short = order.map((p) => (p.type === 'year' ? 'yyyy' : p.type === 'month' ? 'm' : p.type === 'day' ? 'd' : p.value.replace(/[^\s./\-年月日]/g, ''))).join('')
    if (/^en-US$/i.test(language) || !/yyyy/.test(short) || !/m/.test(short) || !/d/.test(short)) return { ...PLAIN_REGION, group: find('group', ','), decimal: find('decimal', '.') }
    return { locale: language, lakh: false, group: find('group', ','), decimal: find('decimal', '.'), short, long: 'd mmmm yyyy' }
  } catch {
    return PLAIN_REGION
  }
}

/** The formats known by number alone. */
const KNOWN: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '"$"#,##0_);("$"#,##0)', 6: '"$"#,##0_);[Red]("$"#,##0)', 7: '"$"#,##0.00_);("$"#,##0.00)', 8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss',
  37: '#,##0_);(#,##0)', 38: '#,##0_);[Red](#,##0)', 39: '#,##0.00_);(#,##0.00)', 40: '#,##0.00_);[Red](#,##0.00)', 41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)', 44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
}
export const knownFormat = (id: number, region: Region) => (id === 14 ? region.short : id === 22 ? `${region.short} h:mm` : (KNOWN[id] ?? 'General'))

type Token =
  | { t: 'text'; v: string }
  /** 0, # or ?: a place for a digit. */
  | { t: 'digit'; v: string }
  | { t: 'point' | 'comma' | 'percent' | 'slash' | 'at' | 'general' }
  | { t: 'exp'; plus: boolean; e: string }
  /** Room to fill the cell with this letter. */
  | { t: 'fill'; v: string }
  /** Part of a date or time: y, m, d, h, s, a (AM/PM); [h] counts past a day. */
  | { t: 'date'; v: string; n: number; whole?: boolean }
  /** Tenths, hundredths of a second. */
  | { t: 'tenths'; n: number }
interface Section {
  tokens: Token[]
  colour?: string
  when?: (v: number) => boolean
  locale?: string
  rupee?: boolean
  /** Written as this device writes its long dates. */
  long?: boolean
  isDate: boolean
  hasNumber: boolean
}

const LOCALES: Record<string, string> = {
  '409': 'en-US', '809': 'en-GB', '4009': 'en-IN', '439': 'hi-IN', '407': 'de', '807': 'de', c07: 'de', '40c': 'fr', '80c': 'fr', c0c: 'fr', '410': 'it', '40a': 'es', c0a: 'es', '80a': 'es', '416': 'pt', '816': 'pt', '413': 'nl', '415': 'pl', '419': 'ru', '422': 'uk',
  '411': 'ja', '804': 'zh-CN', '404': 'zh-TW', '412': 'ko', '41d': 'sv', '406': 'da', '414': 'nb', '40b': 'fi', '41f': 'tr', '408': 'el', '405': 'cs', '40e': 'hu', '418': 'ro', '445': 'bn-IN', '449': 'ta-IN', '44a': 'te-IN', '44e': 'mr-IN', '447': 'gu-IN',
}

/** The parts of a format between semicolons that aren't in quotes. */
function sections(code: string): string[] {
  const out = ['']
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    if (c === ';') {
      out.push('')
      continue
    }
    const end = c === '"' ? code.indexOf('"', i + 1) : c === '[' ? code.indexOf(']', i) : c === '\\' || c === '_' || c === '*' ? i + 1 : i
    const to = end < 0 ? code.length - 1 : end
    out[out.length - 1] += code.slice(i, to + 1)
    i = to
  }
  return out
}

function readSection(code: string): Section {
  const s: Section = { tokens: [], isDate: false, hasNumber: false }
  const push = (t: Token) => void s.tokens.push(t)
  const text = (v: string) => {
    const last = s.tokens.at(-1)
    if (last?.t === 'text') last.v += v
    else push({ t: 'text', v })
  }
  for (let i = 0; i < code.length; ) {
    const c = code[i]
    const rest = code.slice(i)
    let m: RegExpExecArray | null
    if (c === '"') {
      const end = code.indexOf('"', i + 1)
      text(code.slice(i + 1, end < 0 ? undefined : end))
      i = end < 0 ? code.length : end + 1
    } else if (c === '\\') {
      text(code[i + 1] ?? '')
      i += 2
    } else if (c === '_') {
      text(' ') // as wide as the letter after it
      i += 2
    } else if (c === '*') {
      if (code[i + 1]) push({ t: 'fill', v: code[i + 1] })
      i += 2
    } else if (c === '[') {
      const end = code.indexOf(']', i)
      const inside = code.slice(i + 1, end < 0 ? undefined : end)
      i = end < 0 ? code.length : end + 1
      if ((m = /^(h+|m+|s+)$/i.exec(inside))) {
        push({ t: 'date', v: inside[0].toLowerCase(), n: inside.length, whole: true })
        s.isDate = true
      } else if ((m = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:e[+-]?\d+)?)$/i.exec(inside))) {
        const [op, than] = [m[1], Number(m[2])]
        s.when = (v) => (op === '<' ? v < than : op === '<=' ? v <= than : op === '>' ? v > than : op === '>=' ? v >= than : op === '=' ? v === than : v !== than)
      } else if (inside[0] === '$') {
        const dash = inside.lastIndexOf('-')
        const symbol = dash < 0 ? inside.slice(1) : inside.slice(1, dash)
        const where = dash < 0 ? '' : inside.slice(dash + 1).toLowerCase()
        if (symbol) text(symbol)
        if (symbol.includes('₹')) s.rupee = true
        if (where === 'f800' || where === 'f400') return where === 'f800' ? { ...s, long: true } : readSection('h:mm:ss AM/PM')
        const lcid = where.replace(/^0+/, '').slice(-4)
        s.locale = LOCALES[lcid] ?? LOCALES[lcid.slice(-3)] ?? (/^[a-z]{2}(-[a-z]{2,4})?$/.test(where) ? where : undefined)
      } else if (/^(black|blue|cyan|green|magenta|red|white|yellow|color\s*\d+)$/i.test(inside)) s.colour = inside.toLowerCase().replace(/\s/g, '')
    } else if ((m = /^general/i.exec(rest))) {
      push({ t: 'general' })
      s.hasNumber = true
      i += 7
    } else if ((m = /^(am\/pm|a\/p)/i.exec(rest))) {
      push({ t: 'date', v: m[0] === 'a/p' ? 'p' : 'a', n: m[0].length })
      s.isDate = true
      i += m[0].length
    } else if ((m = /^e([+-])/i.exec(rest)) && s.tokens.some((t) => t.t === 'digit')) {
      push({ t: 'exp', plus: m[1] === '+', e: c })
      i += 2
    } else if ((m = /^(y+|m+|d+|h+|s+|e+|g+|b+)/i.exec(rest))) {
      const v = m[0][0].toLowerCase()
      if (v !== 'g' && v !== 'b') push({ t: 'date', v: v === 'e' ? 'y' : v, n: v === 'e' ? 4 : m[0].length })
      s.isDate = true
      i += m[0].length
    } else if (c === '0' || c === '#' || c === '?') {
      push({ t: 'digit', v: c })
      s.hasNumber = true
      i++
    } else if (c === '.') {
      push({ t: 'point' })
      i++
    } else if (c === ',') {
      push({ t: 'comma' })
      i++
    } else if (c === '%') {
      push({ t: 'percent' })
      i++
    } else if (c === '/') {
      push({ t: 'slash' })
      i++
    } else if (c === '@') {
      push({ t: 'at' })
      i++
    } else {
      text(c)
      i++
    }
  }
  if (s.isDate) s.tokens = dated(s.tokens)
  return s
}

/** In a date, "m" next to hours or seconds is minutes, and zeros after the seconds are parts of one. */
function dated(tokens: Token[]): Token[] {
  const out: Token[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.t === 'point' && tokens[i + 1]?.t === 'digit' && out.some((x) => x.t === 'date' && x.v === 's')) {
      let n = 0
      while (tokens[i + 1]?.t === 'digit') n++, i++
      out.push({ t: 'tenths', n })
    } else if (t.t === 'slash') out.push({ t: 'text', v: '/' })
    else if (t.t === 'comma') out.push({ t: 'text', v: ',' })
    else if (t.t === 'point') out.push({ t: 'text', v: '.' })
    else out.push(t)
  }
  const parts = out.filter((t): t is Token & { t: 'date' } => t.t === 'date')
  parts.forEach((p, i) => {
    const [before, next] = [parts[i - 1]?.v, parts[i + 1]?.v]
    if (p.v === 'm' && p.n <= 2 && (p.whole || before === 'h' || next === 's' || (before === 's' && next !== 'd' && next !== 'y'))) p.v = 'min'
  })
  // Once the hours count past a day in one place, they do everywhere in the format.
  for (const p of parts) p.whole ||= parts.some((x) => x.whole && x.v === p.v)
  return out
}

const cache = new Map<string, Section[]>()
function readFormat(code: string): Section[] {
  let made = cache.get(code)
  if (!made) {
    made = sections(code.slice(0, 1000)).slice(0, 4).map(readSection)
    if (cache.size > 2000) cache.clear()
    cache.set(code, made)
  }
  return made
}

export interface Written {
  text: string
  colour?: string
  /** Where in the text the cell is filled out, and with what. */
  fill?: { at: number; with: string }
  /** The number can be written with fewer decimals when the cell is too narrow (the "General" format). */
  general?: boolean
  isDate?: boolean
}

/** Whether a format writes numbers as dates. */
export const isDateFormat = (code: string) => readFormat(code)[0]?.isDate ?? false

export function writeNumber(value: number, code: string, region: Region = PLAIN_REGION, from1904 = false): Written {
  const all = readFormat(code)
  let v = value
  let s: Section | undefined
  if (all.some((x) => x.when)) {
    s = all.slice(0, 3).find((x, i) => (x.when ? x.when(v) : i === all.length - 1 || i === 2 || (i === 1 && !all[0].when && v < 0)))
    if (!s) return all.length === 1 ? { text: general(v, 11, region), general: true } : { text: '#######' }
    if (v < 0 && s.when && !/^\s*$/.test(code) && all.indexOf(s) === 1 && !all[0].when!(-1)) v = -v
  } else {
    const numbers = all.length === 4 ? all.slice(0, 3) : all.filter((x, i) => i === 0 || !x.tokens.some((t) => t.t === 'at'))
    if (v > 0 || numbers.length < 2) s = v === 0 && numbers.length > 2 ? numbers[2] : numbers[0]
    else if (v < 0) {
      s = numbers[1]
      v = -v
      // A negative too small for the format's decimals is written as the plain format writes nothing.
    } else s = numbers[2] ?? numbers[0]
  }
  const out: Written = { text: '', colour: s.colour }
  if (s.long) return writeNumber(value, region.long, region, from1904)
  if (s.isDate) return { ...writeDate(v, s, region, from1904), colour: s.colour, isDate: true }
  if (s.tokens.some((t) => t.t === 'general')) {
    const [i, sign] = [s.tokens.findIndex((t) => t.t === 'general'), v < 0 ? '-' : '']
    const lit = (list: Token[]) => list.map((t) => (t.t === 'text' ? t.v : t.t === 'percent' ? '%' : '')).join('')
    return { ...out, general: s.tokens.length === 1, text: sign + lit(s.tokens.slice(0, i)) + general(Math.abs(v), 11, region) + lit(s.tokens.slice(i + 1)) }
  }
  if (!s.hasNumber) {
    // Nothing but words: a number that has a section of its own for its sign loses it, any other keeps it.
    let text = ''
    for (const t of s.tokens) {
      if (t.t === 'fill') out.fill = { at: text.length, with: t.v }
      else text += t.t === 'text' ? t.v : t.t === 'at' ? general(v, 11, region) : t.t === 'percent' ? '%' : t.t === 'point' ? '.' : t.t === 'comma' ? ',' : t.t === 'slash' ? '/' : ''
    }
    return { ...out, text: v < 0 && text ? `-${text}` : text }
  }
  return { ...out, ...writeDigits(v, s, region) }
}

/** A text in its cell's format: most leave it as it is, some put something round it. */
export function writeText(text: string, code: string): Written {
  const all = readFormat(code)
  const s = all.length === 4 ? all[3] : all.find((x) => x.tokens.some((t) => t.t === 'at'))
  if (!s) return { text }
  return { text: s.tokens.map((t) => (t.t === 'at' || t.t === 'general' ? text : t.t === 'text' ? t.v : '')).join(''), colour: s.colour }
}

// ---- Numbers ----

/** The digits of a number as Excel holds it (fifteen of them), rounded in tens to so many decimals: whole part, and decimals. */
export function digitsOf(value: number, places: number): [string, string] {
  const [mantissa, exp] = Math.abs(value).toExponential(14).split('e')
  const digits = mantissa.replace('.', '')
  const point = Number(exp) + 1 // how many of them stand before the point
  const keep = point + places
  if (keep < 0) return ['0', '0'.repeat(places)]
  let kept = digits.slice(0, keep).padEnd(keep, '0')
  if (Number(digits[keep] ?? '0') >= 5) kept = (BigInt(kept || '0') + 1n).toString().padStart(kept.length, '0')
  kept = kept.padStart(places + 1, '0')
  const whole = kept.slice(0, kept.length - places).replace(/^0+(?=\d)/, '')
  return [whole, places ? kept.slice(-places) : '']
}

/** Puts separators into whole digits: every three, or three and then every two. */
export function grouped(whole: string, region: Region, lakh = region.lakh) {
  return lakh ? whole.replace(/(\d)(?=(\d\d)*\d{3}$)/g, `$1${region.group}`) : whole.replace(/\B(?=(\d{3})+$)/g, region.group)
}

/** A number in the "General" format, in at most so many characters. */
export function general(v: number, most: number, region: Region = PLAIN_REGION): string {
  if (!Number.isFinite(v)) return String(v)
  const sign = v < 0 ? '-' : ''
  const a = Math.abs(v)
  if (a === 0) return '0'
  const room = most - (most < 11 ? sign.length : 0)
  const whole = Math.floor(a) < 1 ? 1 : Math.floor(Math.log10(a) + 1e-12) + 1
  const trim = (w: string, d: string) => w + (d.replace(/0+$/, '') ? region.decimal + d.replace(/0+$/, '') : '')
  if (whole <= room && a >= 1e-4) return sign + trim(...digitsOf(a, Math.max(0, Math.min(room - whole - 1, 15))))
  if (a < 1e-4) {
    // Short enough to be written out in full, such as 0.00005.
    const [w, d] = digitsOf(a, Math.max(0, room - 2))
    if (Number(`${w}.${d}`) === Number(a.toPrecision(15))) return sign + trim(w, d)
  }
  let [m, e] = a.toExponential(Math.max(0, Math.min(5, room - 6))).split('e')
  if (m.includes('.')) m = m.replace(/\.?0+$/, '')
  return `${sign}${m.replace('.', region.decimal)}E${e[0]}${e.slice(1).padStart(2, '0')}`
}

function writeDigits(value: number, s: Section, region: Region): Pick<Written, 'text' | 'fill'> {
  const { tokens } = s
  let v = Math.abs(value)
  const exp = tokens.findIndex((t) => t.t === 'exp')
  if (exp < 0 && tokens.some((t) => t.t === 'percent')) v = Number((v * 100 ** tokens.filter((t) => t.t === 'percent').length).toPrecision(15))
  const slash = tokens.findIndex((t, i) => t.t === 'slash' && tokens.slice(0, i).some((x) => x.t === 'digit'))
  if (slash > 0) return writeFraction(value, v, tokens, slash)
  const isDigit = (t: Token | undefined) => t?.t === 'digit'
  const main = exp < 0 ? tokens : tokens.slice(0, exp)
  let point = main.findIndex((t) => t.t === 'point')
  if (point < 0) point = main.length
  // Commas after the last whole digit each take a thousand off; one between digits asks for separators.
  const lastDigit = main.findLastIndex(isDigit)
  const lastWhole = main.slice(0, point).findLastIndex(isDigit)
  let thousands = false
  main.forEach((t, i) => {
    if (t.t !== 'comma' || !main.slice(0, i).some(isDigit)) return
    if (i > lastDigit || (i > lastWhole && i < point)) v /= exp < 0 ? 1000 : 1
    else if (i < lastWhole) thousands = true
  })
  const places = main.slice(point).filter(isDigit).length
  const wholePlaces = main.slice(0, point).filter(isDigit).length
  let power = 0
  if (exp >= 0 && v) {
    // As many whole digits as there are places for: with three, the power goes in steps of three.
    power = Math.floor(Math.log10(v) + 1e-12)
    const step = Math.max(1, wholePlaces)
    power = step > 1 ? Math.floor(power / step) * step : power - (wholePlaces ? 0 : -1)
    let [w] = digitsOf(v / 10 ** power, places)
    if (w.length > step) (power += step), ([w] = digitsOf(v / 10 ** power, places))
    v = Number((v / 10 ** power).toPrecision(15))
  }
  const [whole, decimals] = digitsOf(v, places)
  const nothing = !/[1-9]/.test(whole + decimals)
  // Whole digits fill their places from the right; those left over go before the first.
  const total = main.slice(0, point).filter(isDigit).length
  const bare = whole !== '0' ? whole : exp >= 0 && !v ? '0'.repeat(total) : ''
  const lakh = region.lakh || (s.rupee ?? false)
  const separate = (digit: string, fromRight: number) => (thousands && fromRight > 0 && (lakh ? fromRight === 3 || (fromRight > 3 && (fromRight - 3) % 2 === 0) : fromRight % 3 === 0) ? digit + region.group : digit)
  let text = ''
  let fill: Written['fill']
  let seen = 0
  let decimal = 0
  main.forEach((t, i) => {
    if (t.t === 'text') text += t.v
    else if (t.t === 'percent') text += '%'
    else if (t.t === 'comma' && !main.slice(0, i).some(isDigit)) text += ','
    else if (t.t === 'fill') fill = { at: text.length, with: t.v }
    else if (t.t === 'point') text += i === point ? region.decimal : '.'
    else if (t.t === 'digit' && i < point) {
      const fromRight = total - 1 - seen++
      const more = seen === 1 ? bare.slice(0, Math.max(0, bare.length - total)) : ''
      for (let k = 0; k < more.length; k++) text += separate(more[k], bare.length - 1 - k)
      const digit = bare[bare.length - 1 - fromRight] ?? (t.v === '0' ? '0' : '')
      text += digit ? separate(digit, fromRight) : t.v === '?' ? separate(' ', fromRight).replace(region.group, ' ') : ''
    } else if (t.t === 'digit') {
      // Zeros at the end are only written where the format has a 0 at or after them.
      const rest = decimals.slice(decimal)
      const needed = /[1-9]/.test(rest) || main.slice(i).some((x) => x.t === 'digit' && x.v === '0')
      text += needed ? decimals[decimal] : t.v === '?' ? ' ' : ''
      decimal++
    }
  })
  if (exp >= 0) {
    const e = tokens[exp] as Token & { t: 'exp' }
    const after = tokens.slice(exp + 1)
    const digits = String(Math.abs(power)).padStart(after.filter((t) => t.t === 'digit' && t.v === '0').length, '0').padStart(after.filter((t) => t.t === 'digit' && t.v !== '#').length, ' ')
    text += e.e
    let said = false
    for (const t of after) {
      if (t.t === 'text') text += t.v
      else if (t.t === 'percent') text += '%'
      else if (t.t === 'digit' && !said) (said = true), (text += `${power < 0 ? '-' : e.plus ? '+' : ''}${digits}`)
    }
  }
  return { text: value < 0 && !(nothing && !power) ? (fill && fill.at === 0 ? (fill.at++, `-${text}`) : `-${text}`) : text, ...(fill ? { fill } : {}) }
}

function writeFraction(value: number, v: number, tokens: Token[], slash: number): Pick<Written, 'text' | 'fill'> {
  const isDigit = (t: Token | undefined): t is Token & { t: 'digit' } => t?.t === 'digit'
  // The digits next to the stroke are the top; the ones after it the bottom, which may be given outright: "# ?/16".
  const topEnd = tokens.slice(0, slash).findLastIndex(isDigit)
  let top = topEnd
  while (isDigit(tokens[top - 1])) top--
  let bottom = slash + 1
  while (tokens[bottom]?.t === 'text' && !/^\d/.test((tokens[bottom] as { v: string }).v)) bottom++
  let end = bottom
  let given = ''
  for (let t = tokens[end]; t && (t.t === 'digit' || (t.t === 'text' && /^\d/.test(t.v))); t = tokens[++end]) if (t.t === 'text' || t.v === '0' || given) given += /^\d*/.exec(t.v)![0]
  const places = tokens.slice(bottom, end).filter(isDigit)
  const fixed = Number(given)
  const wholes = tokens.slice(0, top).filter(isDigit)
  let whole = wholes.length ? Math.floor(v + 1e-12) : 0
  let [up, down] = fixed ? [Math.round((v - whole) * fixed), fixed] : nearest(v - whole, 10 ** Math.max(1, places.length) - 1)
  if (wholes.length && up === down) (whole += 1), (up = 0)
  const has = (list: Token[], v: string) => list.some((t) => isDigit(t) && t.v === v)
  const tops = tokens.slice(top, topEnd + 1)
  // Without a fraction to show, its place is left empty, or closed up when the format keeps no room.
  const none = !up && wholes.length > 0 && !has(tops, '0')
  // And without a whole number, so is what stands between it and the fraction.
  const alone = !whole && wholes.length > 0 && (up ? !has(wholes, '0') : !none && wholes.at(-1)!.v === '#')
  const digits = (list: string[], n: string) => {
    const spare = n.slice(0, Math.max(0, n.length - list.length))
    return list.map((p, i) => (i ? '' : spare) + (n[n.length - list.length + i] ?? (p === '0' ? '0' : p === '?' ? ' ' : '')))
  }
  const wholeDigits = digits(wholes.map((t) => t.v), whole ? String(whole) : up || alone ? '' : '0')
  const topDigits = digits(tokens.slice(top, topEnd + 1).map((t) => (t as { v: string }).v), String(up))
  const zeros = places.filter((t) => t.v === '0').length
  const lastWhole = tokens.slice(0, top).findLastIndex(isDigit)
  let text = ''
  let fill: Written['fill']
  let seen = 0
  tokens.forEach((t, i) => {
    let piece = ''
    if (t.t === 'fill') fill = { at: text.length, with: t.v }
    else if (i < top && isDigit(t)) piece = wholeDigits[seen++]
    else if (i >= top && i <= topEnd) piece = topDigits[i - top]
    else if (i === slash) piece = '/'
    else if (i === bottom && end > bottom) piece = fixed ? String(down) + (tokens[end - 1].t === 'text' ? (tokens[end - 1] as { v: string }).v.replace(/^\d+/, '') : '') : String(down).padStart(zeros, '0').padEnd(places.some((x) => x.v === '?') ? places.length : 0, ' ')
    else if (i > bottom && i < end) piece = ''
    else if (t.t === 'text') piece = t.v
    else if (t.t === 'percent') piece = '%'
    // Between a whole that isn't there and the top, nothing is written either.
    if (i > lastWhole && i < end && lastWhole >= 0 && t.t !== 'fill') {
      if (none) piece = has([...tops, ...places], '?') || wholes.at(-1)!.v === '?' ? ' '.repeat(i === bottom ? Math.max(places.length, fixed ? String(fixed).length : 0) : t.t === 'text' ? t.v.length : i > bottom ? 0 : 1) : ''
      else if (i < top && alone) piece = has(tops, '?') || wholes.at(-1)!.v === '?' ? ' '.repeat(piece.length) : ''
    }
    text += piece
  })
  return { text: value < 0 && (whole || up) ? `-${text}` : text, ...(fill ? { fill } : {}) }
}
/** The fraction nearest to `x` whose bottom is no larger than `most`. */
function nearest(x: number, most: number): [number, number] {
  let best: [number, number] = [Math.round(x), 1]
  let off = Math.abs(x - best[0])
  for (let d = 2; d <= Math.min(most, 9999) && off > 1e-12; d++) {
    const n = Math.round(x * d)
    if (Math.abs(x - n / d) < off - 1e-13) (best = [n, d]), (off = Math.abs(x - n / d))
  }
  return best
}

// ---- Dates ----

const DAY = 86_400_000
/** The day a number stands for: Excel counts from 1900, as if that had been a leap year. */
export function dayOf(serial: number, from1904: boolean) {
  const whole = Math.floor(serial)
  if (from1904) return new Date(Date.UTC(1904, 0, 1) + whole * DAY)
  return new Date(Date.UTC(1899, 11, whole < 60 ? 31 : 30) + whole * DAY)
}
const names = new Map<string, string>()
function nameOf(date: Date, locale: string, what: Intl.DateTimeFormatOptions) {
  const [part] = Object.keys(what) as ('month' | 'weekday')[]
  const key = `${locale}|${part}|${what[part]}|${part === 'month' ? date.getUTCMonth() : date.getUTCDay()}`
  let name = names.get(key)
  if (!name) {
    try {
      name = new Intl.DateTimeFormat(locale, { ...what, timeZone: 'UTC' }).format(date)
    } catch {
      name = new Intl.DateTimeFormat('en-US', { ...what, timeZone: 'UTC' }).format(date)
    }
    // "Sept" is what some English regions say; Excel's names have three letters.
    if (/^en/.test(locale) && what[part] === 'short') name = name.slice(0, 3)
    names.set(key, name)
  }
  return name
}

function writeDate(value: number, s: Section, region: Region, from1904: boolean): Written {
  if (value < 0 && from1904) return ((w) => ({ ...w, text: `-${w.text}` }))(writeDate(-value, s, region, true))
  if (value < 0 || value >= 2_958_466) return { text: '########' } // Excel has no such dates
  const has = (v: string) => s.tokens.some((t) => t.t === 'date' && t.v === v)
  const tenths = Math.max(0, ...s.tokens.map((t) => (t.t === 'tenths' ? t.n : 0)))
  // To the smallest part shown, seconds are rounded; the parts above follow.
  const unit = 10 ** Math.min(tenths, 3)
  let seconds = Math.round(Number(((value % 1) * 86_400).toPrecision(12)) * unit) / unit
  let day = Math.floor(value)
  if (seconds >= 86_400) (seconds -= 86_400), day++
  const all = day * 86_400 + seconds
  const date = dayOf(day, from1904)
  // The 60th day is 29 February 1900, which there wasn't.
  const [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, !from1904 && day === 60 ? 29 : date.getUTCDate()]
  const zero = !from1904 && day === 0 // "January 0, 1900"
  const [h, min, sec] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds % 60 + 1e-9)]
  const half = has('a') || has('p')
  const locale = s.locale ?? region.locale
  const two = (n: number, size: number) => String(n).padStart(Math.min(size, 2), '0')
  let text = ''
  let fill: Written['fill']
  for (const t of s.tokens) {
    if (t.t === 'text') text += t.v
    else if (t.t === 'fill') fill = { at: text.length, with: t.v }
    else if (t.t === 'tenths') text += region.decimal + (seconds % 1).toFixed(3).slice(2).padEnd(t.n, '0').slice(0, t.n)
    else if (t.t === 'digit') text += t.v === '0' ? '0' : ''
    else if (t.t === 'at') text += String(value)
    else if (t.t === 'date') {
      const { v, n, whole } = t
      if (whole) text += String(v === 'h' ? Math.floor(all / 3600 + 1e-9) : v === 's' ? Math.floor(all + 1e-9) : Math.floor(all / 60 + 1e-9)).padStart(n, '0')
      else if (v === 'y') text += n <= 2 ? String((zero ? 1900 : y) % 100).padStart(2, '0') : String(zero ? 1900 : y)
      else if (v === 'm') text += n <= 2 ? two(zero ? 1 : m, n) : n === 5 ? nameOf(date, locale, { month: 'long' }).slice(0, 1) : nameOf(zero ? new Date(Date.UTC(1900, 0, 1)) : date, locale, { month: n === 3 ? 'short' : 'long' })
      else if (v === 'd') text += n <= 2 ? two(zero ? 0 : d, n) : nameOf(!from1904 && day < 60 ? new Date(date.getTime() - DAY) : date, locale, { weekday: n === 3 ? 'short' : 'long' })
      else if (v === 'h') text += two(half ? h % 12 || 12 : h, n)
      else if (v === 'min') text += two(min, n)
      else if (v === 's') text += two(sec, n)
      else if (v === 'p') text += h < 12 ? 'a' : 'p'
      else if (v === 'a') text += n === 3 ? (h < 12 ? 'A' : 'P') : h < 12 ? 'AM' : 'PM'
    }
  }
  return { text, ...(fill ? { fill } : {}) }
}
