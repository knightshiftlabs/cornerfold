// One paragraph into lines: where each breaks, how tall it is, where its tabs stop, and how it is drawn.
import type { Edge, Float, Inline, LineKind, Link, Look, Note, Para, Tab, Thing } from './flow'
import type { Colour } from './officeColour'
import type { Box, Pen } from './paint'
import { faceOf, type Type } from './textSet'

/** What the layout knows while it goes: which page this is, and what the last time round found out. */
export interface Place {
  page: string
  pages: string
  section: string
  /** The page another place in the document is on. */
  at(name: string): string | undefined
  format(n: string, how: string): string
}

/** A piece of a line: some letters of one kind, a tab, a picture. */
export interface Bit {
  text?: string
  look: Look
  link?: Link
  w: number
  /** How much of that is spaces at its end, which may hang over the edge. */
  space: number
  above: number
  below: number
  thing?: Thing
  tab?: { to?: 'left' | 'center' | 'right' }
}
/** What stays together on a line: a word with the space after it, a tab, a break. */
export interface Atom {
  kind: 'word' | 'tab' | 'break' | 'end'
  bits: Bit[]
  w: number
  space: number
  what?: 'line' | 'page' | 'column'
  /** Shows as a hyphen if the line ends after it. */
  soft?: boolean
  floats?: Float[]
  notes?: Note[]
  marks?: string[]
}
interface Set {
  bit: Bit
  x: number
  w: number
  leader?: string
}
export interface Line {
  sets: Set[]
  /** Where the words end, without the spaces that hang over. */
  end: number
  above: number
  below: number
  /** The same of its letters alone, without its pictures. */
  letters: [number, number]
  /** Atoms from here on are for the next line. */
  next: number
  ended: 'full' | 'line' | 'page' | 'column' | 'end'
  /** The places where it can be spread, from the last tab on, and where that is. */
  spaces: number
  spreadFrom: number
  room: [number, number]
  floats: Float[]
  notes: Note[]
  marks: string[]
}

const reach = (look: Look): [number, number] => {
  const f = faceOf(look.font)
  const up = look.raise ?? 0
  return [f.above * look.size + Math.max(0, up), f.below * look.size + Math.max(0, -up)]
}

const WIDE = /[\u2e80-\u2fdf\u3000-\u9fff\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6]/
/** What may not begin a line, or end one, in Chinese and Japanese. */
const SHUT = /[、。，．・：；？！゛゜ヽヾゝゞ々ー’”）〕］｝〉》」』】°′″℃¢％‰ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]/
const OPEN = /[‘“（〔［｛〈《「『【£¥＄]/
const RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/
const APART = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]+|[^\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]+/g
/** Brackets that open to the other side when they are read from right to left. */
const MIRROR: Record<string, string> = Object.fromEntries(['()', '[]', '{}', '<>', '«»', '‹›', '≤≥'].flatMap(([a, b]) => [[a, b], [b, a]]))
const mirrored = (text: string) => [...text].reverse().map((c) => MIRROR[c] ?? c).join('')
/** Words with what follows them, cut where a line may end: at spaces, after hyphens and dashes, between wide letters. */
function cut(text: string): string[] {
  const words = text.match(/[^ \u200b\u2013\u2014\u00ad-]+(?:[\u2013\u2014-]+(?=[^ \u2013\u2014-])|\u200b|\u00ad)|[^ \u200b\u00ad]+[ \u200b]*|[ \u200b\u00ad]+/g) ?? []
  if (!WIDE.test(text)) return words
  return words.flatMap((w) => {
    if (!WIDE.test(w)) return [w]
    const out: string[] = []
    for (const ch of w) {
      const last = out.at(-1)
      if (last !== undefined && (SHUT.test(ch) || ch === ' ' || OPEN.test(last.at(-1)!) || (!WIDE.test(ch) && !WIDE.test(last.at(-1)!)))) out[out.length - 1] += ch
      else out.push(ch)
    }
    return out
  })
}
/** Whether a line may end after this. */
const endable = (word: string) => /[ \u200b\u00ad\u2013\u2014-]$/.test(word) || (WIDE.test(word.at(-1)!) && !OPEN.test(word.at(-1)!))

/** A word longer than any line is taken in pieces, or one of millions of letters would be cut over and over again. */
const LONGEST = 400
const PIECES = new RegExp(`[^]{1,${LONGEST}}`, 'gu')
/** A paragraph as what its lines are made of. What a number in it says depends on the page, so it is asked for. */
export function atomsOf(p: Para, type: Type, place: Place): Atom[] {
  const atoms: Atom[] = []
  let word: Atom | null = null
  let held: Pick<Atom, 'floats' | 'notes' | 'marks'> = {}
  const settle = () => {
    if (word) atoms.push(word)
    word = null
  }
  const start = (kind: Atom['kind'], bits: Bit[] = []): Atom => {
    const a: Atom = { kind, bits, w: bits.reduce((t, b) => t + b.w, 0), space: 0, ...held }
    held = {}
    return a
  }
  const put = (bit: Bit) => {
    word ??= start('word')
    word.bits.push(bit)
    word.w += bit.w
    word.space = bit.space >= bit.w - 0.001 ? word.space + bit.w : bit.space
  }
  const words = (text: string, look: Look, link?: Link) => {
    const [above, below] = reach(look)
    for (const part of cut(text).flatMap((w) => (w.length > LONGEST ? w.match(PIECES)! : [w]))) {
      const shown = part.replace(/[\u200b\u00ad]/g, '')
      // What stands round a word written from right to left is turned round by itself.
      for (const bit of !shown ? [] : RIGHT.test(shown) ? shown.match(APART)! : [shown]) {
        const bare = bit.replace(/ +$/, '')
        const w = type.width(bit, look)
        put({ text: bit, look, link, w, space: bare === bit ? 0 : bare ? w - type.width(bare, look) : w, above, below })
      }
      if (!endable(part) && part.length < LONGEST) continue
      if (word && part.endsWith('\u00ad')) (word as Atom).soft = true
      settle()
    }
  }
  const add = (i: Inline) => {
    if (i.kind === 'text') return words(i.text, i.look, i.link)
    if (i.kind === 'number') {
      const said = i.what === 'page' ? place.page : i.what === 'pages' ? place.pages : i.what === 'section' ? place.section : (place.at(i.name ?? '') ?? i.said)
      return words(i.format ? place.format(said, i.format) : said, i.look, i.link)
    }
    if (i.kind === 'float') return void (held.floats ??= []).push(i.float)
    if (i.kind === 'mark') return void (held.marks ??= []).push(i.name)
    if (i.kind === 'thing') return put({ look: i.look, link: i.link, w: i.thing.w, space: 0, above: Math.max(0, i.thing.h - (i.below ?? 0)), below: i.below ?? 0, thing: i.thing })
    if (i.kind === 'note') {
      words(i.note.sign, i.look)
      if (word) ((word as Atom).notes ??= []).push(i.note)
      return
    }
    settle()
    const [above, below] = reach(i.look)
    if (i.kind === 'tab') atoms.push(start('tab', [{ look: i.look, link: i.link, w: 0, space: 0, above, below, tab: { to: i.to } }]))
    else atoms.push({ ...start('break', [{ look: i.look, w: 0, space: 0, above, below }]), what: i.what })
  }
  const { label } = p
  if (label) {
    label.inline.forEach(add)
    settle()
    if (label.then !== 'nothing') add(label.then === 'tab' ? { kind: 'tab', look: label.look } : { kind: 'text', text: ' ', look: label.look })
  }
  p.inline.forEach(add)
  settle()
  const [above, below] = reach(p.end)
  atoms.push(start('end', [{ look: p.end, w: 0, space: 0, above, below }]))
  return atoms
}

/** How far from the label's place its letters begin: one that stands to the right ends there. */
export function labelShift(p: Para, atoms: readonly Atom[]): number {
  if (!p.label || p.label.align === 'left') return 0
  const w = atoms[0]?.kind === 'word' ? atoms[0].w - atoms[0].space : 0
  return p.label.align === 'right' ? -w : -w / 2
}

const NEAR = 0.05

/** The next line, from atom `from`, between these two places. `atoms` may be cut finer: a word too long for any line. */
export function nextLine(p: Para, atoms: Atom[], from: number, x0: number, x1: number, type: Type, margins: [number, number]): Line {
  const sets: Set[] = []
  let [above, below] = [0, 0]
  let [up, down] = [0, 0]
  const reaches = (b: Bit) => {
    ;[above, below] = [Math.max(above, b.above), Math.max(below, b.below)]
    if (!b.thing) [up, down] = [Math.max(up, b.above), Math.max(down, b.below)]
  }
  /** What came since the last tab, which a tab that lines up its right or its middle moves along. */
  let [segment, begun, prior]: [number, number, number] = [0, x0, x0]
  let stop: Tab | undefined
  let [wide, hanging] = [0, 0]
  let point: number | undefined
  const floats: Float[] = []
  const notes: Note[] = []
  const marks: string[] = []
  const where = (bare: number) => {
    if (!stop || stop.align === 'left') return begun
    const back = stop.align === 'right' ? bare : stop.align === 'center' ? bare / 2 : (point ?? bare)
    return Math.max(prior, stop.at - back)
  }
  const limit = () => (stop && stop.align !== 'left' ? Math.max(x1, stop.at) : x1)
  /** What the spaces between the words of this line could give up. */
  let blank = 0
  /** Gives the pieces since the last tab their places. */
  const fix = () => {
    const at = where(wide - hanging)
    let x = at
    const tab = sets[segment - 1]
    if (tab) tab.w = at - tab.x
    for (const s of sets.slice(segment)) {
      s.x = x
      x += s.w
    }
    return x
  }
  const take = (a: Atom) => {
    for (const b of a.bits) {
      sets.push({ bit: b, x: 0, w: b.w })
      if (stop?.align === 'decimal' && point === undefined && b.text) {
        const dot = b.text.search(/[.,](?=\d)/)
        if (dot >= 0) point = wide + type.width(b.text.slice(0, dot), b.look)
      }
      wide += b.w
      if (b.w > 0) reaches(b)
    }
    hanging = a.space >= a.w - 0.001 ? hanging + a.space : a.space
    along(a)
  }
  const along = (a: Atom) => {
    if (a.floats) floats.push(...a.floats)
    if (a.notes) notes.push(...a.notes)
    if (a.marks) marks.push(...a.marks)
  }
  let i = from
  let ended: Line['ended'] = 'full'
  for (; i < atoms.length; i++) {
    const a = atoms[i]
    if (a.kind === 'word') {
      const bare = wide + a.w - a.space
      const fits = where(bare) + bare <= limit() + NEAR + (p.give ? blank * p.give : 0)
      if (!fits && sets.length > 0 && (wide > hanging || segment > 0)) {
        if (sets.length > 0 && wide === 0 && segment > 0 && x1 - x0 < a.w - a.space) split(a, i)
        else break
      } else if (!fits) split(a, i)
      take(atoms[i])
      blank += atoms[i]?.space ?? 0
      continue
    }
    if (a.kind === 'tab') {
      const end = fix()
      const t = a.bits[0].tab!
      stop = t.to ? { at: t.to === 'left' ? margins[0] : t.to === 'right' ? margins[1] : (margins[0] + margins[1]) / 2, align: t.to } : tabAfter(p, end)
      sets.push({ bit: a.bits[0], x: end, w: 0, leader: stop.leader })
      reaches(a.bits[0])
      segment = sets.length
      prior = end
      begun = stop.align === 'left' ? Math.max(end, Math.min(stop.at, Math.max(x1, end))) : end
      ;[wide, hanging, point] = [0, 0, undefined]
      blank = 0
      along(a)
      continue
    }
    along(a)
    // What ends a line is as tall as letters that look like it, seen or not.
    reaches(a.bits[0])
    ended = a.kind === 'end' ? 'end' : a.what!
    i++
    break
  }
  if (ended === 'full' && atoms[i - 1]?.soft && sets.length) {
    const last = sets.at(-1)!.bit
    const w = type.width('-', last.look)
    sets.push({ bit: { ...last, text: '-', w, space: 0 }, x: 0, w })
    wide += w
  }
  const end = fix()
  const inSegment = sets.slice(segment)
  // The spaces that hang over the edge aren't there to be spread.
  const text = inSegment.map((s) => s.bit.text ?? '\u0001').join('').replace(/ +$/, '')
  return { sets, end: end - hanging, above, below, letters: [up, down], next: i, ended, spaces: text.match(/ /g)?.length ?? 0, spreadFrom: segment, room: [x0, x1], floats, notes, marks }

  /** Cuts a word that is wider than a line where the line is full. */
  function split(a: Atom, at: number) {
    const room = limit() - where(wide - hanging) - wide
    let w = 0
    const head: Bit[] = []
    const tail: Bit[] = []
    for (const b of a.bits) {
      if (tail.length || !b.text) {
        ;(tail.length || (w + b.w > room + NEAR && head.length) ? tail : head).push(b)
        w += b.w
        continue
      }
      let n = 0
      const letters = [...b.text]
      for (; n < letters.length; n++) {
        const one = type.width(letters[n], b.look)
        if (w + one > room + NEAR && letters[n] !== ' ' && (n || head.length)) break
        w += one
      }
      if (n >= letters.length) head.push(b)
      else {
        const [first, rest] = [letters.slice(0, n).join(''), letters.slice(n).join('')]
        if (first) head.push({ ...b, text: first, w: type.width(first, b.look), space: 0 })
        const bare = rest.replace(/ +$/, '')
        const wr = type.width(rest, b.look)
        tail.push({ ...b, text: rest, w: wr, space: bare === rest ? 0 : wr - type.width(bare, b.look) })
      }
    }
    if (!tail.length || !head.length) return
    const sum = (bits: Bit[]) => bits.reduce((t, b) => t + b.w, 0)
    const { floats: f, notes: n, marks: m } = a
    atoms.splice(at, 1, { kind: 'word', bits: head, w: sum(head), space: 0, floats: f, marks: m }, { kind: 'word', bits: tail, w: sum(tail), space: tail.at(-1)!.space, soft: a.soft, notes: n })
  }
}

/** Where a tab goes from here. */
function tabAfter(p: Para, x: number): Tab {
  const own = p.tabs.find((t) => t.align !== 'bar' && t.at > x + NEAR)
  // Lines hang from the paragraph's edge, so the first one's tab stops there.
  if (x < p.left - NEAR && (!own || own.at > p.left)) return { at: p.left, align: 'left' }
  if (own) return own
  const every = p.every > 1 ? p.every : 36
  return { at: (Math.floor((x + NEAR) / every) + 1) * every, align: 'left' }
}

/** How tall a line is, and how far down it its letters stand. */
export function height(line: Pick<Line, 'above' | 'below' | 'letters'>, p: Para, pitch?: number): { h: number; base: number } {
  const { above, below } = line
  const natural = above + below
  if ('points' in p.lines) {
    if (p.lines.least) return natural >= p.lines.points ? { h: natural, base: above } : { h: p.lines.points, base: p.lines.points - below }
    return { h: p.lines.points, base: p.lines.points * 0.8 }
  }
  const { times } = p.lines
  if (pitch && p.ruled !== false) {
    const h = Math.max(1, Math.ceil((natural - 0.5) / pitch)) * pitch * times
    return { h, base: above + (h - natural) / 2 }
  }
  // Pictures don't grow with the space between lines; letters do.
  const more = (line.letters[0] + line.letters[1]) * (times - 1)
  return { h: Math.max(1, natural + more), base: above + Math.min(0, more) }
}

// ---- Drawing ----

const LEFT = /[A-Za-z\u00c0-\u02af\u0370-\u058f\u0900-\u1fff\u2c00-\u2dff\u3040-\ud7ff]/
/** The pieces in the order they are seen: words of a script written from right to left run the other way. */
function asSeen(sets: Set[], rtl: boolean): { set: Set; back: boolean }[] {
  if (!rtl && !sets.some((s) => s.bit.text && RIGHT.test(s.bit.text))) return sets.map((set) => ({ set, back: false }))
  const base = rtl ? 1 : 0
  let strong = base
  const levels: number[] = sets.map(({ bit }): number => {
    if (bit.text === undefined) return bit.tab ? -1 : base
    if (RIGHT.test(bit.text)) return (strong = 1)
    if (LEFT.test(bit.text)) return (strong = 0), base ? 2 : 0
    if (/\d/.test(bit.text)) return strong || base ? 2 : 0
    return -2
  })
  // What is neither goes with its neighbours when they agree, and with the paragraph when they don't.
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] !== -2) continue
    let j = i
    while (levels[j] === -2) j++
    const [before, after] = [i ? levels[i - 1] : base, j < levels.length ? levels[j] : base]
    const fill = before === after && before >= 0 ? before : base
    for (let k = i; k < j; k++) levels[k] = fill
  }
  const out: { set: Set; back: boolean }[] = []
  // Tabs part a line into pieces that are turned round each by itself.
  for (let i = 0; i < sets.length; ) {
    let j = i
    while (j < sets.length && levels[j] !== -1) j++
    const order = Array.from({ length: j - i }, (_, k) => i + k)
    const top = Math.max(0, ...order.map((k) => levels[k]))
    for (let level = top; level > 0; level--)
      for (let a = 0; a < order.length; a++) {
        if (levels[order[a]] < level) continue
        let b = a
        while (b < order.length && levels[order[b]] >= level) b++
        order.splice(a, b - a, ...order.slice(a, b).reverse())
        a = b
      }
    for (const k of order) out.push({ set: sets[k], back: levels[k] === 1 })
    if (j < sets.length) out.push({ set: sets[j], back: false })
    i = j + 1
  }
  return out
}

export const dashes = (kind: Edge['kind'], w: number): number[] | undefined => (kind === 'dotted' ? [w, w * 1.5] : kind === 'dashed' ? [w * 4, w * 3] : undefined)
function rule(pen: Pen, kind: LineKind, x0: number, x1: number, y: number, thick: number, colour: Colour) {
  if (x1 - x0 < 0.05) return
  const straight = (at: number, w: number, dash?: number[]) => (dash ? pen.stroke([['M', x0, at], ['L', x1, at]], { colour, width: w, dash }) : pen.rect({ x: x0, y: at - w / 2, w: x1 - x0, h: w }, colour))
  if (kind === 'double') {
    straight(y - thick * 0.9, thick * 0.7)
    straight(y + thick * 0.9, thick * 0.7)
  } else if (kind === 'wave') {
    const [step, rise] = [thick * 2.2, thick * 1.1]
    const segs: Parameters<Pen['stroke']>[0][number][] = [['M', x0, y]]
    for (let x = x0, up = true; x < x1 && segs.length < 4000; x += step, up = !up) segs.push(['L', Math.min(x1, x + step), y + (up ? -rise : rise)])
    pen.stroke(segs, { colour, width: thick * 0.7 })
  } else straight(y, kind === 'thick' ? thick * 2 : thick, dashes(kind, thick))
}

const LEADERS: Record<string, [string, number]> = { '.': ['.', 1], '·': ['·', 1], '-': ['-', 1.4], _: ['_', 1] }

/**
 * Draws a line whose letters stand on `y`. `x` is where the paragraph's own measure begins, `wide` how much room that is,
 * for one written from right to left; `shift` moves all of it along, and `gap` is what each of its spaces gets more.
 */
export async function drawLine(pen: Pen, line: Line, type: Type, x: number, y: number, wide: number, shift: number, gap: number, rtl: boolean, goto: (link: Link, box: Box) => void) {
  // Places first: in the order the pieces are seen, with what the spaces get.
  const placed: { set: Set; x: number; w: number; gap: number; back: boolean }[] = []
  let last = line.sets.length - 1
  while (last > line.spreadFrom && /^ *$/.test(line.sets[last].bit.text ?? '\u0001')) last--
  let grown = 0
  line.sets.forEach((set, i) => {
    const text = set.bit.text ?? ''
    const spaces = gap && i >= line.spreadFrom && i <= last ? (i === last ? text.replace(/ +$/, '') : text).match(/ /g)?.length ?? 0 : 0
    placed.push({ set, x: set.x + shift + grown, w: set.w + spaces * gap, gap: spaces ? gap : 0, back: false })
    grown += spaces * gap
  })
  const order = asSeen(line.sets, rtl)
  const moved = rtl || order.some((o) => o.back)
  if (moved) {
    // Each run between tabs keeps its room; only the order in it changes. From right to left, the whole is a mirror of itself.
    const of = new Map(placed.map((p) => [p.set, p]))
    for (let i = 0; i < order.length; ) {
      let j = i
      while (j < order.length && !order[j].set.bit.tab) j++
      const run = order.slice(i, j).map((o) => ({ ...of.get(o.set)!, back: o.back, self: of.get(o.set)! }))
      if (run.length) {
        const from = Math.min(...run.map((r) => r.x))
        const total = run.reduce((t, r) => t + r.w, 0)
        let at = rtl ? wide - from - total : from
        for (const r of run) {
          r.self.x = at
          r.self.back = r.back
          at += r.w
        }
      }
      if (j < order.length) {
        const tab = of.get(order[j].set)!
        if (rtl) tab.x = wide - tab.x - tab.w
      }
      i = j + 1
    }
    placed.sort((a, b) => a.x - b.x)
  }
  for (let i = 0; i < placed.length; i++) {
    const { set, back } = placed[i]
    const { bit } = set
    const at = x + placed[i].x
    if (bit.thing) {
      const box = { x: at, y: y - bit.above, w: bit.w, h: bit.above + bit.below }
      await bit.thing.draw(pen, box)
      if (bit.link) goto(bit.link, box)
      continue
    }
    // Neighbours that look alike are written in one go.
    let w = placed[i].w
    let text = bit.text ?? ''
    while (!back && !bit.tab && i + 1 < placed.length) {
      const next = placed[i + 1]
      if (next.back || next.set.bit.thing || next.set.bit.tab || next.set.bit.look !== bit.look || next.set.bit.link !== bit.link || next.gap !== placed[i].gap || Math.abs(x + next.x - at - w) > 0.02) break
      text += next.set.bit.text ?? ''
      w += next.w
      i++
    }
    const { look } = bit
    const base = y - (look.raise ?? 0)
    if (look.back) pen.rect({ x: at, y: y - line.above, w, h: line.above + line.below }, look.back)
    if (bit.tab && set.leader) await lead(pen, type, set.leader, look, at, w, base)
    const plain = look.strike && look.twice ? { ...look, strike: false, underline: false } : look.underline ? { ...look, underline: false } : look
    if (text.trim()) {
      // A word written backwards has its space on the other side.
      const bare = back ? text.replace(/ +$/, '') : text
      await pen.text(back && !RIGHT.test(bare) ? mirrored(bare) : bare, plain, back ? at + w - type.width(bare, look) : at, base, placed[i].gap)
    }
    const thick = Math.max(0.4, look.size / 18)
    if (look.under) {
      const low = base + look.size * 0.11
      if (!look.under.words) rule(pen, look.under.kind, at, at + w, low, thick, look.under.colour ?? look.colour)
      else {
        let from = at
        for (const part of text.split(/( )/)) {
          const pw = type.width(part, look) + (part === ' ' ? placed[i].gap : 0)
          if (part.trim()) rule(pen, look.under.kind, from, from + pw, low, thick, look.under.colour ?? look.colour)
          from += pw
        }
      }
    }
    if (look.strike && look.twice) for (const by of [0.2, 0.32]) pen.rect({ x: at, y: base - look.size * by, w, h: thick * 0.8 }, look.colour)
    if (look.ring) pen.stroke([['M', at, y - line.above], ['L', at + w, y - line.above], ['L', at + w, y + line.below], ['L', at, y + line.below], ['Z']], { colour: look.ring.colour, width: look.ring.width, dash: dashes(look.ring.kind, look.ring.width) })
    if (bit.link && text.trim()) goto(bit.link, { x: at, y: y - line.above, w: back ? w : Math.min(w, w - type.width(text, look) + type.width(text.replace(/ +$/, ''), look)), h: line.above + line.below })
  }
}
/** Dots from one end of a tab to the other, in step with those of the lines above and below. */
async function lead(pen: Pen, type: Type, leader: string, look: Look, x: number, w: number, y: number) {
  const [sign, apart] = LEADERS[leader] ?? LEADERS['.']
  const plain: Look = { ...look, under: undefined, underline: false, strike: false, back: undefined }
  const one = type.width(sign, plain) * apart
  if (!(one > 0) || w < one) return
  const from = Math.ceil((x + 0.5) / one) * one
  const count = Math.min(1000, Math.floor((x + w - from) / one))
  if (count > 0) await pen.text(sign.repeat(count), apart === 1 ? plain : { ...plain, spacing: (plain.spacing ?? 0) + type.width(sign, plain) * (apart - 1) }, from, y)
}
