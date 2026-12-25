// Puts what a file says its writing says (actualText.ts) in place of the letters pdf.js reads off its shapes. Without
// this, "रिपोर्ट" comes out as "िरपोट": it can't be read, and searching for it finds nothing.
import type { Mark } from './actualText'
import type { Box } from './redactGeometry'

interface Item {
  type?: string
  tag?: string
  str?: string
  transform?: number[]
  width?: number
  hasEOL?: boolean
}
type Text = Item & { str: string; transform: number[]; width: number }
const isText = (i: Item): i is Text => typeof i.str === 'string'
const along = ([a, b, , , e, f]: number[]) => {
  const size = Math.hypot(a, b) || 1
  return { u: [a / size, b / size] as const, x: e, y: f }
}

/**
 * The items of a page (read by pdf.js with its marks), those in a marked stretch that says what it is as one. Null when
 * the marks aren't the ones pdf.js met, so that nothing can be put in the wrong place.
 */
export function say<T extends object>(items: readonly T[], marks: readonly Mark[]): T[] | null {
  const all = items as readonly (T & Item)[]
  const opens = all.filter((i) => i.type?.startsWith('beginMarkedContent'))
  if (opens.length !== marks.length || opens.some((o, k) => (o.tag ?? '') !== marks[k][0])) return null
  const out: (T & Item)[] = []
  const open: boolean[] = []
  let group: { says: string; tail: number; texts: (T & Text)[]; depth: number } | null = null
  let k = 0
  for (const i of all) {
    if (i.type?.startsWith('beginMarkedContent')) {
      const [, says, tail = 0] = marks[k++]
      open.push(true)
      out.push(i)
      if (says !== null && !group) group = { says, tail, texts: [], depth: open.length }
    } else if (i.type === 'endMarkedContent') {
      if (group && open.length === group.depth) {
        const whole = joined(group.texts, group.says, group.tail)
        if (whole) out.push(whole)
        group = null
      }
      open.pop()
      out.push(i)
    } else if (group && isText(i) && (group.texts.length || i.str.trim())) group.texts.push(i)
    // An empty piece first in a stretch ends the line before it.
    else out.push(i)
  }
  if (group) out.push(...group.texts) // never closed: left as it was
  return closed(out.filter((i) => !isText(i) || i.str.trim() || i.hasEOL))
}

/** Several pieces as one that says `says`, from where the first of them starts to where the last one ends. */
function joined<T extends Text>(texts: readonly T[], says: string, tail: number): T | null {
  const seen = texts.filter((t) => t.str.trim())
  const text = says.normalize('NFC').replace(/[\u00ad\u200b]/g, '').trim()
  if (!seen.length || !text) return null
  // Signs above and below are often set on a line of their own: the widest piece says where the writing stands.
  const { u, x, y } = along(seen.reduce((p, q) => (q.width > p.width ? q : p)).transform)
  const starts = seen.map((t) => (t.transform[4] - x) * u[0] + (t.transform[5] - y) * u[1])
  const from = Math.min(...starts)
  const to = Math.max(...seen.map((t, i) => starts[i] + t.width))
  const [a, b, c, d] = seen[0].transform
  return { ...seen[0], str: text, transform: [a, b, c, d, x + from * u[0], y + from * u[1]], width: to - from + tail * Math.hypot(a, b), ...(texts.some((t) => t.hasEOL) ? { hasEOL: true } : {}) }
}

/** Where the next piece of the same line starts, measured from the end of this one, for the size of the letters; null when it is on another line. */
function gapAfter(p: Text, next: Text): number | null {
  const { u, x, y } = along(next.transform)
  const size = Math.hypot(next.transform[2], next.transform[3]) || 1
  const [dx, dy] = [x - p.transform[4], y - p.transform[5]]
  return Math.abs(dy * u[0] - dx * u[1]) < size * 0.3 ? (dx * u[0] + dy * u[1] - p.width) / size : null
}
/** Joined letters can take a little more room than their shapes own up to: less than a space, and so not one. */
function closed<T extends Item>(items: readonly T[]): T[] {
  const out = [...items]
  let last = -1
  out.forEach((i, k) => {
    if (!isText(i)) return
    const p = out[last]
    if (p && isText(p)) {
      const gap = gapAfter(p, i)
      if (gap !== null && gap > 0 && gap < 0.195) out[last] = { ...p, width: p.width + gap * Math.hypot(i.transform[2], i.transform[3]) }
    }
    last = i.str.trim() && !i.hasEOL ? k : -1
  })
  return out
}

/** Boxes along one line that all but touch, as one: a word of joined letters is found piece by piece. */
export function oneBox(boxes: readonly Box[], shape: number): Box[] {
  const out: Box[] = []
  for (const b of boxes) {
    const a = out[out.length - 1]
    if (a && Math.abs(a.y - b.y) < a.h * 0.3 && b.x - a.x - a.w < a.h * 0.5 * shape && b.x > a.x) (a.w = Math.max(a.w, b.x + b.w - a.x)), (a.h = Math.max(a.y + a.h, b.y + b.h) - Math.min(a.y, b.y)), (a.y = Math.min(a.y, b.y))
    else out.push({ ...b })
  }
  return out
}

/** The items with a space before each that stands apart from the one before it, for readers that only put them end to end. */
export function spaced<T extends Item>(items: readonly T[]): T[] {
  let last: (T & Text) | null = null
  return items.flatMap((i): T[] => {
    if (!isText(i)) return [i]
    let str = i.str
    if (last && (gapAfter(last, i) ?? 0) > 0.14 && !/^\s/.test(str) && !/\s$/.test(last.str)) str = ` ${str}`
    if (i.str.trim()) last = i
    return [{ ...i, str }]
  })
}
