// Edit text keeps a change only when the page, read again, is what was asked for and no more: every other letter says what
// it said, where it stood.
import type { TextChange } from './textEdit'
import type { Line, PageLines } from './textLines'
import { changesOf } from './textPlan'

export type Change = Pick<TextChange, 'to' | 'style'>

const squeeze = (s: string) => s.replace(/\s+/g, '')
interface Sign {
  c: string
  x: number
  y: number
}
const signsOf = (lines: readonly Line[]): Sign[] => lines.flatMap((l) => l.letters.filter((g) => g.char.trim()).map((g) => ({ c: g.char, x: g.x, y: l.y })))
/** Two signs in one place. Lines can be told apart another way once one is gone, which moves what counts as their height a little. */
const alike = (a: Sign | undefined, b: Sign) => !!a && a.c === b.c && Math.abs(a.x - b.x) < 0.25 && Math.abs(a.y - b.y) < 1.5
const write = (signs: readonly Sign[]) => squeeze(signs.map((s) => s.c).join(''))

/** Whether the page now says and shows exactly what it did, but for these lines, and those what was asked for. */
export function asAsked(before: PageLines, after: PageLines, lines: readonly Line[], { to, style }: Change): boolean {
  if (before.hidden !== after.hidden) return false
  const now = signsOf(after.lines)
  // A line that only says something else is where it was among the others. One that is gone leaves them closed up, and
  // one written anew comes after them all.
  const anew = lines.filter((l) => to === '' || changesOf(l, style).any)
  const said = to === undefined || to === '' ? undefined : lines.find((l) => !anew.includes(l))
  const first = said ? before.lines.indexOf(said) : before.lines.length
  const stays = (l: Line) => !anew.includes(l) && l !== said
  const ahead = signsOf(before.lines.slice(0, first).filter(stays))
  const behind = signsOf(before.lines.slice(first + 1).filter(stays))
  if (now.length < ahead.length + behind.length) return false
  if (!ahead.every((s, i) => alike(now[i], s)) || !behind.every((s, i) => alike(now[now.length - behind.length + i], s))) return false
  const rest = now.slice(ahead.length, now.length - behind.length)
  if (write(rest) !== (to === '' ? '' : squeeze([...anew, ...(said ? [said] : [])].map((l) => to ?? l.text).join('')))) return false
  if (to === '') return true
  let at = 0
  for (const l of anew) {
    const begins = rest[at]
    // Where it starts can be told if it starts with the same letter.
    const same = l.letters[0].char.trim() && (to ?? l.text).startsWith(l.letters[0].char)
    if (begins && ((same && Math.abs(begins.x - l.x - (style?.dx ?? 0)) > 1.5) || Math.abs(begins.y - l.y - (style?.dy ?? 0)) > 1.5)) return false
    for (let n = squeeze(to ?? l.text).length; n > 0 && at < rest.length; at++) n -= squeeze(rest[at].c).length
  }
  return true
}
