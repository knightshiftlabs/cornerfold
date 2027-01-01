// Numbers as lists, pages and notes are counted: 3, iii, (c), 3rd, by the names Word has for these.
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
