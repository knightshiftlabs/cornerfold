// How words that are put on a page look: page numbers, headers, watermarks, and what is typed on it. The three families
// are the ones every PDF reader has; words in scripts they don't know are drawn with the device's own fonts (scriptText.ts).
export type Family = 'sans' | 'serif' | 'mono'
export interface TextLook {
  family: Family
  bold?: boolean
  italic?: boolean
  /** #rrggbb */
  color: string
}

export const FAMILIES: { value: Family; label: string; css: string }[] = [
  { value: 'sans', label: 'Sans', css: 'Helvetica, Arial, "Liberation Sans", sans-serif' },
  { value: 'serif', label: 'Serif', css: '"Times New Roman", Times, "Liberation Serif", serif' },
  { value: 'mono', label: 'Typewriter', css: '"Courier New", Courier, "Liberation Mono", monospace' },
]
export const COLORS: { value: string; name: string }[] = [
  { value: '#111318', name: 'Black' },
  { value: '#737880', name: 'Grey' },
  { value: '#c81e1e', name: 'Red' },
  { value: '#c2570c', name: 'Orange' },
  { value: '#15803d', name: 'Green' },
  { value: '#1d4ed8', name: 'Blue' },
  { value: '#7e22ce', name: 'Purple' },
]
/** What page numbers and headers were always written in. */
export const PLAIN_LOOK: TextLook = { family: 'sans', color: '#333842' }

/** A colour as three numbers from 0 to 1; black when it isn't one. */
export const rgbOf = (hex: string): [number, number, number] => (/^#[0-9a-f]{6}$/i.test(hex) ? ([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]) : [0, 0, 0])
export const cssOf = (l: TextLook) => ({ fontFamily: FAMILIES.find((f) => f.value === l.family)!.css, fontWeight: l.bold ? 700 : 400, fontStyle: l.italic ? 'italic' : 'normal', color: l.color })

const NAMES: Record<Family, [string, string, string, string]> = {
  sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'],
}
/** The standard PDF font for a look. */
export const fontName = (l: TextLook) => NAMES[l.family][(l.bold ? 1 : 0) + (l.italic ? 2 : 0)]
