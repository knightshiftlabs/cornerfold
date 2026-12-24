// Comparing two PDFs by their text: which pages match, which changed, which were added or taken out, and, on a
// changed page, which words. Pure functions: reading the files and drawing the result live elsewhere.

export type Op = { kind: 'same' | 'del' | 'ins'; words: string[] }

/** Letters some programs draw joined together, and marks that show nothing, both of which depend on the program and not on the words. */
const JOINED: Record<string, string> = { ﬀ: 'ff', ﬁ: 'fi', ﬂ: 'fl', ﬃ: 'ffi', ﬄ: 'ffl', ﬅ: 'st', ﬆ: 'st' }
const tidy = (text: string) => text.replace(/[ﬀ-ﬆ]/g, (c) => JOINED[c]).replace(/[\u00ad\u200b\ufeff]/g, '').normalize('NFC')

/** Every word in a text without its punctuation, to look a word up in the other version. */
export const vocabulary = (text: string) => new Set(tidy(text).match(/[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*/gu) ?? [])

/**
 * The words of a page, in order. Spacing and line breaks don't count as a difference. A word broken over two lines
 * with a hyphen is put back together: "exam-ple" becomes "example", but keeps its hyphen where the other version
 * (`other`) has the word with one, as in "well-known".
 */
export const wordsOf = (text: string, other?: ReadonlySet<string>) =>
  tidy(text)
    .replace(/(?<![\p{L}\p{M}])([\p{L}\p{M}]+)-\n(\p{Ll}[\p{L}\p{M}]*)/gu, (_, a: string, b: string) => (other?.has(`${a}-${b}`) && !other.has(a + b) ? `${a}-${b}` : a + b))
    .split(/\s+/)
    .filter(Boolean)

/** Above this many word pairs a page is too long to compare word by word in reasonable time and memory. */
export const MAX_CELLS = 4_000_000

/**
 * The shortest set of words taken out and put in that turns `a` into `b` (a longest common subsequence). Words the
 * two share at the start and end are set aside first, so a small change in a long page costs little. Returns null
 * when what is left is too long to compare word by word.
 */
export function diffWords(a: readonly string[], b: readonly string[]): Op[] | null {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const n = endA - start
  const m = endB - start
  if (n * m > MAX_CELLS) return diffLong(a, b, start, endA, endB)

  const ops: Op[] = []
  const push = (kind: Op['kind'], word: string) => {
    const last = ops[ops.length - 1]
    if (last?.kind === kind) last.words.push(word)
    else ops.push({ kind, words: [word] })
  }
  for (let i = 0; i < start; i++) push('same', a[i])

  // lcs[i * (m + 1) + j]: how many words a[start + i..] and b[start + j..] have in common, in order.
  const lcs = new Uint32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * (m + 1) + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[start + i] === b[start + j]) {
      push('same', a[start + i])
      i++
      j++
    } else if (lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1]) push('del', a[start + i++])
    else push('ins', b[start + j++])
  }
  while (i < n) push('del', a[start + i++])
  while (j < m) push('ins', b[start + j++])

  for (let k = endA; k < a.length; k++) push('same', a[k])
  return ops
}

/** The most words changed in a text too long for the table above: the work and memory grow with its square. */
export const MAX_EDITS = 3000

/**
 * The same answer for long texts, found by following the changes instead of filling a table (Myers, 1986), so a book
 * with a few edits is quick. Null when there are more than MAX_EDITS.
 */
function diffLong(a: readonly string[], b: readonly string[], start: number, endA: number, endB: number): Op[] | null {
  const n = endA - start
  const m = endB - start
  const most = Math.min(n + m, MAX_EDITS)
  const v = new Int32Array(2 * most + 3)
  const mid = most + 1
  const trail: Int32Array[] = []
  let found = -1
  for (let d = 0; d <= most && found < 0; d++) {
    trail.push(v.slice(mid - d - 1, mid + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]) ? v[mid + k + 1] : v[mid + k - 1] + 1
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x++
      v[mid + k] = x
      if (x >= n && x - k >= m) {
        found = d
        break
      }
    }
  }
  if (found < 0) return null
  const back: [Op['kind'], string][] = []
  for (let k = endA; k < a.length; k++) back.push(['same', a[endA + a.length - 1 - k]])
  let x = n
  let y = m
  for (let d = found; d >= 0; d--) {
    const was = trail[d]
    const at = (k: number) => was[k + d + 1]
    const k = x - y
    const from = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const px = d ? at(from) : 0
    const py = d ? px - from : 0
    while (x > px && y > py) back.push(['same', a[start + --x]]), y--
    if (d) back.push(x > px ? ['del', a[start + --x]] : ['ins', b[start + --y]])
  }
  for (let k = start - 1; k >= 0; k--) back.push(['same', a[k]])
  const ops: Op[] = []
  for (const [kind, word] of back.reverse()) {
    const last = ops[ops.length - 1]
    if (last?.kind === kind) last.words.push(word)
    else ops.push({ kind, words: [word] })
  }
  return ops
}

export type PagePair =
  | { kind: 'same' | 'changed'; a: number; b: number }
  | { kind: 'removed'; a: number }
  | { kind: 'added'; b: number }

/**
 * Lines up the pages of two documents. Pages with exactly the same words are matched first, in order (so a page
 * added or taken out doesn't make every later page look changed); the pages left between two matches are paired
 * in order as changed pages, and any left over were added or taken out. Pages are counted from 0.
 */
export function alignPages(a: readonly (readonly string[])[], b: readonly (readonly string[])[]): PagePair[] {
  const ka = a.map((words) => words.join(' '))
  const kb = b.map((words) => words.join(' '))
  const n = ka.length
  const m = kb.length
  const lcs = new Uint32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * (m + 1) + j] = ka[i] === kb[j] ? lcs[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1])
    }
  }
  const out: PagePair[] = []
  let gapA: number[] = []
  let gapB: number[] = []
  const flush = () => {
    const k = Math.min(gapA.length, gapB.length)
    for (let x = 0; x < k; x++) out.push({ kind: 'changed', a: gapA[x], b: gapB[x] })
    for (const x of gapA.slice(k)) out.push({ kind: 'removed', a: x })
    for (const x of gapB.slice(k)) out.push({ kind: 'added', b: x })
    gapA = []
    gapB = []
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (ka[i] === kb[j]) {
      flush()
      out.push({ kind: 'same', a: i++, b: j++ })
    } else if (lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1]) gapA.push(i++)
    else gapB.push(j++)
  }
  while (i < n) gapA.push(i++)
  while (j < m) gapB.push(j++)
  flush()
  return out
}

export interface PageResult {
  pair: PagePair
  /** Word changes on a changed page; null when the page was too long to compare word by word. */
  ops?: Op[] | null
  /** Neither page has any text (scans or pictures): they were compared by how they look instead. */
  noText?: boolean
  /** For pages whose words are the same (or that have none): whether they look different. */
  looksDifferent?: boolean
  /** Every word is the same, but some came over from the page before or after: only the page breaks differ. */
  moved?: boolean
}

/**
 * Compares neighbouring changed pages as one text. A sentence added on page 2 pushes the last lines of every later page
 * over to the next; page by page, all of those lines would look taken out in one place and put in at another. Null when
 * that can't be done well (a page without words, too many changes, or little in common), and pages are then compared one by one.
 */
export function compareFlow(a: readonly (readonly string[])[], b: readonly (readonly string[])[], firstA: number, firstB: number): PageResult[] | null {
  if (!a.length || !b.length || a.length + b.length < 3 || a.some((p) => !p.length) || b.some((p) => !p.length)) return null
  const flatA = a.flat()
  const flatB = b.flat()
  const ops = diffWords(flatA, flatB)
  if (!ops) return null
  const same = ops.reduce((s, o) => s + (o.kind === 'same' ? o.words.length : 0), 0)
  if (same < Math.min(flatA.length, flatB.length) * 0.5) return null

  const pageAt = (pages: readonly (readonly string[])[]) => pages.flatMap((p, i) => p.map(() => i))
  const [inA, inB] = [pageAt(a), pageAt(b)]
  const out = b.map(() => ({ ops: [] as { kind: Op['kind']; word: string; from: number }[], from: new Map<number, number>() }))
  const kept = new Array<number>(a.length).fill(0)
  let ia = 0
  let ib = 0
  for (const op of ops)
    for (const word of op.words) {
      const to = out[inB[Math.min(ib, inB.length - 1)]]
      const from = inA[Math.min(ia, inA.length - 1)]
      to.ops.push({ kind: op.kind, word, from })
      if (op.kind === 'same') {
        to.from.set(from, (to.from.get(from) ?? 0) + 1)
        kept[from]++
      }
      if (op.kind !== 'ins') ia++
      if (op.kind !== 'del') ib++
    }

  const results: PageResult[] = []
  // An old page that kept next to nothing was taken out: said once, not as a page full of struck-out words.
  const gone = new Set(kept.flatMap((n, i) => (n < a[i].length * 0.1 ? [i] : [])))
  const told = new Set<number>()
  const tell = (before: number) => {
    for (const g of gone) if (g < before && !told.has(g)) told.add(g), results.push({ pair: { kind: 'removed', a: firstA + g } })
  }
  out.forEach((page, i) => {
    const total = [...page.from.values()].reduce((s, n) => s + n, 0)
    if (total < b[i].length * 0.1) return void results.push({ pair: { kind: 'added', b: firstB + i } })
    const [origin] = [...page.from].reduce((x, y) => (y[1] > x[1] ? y : x))
    tell(origin)
    const list: Op[] = []
    for (const { kind, word, from } of page.ops) {
      if (kind === 'del' && gone.has(from)) continue
      const last = list[list.length - 1]
      if (last?.kind === kind) last.words.push(word)
      else list.push({ kind, words: [word] })
    }
    const moved = list.every((o) => o.kind === 'same')
    results.push({ pair: { kind: 'changed', a: firstA + origin, b: firstB + i }, ops: list, ...(moved ? { moved } : {}) })
  })
  tell(a.length)
  return results
}

export interface Summary {
  changed: number
  added: number
  removed: number
  wordsIn: number
  wordsOut: number
  /** Pages whose words are the same but break in another place. */
  moved: number
}

export function summarize(results: readonly PageResult[]): Summary {
  const s: Summary = { changed: 0, added: 0, removed: 0, wordsIn: 0, wordsOut: 0, moved: 0 }
  for (const r of results) {
    if (r.pair.kind === 'added') s.added++
    else if (r.pair.kind === 'removed') s.removed++
    else if (r.moved) s.moved++
    else if (r.pair.kind === 'changed' || r.looksDifferent) s.changed++
    for (const op of r.ops ?? []) {
      if (op.kind === 'ins') s.wordsIn += op.words.length
      if (op.kind === 'del') s.wordsOut += op.words.length
    }
  }
  return s
}

/** One sentence for the whole comparison. */
export function describeSummary(s: Summary) {
  const pages = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
  const moved = s.moved ? ` On ${pages(s.moved)} the words are the same and only the page breaks moved.` : ''
  if (!s.changed && !s.added && !s.removed) return moved ? `No words changed.${moved}` : 'No differences found.'
  const parts = [s.changed && `${pages(s.changed)} changed`, s.added && `${pages(s.added)} added`, s.removed && `${pages(s.removed)} taken out`].filter(Boolean)
  const words = s.wordsIn || s.wordsOut ? ` ${s.wordsOut} ${s.wordsOut === 1 ? 'word' : 'words'} taken out and ${s.wordsIn} put in.` : ''
  return `${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.${words}${moved}`.replace(/^./, (c) => c.toUpperCase())
}

/** A heading for one line of the result, with pages counted from 1. */
export function pairLabel(p: PagePair) {
  if (p.kind === 'added') return `New page ${p.b + 1}`
  if (p.kind === 'removed') return `Old page ${p.a + 1}, taken out`
  return p.a === p.b ? `Page ${p.a + 1}` : `Old page ${p.a + 1}, now page ${p.b + 1}`
}

/**
 * The changes on a page, with only a few words of what stayed the same around each change, so a long page with a
 * small edit reads as that edit. Long stretches of unchanged words become a 'gap'.
 */
export function withContext(ops: readonly Op[], around = 8): (Op | { kind: 'gap' })[] {
  const out: (Op | { kind: 'gap' })[] = []
  ops.forEach((op, k) => {
    if (op.kind !== 'same') return void out.push(op)
    const first = k === 0
    const last = k === ops.length - 1
    const keep = (first ? 0 : around) + (last ? 0 : around)
    if (op.words.length <= keep + 2) return void out.push(op)
    if (!first) out.push({ kind: 'same', words: op.words.slice(0, around) })
    out.push({ kind: 'gap' })
    if (!last) out.push({ kind: 'same', words: op.words.slice(-around) })
  })
  return out
}

/** The whole comparison as plain text: [- -] around words taken out and {+ +} around words put in. */
export function reportText(nameA: string, nameB: string, results: readonly PageResult[]) {
  const lines = [`Comparing ${nameA} (old) with ${nameB} (new)`, '', describeSummary(summarize(results)), '']
  for (const r of results) {
    if ((r.pair.kind === 'same' && !r.looksDifferent) || r.moved) continue
    lines.push(`--- ${pairLabel(r.pair)} ---`, '')
    if (r.pair.kind === 'added' || r.pair.kind === 'removed') lines.push(r.pair.kind === 'added' ? '(This page is new.)' : '(This page is no longer there.)')
    else if (r.noText) lines.push(r.looksDifferent ? '(No text on these pages, and they look different.)' : '(No text on these pages.)')
    else if (r.looksDifferent) lines.push('(The words are the same, but the page looks different: a picture, colour or layout changed.)')
    else if (r.ops === null) lines.push('(This page is too long to compare word by word: its text changed.)')
    else
      lines.push(
        withContext(r.ops ?? [])
          .map((op) => (op.kind === 'gap' ? '…' : op.kind === 'del' ? `[-${op.words.join(' ')}-]` : op.kind === 'ins' ? `{+${op.words.join(' ')}+}` : op.words.join(' ')))
          .join(' '),
      )
    lines.push('')
  }
  return lines.join('\n')
}

/**
 * Whether two small pictures of pages (RGBA pixels of the same size) look different: more than 1% of pixels
 * differ clearly. Faint differences from drawing (smoothing at edges) don't count.
 */
export function pixelsDiffer(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  if (a.length !== b.length) return true
  let differing = 0
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 96) differing++
  }
  return differing > a.length / 4 / 100
}
