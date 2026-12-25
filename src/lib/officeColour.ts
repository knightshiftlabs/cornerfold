// Colours as Office files write them: by name, by their place in the file's theme, and made lighter or darker from there.
import { kid, num, type Node } from './xml'

/** Red, green, blue and how solid it is, 0 to 1. */
export type Colour = [number, number, number, number]
export const BLACK: Colour = [0, 0, 0, 1]
export const WHITE: Colour = [1, 1, 1, 1]

export const hex = (s: string | undefined): Colour | undefined => {
  const m = /^#?(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s ?? '')
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255, 1] : undefined
}
const clamp = (n: number) => Math.min(1, Math.max(0, n))

function toHsl([r, g, b]: readonly number[]): [number, number, number] {
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)]
  const [l, d] = [(hi + lo) / 2, hi - lo]
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}
function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * clamp(s)
  const at = (((h % 1) + 1) % 1) * 6
  const x = c * (1 - Math.abs((at % 2) - 1))
  const [r, g, b] = at < 1 ? [c, x, 0] : at < 2 ? [x, c, 0] : at < 3 ? [0, c, x] : at < 4 ? [0, x, c] : at < 5 ? [x, 0, c] : [c, 0, x]
  const m = l - c / 2
  return [clamp(r + m), clamp(g + m), clamp(b + m)]
}
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const curved = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)

/** A colour made lighter (above 0) or darker (below), as Excel does it. */
export function tinted(c: Colour, tint: number): Colour {
  if (!tint) return c
  const [h, s, l] = toHsl(c)
  return [...fromHsl(h, s, clamp(tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint)), c[3]]
}
/** So much of a colour, and the rest white, as light mixes: what drawings mean by a tint. */
export const paler = (c: Colour, share: number): Colour => [...c.slice(0, 3).map((x) => curved(clamp(linear(x) * share + (1 - share)))), c[3]] as Colour
/** `a` with a share of `b` mixed in. */
export const mixed = (a: Colour, b: Colour, share: number): Colour => a.map((v, i) => v + (b[i] - v) * share) as Colour

const PRESETS: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', lime: '00ff00', blue: '0000ff', yellow: 'ffff00', cyan: '00ffff', aqua: '00ffff', magenta: 'ff00ff', fuchsia: 'ff00ff',
  gray: '808080', grey: '808080', dkGray: 'a9a9a9', darkGray: 'a9a9a9', ltGray: 'd3d3d3', lightGray: 'd3d3d3', silver: 'c0c0c0', maroon: '800000', navy: '000080', olive: '808000', purple: '800080', teal: '008080',
  orange: 'ffa500', orangeRed: 'ff4500', gold: 'ffd700', brown: 'a52a2a', pink: 'ffc0cb', violet: 'ee82ee', indigo: '4b0082', crimson: 'dc143c', tomato: 'ff6347', coral: 'ff7f50', salmon: 'fa8072', khaki: 'f0e68c', beige: 'f5f5dc', ivory: 'fffff0',
  tan: 'd2b48c', chocolate: 'd2691e', turquoise: '40e0d0', skyBlue: '87ceeb', steelBlue: '4682b4', royalBlue: '4169e1', dodgerBlue: '1e90ff', forestGreen: '228b22', seaGreen: '2e8b57', limeGreen: '32cd32', dkBlue: '00008b', darkBlue: '00008b',
  dkGreen: '006400', darkGreen: '006400', dkRed: '8b0000', darkRed: '8b0000', dkOrange: 'ff8c00', darkOrange: 'ff8c00', ltBlue: 'add8e6', lightBlue: 'add8e6', ltGreen: '90ee90', lightGreen: '90ee90', ltYellow: 'ffffe0', lightYellow: 'ffffe0', whiteSmoke: 'f5f5f5', gainsboro: 'dcdcdc', slateGray: '708090', dimGray: '696969', plum: 'dda0dd', lavender: 'e6e6fa',
}

/** The file's own twelve colours, by name, and which of them stands for text and background here. */
export interface Theme {
  colours: Record<string, Colour>
  /** "tx1" and "bg1" and so on, as this slide has them: a dark slide turns them round. */
  map: Record<string, string>
  fonts: { major: string; minor: string }
  /** The fills, lines and backgrounds a shape's style picks from, by number. */
  styles: { fills: Node[]; lines: Node[]; backs: Node[] }
  /** Where in the file it is, for the pictures it brings. */
  part?: string
}
const OFFICE: Record<string, string> = { dk1: '000000', lt1: 'ffffff', dk2: '44546a', lt2: 'e7e6e6', accent1: '4472c4', accent2: 'ed7d31', accent3: 'a5a5a5', accent4: 'ffc000', accent5: '5b9bd5', accent6: '70ad47', hlink: '0563c1', folHlink: '954f72' }
const MAP: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }

export function readTheme(xml: Node | undefined): Theme {
  const parts = kid(xml, 'themeElements')
  const plain: Theme = { colours: Object.fromEntries(Object.entries(OFFICE).map(([k, v]) => [k, hex(v)!])), map: { ...MAP }, fonts: { major: '', minor: '' }, styles: { fills: [], lines: [], backs: [] } }
  for (const c of kid(parts, 'clrScheme')?.kids ?? []) {
    const colour = c.kids[0] && readColour(c.kids[0], plain)
    if (colour) plain.colours[c.name] = colour
  }
  const font = (which: string) => kid(parts, 'fontScheme', which, 'latin')?.attrs.typeface ?? ''
  const list = (name: string) => kid(parts, 'fmtScheme', name)?.kids ?? []
  return { ...plain, fonts: { major: font('majorFont'), minor: font('minorFont') }, styles: { fills: list('fillStyleLst'), lines: list('lnStyleLst'), backs: list('bgFillStyleLst') } }
}

/** So much of a colour, and the rest dark, as light mixes: a "shade". */
export const darker = (c: Colour, v: number): Colour => [curved(clamp(linear(c[0]) * v)), curved(clamp(linear(c[1]) * v)), curved(clamp(linear(c[2]) * v)), c[3]]

const COLOUR = /^(srgbClr|schemeClr|sysClr|prstClr|scrgbClr|hslClr)$/
/** The colour written in a node, with what is done to it. `own` stands for "phClr": the colour of the shape being drawn. */
export function readColour(n: Node, theme: Theme, own?: Colour): Colour | undefined {
  const a = n.attrs
  const pct = (s: string | undefined) => (s?.endsWith('%') ? num(s.slice(0, -1)) / 100 : num(s) / 100_000)
  let c: Colour | undefined
  if (n.name === 'srgbClr') c = hex(a.val)
  else if (n.name === 'sysClr') c = hex(a.lastClr) ?? (/window$/i.test(a.val ?? '') ? WHITE : BLACK)
  else if (n.name === 'prstClr') c = hex(PRESETS[a.val]) ?? BLACK
  else if (n.name === 'scrgbClr') c = [curved(clamp(pct(a.r))), curved(clamp(pct(a.g))), curved(clamp(pct(a.b))), 1]
  else if (n.name === 'hslClr') c = [...fromHsl(num(a.hue) / 21_600_000, pct(a.sat), pct(a.lum)), 1]
  else if (n.name === 'schemeClr') c = a.val === 'phClr' ? own : theme.colours[theme.map[a.val] ?? a.val]
  if (!c) return undefined
  for (const k of n.kids) {
    const v = pct(k.attrs.val)
    if (k.name === 'alpha') c = [c[0], c[1], c[2], clamp(v)]
    else if (k.name === 'alphaMod') c = [c[0], c[1], c[2], clamp(c[3] * v)]
    else if (k.name === 'alphaOff') c = [c[0], c[1], c[2], clamp(c[3] + v)]
    else if (k.name === 'tint') c = paler(c, v)
    else if (k.name === 'shade') c = darker(c, v)
    else if (/^(lum|sat|hue)(Mod|Off)?$/.test(k.name)) {
      const [h, s, l] = toHsl(c)
      const [what, how] = [k.name.slice(0, 3), k.name.slice(3)]
      const change = (x: number, by = v) => (how === 'Mod' ? x * by : how === 'Off' ? x + by : by)
      c = [...fromHsl(what === 'hue' ? change(h, how === 'Mod' ? v : num(k.attrs.val) / 21_600_000) : h, what === 'sat' ? clamp(change(s)) : s, what === 'lum' ? clamp(change(l)) : l), c[3]]
    } else if (k.name === 'gray') {
      const grey: number = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114
      c = [grey, grey, grey, c[3]]
    } else if (k.name === 'inv') c = [1 - c[0], 1 - c[1], 1 - c[2], c[3]]
    else if (k.name === 'comp') {
      const [h, s, l] = toHsl(c)
      c = [...fromHsl(h + 0.5, s, l), c[3]]
    }
  }
  return c
}
/** The colour a node holds, such as a solid fill's. */
export function colourIn(n: Node | undefined, theme: Theme, own?: Colour): Colour | undefined {
  const c = n?.kids.find((k) => COLOUR.test(k.name))
  return c && readColour(c, theme, own)
}

/** Excel's old numbered colours. */
const NUMBERED = ('000000ffffffff000000ff000000ffffff00ff00ff00ffff000000ffffffff000000ff000000ffffff00ff00ff00ffff8000000080000000808080008000800080' + '80c0c0c08080809999ff993366ffffccccffff660066ff80800066ccccccff000080ff00ffffff0000ffff8000808000000080800000ff00ccffccffffccffccffff9999ccffff99cccc99ffffcc993366ff33cccc99cc00ffcc00ff9900ff6600666699969696003366339966003300333300993300993366333399333333').match(/.{6}/g)!
/** Excel's order for the theme's colours: the lighter of each pair first. */
const BY_NUMBER = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
/** A colour as a sheet's styles write it. Undefined for "automatic". */
export function sheetColour(n: Node | undefined, theme: Theme, palette: string[] = NUMBERED): Colour | undefined {
  if (!n) return undefined
  const { rgb, theme: at, indexed, tint } = n.attrs
  const c = rgb !== undefined ? hex(rgb) : at !== undefined ? theme.colours[BY_NUMBER[num(at)]] : indexed !== undefined ? hex(palette[num(indexed)]) : undefined
  return c && tinted(c, num(tint))
}
