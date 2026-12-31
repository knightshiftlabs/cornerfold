// All the pages of a file together: which sizes of writing are headings, and what every page repeats at its top and foot.
import { modelPage, wordsOf, type Band, type Block, type PageModel, type PageParts, type Para, type Run } from './pageModel'
import { PAGE_MARK, type Edge } from './docxWrite'

const half = (n: number) => Math.round(n * 2) / 2
/** The level of heading that each size of writing stands for: bigger than most of the text, and the biggest first. */
export function headingLevels(pages: readonly PageParts[]): (size: number) => number {
  const words = pages.flatMap((p) => p.words)
  const letters = new Map<number, number>()
  for (const w of words) letters.set(half(w.size), (letters.get(half(w.size)) ?? 0) + w.str.trim().length)
  const all = [...letters.values()].reduce((a, b) => a + b, 0)
  const body = [...letters].reduce((a, b) => (b[1] > a[1] ? b : a), [0, -1])[0]
  // Writing that makes up much of the text is no heading, however big.
  const larger = [...letters].filter(([s, n]) => s >= body * 1.15 && n < all * 0.25).map(([s]) => s).sort((a, b) => b - a)
  const levels = larger.filter((s, i) => i === 0 || larger[i - 1] - s > 0.75).slice(0, 4)
  return (size) => (!body || size < body * 1.13 ? 0 : levels.findIndex((s) => Math.abs(size - s) <= 0.8 || size > s) + 1)
}

const textOf = (p: Para) => p.runs.map((r) => r.text).join('')
const pattern = (p: Para) => `${p.runs[0]?.color ?? ''}|${textOf(p)}`.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

export interface OfficeDoc {
  pages: PageModel[]
  header?: Edge
  footer?: Edge
  firstPlain?: boolean
}

/** Takes what most pages repeat at one edge out of them. */
function takeEdge(pages: PageModel[], where: 'top' | 'foot'): { edge?: Edge; first: boolean } {
  const near = (p: PageModel, b: Block) => (where === 'top' ? b.y + b.h < p.height * 0.13 : b.y > p.height * 0.87)
  const candidate = (p: PageModel): { para: Para; band: Band } | null => {
    const band = where === 'top' ? p.bands[0] : p.bands.at(-1)
    if (!band || band.columns.length > 1) return null
    const b = where === 'top' ? band.columns[0].blocks[0] : band.columns[0].blocks.at(-1)
    return b?.kind === 'para' && b.from === b.to && near(p, b) ? { para: b, band } : null
  }
  const found = pages.map(candidate)
  const count = new Map<string, number>()
  for (const f of found) if (f) count.set(pattern(f.para), (count.get(pattern(f.para)) ?? 0) + 1)
  const [top, n] = [...count].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0] as [string, number])
  if (!top || n < 3 || n < pages.length * 0.6) return { first: false }
  const hits = found.map((f) => (f && pattern(f.para) === top ? f : null))
  const at = hits.findIndex(Boolean)
  const model = hits[at]!.para
  // The number that goes up by one from page to page is the page's own.
  const numbers = hits.map((h) => (h ? [...textOf(h.para).matchAll(/\d+/g)].map((m) => Number(m[0])) : null))
  const steps = numbers[at]!.map((v, k) => numbers.every((x, i) => !x || x[k] === v + i - at))
  const stays = numbers[at]!.map((v, k) => numbers.every((x) => !x || x[k] === v))
  const which = n > 1 ? steps.findIndex(Boolean) : -1
  // Word counts pages from one. A count that starts elsewhere, or a number that changes in some other way, stays on its page.
  if (which >= 0 && numbers[at]![which] !== at + 1) return { first: false }
  if (stays.some((s, k) => !s && k !== which)) return { first: false }
  let k = -1
  const runs: Run[] = model.runs.map((r) => ({ ...r, text: r.text.replace(/\d+/g, (d) => (++k === which ? PAGE_MARK : d)) }))
  for (const h of hits) if (h) h.band.columns[0].blocks = h.band.columns[0].blocks.filter((b) => b !== h.para)
  const page = pages[at]
  return { edge: { para: { ...model, runs }, gap: where === 'top' ? model.from - model.lead * 0.8 : page.height - model.to - model.lead * 0.3 }, first: !hits[0] }
}

/** Every page worked out, in order. */
export function buildDoc(parts: readonly PageParts[], { edges = true, ...options }: { plain?: boolean; /** Take what every page repeats at its top and foot out of the pages. */ edges?: boolean } = {}): OfficeDoc {
  // Pages that say which their headings are need no guessing, and those of one file say so together.
  const told = parts.map((p) => p.words.some((w) => w.role))
  const headed = parts.some((p) => p.words.some((w) => /^H[1-6]$/.test(w.role ?? '')))
  const size = headingLevels(parts.filter((_, i) => !headed || !told[i]))
  const level = (i: number) => (headed && told[i] ? () => 0 : size)
  const known = wordsOf(parts.flatMap((p) => p.words))
  const pages = parts.map((p, i) => modelPage(p, { level: level(i), known, ...options }))
  if (!edges) return { pages }
  const top = takeEdge(pages, 'top')
  const foot = takeEdge(pages, 'foot')
  return { pages, header: top.edge, footer: foot.edge, firstPlain: (!!top.edge || !!foot.edge) && (!top.edge || top.first) && (!foot.edge || foot.first) }
}
