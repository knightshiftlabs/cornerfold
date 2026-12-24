// Finding personal numbers in a page's text: Aadhaar, PAN, phone numbers, emails, cards, bank accounts and the like.
// Only text goes in and only places come out, so all of it is tested on its own.
//
// Two mistakes are possible, and they are not equal. Listing something that isn't personal costs a glance and a click.
// Missing something that is can put it in the world for good. So a number that only might be one is listed too, marked
// as unsure, and where a number carries its own check digit that is used to be sure, never to leave a likely one out:
// one digit misread from a scan fails the check, and is still someone's Aadhaar number.

export type Kind = 'aadhaar' | 'pan' | 'phone' | 'email' | 'card' | 'account' | 'id' | 'dob'

export const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: 'aadhaar', label: 'Aadhaar', hint: 'Numbers and virtual IDs' },
  { id: 'pan', label: 'PAN', hint: 'And GSTINs, which contain one' },
  { id: 'phone', label: 'Phone numbers', hint: 'Indian and international' },
  { id: 'email', label: 'Email and UPI', hint: 'name@bank, name@site.com' },
  { id: 'card', label: 'Bank cards', hint: 'Credit and debit' },
  { id: 'account', label: 'Bank accounts', hint: 'And IBANs' },
  { id: 'id', label: 'Other ID numbers', hint: 'Passport, voter, licence, SSN' },
  { id: 'dob', label: 'Dates of birth', hint: 'Where the page says so' },
]

export interface Personal {
  kind: Kind
  /** Where it stands in the text, counted in letters: from `start` up to, not including, `end`. */
  start: number
  end: number
  /** What it was taken for, in a word or two. */
  name: string
  /** False when it only looks like one: its check digit is wrong, or nothing around it says what it is. */
  sure: boolean
}

/** The kinds commonly shown with only their last four digits. */
export const MASKED: ReadonlySet<string> = new Set<Kind>(['aadhaar', 'card', 'account'])

export interface PersonalOptions {
  kinds: ReadonlySet<Kind>
  /** Leave the last four digits of Aadhaar, card and account numbers showing, as a masked Aadhaar does. */
  keepLast4?: boolean
}

// ---- Check digits ----

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]
/** The check Aadhaar numbers carry (Verhoeff's): it catches any one wrong digit and any two swapped neighbours. */
export function verhoeff(digits: string): boolean {
  let c = 0
  for (let i = 0; i < digits.length; i++) c = D[c][P[i % 8][Number(digits[digits.length - 1 - i])]]
  return c === 0
}
/** The check bank cards carry. */
export function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    const d = Number(digits[digits.length - 1 - i])
    sum += i % 2 ? (d > 4 ? d * 2 - 9 : d * 2) : d
  }
  return sum % 10 === 0
}
const BASE36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** The check at the end of a GSTIN. */
export function gstin(code: string): boolean {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const v = BASE36.indexOf(code[i]) * (i % 2 ? 2 : 1)
    sum += Math.floor(v / 36) + (v % 36)
  }
  return BASE36[(36 - (sum % 36)) % 36] === code[14]
}
/** The check at the start of an IBAN. */
export function iban(code: string): boolean {
  let rest = 0
  for (const c of code.slice(4) + code.slice(0, 4)) {
    const v = BASE36.indexOf(c)
    rest = (rest * (v > 9 ? 100 : 10) + v) % 97
  }
  return rest === 1
}

/** Prefixes and lengths real cards have: Visa, Mastercard, RuPay, Amex, Diners, JCB, Discover, Maestro. */
const isCard = (d: string) =>
  /^(4\d{12}(\d{3})?(\d{3})?|5[1-5]\d{14}|2(2[2-9]|[3-6]\d|7[01])\d{13}|2720\d{12}|3[47]\d{13}|3(0[0-5]|[689]\d)\d{11}|35\d{14}|(60|65|81|82)\d{14}|508\d{13}|353\d{13}|356\d{13}|6(4[4-9])\d{13}|(5018|5020|5038|6304|6759|676[1-3])\d{8,15})$/.test(d)

// ---- Reading the text ----

/**
 * The text with every digit of every script as 0 to 9 (Aadhaar letters print Devanagari digits too), capitals and
 * lower case kept, and exactly one character for each letter, so places in it are places in the page's text.
 */
export function plainLetters(letters: readonly string[]): string {
  return letters
    .map((c) => {
      if (c.length === 1 && c < '\u0660') return c === '\u00a0' ? ' ' : c
      if (/\p{Nd}/u.test(c)) {
        // Each script's ten digits stand together, in order, and start where the one before is no digit.
        let first = c.codePointAt(0)!
        for (let k = 0; k < 9 && /\p{Nd}/u.test(String.fromCodePoint(first - 1)); k++) first--
        const v = c.codePointAt(0)! - first
        return v < 10 ? String(v) : '0'
      }
      if (/[\u2010-\u2015\u2212]/.test(c)) return '-'
      if (/\s/u.test(c)) return ' '
      return c.length === 1 ? c : '\ufffc'
    })
    .join('')
}

/** What the words just before a number call it. Only the last few words count, so one label isn't taken for the next. */
const LABELS: Record<string, RegExp> = {
  aadhaar: /(aadh?aa?r|uidai|\buid\b|\bvid\b|आधार)/i,
  pan: /(\bpan\b|permanent account|स्थायी लेखा)/i,
  phone: /(phone|mobile|\bmob\b|\btel\b|cell|contact|whats ?app|call|\bph\b|मोबाइल|फोन|फ़ोन|दूरभाष)/i,
  account: /(a\/c|\bacc(oun)?t\b|\bac no|account|खाता|beneficiary)/i,
  card: /(card|कार्ड)/i,
  passport: /(passport|पासपोर्ट)/i,
  voter: /(epic|elector|voter|निर्वाचन|मतदाता)/i,
  licence: /(licen[cs]e|\bdl\b|driving|लाइसेंस)/i,
  ssn: /(\bssn\b|social security)/i,
  dob: /(d\.? ?o\.? ?b\b|date of birth|birth ?date|\bborn\b|year of birth|जन्म)/i,
  /** Numbers that businesses give things, and that are nobody's. */
  other: /(invoice|order|bill|receipt|txn|transaction|ref(erence)?|utr|tracking|awb|docket|ticket|serial|batch|hsn|amount|total|rs\.?|inr|₹)\s*(no|number|num|id|#)?\s*[.:#-]*\s*$/i,
}
const before = (text: string, at: number, reach: number) => text.slice(Math.max(0, at - reach), at)
const labelled = (text: string, at: number, what: keyof typeof LABELS, reach = 40) => LABELS[what].test(before(text, at, reach))

const digitsOf = (s: string) => s.replace(/\D/g, '')
/** Letters a scan's reader mistakes for digits, back to the digit they were. */
const MISREAD: Record<string, string> = { O: '0', o: '0', Q: '0', D: '0', I: '1', l: '1', '|': '1', Z: '2', z: '2', S: '5', s: '5', G: '6', B: '8' }
const unmisread = (s: string) => s.replace(/[OoQDIl|ZzSsGB]/g, (c) => MISREAD[c])

/** A digit, or a letter that may be one misread. */
const DIGITISH = '[\\dOoQDIl|ZzSsGB]'

const L = '(?<![\\p{L}\\p{N}_])'
const R = '(?![\\p{L}\\p{N}_])'
/** Not in the middle of an amount: 1,23,456.78 is money. */
const NOT_MONEY_BEFORE = '(?<![\\d][.,])'
const NOT_MONEY_AFTER = '(?![.,]\\d)'

const UPI = 'okaxis|oksbi|okhdfcbank|okicici|ybl|ibl|axl|paytm|ptyes|ptsbi|pthdfc|ptaxis|upi|apl|yapl|rapl|axisb|icici|hdfcbank|sbi|kotak|barodampay|cnrb|pnb|unionbank|idfcbank|indus|federal|freecharge|airtel|jio|fam|waicici|waaxis|wahdfcbank|wasbi|postbank|yesbank|rbl|dbs|hsbc|citi|aubank|equitas|kvb|kbl|mahb|uco|boi|idbi|slice|superyes|timecosmos|tapicici|naviaxis|goaxb|jupiteraxis'
const STATES = 'AN|AP|AR|AS|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|OR|PB|PY|RJ|SK|TN|TR|TS|UK|UA|UP|WB'
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'

interface Rule {
  kind: Kind
  re: RegExp
  /** What it is, how sure that is, and which of two that overlap to believe; null when it is nothing. */
  judge: (hit: string, at: number, text: string) => { name: string; sure: boolean; rank: number } | null
}

/** Every pattern has a fixed longest length, so no text, however odd, can make one take long. */
const RULES: Rule[] = [
  {
    // Printed in three fours, or run together, or one digit to a box on a form.
    kind: 'aadhaar',
    re: new RegExp(`${L}${NOT_MONEY_BEFORE}(?:[2-9ZzSsGB]${DIGITISH}{3}[ -]{1,3}${DIGITISH}{4}[ -]{1,3}${DIGITISH}{4}|[2-9]\\d{11}|[2-9](?:[ -]\\d){11})${R}${NOT_MONEY_AFTER}`, 'gu'),
    judge: (hit, at, text) => {
      const real = digitsOf(hit).length
      const d = digitsOf(unmisread(hit))
      if (d.length !== 12 || real < 10 || /^[01]/.test(d) || /^(\d)\1+$/.test(d)) return null
      const [passes, said] = [verhoeff(d), labelled(text, at, 'aadhaar')]
      const fours = /^\S{4}[ -]+\S{4}[ -]+\S{4}$/.test(hit)
      if (real < 12) return fours && (passes || said) ? { name: 'Aadhaar number', sure: said, rank: 60 } : null
      if (passes) return { name: 'Aadhaar number', sure: fours || said, rank: 90 }
      // Three years side by side, as at the top of a table, are only that.
      if (!said && /^((19|20)\d\d\D+){2}(19|20)\d\d$/.test(hit)) return null
      return fours || said ? { name: 'Aadhaar number', sure: said, rank: 55 } : null
    },
  },
  {
    kind: 'aadhaar',
    re: new RegExp(`${L}[2-9]\\d{3}(?:[ -]{0,3}\\d{4}){3}${R}${NOT_MONEY_AFTER}`, 'gu'),
    judge: (hit, at, text) => {
      const d = digitsOf(hit)
      if (!verhoeff(d)) return null
      const said = labelled(text, at, 'aadhaar')
      return said || !(isCard(d) && luhn(d)) ? { name: 'Aadhaar virtual ID', sure: said, rank: said ? 96 : 70 } : null
    },
  },
  {
    kind: 'pan',
    re: new RegExp(`${L}[A-Za-z]{3}[ABCFGHJLPTabcfghjlpt][A-Za-z] ?[\\dOoIlSsBZz]{4} ?[A-Za-z]${R}`, 'gu'),
    judge: (hit, at, text) => {
      const code = hit.replace(/ /g, '')
      const real = digitsOf(code.slice(5, 9)).length
      const said = labelled(text, at, 'pan')
      if (real < 3 || (/[a-z]/.test(code) && !said) || (hit.includes(' ') && !said)) return null
      return { name: 'PAN', sure: real === 4 || said, rank: 85 }
    },
  },
  {
    kind: 'pan',
    re: new RegExp(`${L}[0-3]\\d[A-Z]{5}\\d{4}[A-Z][1-9A-Z]Z[\\dA-Z]${R}`, 'gu'),
    judge: (hit) => ({ name: 'GSTIN', sure: gstin(hit), rank: 92 }),
  },
  {
    kind: 'phone',
    re: new RegExp(`(?<![\\p{L}\\p{N}_+])${NOT_MONEY_BEFORE}(?:(?:\\+ ?|00)?91[ -]{0,3}|0[ -]?|\\(\\+91\\) ?)?[6-9](?:\\d{9}|\\d{4}[ -]{1,3}\\d{5}|\\d{2}[ -]\\d{3}[ -]\\d{4}|\\d{3}[ -]\\d{3}[ -]\\d{3}|\\d{3}[ -]\\d{2}[ -]\\d{2}[ -]\\d{2}|\\d[ -]\\d{4}[ -]\\d{4}|\\d{3}[ -]\\d{6}|\\d(?:[ -]\\d){8})${R}${NOT_MONEY_AFTER}`, 'gu'),
    judge: (hit, at, text) => {
      const d = digitsOf(hit)
      if (/(\d)\1{8}$/.test(d)) return null
      const abroad = /^(\+|00|\()/.test(hit)
      if (!abroad && LABELS.other.test(before(text, at, 30))) return null
      return { name: 'Phone number', sure: true, rank: labelled(text, at, 'phone', 30) || abroad ? 80 : 50 }
    },
  },
  {
    kind: 'phone',
    re: new RegExp(`(?<![\\p{L}\\p{N}_+])\\+ ?[1-9]\\d{0,2}(?:[ .()-]{0,2}\\d{1,5}){2,6}${R}`, 'gu'),
    judge: (hit) => {
      const n = digitsOf(hit).length
      return n >= 8 && n <= 15 ? { name: 'Phone number', sure: true, rank: 78 } : null
    },
  },
  {
    // Landlines: 011-2345 6789, (022) 2345 6789, 0522 234 5678.
    kind: 'phone',
    re: new RegExp(`(?<![\\p{L}\\p{N}_+])\\(?0[1-8]\\d{1,3}\\)?[ -]{1,3}\\d{2,4}[ -]?\\d{3,5}${R}${NOT_MONEY_AFTER}`, 'gu'),
    judge: (hit, at, text) => {
      if (digitsOf(hit).length !== 11) return null
      const said = labelled(text, at, 'phone', 30)
      return said || /^\(?0\d+\)?-/.test(hit) || hit.startsWith('(') ? { name: 'Phone number', sure: said, rank: 58 } : null
    },
  },
  {
    // US and Canada: (555) 010-9999. Three, three and four, with a bracket or a dash, so it isn't just any ten digits.
    kind: 'phone',
    re: new RegExp(`(?<![\\p{L}\\p{N}_+])(?:\\([2-9]\\d{2}\\) ?|[2-9]\\d{2}[.-])[2-9]\\d{2}[.-]\\d{4}${R}`, 'gu'),
    judge: () => ({ name: 'Phone number', sure: true, rank: 52 }),
  },
  {
    kind: 'email',
    re: /(?<![\p{L}\p{N}_.%+-])[\p{L}\p{N}_%+-](?:[\p{L}\p{N}_.%+'-]{0,62}[\p{L}\p{N}_%+-])? ?@ ?(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,40}[\p{L}\p{N}])?\.){1,5}\p{L}{2,20}(?![\p{L}\p{N}_])/gu,
    judge: () => ({ name: 'Email address', sure: true, rank: 88 }),
  },
  {
    kind: 'email',
    re: new RegExp(`(?<![\\p{L}\\p{N}_.-])[\\p{L}\\p{N}][\\p{L}\\p{N}_.-]{1,60}@(?:${UPI})(?![\\p{L}\\p{N}_.])`, 'giu'),
    judge: () => ({ name: 'UPI ID', sure: true, rank: 89 }),
  },
  {
    kind: 'card',
    re: new RegExp(`${L}${NOT_MONEY_BEFORE}\\d(?:[ -]?\\d){12,18}${R}${NOT_MONEY_AFTER}`, 'gu'),
    judge: (hit, at, text) => {
      const d = digitsOf(hit)
      if (!isCard(d)) return null
      const fours = /^\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}$/.test(hit) || /^\d{4}([ -])\d{6}\1\d{4,5}$/.test(hit)
      const said = labelled(text, at, 'card')
      if (luhn(d)) return { name: 'Card number', sure: fours || said || d.length === 16, rank: 95 }
      return fours || said ? { name: 'Card number', sure: said, rank: 57 } : null
    },
  },
  {
    kind: 'account',
    re: new RegExp(`${L}${NOT_MONEY_BEFORE}\\d(?:[ -]?\\d){7,17}${R}${NOT_MONEY_AFTER}`, 'gu'),
    judge: (hit, at, text) => {
      // Straight after its label it is one; further down the same few lines, it may be.
      if (/(a\/c|\bacc(oun)?t|\bac|account|खाता|beneficiary)[^\d]{0,24}$/i.test(before(text, at, 40))) return { name: 'Account number', sure: true, rank: 75 }
      return !/[ -]/.test(hit) && digitsOf(hit).length >= 9 && labelled(text, at, 'account', 160) && !LABELS.other.test(before(text, at, 30)) ? { name: 'Account number', sure: false, rank: 30 } : null
    },
  },
  {
    kind: 'account',
    re: new RegExp(`${L}[A-Z]{2}\\d{2}(?: ?[A-Z\\d]{4}){2,7}(?: ?[A-Z\\d]{1,3})?${R}`, 'gu'),
    judge: (hit) => {
      const code = hit.replace(/ /g, '')
      return code.length >= 15 && code.length <= 34 && iban(code) ? { name: 'IBAN', sure: true, rank: 97 } : null
    },
  },
  {
    kind: 'id',
    re: new RegExp(`${L}[A-PR-WYa-pr-wy][1-9]\\d ?\\d{4}[1-9]${R}`, 'gu'),
    judge: (_, at, text) => (labelled(text, at, 'passport', 60) ? { name: 'Passport number', sure: true, rank: 72 } : null),
  },
  {
    // The two or three lines at the foot of a passport or visa, which spell out everything on it.
    kind: 'id',
    re: /(?<![A-Z0-9<])(?=[A-Z0-9< ]{0,46}<)[A-Z0-9<](?: ?[A-Z0-9<]){29,43}(?![A-Z0-9<])/g,
    judge: (hit) => {
      const line = hit.replace(/ /g, '')
      return [30, 36, 44].includes(line.length) && (/<{2}/.test(line) || /\d{6}\d[MF<]\d{6}/.test(line)) ? { name: 'Passport’s code lines', sure: true, rank: 99 } : null
    },
  },
  {
    kind: 'id',
    re: new RegExp(`${L}[A-Z]{3} ?/?\\d{7}${R}`, 'gu'),
    judge: (_, at, text) => (labelled(text, at, 'voter', 60) ? { name: 'Voter ID number', sure: true, rank: 72 } : null),
  },
  {
    kind: 'id',
    re: new RegExp(`${L}(?:${STATES})[ -]?\\d{2}[ -/]?(?:19|20)\\d{2}[ -]?\\d{7}${R}`, 'gu'),
    judge: (_, at, text) => ({ name: 'Driving licence', sure: labelled(text, at, 'licence', 60), rank: 86 }),
  },
  {
    kind: 'id',
    re: new RegExp(`${L}(?!000|666|9\\d\\d)\\d{3}([ -])(?!00)\\d{2}\\1(?!0000)\\d{4}${R}`, 'gu'),
    judge: (hit, at, text) => {
      const said = labelled(text, at, 'ssn')
      return said || hit.includes('-') ? { name: 'Social Security number', sure: said, rank: 56 } : null
    },
  },
  {
    kind: 'dob',
    re: new RegExp(`${L}(?:\\d{1,2} ?[./-] ?\\d{1,2} ?[./-] ?(?:\\d{4}|\\d{2})|\\d{4}[./-]\\d{1,2}[./-]\\d{1,2}|\\d{1,2}(?:st|nd|rd|th)?[ -](?:${MONTHS})[ ,.-]{1,3}\\d{4}|(?:${MONTHS})[ .]{1,2}\\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|(?:19|20)\\d{2})${R}`, 'giu'),
    judge: (hit, at, text) => (/(d\.? ?o\.? ?b\b|birth|\bborn( on)?\b|जन्म)[^\d]{0,30}$/i.test(before(text, at, 48)) ? { name: 'Date of birth', sure: true, rank: hit.length > 4 ? 82 : 81 } : null),
  },
]

/** Every personal number in the text, in the order they stand in it. Of two that overlap, the likelier is kept. */
export function findPersonal(letters: readonly string[], options: PersonalOptions): Personal[] {
  const text = plainLetters(letters)
  const all: (Personal & { rank: number })[] = []
  for (const rule of RULES) {
    if (!options.kinds.has(rule.kind)) continue
    rule.re.lastIndex = 0
    for (let m; (m = rule.re.exec(text)); ) {
      const hit = m[0]
      const what = hit && rule.judge(hit, m.index, text)
      if (what) all.push({ kind: rule.kind, start: m.index, end: m.index + hit.length, ...what })
      // A hit that is nothing may hide one that starts inside it.
      if (!what) rule.re.lastIndex = m.index + 1
    }
  }
  all.sort((a, b) => b.rank - a.rank || b.end - b.start - (a.end - a.start) || a.start - b.start)
  // Which letters are spoken for, so a long page with many hits is still quick.
  const taken = new Uint8Array(text.length)
  const kept: Personal[] = []
  for (const { rank: _, ...p } of all) {
    if (taken.subarray(p.start, p.end).some(Boolean)) continue
    taken.fill(1, p.start, p.end)
    if (options.keepLast4 && MASKED.has(p.kind) && p.name !== 'IBAN') {
      let left = 4
      let end = p.end
      while (left && end > p.start) if (/[^ -]/.test(text[--end])) left--
      while (end > p.start && /[ -]/.test(text[end - 1])) end--
      if (end > p.start) p.end = end
    }
    kept.push(p)
  }
  return kept.sort((a, b) => a.start - b.start)
}

const EVERY = new Set(KINDS.map((k) => k.id))
/**
 * A file's name without the personal numbers in it. Redacting a number on the page and sending the file as
 * "aadhaar 2345 6789 0124.pdf" would give it away all the same.
 */
export function nameWithoutNumbers(name: string): string {
  // Names join words with underscores, which would otherwise count as part of the number.
  const letters = [...name].map((c) => (c === '_' ? ' ' : c))
  const found = findPersonal(letters, { kinds: EVERY }).filter((p) => p.sure || p.kind === 'aadhaar')
  if (!found.length) return name
  const out = [...name]
  for (const p of found.reverse()) out.splice(p.start, p.end - p.start)
  return out.join('').replace(/[\s_-]{2,}/g, (s) => s[0]).replace(/^[\s_.-]+|[\s_.-]+$/g, '') || 'redacted'
}
