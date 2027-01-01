// Numbers as lists, pages and notes are counted in.
import { describe, expect, it } from 'vitest'
import { formatNumber } from '../src/lib/numerals'

describe('numbers as Word writes them', () => {
  it('in letters, Roman, figures of two, with their ending, in a ring, and full width', () => {
    expect([1, 2, 26, 27, 53].map((n) => formatNumber(n, 'lowerLetter'))).toEqual(['a', 'b', 'z', 'aa', 'aaa'])
    expect(formatNumber(28, 'upperLetter')).toBe('BB')
    expect([1, 4, 9, 14, 40, 1994].map((n) => formatNumber(n, 'lowerRoman'))).toEqual(['i', 'iv', 'ix', 'xiv', 'xl', 'mcmxciv'])
    expect(formatNumber(12, 'upperRoman')).toBe('XII')
    expect(formatNumber(4000, 'upperRoman')).toBe('4000')
    expect([3, 12].map((n) => formatNumber(n, 'decimalZero'))).toEqual(['03', '12'])
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map((n) => formatNumber(n, 'ordinal'))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th'])
    expect(formatNumber(3, 'decimalEnclosedCircle')).toBe('③')
    expect(formatNumber(21, 'decimalEnclosedCircle')).toBe('21')
    expect(formatNumber(12, 'decimalFullWidth')).toBe('１２')
    expect(formatNumber(7, 'none')).toBe('')
    expect(formatNumber(7, 'decimal')).toBe('7')
    expect(formatNumber(7, 'cardinalText')).toBe('7')
  })

  it('two billion in figures, not in two hundred million letters', () => {
    expect(formatNumber(2_000_000_000, 'lowerLetter')).toBe('2000000000')
    expect(formatNumber(2_000_000_000, 'upperRoman')).toBe('2000000000')
    expect(formatNumber(28, 'lowerLetter')).toBe('bb')
    expect(formatNumber(780, 'upperLetter')).toBe('Z'.repeat(30))
  })
})
