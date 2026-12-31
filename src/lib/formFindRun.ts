// Runs the finder of blanks (formFind.ts) on the pages that are open, and names fields put there by hand.
import { throwIfCancelled } from './cancel'
import { findBlanks, nameFor } from './formFind'
import type { FieldMark, FieldType } from './marks'
import { readParts, type ReadPage } from './pageParts'
import { measureText, onPage, pageFields } from './pdf'
import { newId, useStore, type Page } from './store'

/** Read once for each page while it is worked on: reading a long, full page takes a moment. */
const read = new Map<string, Promise<ReadPage | null>>()
function partsOf(page: Page) {
  const key = `${page.sourceId}:${page.index}`
  let parts = read.get(key)
  if (!parts) {
    const source = useStore.getState().sources[page.sourceId]
    parts = source?.kind === 'pdf' ? onPage(source, page.index, (p, OPS) => readParts(p, OPS)).catch(() => null) : Promise.resolve(null)
    read.set(key, parts)
    if (read.size > 12) read.delete(read.keys().next().value!)
  }
  return parts
}

export interface Blanks {
  added: Record<string, FieldMark[]>
  count: number
  /** Pages that are pictures, such as scans: they have no lines or words to go by. */
  pictures: number
  pages: number
}

export async function blanksOn(pages: readonly Page[]): Promise<Blanks> {
  const out: Blanks = { added: {}, count: 0, pictures: 0, pages: pages.length }
  for (const page of pages) {
    throwIfCancelled()
    const source = useStore.getState().sources[page.sourceId]
    const parts = await partsOf(page)
    // Read turned round, its places would not be where they are seen.
    if (!parts || parts.rotation || (!parts.words.length && !parts.rules.length)) {
      if (!parts || parts.pictures.length || parts.hidden) out.pictures++
      continue
    }
    if (parts.hidden) out.pictures++
    const [W, H] = [parts.width, parts.height]
    const taken = [...(await pageFields(source, page.index)), ...(page.marks ?? []).filter((m) => m.kind === 'field')].map((f) => ({ x: f.x * W, y: f.y * H, w: f.w * W, h: f.h * H }))
    const blanks = findBlanks(parts, taken, (s) => measureText(s, {}))
    if (!blanks.length) continue
    out.added[page.id] = blanks.map(({ x, y, w, h, ...b }) => ({ ...b, id: newId(), kind: 'field', read: true, x: x / W, y: y / H, w: w / W, h: h / H }))
    out.count += blanks.length
  }
  return out
}

export function describeBlanks({ count, pictures, pages }: Blanks) {
  const scans = pictures ? ` ${pictures === pages ? (pages === 1 ? 'This page is a picture, such as a scan' : 'These pages are pictures, such as scans') : `${pictures} ${pictures === 1 ? 'page is a picture' : 'pages are pictures'}, such as ${pictures === 1 ? 'a scan' : 'scans'}`}, so there are no lines to go by: place the fields yourself.` : ''
  if (!count) return `No blanks were found.${scans || ' Pick a kind of field and place it yourself.'}`
  return `Added ${count} ${count === 1 ? 'field' : 'fields'}. Look them over: remove what isn’t a blank, and check the names.${scans}`
}

/** What the words beside a place say it is for, for a field put there by hand. */
export async function nameNear(page: Page, [W, H]: readonly [number, number], at: { x: number; y: number; w: number; h: number }, type: FieldType) {
  const parts = await partsOf(page)
  if (!parts || parts.rotation) return ''
  return nameFor(parts, { x: at.x * W, y: at.y * H, w: at.w * W, h: at.h * H }, type)
}
