// The languages text recognition can read, and how a script found by automatic detection picks among them. Used by
// the page and by vite.config.ts, which copies each language's data from its npm package into the site.

export interface OcrLanguage {
  /** Tesseract's name for it, which is also its npm package: @tesseract.js-data/<code>. */
  code: string
  name: string
  /** Its own name for itself, when that is not the English one. */
  own?: string
  group: 'European' | 'Indian' | 'Other'
  /** The script Tesseract's automatic detection reports for it. */
  script: string
  /** The download, in MB, rounded (tests/ocrLanguages.test.ts checks it against the real file). */
  mb: number
}

export const OCR_LANGUAGES: readonly OcrLanguage[] = [
  { code: 'eng', name: 'English', group: 'European', script: 'Latin', mb: 2.8 },
  { code: 'fra', name: 'French', own: 'Français', group: 'European', script: 'Latin', mb: 0.7 },
  { code: 'deu', name: 'German', own: 'Deutsch', group: 'European', script: 'Latin', mb: 1.3 },
  { code: 'spa', name: 'Spanish', own: 'Español', group: 'European', script: 'Latin', mb: 2 },
  { code: 'ita', name: 'Italian', own: 'Italiano', group: 'European', script: 'Latin', mb: 1.6 },
  { code: 'por', name: 'Portuguese', own: 'Português', group: 'European', script: 'Latin', mb: 1.3 },
  { code: 'nld', name: 'Dutch', own: 'Nederlands', group: 'European', script: 'Latin', mb: 2.9 },
  { code: 'pol', name: 'Polish', own: 'Polski', group: 'European', script: 'Latin', mb: 2.5 },
  { code: 'tur', name: 'Turkish', own: 'Türkçe', group: 'European', script: 'Latin', mb: 2 },
  { code: 'swe', name: 'Swedish', own: 'Svenska', group: 'European', script: 'Latin', mb: 2.4 },
  { code: 'rus', name: 'Russian', own: 'Русский', group: 'European', script: 'Cyrillic', mb: 2.6 },
  { code: 'ukr', name: 'Ukrainian', own: 'Українська', group: 'European', script: 'Cyrillic', mb: 2 },
  { code: 'hin', name: 'Hindi', own: 'हिन्दी', group: 'Indian', script: 'Devanagari', mb: 1.3 },
  { code: 'mar', name: 'Marathi', own: 'मराठी', group: 'Indian', script: 'Devanagari', mb: 1.9 },
  { code: 'ben', name: 'Bengali', own: 'বাংলা', group: 'Indian', script: 'Bengali', mb: 1.3 },
  { code: 'tam', name: 'Tamil', own: 'தமிழ்', group: 'Indian', script: 'Tamil', mb: 1.4 },
  { code: 'tel', name: 'Telugu', own: 'తెలుగు', group: 'Indian', script: 'Telugu', mb: 1.7 },
  { code: 'kan', name: 'Kannada', own: 'ಕನ್ನಡ', group: 'Indian', script: 'Kannada', mb: 1.8 },
  { code: 'mal', name: 'Malayalam', own: 'മലയാളം', group: 'Indian', script: 'Malayalam', mb: 2.7 },
  { code: 'guj', name: 'Gujarati', own: 'ગુજરાતી', group: 'Indian', script: 'Gujarati', mb: 1.2 },
  { code: 'pan', name: 'Punjabi', own: 'ਪੰਜਾਬੀ', group: 'Indian', script: 'Gurmukhi', mb: 1.3 },
  { code: 'urd', name: 'Urdu', own: 'اردو', group: 'Indian', script: 'Arabic', mb: 1 },
  { code: 'chi_sim', name: 'Chinese (simplified)', own: '简体中文', group: 'Other', script: 'Han', mb: 1.6 },
  { code: 'chi_tra', name: 'Chinese (traditional)', own: '繁體中文', group: 'Other', script: 'Han', mb: 1.6 },
  { code: 'jpn', name: 'Japanese', own: '日本語', group: 'Other', script: 'Japanese', mb: 1.9 },
  { code: 'kor', name: 'Korean', own: '한국어', group: 'Other', script: 'Hangul', mb: 1.5 },
  { code: 'ara', name: 'Arabic', own: 'العربية', group: 'Other', script: 'Arabic', mb: 1.6 },
  { code: 'heb', name: 'Hebrew', own: 'עברית', group: 'Other', script: 'Hebrew', mb: 0.6 },
]

/** What automatic detection needs on top: Tesseract's script-detection model and the engine build that runs it. */
export const DETECTION_MB = 6

/** At most this many languages at once: each one more makes reading slower and less sure. */
export const MAX_LANGUAGES = 3

const byCode = new Map(OCR_LANGUAGES.map((l) => [l.code, l]))
export const languageByCode = (code: string) => byCode.get(code)

/** The language each script is read with when nobody chose one for it. */
const DEFAULT_FOR_SCRIPT: Record<string, string> = {
  Latin: 'eng', Cyrillic: 'rus', Devanagari: 'hin', Bengali: 'ben', Tamil: 'tam', Telugu: 'tel', Kannada: 'kan', Malayalam: 'mal',
  Gujarati: 'guj', Gurmukhi: 'pan', Arabic: 'ara', Han: 'chi_sim', Japanese: 'jpn', Katakana: 'jpn', Hiragana: 'jpn', Hangul: 'kor',
  Korean: 'kor', Hebrew: 'heb',
}
/** Scripts automatic detection reports under another name than the one in the list above. */
const SAME_SCRIPT: Record<string, string> = { Katakana: 'Japanese', Hiragana: 'Japanese', Korean: 'Hangul' }

/**
 * The languages to read a page with, once automatic detection has named its script: the ones the person has chosen
 * before that use that script, or else the usual one for it. Null when no language here uses that script.
 */
export function languagesForScript(script: string, chosen: readonly string[]): string[] | null {
  const s = SAME_SCRIPT[script] ?? script
  const mine = chosen.filter((c) => byCode.get(c)?.script === s)
  if (mine.length) return mine.slice(0, MAX_LANGUAGES)
  const fallback = DEFAULT_FOR_SCRIPT[script]
  return fallback ? [fallback] : null
}

// ---- The person's choice, kept on this device ----------------------------------------------------------------

export interface OcrChoice {
  auto: boolean
  languages: string[]
}
const KEY = 'cornerfold.ocr'
export const DEFAULT_CHOICE: OcrChoice = { auto: false, languages: ['eng'] }

/** Anything unexpected falls back to English, chosen by hand. */
export function sanitizeChoice(raw: unknown): OcrChoice {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const languages = Array.isArray(src.languages) ? [...new Set(src.languages.filter((c): c is string => typeof c === 'string' && byCode.has(c)))].slice(0, MAX_LANGUAGES) : []
  return { auto: src.auto === true, languages: languages.length ? languages : [...DEFAULT_CHOICE.languages] }
}

export function loadChoice(): OcrChoice {
  try {
    return sanitizeChoice(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return { ...DEFAULT_CHOICE, languages: [...DEFAULT_CHOICE.languages] }
  }
}

/** Kept only when it differs from the default, so someone who never changes it has nothing stored. */
export function saveChoice(choice: OcrChoice) {
  try {
    const plain = !choice.auto && choice.languages.length === 1 && choice.languages[0] === 'eng'
    if (plain) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(choice))
  } catch {
    // Storage can be off (private windows, blocked site data): the choice then lasts for this visit only.
  }
}

/** The download for these languages, in MB, rounded to a tenth, for the panel to say. */
export const downloadMb = (codes: readonly string[], auto: boolean) =>
  Math.round((codes.reduce((n, c) => n + (byCode.get(c)?.mb ?? 0), 0) + (auto ? DETECTION_MB : 0)) * 10) / 10
