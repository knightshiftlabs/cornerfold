// The old symbol fonts have no letters: "a" in Symbol is an alpha, "ü" in Wingdings a tick. Nobody without those fonts
// would see them, so here they are as the characters Unicode has for them.

/** Symbol, from the space on, and from 0xA0 on; what isn't in Unicode is a space. */
const GREEK = [...' !∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼']
const GREEK_HIGH = [...'€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭']
/** Wingdings: the first letter of each run of neighbours, and the characters they stand for. */
const WINGS: Record<number, string> = {}
for (const [from, to] of [
  [0x21, '✏✂✁'], [0x28, '☎✆✉'], [0x36, '⌛⌨'], [0x3e, '✇✍'], [0x41, '✌'], [0x45, '☜☞☝☟✋☺'], [0x4c, '☹'], [0x4e, '☠⚐'], [0x51, '✈☼'], [0x54, '❄'], [0x56, '✞'], [0x58, '✠✡☪☯ॐ☸♈♉♊♋♌♍♎♏♐♑♒♓'],
  [0x6b, '&●○■□□❑❒◆◆◆❖◆⌧'], [0x7a, '⌘'], [0x7d, '❝❞'], [0x80, '⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿'], [0x9e, '·•▪○'], [0xa4, '◉◎'], [0xa7, '▪□'], [0xaa, '✦★✶✴✹✵'], [0xb7, '•'], [0xd5, '⌫⌦'], [0xd8, '➢'], [0xdc, '➲'],
  [0xdf, '←→↑↓↖↗↙↘'], [0xe8, '➔'], [0xef, '⇦→⇧⇩⬄⇳'], [0xfb, '✗✓☒☑'],
] as [number, string][]) [...to].forEach((c, i) => (WINGS[from + i] = c))

const WEBS: Record<number, string> = { 0x33: '◀', 0x34: '▶', 0x35: '▲', 0x36: '▼', 0x61: '✔', 0x63: '□', 0x67: '■', 0x69: 'ℹ', 0x6e: '●', 0x72: '✗' }
const WINGS2: Record<number, string> = { 0x4f: '✗', 0x50: '✓', 0x52: '☑', 0x53: '☒', 0x54: '☒', 0x97: '●', 0x98: '●', 0xa1: '■', 0xa2: '■', 0xa3: '□' }
const WINGS3: Record<number, string> = { 0x21: '←', 0x22: '→', 0x23: '↑', 0x24: '↓', 0x70: '▲', 0x71: '▼', 0x74: '◀', 0x75: '▶', 0x7d: '▶', 0x84: '▶', 0x86: '▲', 0x87: '▼' }

const plain = (c: string) => (c.length === 1 && c >= '\uf020' && c <= '\uf0ff' ? c.charCodeAt(0) - 0xf000 : c.charCodeAt(0))

/** The text as anyone would see it, whatever font it was written in. */
export function unsymbolled(text: string, font = ''): string {
  if (/^symbol/i.test(font)) return [...text].map((c) => { const i = plain(c); return i >= 0xa0 && i <= 0xfe ? GREEK_HIGH[i - 0xa0] : i >= 32 && i < 127 ? GREEK[i - 32] : c }).join('') // prettier-ignore
  if (/^(wingdings$|marlett)/i.test(font)) return [...text].map((c) => WINGS[plain(c)] ?? (c <= ' ' ? c : '•')).join('')
  if (/^wingdings [23]/i.test(font)) return [...text].map((c) => (/2$/.test(font.trim()) ? WINGS2 : WINGS3)[plain(c)] ?? (c <= ' ' ? c : '•')).join('')
  if (/^webdings/i.test(font)) return [...text].map((c) => WEBS[plain(c)] ?? (c <= ' ' ? c : '•')).join('')
  // A private letter with no font to read it by: a bullet, or the letter it stands in for.
  return /[\uf020-\uf0ff]/.test(text) ? text.replace(/[\uf020-\uf0ff]/g, (c) => (c === '\uf0b7' ? '•' : String.fromCharCode(plain(c)))) : text
}
