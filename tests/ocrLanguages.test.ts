// The OCR language list: every language has its data where the build copies it from, the sizes the panel quotes
// are true, and automatic detection picks sensible languages for each script.
import { describe, expect, it } from 'vitest'
import { statSync } from 'node:fs'
import { DEFAULT_CHOICE, DETECTION_MB, OCR_LANGUAGES, downloadMb, languagesForScript, sanitizeChoice } from '../src/lib/ocrLanguages'

const mb = (path: string) => statSync(path).size / 1024 / 1024

describe('OCR languages', () => {
  it.each(OCR_LANGUAGES.map((l) => [l.code, l.mb] as const))('%s: its data is installed and about %s MB, as the panel says', (code, said) => {
    expect(Math.abs(mb(`node_modules/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`) - said)).toBeLessThan(0.15)
  })

  it('says truthfully what automatic detection adds: the detection model and the engine build that runs it', () => {
    const extra = mb('node_modules/@tesseract.js-data/osd/4.0.0/osd.traineddata.gz') + 1.75 // the plain engine build, compressed on the way
    expect(Math.abs(extra - DETECTION_MB)).toBeLessThan(0.5)
  })

  it('reads a detected script with the languages chosen for it, or the usual one', () => {
    expect(languagesForScript('Devanagari', ['eng'])).toEqual(['hin'])
    expect(languagesForScript('Devanagari', ['eng', 'mar'])).toEqual(['mar'])
    expect(languagesForScript('Latin', ['fra', 'deu', 'hin'])).toEqual(['fra', 'deu'])
    expect(languagesForScript('Latin', ['hin'])).toEqual(['eng'])
    expect(languagesForScript('Han', ['chi_tra'])).toEqual(['chi_tra'])
    expect(languagesForScript('Katakana', [])).toEqual(['jpn'])
    expect(languagesForScript('Korean', [])).toEqual(['kor'])
    expect(languagesForScript('Arabic', ['urd'])).toEqual(['urd'])
    expect(languagesForScript('Thai', ['eng'])).toBeNull()
  })

  it('keeps a saved choice only when it makes sense', () => {
    expect(sanitizeChoice(null)).toEqual(DEFAULT_CHOICE)
    expect(sanitizeChoice({ auto: true, languages: ['hin', 'xx', 'hin', 'eng', 'fra', 'deu'] })).toEqual({ auto: true, languages: ['hin', 'eng', 'fra'] })
    expect(sanitizeChoice({ auto: 'yes', languages: [] })).toEqual(DEFAULT_CHOICE)
  })

  it('adds up the download for a choice', () => {
    expect(downloadMb(['eng'], false)).toBe(2.8)
    expect(downloadMb(['eng', 'hin'], true)).toBe(10.1)
  })
})
