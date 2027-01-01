// A small reader of the XML inside Office files. It works in a worker, where browsers offer none, and it is quick enough
// for a sheet of a million cells. It knows no document types and no entities but the five every XML file has, so a file
// can't make it grow ("billion laughs") or point it anywhere else. Prefixes are dropped from names: these files use the
// same few names, whichever letters a program puts before them.

export interface Node {
  name: string
  attrs: Record<string, string>
  kids: Node[]
  /** The text directly inside it. */
  text: string
}

export interface Reader {
  /** A tag opens. `empty` is a tag that closes at once: `close` follows for it too. */
  open(name: string, attrs: Record<string, string>): void
  close(name: string): void
  text(text: string): void
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** Text with its entities written out. An unknown one stays as it is written. */
export const unescape = (s: string) =>
  s.includes('&')
    ? s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w{2,4});/gi, (all, e: string) => {
        if (e[0] !== '#') return NAMED[e] ?? all
        const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))
        return n && n <= 0x10ffff ? String.fromCodePoint(n) : ''
      })
    : s
/** A name without its prefix, but for attributes that point to another part (r:id, r:embed), which keep theirs as "r:". */
const local = (name: string) => name.slice(name.indexOf(':') + 1)
const REL = /^(?!xmlns)[\w.-]+:(id|embed|link|pict|dm|lo|qs|cs)$/

const ATTR = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
function attributes(s: string) {
  const out: Record<string, string> = Object.create(null)
  for (const m of s.matchAll(ATTR)) {
    if (m[1].startsWith('xmlns')) continue
    const rel = REL.exec(m[1])
    out[rel ? `r:${rel[1]}` : local(m[1])] = unescape(m[2] ?? m[3])
  }
  return out
}

/** Reads through `xml`, telling `r` what it meets. Damaged XML is read as far as it makes sense. */
export function readXml(xml: string, r: Reader) {
  const end = xml.length
  let at = 0
  while (at < end) {
    const lt = xml.indexOf('<', at)
    if (lt < 0) break
    if (lt > at) r.text(unescape(xml.slice(at, lt)))
    const c = xml.charCodeAt(lt + 1)
    if (c === 33 /* ! */) {
      if (xml.startsWith('<!--', lt)) at = after(xml, '-->', lt + 4)
      else if (xml.startsWith('<![CDATA[', lt)) {
        at = after(xml, ']]>', lt + 9)
        r.text(xml.slice(lt + 9, at - 3))
      } else throw new Error('This file declares a document type, which Office files never do.')
      continue
    }
    if (c === 63 /* ? */) {
      at = after(xml, '?>', lt + 2)
      continue
    }
    // The end of the tag: a ">" may stand inside an attribute's quotes.
    let gt = xml.indexOf('>', lt)
    if (gt < 0) break
    if (c === 47 /* / */) {
      r.close(local(xml.slice(lt + 2, gt).trimEnd()))
      at = gt + 1
      continue
    }
    for (let from = lt; ; ) {
      const quote = xml.slice(from, gt).search(/["']/)
      if (quote < 0) break
      const close = xml.indexOf(xml[from + quote], from + quote + 1)
      if (close < 0) return
      from = close + 1
      if (from > gt) gt = xml.indexOf('>', from)
      if (gt < 0) return
    }
    const empty = xml.charCodeAt(gt - 1) === 47
    const inside = xml.slice(lt + 1, empty ? gt - 1 : gt)
    const space = inside.search(/\s/)
    const name = local(space < 0 ? inside : inside.slice(0, space))
    r.open(name, space < 0 ? {} : attributes(inside.slice(space)))
    if (empty) r.close(name)
    at = gt + 1
  }
}
const after = (xml: string, mark: string, from: number) => {
  const at = xml.indexOf(mark, from)
  return at < 0 ? xml.length + 3 : at + mark.length
}

/** Deeper than any real file goes: a shape in a group in a group, a paragraph in a table in a frame. */
const DEEPEST = 200

/**
 * The whole of a part, as a tree. Of "alternate content", the plain half is taken, unless the other needs only what is in
 * `knows` (by the names files give those newer parts, such as "wps").
 */
export function parseXml(xml: string, knows?: ReadonlySet<string>): Node {
  const root: Node = { name: '', attrs: {}, kids: [], text: '' }
  const open: Node[] = [root]
  readXml(xml, {
    open(name, attrs) {
      const node = { name, attrs, kids: [], text: '' }
      if (open.length > DEEPEST) throw new Error('This file is nested deeper than any real one.')
      open[open.length - 1].kids.push(node)
      open.push(node)
    },
    close(name) {
      // A tag closed out of turn closes what was left open inside it.
      const i = open.findLastIndex((n) => n.name === name)
      if (i <= 0) return
      const node = open[i]
      open.length = i
      if (name !== 'AlternateContent') return
      const known = knows ? kids(node, 'Choice').filter((c) => (c.attrs.Requires ?? '').split(/\s+/).every((need) => knows.has(need))) : []
      const halves = [...known, ...kids(node, 'Fallback'), ...kids(node, 'Choice')]
      open[i - 1].kids.splice(-1, 1, ...(halves.find((h) => h.kids.length)?.kids ?? []))
    },
    text(text) {
      open[open.length - 1].text += text
    },
  })
  return root.kids[0] ?? root
}

/** The first child of this name, or, with more names, the first of its child, and so on. */
export function kid(n: Node | undefined, ...path: string[]): Node | undefined {
  for (const name of path) n = n?.kids.find((k) => k.name === name)
  return n
}
export const kids = (n: Node | undefined, name?: string): Node[] => (n ? (name === undefined ? n.kids : n.kids.filter((k) => k.name === name)) : [])
/** Every node of this name anywhere inside. */
export function* within(n: Node | undefined, name: string): Generator<Node> {
  for (const k of n?.kids ?? []) {
    if (k.name === name) yield k
    yield* within(k, name)
  }
}
export const num = (s: string | undefined, or = 0) => {
  const n = s === undefined || s === '' ? NaN : Number(s)
  return Number.isFinite(n) ? n : or
}
/** What XML Schema calls a boolean. A missing one is `or`. */
export const flag = (s: string | undefined, or = false) => (s === undefined ? or : s === '1' || s === 'true' || s === 'on')
