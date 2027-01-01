// Edit text, from the page on screen: reads its lines, has the engine change one, and checks the result before keeping it.
import { throwIfCancelled } from './cancel'
import { changeTextInWorker, runJob } from './engine'
import { redactionsOf } from './marks'
import { fontsOf } from './pageFonts'
import { onPage, openPdf, releaseSource } from './pdf'
import { newId, useStore, type Page, type Source } from './store'
import { asAsked, type Change } from './textCheck'
import { readLines, type Line, type PageLines } from './textLines'

const linesIn = (source: Source, index: number): Promise<PageLines> =>
  onPage(source, index, async (page, OPS) => {
    const steps = await page.getOperatorList()
    return readLines(steps, OPS, page.getViewport({ scale: 1 }).transform, await fontsOf(page, steps, OPS))
  })

export interface Lines {
  lines: Line[]
  fonts: PageLines['fonts']
  /** The page is a picture: a photo or a scan. */
  picture: boolean
}
export async function linesOn(page: Page, size: [number, number]): Promise<Lines> {
  const source = useStore.getState().sources[page.sourceId]
  if (source?.kind !== 'pdf') return { lines: [], fonts: {}, picture: true }
  const read = await linesIn(source, page.index)
  // Lines under a black box stay out of it: they are gone from the export.
  const boxes = redactionsOf(page.marks).map((b) => ({ x: b.x * size[0], y: b.y * size[1], r: (b.x + b.w) * size[0], b: (b.y + b.h) * size[1] }))
  const lines = read.lines.filter((l) => !boxes.some((b) => l.x < b.r && l.x + l.w > b.x && l.y - l.size * 0.8 < b.b && l.y + l.size * 0.2 > b.y))
  return { lines, fonts: read.fonts, picture: !read.lines.length }
}

/** What a line is now and where it stands, to find it again on the changed page. */
export type Place = Pick<Line, 'text' | 'x' | 'y'>
export type Edited = { status: 'ok'; missing: string[]; word: string; longer: number; standard?: boolean; lines: Place[] } | { status: 'same' } | { status: 'letters'; missing: string[] } | { status: 'cannot' }
/** Changes some lines of a page, all in the same way. */
export async function editLines(page: Page, lines: readonly Line[], { to, style }: Change): Promise<Edited> {
  // A file of just this page, as it is in an export, but without its marks and added turn, which stay on the page itself.
  const bytes = (await runJob('merge', [{ ...page, rotation: 0, marks: undefined }], 'edit')).files[0].bytes
  const { sources } = useStore.getState()
  const id = newId()
  const opened: string[] = []
  const open = async (key: string, b: Uint8Array): Promise<Source> => {
    opened.push(key)
    const doc = await openPdf(key, b)
    return { id: key, name: sources[page.sourceId].name, kind: 'pdf', bytes: b, pageCount: doc.numPages }
  }
  try {
    const before = await linesIn(await open(`${id}:before`, bytes), 0)
    const same = lines.map((line) => before.lines.filter((l) => l.text === line.text).sort((a, b) => Math.hypot(a.x - line.x, a.y - line.y) - Math.hypot(b.x - line.x, b.y - line.y))[0])
    if (!same.length || same.some((l) => !l) || new Set(same).size < same.length) return { status: 'cannot' }
    throwIfCancelled()
    const out = await changeTextInWorker(bytes, { lines: same, fonts: before.fonts, shows: before.shows, view: before.view, to, style })
    if (out.status !== 'ok') return out
    const source = await open(id, out.bytes)
    // Read again, and kept only if it is right.
    if (!asAsked(before, await linesIn(source, 0), same, { to, style })) return { status: 'cannot' }
    throwIfCancelled()
    // The page may have been taken away or changed meanwhile.
    if (!useStore.getState().pages.some((p) => p.id === page.id && p.sourceId === page.sourceId && p.index === page.index)) return { status: 'cannot' }
    opened.splice(opened.indexOf(id), 1)
    useStore.getState().swapPages([source], { [page.id]: { sourceId: id, index: 0 } })
    const word = (to ?? '').split(/\s+/).filter((w) => out.missing.some((c) => w.includes(c))).join(' ')
    return { status: 'ok', missing: out.missing, longer: out.longer, standard: out.standard, word, lines: to === '' ? [] : same.map((l) => ({ text: to ?? l.text, x: l.x + (style?.dx ?? 0), y: l.y + (style?.dy ?? 0) })) }
  } finally {
    for (const key of opened) releaseSource(key)
  }
}
