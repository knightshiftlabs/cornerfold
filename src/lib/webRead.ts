// Saved web pages (.html, and .mhtml, which holds its pictures too) made into pages to read: the writing, headings, lists,
// tables and pictures, set like a document and not like the site. The page is only ever read, never opened: it is taken
// apart by a parser that knows nothing of scripts or of the web, away from the browser's own, and only what is known here
// is taken from that. So nothing in a saved page can run, or tell anyone that it was looked at. Loaded when one is added.
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import type { Block, Setup, Span } from './wordRead'

export interface WebPage {
  blocks: Block[]
  setup: Setup
  /** Pictures that are somewhere on the web or in a folder beside the file, not in it. */
  absent: number
}
export class NotWebError extends Error {}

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
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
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
  if (/quoted-printable/i.test(how)) return toBytes(body.replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))))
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
}
type Raw = DefaultTreeAdapterTypes.ParentNode
/** Without scripts and the like, and no deeper or larger than a page to read would be. */
function treeOf(root: Raw): El {
  let count = 0
  const make = (raw: Raw, name: string, attrs: Record<string, string>, deep: number): El => {
    const kids: El['kids'] = []
    for (const k of raw.childNodes) {
      if (++count > MOST_NODES) throw new NotWebError()
      if (k.nodeName === '#text') kids.push((k as DefaultTreeAdapterTypes.TextNode).value)
      else if ('tagName' in k && !SKIP.has(k.tagName) && deep < MOST_DEEP) kids.push(make(k, k.tagName, Object.assign(Object.create(null) as Record<string, string>, Object.fromEntries(k.attrs.map((a) => [a.name, a.value]))), deep + 1))
    }
    return { name, attrs, kids }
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
const wordsIn = (e: El): string => e.kids.map((k) => (typeof k === 'string' ? k : k.name === 'br' ? '\n' : wordsIn(k))).join('')
const INLINE: Record<string, Partial<Span>> = {
  strong: { bold: true }, b: { bold: true }, em: { italic: true }, i: { italic: true }, cite: { italic: true }, dfn: { italic: true }, u: { underline: true }, ins: { underline: true },
  s: { strike: true }, del: { strike: true }, strike: { strike: true }, sup: { shift: 'up' }, sub: { shift: 'down' },
} // prettier-ignore
const WITHIN = new Set([...Object.keys(INLINE), 'a', 'span', 'font', 'code', 'kbd', 'samp', 'var', 'small', 'big', 'mark', 'q', 'abbr', 'acronym', 'time', 'label', 'tt', 'bdi', 'bdo', 'data', 'wbr', 'nobr', 'output', 'ruby', 'rb', 'picture'])

const unseen = (e: El) => 'hidden' in e.attrs || e.attrs['aria-hidden'] === 'true' || /(?:^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(e.attrs.style ?? '')
const lengthOf = (e: El) => wordsIn(e).replace(/\s+/g, ' ').length

/** Where the writing is: the one part marked as the article or the main one, if it holds much of the page's words. */
function writingOf(body: El): El {
  const all = lengthOf(body)
  for (const which of [(e: El) => e.name === 'article', (e: El) => e.name === 'main' || e.attrs.role === 'main']) {
    const found = [...within(body, which)]
    if (found.length === 1 && lengthOf(found[0]) > Math.max(200, all * 0.3)) return found[0]
  }
  const without = (e: El): El => ({ ...e, kids: e.kids.filter((k) => typeof k === 'string' || !AROUND(k) || lengthOf(k) >= all * 0.5).map((k) => (typeof k === 'string' ? k : without(k))) })
  return without(body)
}

/** `picture` gives the bytes of a picture as a PNG or JPEG, from what is in the file; null when it isn't there. */
export async function readWebPage(file: Uint8Array, archive: boolean, picture: (bytes: Uint8Array, type: string) => Promise<{ bytes: Uint8Array; type: string; width: number; height: number } | null>): Promise<WebPage> {
  if (file.length > MOST_BYTES) throw new NotWebError()
  const parts = archive ? readParts(file) : []
  const main = archive ? parts.find((p) => p.type === 'text/html' || p.type === 'application/xhtml+xml') : { bytes: file, charset: undefined, place: undefined }
  if (!main || main.bytes.length > MOST_TEXT) throw new NotWebError()
  const doc = parse(lettersOf(main.bytes, main.charset))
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
  const wanted: { block: Extract<Block, { kind: 'image' }>; bytes: Uint8Array; type: string; size: [number, number] | null }[] = []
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
        text = text.replace(/[ \t\r\f]*(\u0001)[ \t\r\n\f]*/g, '$1').replace(/[ \t\r\n\f]+/g, ' ').replace(/ ?\u0001 ?/g, '\n')
        if (space) text = text.replace(/^ /, '')
      }
      text = text.replace(/\u0001/g, '\n').replace(/[\u00ad\u200b\ue000-\ue0ff]/g, '')
      if (!text) continue
      space = /[ \n]$/.test(text)
      out.push({ ...s, text })
    }
    const last = out.at(-1)
    if (last && !exact) last.text = last.text.replace(/\s+$/, '')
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
      out.push(...after)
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
      else if (t === 'pre') para([{ text: wordsIn(e).replace(/\r/g, '').replace(/\t/g, '    ').replace(/^\n|\s+$/g, '') }], level, out, {}, true)
      else if (t === 'hr') return
      else if (t === 'blockquote' || t === 'dd') walk(e, level + 1, out, style, depth)
      else walk(e, level, out, t === 'dt' ? { ...style, bold: true } : style, depth)
    }
    const items = (l: El, numbered: boolean, depth: number) => {
      let n = numbered ? (Number(l.attrs.start) || 1) - 1 : 0
      for (const li of l.kids) {
        if (typeof li === 'string' || unseen(li)) continue
        if (li.name !== 'li') {
          walk({ ...l, kids: [li] }, level + 1, out, {}, depth)
          continue
        }
        n++
        const inner: Block[] = []
        walk(li, level + 1, inner, {}, depth)
        const first = inner[0]
        const marker = numbered ? `${n}.` : level % 2 ? '–' : '•'
        // The mark goes to the item's own first words.
        if (first?.kind === 'para' && !first.marker && !first.heading) first.marker = marker
        out.push(...inner)
      }
    }
    const table = (e: El, style: Partial<Span>, depth: number) => {
      const own = (x: El, names: string[]): El[] => x.kids.flatMap((k) => (typeof k === 'string' || unseen(k) ? [] : names.includes(k.name) ? [k] : /^(thead|tbody|tfoot)$/.test(k.name) ? own(k, names) : []))
      const rows = own(e, ['tr']).map((r) => own(r, ['td', 'th']))
      const wide = rows.reduce((n, r) => Math.max(n, r.length), 0)
      // Tables that only put things beside each other, as e-mails and old pages do, are taken apart.
      const forLooks = wide < 2 || wide > 12 || /^(presentation|none)$/.test(e.attrs.role ?? '') || !within(e, (x) => x.name === 'table').next().done || (!rows.some((r) => r.some((c) => c.name === 'th')) && lengthOf(e) / Math.max(1, rows.length * wide) > 300)
      for (const c of own(e, ['caption'])) walk(c, level, out, { ...style, bold: true }, depth)
      if (forLooks) {
        for (const r of rows) for (const c of r) walk(c, level, out, style, depth)
        return
      }
      const count = (c: El, name: string, most: number) => Math.min(most, Math.max(1, Math.floor(Number(c.attrs[name])) || 1))
      /** How many rows more each column is taken up by a cell from above: those get an empty cell, so the rest stay in line. */
      const taken: number[] = []
      const made = rows.map((r) => {
        const cells: { span: number; blocks: Block[] }[] = []
        let at = 0
        const skip = () => {
          for (; taken[at] > 0; at++) taken[at]--, cells.push({ span: 1, blocks: [] })
        }
        for (const c of r) {
          skip()
          const blocks: Block[] = []
          walk(c, 0, blocks, c.name === 'th' ? { bold: true } : {}, depth)
          const [span, down] = [count(c, 'colspan', 12), count(c, 'rowspan', 1000)]
          for (let k = 0; k < span; k++) taken[at++] = down - 1
          cells.push({ span, blocks })
        }
        skip()
        return cells
      })
      if (made.some((r) => r.some((c) => c.blocks.length))) out.push({ kind: 'table', rows: made.filter((r) => r.length) })
    }
    for (const n of parent.kids) inside(n, look, deep)
    flush()
  }
  const blocks: Block[] = []
  walk(root, 0, blocks)
  const title = (headOf('title')?.childNodes ?? []).map((n) => ('value' in n ? n.value : '')).join('').replace(/\s+/g, ' ').trim()
  if (title && !blocks.slice(0, 12).some((b) => b.kind === 'para' && b.heading === 1)) blocks.unshift({ kind: 'para', heading: 1, level: 0, spans: [{ text: title }] })

  const same = new Map<string, Awaited<ReturnType<typeof picture>>>()
  for (const w of wanted) {
    const key = `${w.bytes.length}:${ascii(w.bytes.subarray(0, 64))}:${ascii(w.bytes.subarray(-64))}`
    if (!same.has(key)) same.set(key, await picture(w.bytes, w.type).catch(() => null))
    const p = same.get(key)
    if (!p) continue
    w.block.bytes = p.bytes
    w.block.type = p.type
    w.block.size = w.size ?? [p.width * 0.75, p.height * 0.75]
  }
  const lost = wanted.filter((w) => !w.block.bytes.length)
  const keep = (list: Block[]): Block[] => list.filter((b) => b.kind !== 'image' || b.bytes.length).map((b) => (b.kind === 'table' ? { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: keep(c.blocks) }))) } : b))
  const out = keep(blocks)
  if (!out.length) throw new NotWebError()
  return {
    blocks: out,
    absent: absent + lost.length,
    setup: { size: [595.28, 841.89], margins: { top: 60, right: 60, bottom: 60, left: 60 }, base: 11, serif: false, sections: [], evenAndOdd: false },
  }
}

export function describeWebPage(name: string, absent: number, replaced: number): string | null {
  const parts = [
    absent && `${absent === 1 ? 'a picture isn’t' : `${absent} pictures aren’t`} in the file, or can’t be read, and ${absent === 1 ? 'was' : 'were'} left out (Cornerfold never fetches them from the web; saving the page as .mhtml keeps them)`,
    replaced && `${replaced} ${replaced === 1 ? 'character' : 'characters'} became “?”`,
  ].filter(Boolean)
  return parts.length ? `${name}: ${parts.join(', and ')}.` : null
}
