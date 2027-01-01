// Works out how a line changes when it is to say something else: which letters stay, where they go, and what is written
// between them. Letters that stay keep the spacing they had, to the last fraction of a point. No PDF library in here.
import type { FontLook, Letter, Line, Show } from './textLines'

/** What becomes of one writing step: letters of its own that stay (by their place in it), moves, and new letters. */
export type Part =
  | { keep: [from: number, to: number] }
  /** In thousandths of the letter size, as PDFs count it: more is further left. */
  | { move: number }
  | { codes: number[] }
  /** In a standard font, since the page's own lacks a letter. */
  | { standard: StandardFace; text: string }
export interface Swap {
  k: number
  /** What the step wrote, to be sure it is the right one. */
  codes: number[]
  parts: Part[]
}
export type StandardFace = `${'Helvetica' | 'Times' | 'Courier'}${'' | '-Bold' | '-Italic' | '-BoldItalic'}`
export interface Plan {
  swaps: Swap[]
  /** Letters the page's font doesn't have, for which another was used. */
  missing: string[]
  /** How much longer the line became, in points. */
  longer: number
}

export function faceLike(font: FontLook): StandardFace {
  const bold = /bold|black|heavy|semibold|demi/i.test(font.name)
  const italic = /italic|oblique|slanted/i.test(font.name)
  const family = font.mono || /courier|mono|consol/i.test(font.name) ? 'Courier' : /arial|helvet|sans|calibri|verdana|tahoma|roboto|inter/i.test(font.name) ? 'Helvetica' : font.serif || /times|serif|roman|georgia|cambria|garamond|minion|CMR|gelasio|palatino|bookman|baskerville|merriweather|lora|playfair|charter|didot|bodoni|century|caslon|crimson|caladea|slab|antiqua|constantia/i.test(font.name) ? 'Times' : 'Helvetica'
  return `${family}${bold && italic ? '-BoldItalic' : bold ? '-Bold' : italic ? '-Italic' : ''}`
}
const end = (g: Letter) => g.x + g.w
const real = (g: Letter) => g.code >= 0

/** How far apart the letters of a step are set, beyond their own widths; 0 when they simply follow one another. */
function letterGap(letters: readonly Letter[], show: number, em: number) {
  const gaps: number[] = []
  for (let i = 1; i < letters.length; i++) {
    const [a, b] = [letters[i - 1], letters[i]]
    if (a.show === show && b.show === show && real(a) && real(b) && a.char !== ' ' && b.char !== ' ') gaps.push(b.x - end(a))
  }
  if (gaps.length < 3) return 0
  const middle = gaps.sort((a, b) => a - b)[gaps.length >> 1]
  return Math.abs(middle) > 0.02 * Math.abs(em) ? middle : 0
}

/**
 * `standardWidth` gives how wide some words are in a standard font at a size of 1, or null for ones it can't write.
 * Null when nothing changes; `lost` when neither font has the letters.
 */
export function planChange(line: Line, fonts: Record<string, FontLook>, to: string, standardWidth: (face: StandardFace, text: string) => number | null): Plan | { lost: string[] } | null {
  const g = line.letters
  const said = to.replace(/[\t\n\r\u00a0]+/g, ' ')
  // What stays at the start, and what stays at the end.
  let [p, from] = [0, 0]
  while (p < g.length && said.startsWith(g[p].char, from)) from += g[p++].char.length
  let [q, until] = [g.length, said.length]
  while (q > p && until - g[q - 1].char.length >= from && said.startsWith(g[q - 1].char, until - g[q - 1].char.length)) until -= g[--q].char.length
  if (p === q && from === until) return null

  /** The letter whose step and font the new ones are written with. */
  const hostFor = () => (p < q && real(g[p]) ? g[p] : g.slice(0, p).findLast(real)) ?? g.slice(p, q).find(real) ?? g.slice(q).find(real)!
  let host = hostFor()
  const lookOf = (l: Letter) => fonts[line.shows[l.show].font]
  let own = lookOf(host).letters
  const missing = [...new Set([...said.slice(from, until)].filter((c) => c !== ' ' && !own[c]))]
  if (missing.length) {
    const face = faceLike(lookOf(host))
    const lost = missing.filter((c) => standardWidth(face, c) === null)
    if (lost.length) return { lost }
    // The whole word goes into the other font, so that no word is in two; unless that hasn't all of it, as with "₹500".
    let [a, b] = [p, q]
    while (a > 0 && g[a - 1].char !== ' ') a--
    while (b < g.length && g[b].char !== ' ') b++
    const whole = [g.slice(a, p), g.slice(q, b)].map((l) => l.map((x) => x.char).join(''))
    if (standardWidth(face, whole.join('')) !== null) {
      ;[p, q, from, until] = [a, b, from - whole[0].length, until + whole[1].length]
      host = hostFor()
      own = lookOf(host).letters
    }
  }
  const middle = said.slice(from, until)
  const step: Show = line.shows[host.show]

  // What is written, and how far it goes.
  const written: Part[] = []
  let wide = 0
  const gapWide = () => {
    const gaps = g.filter((l) => l.char === ' ')
    return gaps.length ? gaps.reduce((a, l) => a + l.w, 0) / gaps.length : 0.26 * step.em
  }
  // Some programs set letters apart by moving on after each, rather than by saying so once.
  const apart = letterGap(g, host.show, step.em)
  // Where the new letters start: where the first that goes stood, or the one they are put before, or after the last.
  const startAt = g[p]?.x ?? end(g[p - 1]) + apart
  const pause = () => {
    if (!apart) return
    written.push({ move: (-apart / step.em) * 1000 })
    wide += apart
  }
  if (missing.length) {
    const face = faceLike(lookOf(host))
    for (const text of apart ? middle : middle ? [middle] : []) {
      written.push({ standard: face, text })
      wide += standardWidth(face, text)! * step.em + [...text].length * step.extra + (text.split(' ').length - 1) * step.extraSpace
      pause()
    }
  } else {
    let codes: number[] = []
    for (const c of middle) {
      const known = own[c]
      if (known) {
        codes.push(known[0])
        wide += (known[1] / 1000) * step.em + step.extra + (c === ' ' && !lookOf(host).numbered ? step.extraSpace : 0)
        if (apart) {
          written.push({ codes })
          codes = []
          pause()
        }
      } else {
        // A space the font hasn't got is left open, as the page itself does.
        if (codes.length) written.push({ codes })
        codes = []
        written.push({ move: (-gapWide() / step.em) * 1000 })
        wide += gapWide()
      }
    }
    if (codes.length) written.push({ codes })
  }

  // How far what follows moves.
  const next = g[q]
  // The gap there was between the last letter that goes and the next one stays: it is how the page spaces its letters.
  const shift = next ? startAt + wide - (p < q ? end(g[q - 1]) : startAt) : 0

  /** Where each step's letters begin: they come in the order of the steps. */
  const begins: number[] = []
  g.forEach((l, i) => (begins[l.show] ??= i))
  const swaps: Swap[] = []
  let pen = 0
  for (let n = host.show; n < line.shows.length; n++) {
    const s = line.shows[n]
    const parts: Part[] = []
    let at = n === host.show || s.placed ? s.start : pen
    const go = (x: number) => {
      if (Math.abs(x - at) > 0.004) parts.push({ move: (-(x - at) / s.em) * 1000 })
      at = x
    }
    const put = (letters: { l: Letter; x: number }[]) => {
      for (let i = 0; i < letters.length; ) {
        let j = i
        while (j + 1 < letters.length && letters[j + 1].l.at === letters[j].l.at + 1 && Math.abs(letters[j + 1].x - letters[j].x - letters[j].l.w) < 0.004) j++
        go(letters[i].x)
        parts.push({ keep: [letters[i].l.at, letters[j].l.at + 1] })
        at = letters[j].x + letters[j].l.w
        i = j + 1
      }
    }
    const mine = (a: number, b: number, by: number) => {
      const out: { l: Letter; x: number }[] = []
      for (let i = Math.max(a, begins[n] ?? b); i < b && g[i].show === n; i++) if (real(g[i])) out.push({ l: g[i], x: g[i].x + by })
      return out
    }
    put(mine(0, p, 0))
    if (n === host.show && written.length) {
      go(startAt)
      parts.push(...written)
      at = startAt + wide
    }
    put(mine(q, g.length, shift))
    if (n === line.shows.length - 1 && line.followed) go(s.end)
    pen = at
    swaps.push({ k: s.k, codes: s.codes, parts })
  }
  const lastX = next ? end(g.at(-1)!) + shift : startAt + wide
  return { swaps, missing, longer: lastX - end(g.at(-1)!) }
}
