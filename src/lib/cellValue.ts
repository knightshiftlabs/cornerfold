// What a table's entry is worth: a number or a date that Excel can add up and sort, shown just as it was written, or text.
// When in doubt it stays text: an account number turned into a number loses its first zeros or its last digits for good.
export interface Value {
  value: number
  /** Excel's way of writing it, so that it looks as it did. */
  format: string
}

const quote = (s: string) => (s ? `"${s.replace(/"/g, '""')}"` : '')
const SIGN = '[-\u2212\u2013]'
const MONEY = '(?:₹|Rs\\.?|INR|\\$|US\\$|USD|€|EUR|£|GBP|¥|AED|د\\.إ)'
const NUMBER = new RegExp(`^(\\()?\\s*(${SIGN}|\\+)?\\s*(${MONEY})?(\\s*)(${SIGN})?\\s*(\\d[\\d,.'\u00a0\u202f ]*?|\\.\\d+)(?:\\s*(\\)))?(\\s*)(%|${MONEY}|/-|Cr\\.?|Dr\\.?|CR|DR)?\\s*(${SIGN})?$`)

/** A number as people write it: 1,234.50, 12,34,567, (99.00), ₹ 500, 41%, 1.234,50, 250.00 Cr. */
export function asNumber(raw: string): Value | null {
  const text = raw.trim()
  const m = text.length > 40 ? null : NUMBER.exec(text)
  if (!m) return null
  const [, open, sign1, before = '', gap1 = '', sign2, digits, shut, gap2 = '', after = '', sign3] = m
  if (!!open !== !!shut || [sign1, sign2, sign3, open].filter((s) => s && s !== '+').length > 1) return null
  if (before && MONEY && new RegExp(`^${MONEY}$`).test(after)) return null
  let plain: string
  let grouped: 'none' | 'thousands' | 'lakhs' = 'none'
  let decimals = 0
  const body = digits.replace(/[\u00a0\u202f ]/g, ' ')
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(body)) (plain = body.replace(/,/g, '')), (grouped = 'thousands')
  else if (/^\d{1,2}(,\d{2})+,\d{3}(\.\d+)?$/.test(body)) (plain = body.replace(/,/g, '')), (grouped = 'lakhs')
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(body) || /^\d{1,3}(\.\d{3}){2,}$/.test(body)) (plain = body.replace(/\./g, '').replace(',', '.')), (grouped = 'thousands') // as on the Continent
  else if (/^\d{1,3}([ '])\d{3}(\1\d{3})*([.,]\d+)?$/.test(body)) (plain = body.replace(/[ ']/g, '').replace(',', '.')), (grouped = 'thousands')
  else if (/^\d*\.\d+$/.test(body) || /^\d+$/.test(body)) plain = body
  else if (/^\d+,\d{1,2}$/.test(body)) plain = body.replace(',', '.')
  else return null
  const whole = plain.split('.')[0]
  // "007", a phone or an account number: written as figures, but not an amount.
  if (/^0\d/.test(whole) || (grouped === 'none' && !before && !after && whole.length > 10) || (sign1 === '+' && grouped === 'none' && !after && whole.length > 5)) return null
  // Excel keeps fifteen figures and makes the rest up.
  if (plain.replace(/^0*\.?0*|\./g, '').length > 15) return null
  decimals = (plain.split('.')[1] ?? '').length
  const percent = after === '%'
  const plus = sign1 === '+'
  const negative = !!(open || (sign1 && !plus) || sign2 || sign3)
  const size = Number(plain)
  if (!Number.isFinite(size)) return null
  const value = (negative ? -size : size) / (percent ? 100 : 1)
  const tail = decimals ? `.${'0'.repeat(decimals)}` : ''
  const lakhs = size >= 1e7 ? '##\\,##\\,##\\,##0' : size >= 1e5 ? '##\\,##\\,##0' : '#,##0'
  const figure = `${grouped === 'lakhs' ? lakhs : grouped === 'thousands' ? '#,##0' : '0'}${tail}`
  const pre = quote(before + gap1)
  const post = percent ? `${gap2 ? quote(gap2) : ''}%` : quote(gap2 + after)
  const one = `${pre}${figure}${post}`
  if (plus) return { value: percent ? round(value, decimals + 2) : value, format: `+${one};-${one}` }
  if (!negative) return { value: percent ? round(value, decimals + 2) : value, format: grouped === 'none' && !pre && !post ? (decimals ? `0${tail}` : 'General') : one }
  const shown = open ? `(${one})` : sign3 ? `${one}-` : sign1 && before ? `-${one}` : sign2 ? `${pre}-${figure}${post}` : `-${one}`
  return { value: percent ? round(value, decimals + 2) : value, format: `${one};${shown}` }
}
const round = (v: number, places: number) => Number(v.toFixed(Math.min(places, 15)))

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
type Order = 'dmy' | 'mdy'
/** Days since the day Excel counts from; null for a day that isn't one (31 February). */
function serial(y: number, m: number, d: number): number | null {
  const t = new Date(Date.UTC(y, m - 1, d))
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d || y < 1901 || y > 2199) return null
  return Math.round(t.getTime() / 86_400_000) + 25_569
}
const NUMERIC = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/
const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/
const NAMED = /^(\d{1,2})([- /.]?)([A-Za-z]{3,9})\.?([- /.,]{0,2})(\d{4}|\d{2})$/
const year = (s: string) => (s.length === 4 ? Number(s) : Number(s) + (Number(s) < 70 ? 2000 : 1900))

export function asDate(raw: string, order: Order | null): Value | null {
  const text = raw.trim()
  let m = YEAR_FIRST.exec(text)
  if (m) {
    const v = serial(Number(m[1]), Number(m[3]), Number(m[4]))
    return v === null ? null : { value: v, format: `yyyy${lit(m[2])}${m[3].length === 2 ? 'mm' : 'm'}${lit(m[2])}${m[4].length === 2 ? 'dd' : 'd'}` }
  }
  m = NAMED.exec(text)
  if (m) {
    const name = m[3].toLowerCase()
    const month = MONTHS.findIndex((x) => name.startsWith(x) && (name.length === 3 || name === 'sept' || FULL[MONTHS.indexOf(x)] === name)) + 1
    const v = month ? serial(year(m[5]), month, Number(m[1])) : null
    return v === null ? null : { value: v, format: `${m[1].length === 2 ? 'dd' : 'd'}${lit(m[2])}${name.length > 4 ? 'mmmm' : 'mmm'}${lit(m[4])}${m[5].length === 4 ? 'yyyy' : 'yy'}` }
  }
  m = NUMERIC.exec(text)
  if (!m || !order) return null
  const [a, b] = [Number(m[1]), Number(m[3])]
  const v = order === 'dmy' ? serial(year(m[4]), b, a) : serial(year(m[4]), a, b)
  const part = (s: string, c: string) => (s.length === 2 ? c + c : c)
  const y = m[4].length === 4 ? 'yyyy' : 'yy'
  return v === null ? null : { value: v, format: order === 'dmy' ? `${part(m[1], 'd')}${lit(m[2])}${part(m[3], 'm')}${lit(m[2])}${y}` : `${part(m[1], 'm')}${lit(m[2])}${part(m[3], 'd')}${lit(m[2])}${y}` }
}
const FULL = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const lit = (s: string) => [...s].map((c) => `\\${c}`).join('')

/**
 * Whether 04/05/2026 is in April or May: told from the rest of its column, where some day past the 12th gives it away.
 * Null when nothing does, or when they disagree; the entries then stay as they were written.
 */
export function dateOrder(entries: readonly string[]): Order | null {
  let [dayFirst, monthFirst] = [false, false]
  for (const e of entries) {
    const m = NUMERIC.exec(e.trim())
    if (!m) continue
    if (Number(m[1]) > 12) dayFirst = true
    if (Number(m[3]) > 12) monthFirst = true
  }
  return dayFirst === monthFirst ? null : dayFirst ? 'dmy' : 'mdy'
}
