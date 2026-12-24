// Pages as Markdown: headings, lists, tables, links' words and paragraphs, not just words. A file with accessibility
// tags says what each part is, and that is used; otherwise it is worked out from the size, weight and place of the text.
export interface Piece {
  str: string
  x: number
  /** From the top of the page. */
  y: number
  width: number
  size: number
  bold?: boolean
  /** The tag this belongs to, in a tagged file. */
  id?: string
}
export interface Tag {
  role?: string
  type?: string
  id?: string
  alt?: string
  children?: Tag[]
}
export interface PagePieces {
  pieces: Piece[]
  tree?: Tag | null
}
interface Line {
  text: string
  x: number
  right: number
  y: number
  size: number
  bold: boolean
}

const escape = (s: string) => s.replace(/[\\`*_[\]<]/g, '\\$&')
/** Characters at the start of a line that Markdown would take for a heading, list or quote. */
const guard = (s: string) => s.replace(/^(#{1,6}\s|[-+>]\s)/, '\\$1').replace(/^(\d+)([.)]\s)/, '$1\\$2')
const BULLET = /^[•●▪◦‣■□–—·*-]\s+(?=\S)/
const NUMBER = /^\(?(\d{1,3})[.)]\s+(?=\S)/

/** Pieces of text on the same line joined up, with a space where there is a gap between them. */
function linesOf(pieces: readonly Piece[]): Line[] {
  const out: Line[] = []
  for (const p of pieces) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.y - p.y) < Math.max(2, Math.min(last.size, p.size) * 0.4) && p.x >= last.right - last.size) {
      const gap = p.x - last.right > p.size * 0.15 && !/\s$/.test(last.text) && !/^\s/.test(p.str)
      last.text += (gap ? ' ' : '') + p.str
      if (p.str.trim()) {
        last.right = Math.max(last.right, p.x + p.width)
        last.size = Math.max(last.size, p.size)
        last.bold &&= !!p.bold
      }
    } else if (p.str.trim()) out.push({ text: p.str, x: p.x, right: p.x + p.width, y: p.y, size: p.size, bold: !!p.bold })
  }
  return out.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }))
}
/** Lines as running text; a word broken at a line's end is put together again. */
const flow = (lines: readonly Line[]) => lines.reduce((s, l) => (!s ? l.text : /\p{L}-$/u.test(s) && /^\p{Ll}/u.test(l.text) ? s.slice(0, -1) + l.text : `${s} ${l.text}`), '')

/** The size most letters are set in, and the sizes used for headings, largest first. */
function sizesOf(pages: readonly PagePieces[]) {
  const letters = new Map<number, number>()
  for (const { pieces } of pages) for (const p of pieces) letters.set(Math.round(p.size * 2) / 2, (letters.get(Math.round(p.size * 2) / 2) ?? 0) + p.str.trim().length)
  const body = [...letters].reduce((a, b) => (b[1] > a[1] ? b : a), [0, -1])[0]
  const larger = [...letters.keys()].filter((s) => s >= body * 1.15).sort((a, b) => b - a)
  // Sizes within a hair of each other are one level.
  const levels = larger.filter((s, i) => i === 0 || larger[i - 1] - s > 0.75).slice(0, 4)
  const level = (size: number) => {
    if (!body || size < body * 1.13) return 0
    const i = levels.findIndex((s) => size >= s - 0.75)
    return i < 0 ? 0 : i + 1
  }
  return { body, level, small: Math.min(levels.length + 1, 6) }
}
type Sizes = ReturnType<typeof sizesOf>
const heading = (level: number, text: string) => `${'#'.repeat(level)} ${escape(text)}`

/** An untagged page, by how it looks. */
function guess(lines: Line[], sizes: Sizes): string[] {
  const out: string[] = []
  const right = Math.max(0, ...lines.map((l) => l.right))
  let open: Line[] = []
  let kind: 'text' | 'item' | 'head' = 'text'
  let mark = ''
  const close = () => {
    if (!open.length) return
    const text = flow(open)
    if (kind === 'head') out.push(heading(sizes.level(open[0].size) || sizes.small, text))
    else if (kind === 'item') {
      const item = `${mark}${escape(text)}`
      // Items of one list stay together, without an empty line between.
      if (out.length && /^(- |\d+\. )/.test(out[out.length - 1].split('\n').at(-1)!)) out[out.length - 1] += `\n${item}`
      else out.push(item)
    } else out.push(guard(escape(text)))
    open = []
  }
  for (const l of lines) {
    const last = open[open.length - 1]
    const level = sizes.level(l.size)
    const isHead = !!level || (l.bold && l.text.length < 80 && !/[.,;:]$/.test(l.text))
    const item = !level && (BULLET.exec(l.text) ?? NUMBER.exec(l.text))
    const near = last && l.y - last.y > 0 && l.y - last.y < Math.max(last.size, l.size) * 1.75
    if (item) {
      close()
      kind = 'item'
      mark = item[1] ? `${item[1]}. ` : '- '
      open = [{ ...l, text: l.text.slice(item[0].length) }]
      continue
    }
    const goesOn =
      near &&
      (kind === 'head'
        ? isHead && Math.abs(last.size - l.size) < 0.6
        : !isHead && Math.abs(last.size - l.size) < 1 && (kind === 'item' ? l.x > open[0].x + 2 : true) && (last.right > right * 0.72 || !/[.!?:]$/.test(last.text)))
    if (!goesOn) {
      close()
      kind = isHead ? 'head' : 'text'
    }
    open.push(l)
  }
  close()
  return out
}

/** A tagged page, by what its tags say. */
function told(page: PagePieces, sizes: Sizes): { blocks: string[]; used: Set<Piece> } {
  const byId = new Map<string, Piece[]>()
  for (const p of page.pieces) if (p.id) byId.set(p.id, [...(byId.get(p.id) ?? []), p])
  const used = new Set<Piece>()
  const under = (t: Tag): Piece[] =>
    t.type === 'content'
      ? (byId.get(t.id ?? '') ?? []).map((p) => (used.add(p), p))
      : (t.children ?? []).flatMap(under)
  const words = (t: Tag) => flow(linesOf(under(t)))
  const blocks: string[] = []
  const cells = (row: Tag): string[] => (row.children ?? []).filter((c) => /^T[HD]$/.test(c.role ?? '')).map((c) => words(c).replace(/[\\`*_[\]<|]/g, '\\$&'))
  const rows = (t: Tag): Tag[] => (t.children ?? []).flatMap((c) => (c.role === 'TR' ? [c] : /^T(Head|Body|Foot)$/.test(c.role ?? '') ? rows(c) : []))
  const list = (t: Tag, depth: number): string[] =>
    (t.children ?? []).flatMap((li) => {
      if (li.role === 'L') return list(li, depth)
      const inner = (li.children ?? []).flatMap((c) => [c, ...(c.children ?? [])]).filter((c) => c.role === 'L')
      const own: Tag = { ...li, children: (li.children ?? []).map((c) => ({ ...c, children: c.children?.filter((g) => !inner.includes(g)) })).filter((c) => c.role !== 'L') }
      const text = words(own)
      const m = NUMBER.exec(text) ?? BULLET.exec(text)
      const item = text ? [`${'  '.repeat(depth)}${m?.[1] ? `${m[1]}. ` : '- '}${escape(m ? text.slice(m[0].length) : text)}`] : []
      return [...item, ...inner.flatMap((l) => list(l, depth + 1))]
    })
  const walk = (t: Tag) => {
    const role = t.role ?? ''
    if (/^H[1-6]?$/.test(role)) {
      const text = words(t)
      if (text) blocks.push(heading(Number(role[1]) || 2, text))
    } else if (role === 'L') {
      const items = list(t, 0)
      if (items.length) blocks.push(items.join('\n'))
    } else if (role === 'Table') {
      const caption = (t.children ?? []).find((c) => c.role === 'Caption')
      if (caption) walk(caption)
      const table = rows(t).map(cells).filter((r) => r.length)
      if (!table.length) return
      const wide = Math.max(...table.map((r) => r.length))
      const line = (r: string[]) => `| ${Array.from({ length: wide }, (_, i) => r[i] ?? '').join(' | ')} |`
      blocks.push([line(table[0]), `|${' --- |'.repeat(wide)}`, ...table.slice(1).map(line)].join('\n'))
    } else if (role === 'Figure' || role === 'Formula') {
      const text = words(t)
      if (t.alt || text) blocks.push(t.alt ? `*Picture: ${escape(t.alt)}*` : guard(escape(text)))
    } else if (/^(P|Caption|BlockQuote|Quote|Code|Note|TOCI|LBody|Lbl|Span|Link|Reference|BibEntry|Title)$/.test(role) || (t.children ?? []).some((c) => c.type === 'content')) {
      const lines = linesOf(under(t))
      if (!lines.length) return
      const text = flow(lines)
      const level = sizes.level(Math.max(...lines.map((l) => l.size)))
      // Some programs tag a heading as an ordinary paragraph; its size gives it away.
      blocks.push(role === 'BlockQuote' ? `> ${escape(text)}` : role === 'Title' ? heading(1, text) : level && text.length < 200 ? heading(level, text) : guard(escape(text)))
    } else for (const c of t.children ?? []) walk(c)
  }
  if (page.tree) walk(page.tree)
  return { blocks, used }
}

/** Every page as one Markdown text. */
export function toMarkdown(pages: readonly PagePieces[]): string {
  const sizes = sizesOf(pages)
  const blocks = pages.flatMap((page) => {
    if (!page.tree) return guess(linesOf(page.pieces), sizes)
    const { blocks, used } = told(page, sizes)
    // Words no tag speaks for (page numbers, mostly) are left out, unless the tags leave out much of the page.
    const all = page.pieces.reduce((n, p) => n + p.str.trim().length, 0)
    const spoken = [...used].reduce((n, p) => n + p.str.trim().length, 0)
    return spoken < all * 0.6 ? guess(linesOf(page.pieces), sizes) : blocks
  })
  return blocks.length ? `${blocks.join('\n\n')}\n` : ''
}
