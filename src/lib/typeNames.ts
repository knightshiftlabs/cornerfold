// The fonts Word, Excel and PowerPoint files are set in belong to others and can't be handed out. For most there is an
// open one whose letters are exactly as wide (Carlito for Calibri, Liberation Sans for Arial): those are drawn with here,
// so that lines break where they did. Each file holds the letters of one script, and is fetched the first time a document
// needs them. This is the list of them, and which of them a document will want; typefaces.ts puts them in a PDF.

export type Family = 'sans' | 'serif' | 'mono' | 'carlito' | 'caladea' | 'gelasio'
type Script = 'latin' | 'latin-ext' | 'cyrillic' | 'cyrillic-ext' | 'greek' | 'vietnamese' | 'all'

/** What each file of a typeface covers, the smaller ones first where two have the same letter. */
export const COVERS: Record<Script, RegExp> = {
  all: /[\u0020-\u024f\u02c6-\u02dd\u0384-\u0490\u1e80-\u1ef3\u2000-\u2044\u20a3-\u20af\u2105-\u215e\u2190-\u21a8\u2202-\u2265\u2302-\u2321\u2500-\u25e6\u263a-\u266b\ufb01\ufb02]/,
  latin: /[\u0020-\u00ff\u0131\u0152\u0153\u02bb\u02bc\u02c6\u02da\u02dc\u2000-\u206f\u20ac\u2122\u2191\u2193\u2212\u2215]/,
  cyrillic: /[\u0400-\u045f\u0490\u0491\u04b0\u04b1\u2116]/,
  greek: /[\u0370-\u0377\u037a-\u037f\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u03ff]/,
  vietnamese: /[\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9\u20ab]/,
  'cyrillic-ext': /[\u0460-\u052f\u1c80-\u1c8a\u20b4\ua640-\ua69f]/,
  'latin-ext': /[\u0100-\u02ba\u02bd-\u02c5\u02c7-\u02cc\u02ce-\u02d7\u02dd-\u02ff\u1d00-\u1dbf\u1e00-\u1e9f\u1ef2-\u1eff\u2020\u20a0-\u20ab\u20ad-\u20c0\u2113\u2c60-\u2c7f\ua720-\ua7ff]/,
}
export const HAS: Record<Family, { pack: string; name: string; scripts: Script[] }> = {
  sans: { pack: 'arimo', name: 'LiberationSans', scripts: ['all', 'vietnamese', 'cyrillic-ext', 'latin-ext'] },
  serif: { pack: 'tinos', name: 'Tinos', scripts: ['latin', 'cyrillic', 'greek', 'vietnamese', 'cyrillic-ext', 'latin-ext'] },
  mono: { pack: 'cousine', name: 'Cousine', scripts: ['latin', 'cyrillic', 'greek', 'vietnamese', 'cyrillic-ext', 'latin-ext'] },
  carlito: { pack: 'carlito', name: 'Carlito', scripts: ['latin', 'cyrillic', 'greek', 'vietnamese', 'cyrillic-ext', 'latin-ext'] },
  caladea: { pack: '', name: 'Caladea', scripts: ['all'] },
  gelasio: { pack: 'gelasio', name: 'Gelasio', scripts: ['latin', 'vietnamese', 'latin-ext'] },
}
const STYLES = ['400-normal', '700-normal', '400-italic', '700-italic'] as const
/**
 * Two come in files that hold several scripts at once: Liberation Sans, which the PDF reader brings along, and Caladea,
 * which is kept here (vendor/caladea/README.md says why).
 */
export const fileOf = (family: Family, script: Script, style: number) => {
  if (script !== 'all') return `${HAS[family].pack}-${script}-${STYLES[style]}.woff`
  const look = ['Regular', 'Bold', 'Italic', 'BoldItalic'][style]
  return family === 'sans' ? `LiberationSans-${look}.ttf` : `caladea-all-${look}.woff`
}
/** Every file there is, by name, and where it comes from; those of the PDF reader aren't among them. */
export const TYPE_FILES: { file: string; from: string }[] = (Object.keys(HAS) as Family[]).flatMap((f) =>
  HAS[f].scripts.filter((s) => f !== 'sans' || s !== 'all').flatMap((script) => STYLES.map((_, i) => fileOf(f, script, i)).map((file) => ({ file, from: script === 'all' ? `vendor/caladea/${file}` : `node_modules/@fontsource/${HAS[f].pack}/files/${file}` }))),
)

/** Fonts whose letters are as wide as those of one of these, by name. */
const TWINS: [RegExp, Family][] = [
  [/^(calibri|carlito)\b/i, 'carlito'],
  [/^(cambria|caladea)\b/i, 'caladea'],
  [/^(georgia|gelasio)\b/i, 'gelasio'],
  [/^(arial(?! (narrow|black|rounded|unicode))|helvetica|arimo|liberation sans(?! narrow))\b/i, 'sans'],
  [/^(times|tinos|liberation serif)\b/i, 'serif'],
  [/^(courier|cousine|liberation mono)\b/i, 'mono'],
]
export const twinOf = (font: string): Family | undefined => TWINS.find(([name]) => name.test(font.trim()))?.[1]

/**
 * The files a document will most likely need, going by the names of fonts in it and the letters of its text: a quick look,
 * so that it is laid out once and not twice. What is missed is asked for while it is laid out.
 */
export function likely(texts: readonly string[]): string[] {
  const families = new Set<Family>(['sans'])
  let [bold, italic] = [false, false]
  for (const t of texts) {
    for (const [, name] of t.matchAll(/(?:ascii|hAnsi|typeface|(?:rFont|name) val)="([^"]{2,60})"/g)) {
      const twin = twinOf(name)
      if (twin) families.add(twin)
    }
    bold ||= /<(?:\w+:)?b(?: |\/|>)|\bb="1"/.test(t)
    italic ||= /<(?:\w+:)?i(?: |\/|>)|\bi="1"/.test(t)
  }
  // Word falls back on Times when a file says nothing.
  if (families.size === 1 && texts.some((t) => /<(?:\w+:)?document[ >]/.test(t.slice(0, 2000)))) families.add('serif')
  const scripts = (Object.keys(COVERS) as Script[]).filter((s) => s === 'latin' || s === 'all' || (s !== 'latin-ext' && s !== 'vietnamese' ? texts.some((t) => COVERS[s].test(t)) : texts.some((t) => (s === 'vietnamese' ? /[\u1ea0-\u1ef9]/ : /[\u0100-\u024f\u20b9]/).test(t))))
  const styles = [0, ...(bold ? [1] : []), ...(italic ? [2] : []), ...(bold && italic ? [3] : [])]
  return [...families].flatMap((f) => HAS[f].scripts.filter((s) => scripts.includes(s)).flatMap((s) => styles.map((i) => fileOf(f, s, i))))
}
