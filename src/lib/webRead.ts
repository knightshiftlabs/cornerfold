// Saved web pages (.html, and .mhtml, which holds its pictures too) made into pages to read: the writing, headings, lists,
// tables and pictures, set like a document and not like the site. The page is only ever read, never opened: it is taken
// apart by a parser that knows nothing of scripts or of the web, away from the browser's own, and only what is known here
// is taken from that. So nothing in a saved page can run, or tell anyone that it was looked at. It runs in the engine, so a
// page that takes long can be stopped, and never holds up the one on screen.
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5'
import { NotWebError, type WebPage } from './webPage'
import type { Block, Span } from './wordRead'

/** More than any page that was made to be read. */
const MOST_BYTES = 150 * 1024 * 1024
const MOST_TEXT = 20 * 1024 * 1024
const MOST_NODES = 400_000
const MOST_PARTS = 5_000
const MOST_DEEP = 400

/* ---- .mhtml: a page and its pictures in one file, put together like an e-mail (RFC 2557) ---- */

interface Part {
  type: string
  charset?: string
  id?: string
  place?: string
  bytes: Uint8Array
}
const ascii = (b: Uint8Array) => {
  let out = ''
  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[])
  return out
}
const toBytes = (s: string) => {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1)
/** Quoted-printable: =XX is a byte, an = that ends a line joins it to the next, and spaces that end one mean nothing. */
function unquoted(s: string): Uint8Array {
  const out = new Uint8Array(s.length)
  let n = 0
  for (let at = 0; at < s.length; ) {
    const feed = s.indexOf('\n', at)
    const next = feed < 0 ? s.length : feed
    const words = next > at && s[next - 1] === '\r' ? next - 1 : next
    let end = words
    while (end > at && (s[end - 1] === ' ' || s[end - 1] === '\t')) end--
    const joined = end > at && s[end - 1] === '='
    for (let i = at; i < (joined ? end - 1 : end); i++) {
      const c = s.charCodeAt(i)
      const [a, b] = c === 61 ? [hex(s.charCodeAt(i + 1)), hex(s.charCodeAt(i + 2))] : [-1, -1]
      if (a < 0 || b < 0) out[n++] = c
      else (out[n++] = a * 16 + b), (i += 2)
    }
    if (!joined) for (let i = words; i <= next && i < s.length; i++) out[n++] = s.charCodeAt(i)
    at = next + 1
  }
  return out.slice(0, n)
}
function headsOf(text: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null)
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon > 0) out[line.slice(0, colon).trim().toLowerCase()] ??= line.slice(colon + 1).trim()
  }
  return out
}
const setting = (value: string, name: string) => {
  const m = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(value)
  return m ? (m[1] ?? m[2]) : undefined
}
function undo(body: string, how: string): Uint8Array {
  if (/base64/i.test(how)) {
    const clean = body.replace(/[^A-Za-z0-9+/]/g, '')
    return toBytes(atob(clean.slice(0, clean.length - (clean.length % 4 === 1 ? 1 : 0))))
  }
  if (/quoted-printable/i.test(how)) return unquoted(body)
  return toBytes(body)
}
export function readParts(file: Uint8Array): Part[] {
  const out: Part[] = []
  const read = (text: string, deep: number) => {
    const gap = /\r?\n\r?\n/.exec(text)
    if (!gap || out.length >= MOST_PARTS) return
    const heads = headsOf(text.slice(0, gap.index))
    const body = text.slice(gap.index + gap[0].length)
    const type = heads['content-type'] ?? 'text/plain'
    const edge = setting(type, 'boundary')
    if (/^multipart\//i.test(type) && edge && deep < 5) {
      const pieces = `\n${body}`.split(`\n--${edge}`)
      for (const p of pieces.slice(1)) if (!p.startsWith('--')) read(p.replace(/^[^\n]*\n/, '').replace(/\r?$/, ''), deep + 1)
      return
    }
    out.push({ type: type.split(';')[0].trim().toLowerCase(), charset: setting(type, 'charset'), id: heads['content-id']?.replace(/^<|>$/g, ''), place: heads['content-location'], bytes: undo(body, heads['content-transfer-encoding'] ?? '') })
  }
  read(ascii(file), 0)
  return out
}

/** The letters of a page, whichever way they were written: as it says, or as they turn out to be. */
export function lettersOf(b: Uint8Array, said?: string): string {
  const named = said ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(ascii(b.subarray(0, 4096)))?.[1]
  const mark = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : b[0] === 0xef && b[1] === 0xbb ? 'utf-8' : undefined
  try {
    return new TextDecoder(mark ?? named ?? 'utf-8', { fatal: !mark && !named }).decode(b)
  } catch {
    return new TextDecoder('windows-1252').decode(b)
  }
}

/* ---- The page itself ---- */

/** Nothing in these is writing of the page. */
const SKIP = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'applet', 'svg', 'canvas', 'video', 'audio', 'map', 'head', 'button', 'select', 'datalist', 'textarea', 'dialog', 'input', 'link', 'meta', 'title', 'frameset'])
/** What stands round the writing on most sites. */
const AROUND = (e: El) => ['nav', 'aside', 'footer'].includes(e.name) || /^(navigation|banner|contentinfo|complementary|search)$/.test(e.attrs.role ?? '') || e.attrs['aria-modal'] === 'true'

/** The page as it was read: elements with what is in them, and words. */
interface El {
  name: string
  attrs: Record<string, string>
  kids: (El | string)[]
  /** How many letters are in it, counted once. */
  size: number
}
type Raw = DefaultTreeAdapterTypes.ParentNode
/**
 * The parser itself puts in what a page left out, as browsers do, and a short file can be written to make it put in
 * millions of elements. So they are counted as they are made.
 */
function parsed(text: string) {
  let count = 0
  const one = () => {
    if (++count > MOST_NODES) throw new NotWebError()
  }
  const t = defaultTreeAdapter
  return parse(text, {
    treeAdapter: {
      ...t,
      createElement: (...a) => (one(), t.createElement(...a)),
      createCommentNode: (...a) => (one(), t.createCommentNode(...a)),
      // Words come one at a time, and are put with the ones before them.
      insertText: (parent, words) => (parent.childNodes.at(-1)?.nodeName === '#text' || one(), t.insertText(parent, words)),
      insertTextBefore: (...a) => (one(), t.insertTextBefore(...a)),
    },
  })
}
/** The words of something, without what is in SKIP. */
function* wordsOf(top: Raw): Generator<string> {
  const todo: DefaultTreeAdapterTypes.Node[] = [top]
  for (let n = todo.pop(); n; n = todo.pop()) {
    if (n.nodeName === '#text') yield (n as DefaultTreeAdapterTypes.TextNode).value
    else if ('childNodes' in n && !SKIP.has(n.nodeName)) for (let i = n.childNodes.length - 1; i >= 0; i--) todo.push(n.childNodes[i])
  }
}
/** Without scripts and the like. What lies deeper than any page to read would go keeps its words, and nothing else. */
function treeOf(root: Raw): El {
  const make = (raw: Raw, name: string, attrs: Record<string, string>, deep: number): El => {
    const kids: El['kids'] = []
    for (const k of raw.childNodes) {
      if (k.nodeName === '#text') kids.push((k as DefaultTreeAdapterTypes.TextNode).value)
      else if (deep >= MOST_DEEP && 'childNodes' in k) for (const words of wordsOf(k)) kids.push(words)
      else if ('tagName' in k && !SKIP.has(k.tagName)) kids.push(make(k, k.tagName, Object.assign(Object.create(null) as Record<string, string>, Object.fromEntries(k.attrs.map((a) => [a.name, a.value]))), deep + 1))
    }
    return { name, attrs, kids, size: kids.reduce((n, k) => n + (typeof k === 'string' ? k.replace(/\s+/g, ' ').length : k.size), 0) }
  }
  return make(root, '', {}, 0)
}
function* within(e: El, wanted: (e: El) => boolean): Generator<El> {
  for (const k of e.kids) {
    if (typeof k === 'string') continue
    if (wanted(k)) yield k
    else yield* within(k, wanted)
  }
}
const INLINE: Record<string, Partial<Span>> = {
  strong: { bold: true }, b: { bold: true }, em: { italic: true }, i: { italic: true }, cite: { italic: true }, dfn: { italic: true }, u: { underline: true }, ins: { underline: true },
  s: { strike: true }, del: { strike: true }, strike: { strike: true }, sup: { shift: 'up' }, sub: { shift: 'down' },
} // prettier-ignore
const WITHIN = new Set([...Object.keys(INLINE), 'a', 'span', 'font', 'code', 'kbd', 'samp', 'var', 'small', 'big', 'mark', 'q', 'abbr', 'acronym', 'time', 'label', 'tt', 'bdi', 'bdo', 'data', 'wbr', 'nobr', 'output', 'ruby', 'rb', 'picture'])

const unseen = (e: El) => 'hidden' in e.attrs || e.attrs['aria-hidden'] === 'true' || /(?:^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(e.attrs.style ?? '')
/** Everything that shows, as it is written: for text set out by hand. */
const wordsIn = (e: El): string => e.kids.map((k) => (typeof k === 'string' ? k : k.name === 'br' ? '\n' : unseen(k) ? '' : wordsIn(k))).join('')

/** More columns than anyone reads across. */
const MOST_COLUMNS = 60
/** The cells of a table, row by row, with an empty one wherever a cell from a row above reaches down, so that columns stay in line. Null when it is no table to read across. */
function gridOf(rows: El[][]): { span: number; cell: El | null }[][] | null {
  const count = (c: El, name: string, most: number) => Math.min(most, Math.max(1, Math.floor(Number(c.attrs[name])) || 1))
  /** For each column, how many rows more it is taken up. */
  const taken: number[] = []
  const out: { span: number; cell: El | null }[][] = []
  for (const row of rows) {
    const cells: { span: number; cell: El | null }[] = []
    let at = 0
    const skip = () => {
      const from = at
      for (; taken[at] > 0; at++) taken[at]--
      if (at > from) cells.push({ span: at - from, cell: null })
    }
    for (const cell of row) {
      skip()
      const [span, down] = [count(cell, 'colspan', 12), count(cell, 'rowspan', 1000)]
      if (at + span > MOST_COLUMNS) return null
      for (let k = 0; k < span; k++) taken[at++] = down - 1
      cells.push({ span, cell })
    }
    skip()
    out.push(cells)
  }
  return out
}

/** Where the writing is: the one part marked as the article or the main one, if it holds much of the page's words. */
function writingOf(body: El): El {
  const all = body.size
  for (const which of [(e: El) => e.name === 'article', (e: El) => e.name === 'main' || e.attrs.role === 'main']) {
    const found = [...within(body, which)]
    if (found.length === 1 && found[0].size > Math.max(200, all * 0.3)) return found[0]
  }
  const without = (e: El): El => ({ ...e, kids: e.kids.filter((k) => typeof k === 'string' || !AROUND(k) || k.size >= all * 0.5).map((k) => (typeof k === 'string' ? k : without(k))) })
  return without(body)
}

export function readWebPage(file: Uint8Array, archive: boolean): WebPage {
  if (file.length > MOST_BYTES) throw new NotWebError()
  const parts = archive ? readParts(file) : []
  const main = archive ? parts.find((p) => p.type === 'text/html' || p.type === 'application/xhtml+xml') : { bytes: file, charset: undefined, place: undefined }
  if (!main || main.bytes.length > MOST_TEXT) throw new NotWebError()
  const doc = parsed(lettersOf(main.bytes, main.charset))
  const html = doc.childNodes.find((n): n is DefaultTreeAdapterTypes.Element => n.nodeName === 'html')
  const raw = (name: string) => html?.childNodes.find((n): n is DefaultTreeAdapterTypes.Element => n.nodeName === name)
  const [head, inside] = [raw('head'), raw('body')]
  if (!inside) throw new NotWebError()
  const headOf = (name: string) => head?.childNodes.find((n): n is DefaultTreeAdapterTypes.Element => n.nodeName === name)
  const base = headOf('base')?.attrs.find((a) => a.name === 'href')?.value ?? main.place ?? ''
  const held = new Map<string, Part>()
  for (const p of parts) {
    if (p.place) held.set(p.place, p)
    if (p.id) held.set(`cid:${p.id}`, p)
  }
  const whole = (src: string) => {
    try {
      return new URL(src, base || undefined).href
    } catch {
      return src
    }
  }
  const wanted: WebPage['wanted'] = []
  let absent = 0

  const root = writingOf(treeOf(inside))

  const image = (e: El, out: Block[]) => {
    if (unseen(e)) return
    // A page that loads its pictures as it is scrolled keeps their place in names of its own.
    const src = ['src', 'data-src', 'data-original'].map((k) => e.attrs[k]?.trim()).find((s) => s && !/^data:image\/(gif|svg)[^,]{0,40},.{0,200}$/s.test(s)) ?? ''
    if (!src) return
    const [w, h] = ['width', 'height'].map((k) => Number(/^\d+/.exec(e.attrs[k] ?? '')?.[0] ?? 0))
    if ((w && w < 8) || (h && h < 8)) return // the unseen dots pages count their readers with
    const inline = /^data:([\w/+.-]+)((?:;[^,;]*)*),(.*)$/s.exec(src)
    let [bytes, type]: [Uint8Array | null, string] = [null, '']
    if (inline) {
      type = inline[1].toLowerCase()
      try {
        bytes = undo(/;base64$/i.test(inline[2]) ? inline[3] : decodeURIComponent(inline[3]), /;base64$/i.test(inline[2]) ? 'base64' : '')
      } catch {
        return void absent++
      }
    } else {
      const part = held.get(src) ?? held.get(whole(src))
      if (part) [bytes, type] = [part.bytes, part.type]
    }
    if (!bytes?.length) return void absent++
    const block: Extract<Block, { kind: 'image' }> = { kind: 'image', bytes: new Uint8Array(0), type: '' }
    wanted.push({ block, bytes, type, size: w && h ? [w * 0.75, h * 0.75] : null })
    out.push(block)
  }

  /** Words as a browser sets them: any run of spaces and new lines is one space. */
  const tidy = (spans: Span[], exact: boolean): Span[] => {
    const out: Span[] = []
    let space = true
    for (const s of spans) {
      let text = s.text
      if (!exact) {
        text = text.replace(/[ \t\r\n\f]+/g, ' ').replace(/ ?\u0001 ?/g, '\n')
        if (space) text = text.replace(/^ /, '')
      }
      text = text.replace(/\u0001/g, '\n').replace(/[\u00ad\u200b\ue000-\ue0ff]/g, '')
      if (!text) continue
      space = /[ \n]$/.test(text)
      out.push({ ...s, text })
    }
    const last = out.at(-1)
    if (last && !exact) last.text = last.text.trimEnd()
    return out
  }
  const para = (spans: Span[], level: number, out: Block[], more: { heading?: number; marker?: string } = {}, exact = false) => {
    const words = tidy(spans, exact)
    if (words.some((s) => s.text.trim()) || more.marker) out.push({ kind: 'para', spans: words, level, ...more })
  }

  const walk = (parent: El, level: number, out: Block[], look: Partial<Span> = {}, deep = 0) => {
    if (deep > MOST_DEEP) return
    let loose: Span[] = []
    let after: Block[] = []
    const flush = () => {
      para(loose, level, out)
      for (const b of after) out.push(b)
      loose = []
      after = []
    }
    /** Words among words, with the pictures between them set after the paragraph. */
    const inside = (e: El | string, style: Partial<Span>, depth: number) => {
      if (typeof e === 'string') return void loose.push({ ...style, text: e })
      const t = e.name
      if (depth > MOST_DEEP || unseen(e)) return
      if (t === 'br') return void loose.push({ text: '\u0001' })
      if (t === 'img') return image(e, after)
      if (WITHIN.has(t)) {
        const next = INLINE[t] ? { ...style, ...INLINE[t] } : style
        for (const c of e.kids) inside(c, next, depth + 1)
        return
      }
      flush()
      block(e, style, depth + 1)
    }
    const block = (e: El, style: Partial<Span>, depth: number) => {
      const t = e.name
      const h = /^h([1-6])$/.exec(t)
      if (h) {
        const inner: Block[] = []
        walk(e, level, inner, {}, depth)
        for (const b of inner) out.push(b.kind === 'para' ? { ...b, heading: Number(h[1]) } : b)
      } else if (t === 'ul' || t === 'ol') items(e, t === 'ol', depth)
      else if (t === 'table') table(e, style, depth)
      else if (t === 'pre') para([{ text: wordsIn(e).replace(/\r/g, '').replace(/\t/g, '    ').replace(/^\n/, '').trimEnd() }], level, out, {}, true)
      else if (t === 'hr') return
      else if (t === 'blockquote' || t === 'dd') walk(e, level + 1, out, style, depth)
      else walk(e, level, out, t === 'dt' ? { ...style, bold: true } : style, depth)
    }
    const items = (l: El, numbered: boolean, depth: number) => {
      let n = numbered ? (Number(l.attrs.start) || 1) - 1 : 0
      // Words put straight into a list, without being an item of it, are kept as words.
      let loose: El['kids'] = []
      const rest = () => {
        if (loose.length) walk({ ...l, kids: loose }, level + 1, out, {}, depth)
        loose = []
      }
      for (const li of l.kids) {
        if (typeof li === 'string' || li.name !== 'li') {
          loose.push(li)
          continue
        }
        rest()
        if (unseen(li)) continue
        n++
        const inner: Block[] = []
        walk(li, level + 1, inner, {}, depth)
        const first = inner[0]
        const marker = numbered ? `${n}.` : level % 2 ? '–' : '•'
        // The mark goes to the item's own first words.
        if (first?.kind === 'para' && !first.marker && !first.heading) first.marker = marker
        for (const b of inner) out.push(b)
      }
      rest()
    }
    const table = (e: El, style: Partial<Span>, depth: number) => {
      const own = (x: El, names: string[]): El[] => x.kids.flatMap((k) => (typeof k === 'string' || unseen(k) ? [] : names.includes(k.name) ? [k] : /^(thead|tbody|tfoot)$/.test(k.name) ? own(k, names) : []))
      const rows = own(e, ['tr']).map((r) => own(r, ['td', 'th']))
      const wide = rows.reduce((n, r) => Math.max(n, r.length), 0)
      // Tables that only put things beside each other, as e-mails and old pages do, are taken apart.
      const grid = wide < 2 || wide > 12 ? null : gridOf(rows)
      const forLooks = !grid || /^(presentation|none)$/.test(e.attrs.role ?? '') || !within(e, (x) => x.name === 'table').next().done || (!rows.some((r) => r.some((c) => c.name === 'th')) && e.size / Math.max(1, rows.length * wide) > 300)
      for (const c of own(e, ['caption'])) walk(c, level, out, { ...style, bold: true }, depth)
      if (forLooks) {
        for (const r of rows) for (const c of r) walk(c, level, out, style, depth)
        return
      }
      const made = grid!.map((r) =>
        r.map(({ span, cell }) => {
          const blocks: Block[] = []
          if (cell) walk(cell, 0, blocks, cell.name === 'th' ? { bold: true } : {}, depth)
          return { span, blocks }
        }),
      )
      if (made.some((r) => r.some((c) => c.blocks.length))) out.push({ kind: 'table', rows: made.filter((r) => r.length) })
    }
    for (const n of parent.kids) inside(n, look, deep)
    flush()
  }
  const blocks: Block[] = []
  walk(root, 0, blocks)
  const title = (headOf('title')?.childNodes ?? []).map((n) => ('value' in n ? n.value : '')).join('').replace(/\s+/g, ' ').trim()
  if (title && !blocks.slice(0, 12).some((b) => b.kind === 'para' && b.heading === 1)) blocks.unshift({ kind: 'para', heading: 1, level: 0, spans: [{ text: title }] })

  if (!blocks.length) throw new NotWebError()
  return {
    blocks,
    wanted,
    absent,
    setup: { size: [595.28, 841.89], margins: { top: 60, right: 60, bottom: 60, left: 60 }, base: 11, serif: false, sections: [], evenAndOdd: false },
  }
}
