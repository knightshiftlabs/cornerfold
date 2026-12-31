// Edit text, from the page on screen: reads its lines, has the engine change one, and checks the result before keeping it.
import { throwIfCancelled } from './cancel'
import { changeTextInWorker, runJob } from './engine'
import { redactionsOf } from './marks'
import { onPage, openPdf, releaseSource } from './pdf'
import { newId, useStore, type Page, type Source } from './store'
import { readLines, type Line, type PageLines } from './textLines'

const linesIn = (source: Source, index: number): Promise<PageLines> =>
  onPage(source, index, async (page, OPS) => {
    const steps = await page.getOperatorList()
    return readLines(steps, OPS, page.getViewport({ scale: 1 }).transform, (id) => {
      try {
        return page.commonObjs.has(id) ? page.commonObjs.get(id) : null
      } catch {
        return null
      }
    })
  })

export interface Lines {
  lines: Line[]
  /** The page is a picture: a photo or a scan. */
  picture: boolean
}
export async function linesOn(page: Page, size: [number, number]): Promise<Lines> {
  const source = useStore.getState().sources[page.sourceId]
  if (source?.kind !== 'pdf') return { lines: [], picture: true }
  const read = await linesIn(source, page.index)
  // Lines under a black box stay out of it: they are gone from the export.
  const boxes = redactionsOf(page.marks).map((b) => ({ x: b.x * size[0], y: b.y * size[1], r: (b.x + b.w) * size[0], b: (b.y + b.h) * size[1] }))
  const lines = read.lines.filter((l) => !boxes.some((b) => l.x < b.r && l.x + l.w > b.x && l.y - l.size * 0.8 < b.b && l.y + l.size * 0.2 > b.y))
  return { lines, picture: !read.lines.length }
}

export type Edited = { status: 'ok'; missing: string[]; word: string; longer: number } | { status: 'same' } | { status: 'letters'; missing: string[] } | { status: 'cannot' }

const squeeze = (s: string) => s.replace(/\s+/g, '')
const whole = (lines: readonly Line[], but?: Line, to = '') => squeeze(lines.map((l) => (l === but ? to : l.text)).join(''))

export async function editLine(page: Page, line: Line, to: string): Promise<Edited> {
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
    const same = before.lines.filter((l) => l.text === line.text).sort((a, b) => Math.hypot(a.x - line.x, a.y - line.y) - Math.hypot(b.x - line.x, b.y - line.y))[0]
    if (!same) return { status: 'cannot' }
    throwIfCancelled()
    const out = await changeTextInWorker(bytes, { line: same, fonts: before.fonts, shows: before.shows, to })
    if (out.status !== 'ok') return out
    const source = await open(id, out.bytes)
    // Read again: the page must now say exactly what it did, but for this line.
    const after = await linesIn(source, 0)
    if (whole(after.lines) !== whole(before.lines, same, to)) return { status: 'cannot' }
    throwIfCancelled()
    // The page may have been taken away or changed meanwhile.
    if (!useStore.getState().pages.some((p) => p.id === page.id && p.sourceId === page.sourceId && p.index === page.index)) return { status: 'cannot' }
    opened.splice(opened.indexOf(id), 1)
    useStore.getState().swapPages([source], { [page.id]: { sourceId: id, index: 0 } })
    const word = to.split(/\s+/).filter((w) => out.missing.some((c) => w.includes(c))).join(' ')
    return { status: 'ok', missing: out.missing, longer: out.longer, word }
  } finally {
    for (const key of opened) releaseSource(key)
  }
}
