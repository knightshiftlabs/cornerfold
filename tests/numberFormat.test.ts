// Numbers and dates as their formats write them, against what Excel itself showed for the same formats and values.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLAIN_REGION, dayOf, digitsOf, general, isDateFormat, knownFormat, regionHere, writeNumber, writeText } from '../src/lib/numberFormat'

const show = (v: number, code: string, region = PLAIN_REGION) => writeNumber(v, code, region).text
const INDIA = regionHere('en-US', 'Asia/Kolkata')

describe('number formats', () => {
  it('give what Excel gave, for every format and value in its own test workbooks', () => {
    // What Excel's TEXT() returned, from the workbooks Apache POI checks itself with (Apache License 2.0).
    const all = JSON.parse(readFileSync('tests/fixtures/excel-formats.json', 'utf8')) as [string, string, number | string | null, 1904?][]
    expect(all.length).toBeGreaterThan(700)
    const wrong = all.flatMap(([want, code, v, epoch]) => {
      const got = typeof v === 'number' ? writeNumber(v, code, PLAIN_REGION, epoch === 1904).text : writeText(String(v ?? ''), code).text
      return got === want ? [] : [`${code} ${v}: ${got}, not ${want}`]
    })
    expect(wrong).toEqual([])
  })
  it('rounds in tens, as Excel does, not in twos', () => {
    expect([show(1.005, '0.00'), show(2.675, '0.00'), show(0.285, '0%'), show(1234.5, '#,##0')]).toEqual(['1.01', '2.68', '29%', '1,235'])
    expect(digitsOf(0.1 + 0.2, 2)).toEqual(['0', '30'])
    expect(digitsOf(999.995, 2)).toEqual(['1000', '00'])
    expect(digitsOf(0.0004, 2)).toEqual(['0', '00'])
    expect(show(-0.001, '0.00')).toBe('0.00') // never "-0.00"
    expect(show(-0.001, '0.00_);(0.00)')).toBe('(0.00)')
  })
  it('the everyday formats known by their number', () => {
    const by = (id: number, v: number) => show(v, knownFormat(id, PLAIN_REGION))
    expect([by(0, 12.5), by(1, 12.5), by(4, 1234567.891), by(10, 0.1234), by(11, 12345), by(12, 0.5)]).toEqual(['12.5', '13', '1,234,567.89', '12.34%', '1.23E+04', ' 1/2'])
    expect([by(14, 45000), by(15, 45000), by(20, 0.75), by(22, 45000.5), by(46, 1.5)]).toEqual(['3/15/2023', '15-Mar-23', '18:00', '3/15/2023 12:00', '36:00:00'])
    expect(by(777, 5)).toBe('5')
  })
  it('rupees are in lakhs and crores wherever one is; other amounts are where Excel would show them so', () => {
    expect(show(12345678.9, '[$₹-4009]#,##0.00')).toBe('₹1,23,45,678.90')
    expect(show(12345678.9, '#,##0.00')).toBe('12,345,678.90')
    expect(show(12345678.9, '#,##0.00', INDIA)).toBe('1,23,45,678.90')
    expect(show(999, '#,##0', INDIA)).toBe('999')
    // The formats people write by hand to get there.
    const byHand = '[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0'
    expect([1234567, 12345678, 1234].map((v) => show(v, byHand))).toEqual(['12,34,567', '1,23,45,678', '1,234'])
  })
  it('follows the device in what depends on where one is', () => {
    expect(INDIA).toMatchObject({ lakh: true, short: 'dd-mm-yyyy' })
    expect(regionHere('en-US', 'America/New_York')).toEqual(PLAIN_REGION)
    expect(regionHere('hi-IN', 'Europe/London').lakh).toBe(true)
    expect(show(1234567.5, '#,##0.00', regionHere('de-DE', 'Europe/Berlin'))).toBe('1.234.567,50')
    expect(show(45000, knownFormat(14, regionHere('de-DE', 'Europe/Berlin')))).toBe('15.3.2023')
    expect(show(45000, knownFormat(14, regionHere('en-GB', 'Europe/London')))).toBe('15/3/2023')
    expect(regionHere('not a language', 'UTC')).toEqual(PLAIN_REGION)
  })
  it('dates: names in the format’s own language, and Excel’s leap day that never was', () => {
    expect(show(45000, '[$-409]mmmm d, yyyy')).toBe('March 15, 2023')
    expect(show(45000, '[$-407]mmmm')).toBe('März')
    expect(show(45000, '[$-F800]dddd, mmmm dd, yyyy')).toBe('Wednesday, March 15, 2023')
    expect([59, 60, 61].map((v) => show(v, 'd mmm'))).toEqual(['28 Feb', '29 Feb', '1 Mar'])
    expect([dayOf(1, false).toISOString().slice(0, 10), dayOf(0, true).toISOString().slice(0, 10)]).toEqual(['1900-01-01', '1904-01-01'])
    expect(show(-1, 'yyyy')).toBe('########')
    expect(show(0.99999, 'h:mm:ss')).toBe('23:59:59')
    expect(show(0.999999, 'h:mm:ss')).toBe('0:00:00')
    expect([isDateFormat('0.00'), isDateFormat('dd/mm'), isDateFormat('General'), isDateFormat('"day" 0')]).toEqual([false, true, false, false])
  })
  it('colours, room to fill, and numbers that may be shortened', () => {
    expect(writeNumber(-5, '0;[Red]-0')).toMatchObject({ text: '-5', colour: 'red' })
    expect(writeNumber(5, '_-* #,##0_-')).toMatchObject({ text: ' 5 ', fill: { at: 1, with: ' ' } })
    expect(writeNumber(1 / 3, 'General')).toMatchObject({ text: '0.333333333', general: true })
    expect([general(1 / 3, 6), general(123456.789, 8), general(123456.789, 7), general(-1234567890123, 11), general(0.00001234, 11), general(0.0000123456, 11)]).toEqual(['0.3333', '123456.8', '123457', '-1.23457E+12', '0.00001234', '1.23456E-05'])
  })
  it('a text keeps what its format puts round it', () => {
    expect(writeText('Asha', '"Dear "@')).toEqual({ text: 'Dear Asha', colour: undefined })
    expect(writeText('Asha', '0.00')).toEqual({ text: 'Asha' })
    expect(writeText('Asha', '0;0;0;')).toMatchObject({ text: '' })
  })
  it('nonsense is written somehow, and quickly', () => {
    for (const code of ['', ';;;', '[', '"', '\\', '*', '_', '[$', '0/0/0', '#,,,,,', 'E+', '.'.repeat(500), '#'.repeat(1000), '[h]'.repeat(300), '?/?????????'])
      for (const v of [0, 1.5, -1e300, 1e-300, Infinity, NaN]) expect(typeof writeNumber(v, code).text, `${code.slice(0, 20)} ${v}`).toBe('string')
  })
})
