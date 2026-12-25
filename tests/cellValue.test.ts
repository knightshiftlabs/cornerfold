// What a table's entry is worth in Excel. When in doubt it must stay text.
import { describe, expect, it } from 'vitest'
import { asDate, asNumber, dateOrder } from '../src/lib/cellValue'

const n = (s: string) => asNumber(s)?.value
const day = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / 86_400_000) + 25_569

describe('numbers', () => {
  it('as people write them', () => {
    const all: [string, number, string][] = [
      ['0', 0, 'General'],
      ['42', 42, 'General'],
      ['10.50', 10.5, '0.00'],
      ['.5', 0.5, '0.0'],
      ['1,234', 1234, '#,##0'],
      ['1,234,567.5', 1234567.5, '#,##0.0'],
      ['12,34,567.00', 1234567, '##\\,##\\,##0.00'],
      ['1,20,00,000', 12000000, '##\\,##\\,##\\,##0'],
      ['1.234,50', 1234.5, '#,##0.00'],
      ["1'234.50", 1234.5, '#,##0.00'],
      ['1 234,5', 1234.5, '#,##0.0'],
      ['12,5', 12.5, '0.0'],
      ['41%', 0.41, '0%'],
      ['5.3 %', 0.053, '0.0" "%'],
      ['+7.3%', 0.073, '+0.0%;-0.0%'],
      ['₹ 500', 500, '"₹ "0'],
      ['$1,000', 1000, '"$"#,##0'],
      ['500 Rs', 500, '0" Rs"'],
      ['250.00 Cr', 250, '0.00" Cr"'],
      ['1,500/-', 1500, '#,##0"/-"'],
    ]
    for (const [s, value, format] of all) expect(asNumber(s), s).toEqual({ value, format })
  })
  it('below nothing, in every way it is shown', () => {
    for (const s of ['-1,234.50', '\u22121,234.50', '(1,234.50)', '1,234.50-', '- 1,234.50', '–1,234.50']) expect(n(s), s).toBe(-1234.5)
    expect(asNumber('(99.00)')!.format).toBe('0.00;(0.00)')
    expect(asNumber('₹-5')!.value).toBe(-5)
    expect(asNumber('-₹5')!.value).toBe(-5)
    expect(n('-10.0%')).toBe(-0.1)
  })
  it('what only looks like one stays as it was written', () => {
    for (const s of ['', 'Total', '007', '000123', '98765432101234', '+919876543210', '1234567890123456', '12,34', '1,23,4', '1.2.3', '12-34', '1,2345', '(5', '5)', '--5', '(-5)', '$5 USD', '12:30', '4111 1111 1111 1111', '5 kg', '1e5', '٣']) {
      const v = asNumber(s)
      if (s === '12,34') expect(v?.value).toBe(12.34)
      else expect(v, s).toBeNull()
    }
  })
  it('Excel keeps fifteen figures, so longer ones are left alone', () => {
    expect(n('1,234,567,890,123.45')).toBe(1234567890123.45)
    expect(asNumber('12,345,678,901,234,567')).toBeNull()
  })
})

it('thousands of spaces, points and signs are given up on at once', () => {
  const t = performance.now()
  for (const s of [`1${' '.repeat(20_000)}x`, `1${'.1'.repeat(20_000)}x`, `(${'1 '.repeat(20_000)}`]) expect(asNumber(s)).toBeNull()
  expect(performance.now() - t).toBeLessThan(200)
})

describe('dates', () => {
  it('that can only be read one way', () => {
    const all: [string, number, string][] = [
      ['2026-12-25', day(2026, 12, 25), 'yyyy\\-mm\\-dd'],
      ['2026/1/5', day(2026, 1, 5), 'yyyy\\/m\\/d'],
      ['25 Dec 2026', day(2026, 12, 25), 'dd\\ mmm\\ yyyy'],
      ['5-Jan-26', day(2026, 1, 5), 'd\\-mmm\\-yy'],
      ['1 September 1999', day(1999, 9, 1), 'd\\ mmmm\\ yyyy'],
      ['14 Sept 2026', day(2026, 9, 14), 'dd\\ mmm\\ yyyy'],
    ]
    for (const [s, value, format] of all) expect(asDate(s, null), s).toEqual({ value, format })
  })
  it('days and months told apart by the rest of the column', () => {
    expect(asDate('04/05/2026', null)).toBeNull()
    expect(asDate('04/05/2026', 'dmy')).toEqual({ value: day(2026, 5, 4), format: 'dd\\/mm\\/yyyy' })
    expect(asDate('04/05/2026', 'mdy')).toEqual({ value: day(2026, 4, 5), format: 'mm\\/dd\\/yyyy' })
    expect(asDate('4.5.71', 'dmy')).toEqual({ value: day(1971, 5, 4), format: 'd\\.m\\.yy' })
    expect(dateOrder(['Date', '04/05/2026', '25/05/2026'])).toBe('dmy')
    expect(dateOrder(['04/05/2026', '05/25/2026'])).toBe('mdy')
    expect(dateOrder(['04/05/2026'])).toBeNull()
    expect(dateOrder(['25/05/2026', '05/25/2026'])).toBeNull() // they disagree
  })
  it('days that never were, and other words, are left alone', () => {
    for (const s of ['31 Feb 2026', '2026-13-01', '12 Marble 2026', '1 Janu 2026', 'Dec 2026', '45/45/2026', '1 Jan 1850', '']) expect(asDate(s, 'dmy'), s).toBeNull()
  })
})
