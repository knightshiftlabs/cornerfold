// Redaction. A box drawn over text only hides it: the text is still in the file, and anyone can select, search or
// copy it. So a redacted page is not drawn over: it is turned into a picture with the boxes burned into the pixels,
// and that picture replaces the page. What was under a box is then in no layer of the result. The words nowhere near
// a box are written back over the picture as invisible text (findText.ts, wordsClear), so the rest of the page can
// still be searched, selected and copied; a whole line of text is left out if any of it comes near a box.
//
// What was added in Cornerfold itself (typed text, signatures, ticks, form answers) is drawn onto the page first, and
// the boxes are burned in over all of it. Drawing those things afterwards, on top of the finished picture, would leave
// text that was typed and then covered lying on the black, where it can't be seen but can still be copied.
//
// This happens in one place that every export passes through (`withRedactions`, called by the engine and by saving
// pages as images), so there is no way to export a redacted page without it. The export engine also refuses a
// redaction that reaches it (markDraw.ts), which is the last line of defence.
import { throwIfCancelled } from './cancel'
import { forgetSources, otherViewsOf, runJob } from './engine'
import { hasRedactions, redactionsOf, type Mark } from './marks'
import { placeImage } from './paper'
import { clearWords, openPdf, pdfPageSize, releaseSource, renderRedacted } from './pdf'
import { boxesOnPhoto, type Box } from './redactGeometry'
import { newId, useStore, type Page, type Source } from './store'

const CACHE_SIZE = 16
/** Finished pictures, so changing an export option does not draw every redacted page again. Oldest first. */
const cache = new Map<string, Source>()

const sha = async (text: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** About how much of a page a note's sign takes up, for telling whether a box covers it. */
const [SIGN_W, SIGN_H] = [0.035, 0.025]
/**
 * What is still a thing of its own on a page that became a picture. Places to fill in stay places to fill in; a name read
 * off the page could be words now covered, so it isn't kept. Notes stay notes, but for the ones under a box.
 */
function keptOf(marks: Mark[] | undefined) {
  const boxes = redactionsOf(marks)
  const kept = (marks ?? []).flatMap((m): Mark[] => {
    if (m.kind === 'field') return m.read ? [{ ...m, name: 'Field', option: m.option && 'Option' }] : [m]
    return m.kind === 'note' && !boxes.some((b) => b.x < m.x + SIGN_W && b.x + b.w > m.x && b.y < m.y + SIGN_H && b.y + b.h > m.y) ? [m] : []
  })
  return kept.length ? kept : undefined
}

export const needsRedacting = (pages: readonly Page[]) => pages.some((p) => hasRedactions(p.marks))

async function flatten(page: Page, source: Source): Promise<Source> {
  const { paper, fieldValues } = useStore.getState()
  const boxes = redactionsOf(page.marks)
  const added = (page.marks ?? []).filter((m) => m.kind !== 'redact' && m.kind !== 'field' && m.kind !== 'note')
  const answers = source.kind === 'pdf' && Object.keys(fieldValues[source.id] ?? {}).length ? fieldValues[source.id] : null
  const key = JSON.stringify([source.id, page.index, boxes, source.kind === 'image' ? paper : null, added, answers])
  const id = `redacted-${await sha(key)}`
  const hit = cache.get(id)
  if (hit) {
    cache.delete(id) // most recently used goes to the back
    cache.set(id, hit)
    return hit
  }
  const made = await (added.length || answers ? withAdditions(page, added, (whole) => picture(id, whole, 0, boxes)) : picture(id, source, page.index, boxes))
  cache.set(id, made)
  while (cache.size > CACHE_SIZE) {
    const [oldest] = cache.keys()
    cache.delete(oldest)
    forgetSources([oldest])
  }
  return made
}

/** The page as a picture with the boxes burned in, and the words well clear of them to write back over it. */
async function picture(id: string, source: Source, index: number, boxes: Box[]): Promise<Source> {
  let pointSize: [number, number] | undefined
  let onPicture = boxes
  let words: Source['words']
  if (source.kind === 'pdf') {
    pointSize = await pdfPageSize(source, index)
    words = await clearWords(source, index, boxes)
  } else {
    // A photo sits on the page chosen for photos; the boxes were placed on that page, so map them onto the photo.
    const { page: size, box } = placeImage((source.width ?? 1) * 0.75, (source.height ?? 1) * 0.75, useStore.getState().paper)
    onPicture = boxesOnPhoto(boxes, size, box)
  }
  const { bytes, width, height } = await renderRedacted(source, index, onPicture)
  return { id, name: source.name, kind: 'image', mime: 'image/jpeg', bytes, pageCount: 1, width, height, ...(pointSize ? { pointSize } : {}), ...(words?.length ? { words } : {}) }
}

/** Uses a one-page PDF of the page with everything added in Cornerfold already part of it, and then lets it go. */
async function withAdditions<T>(page: Page, added: Mark[], use: (whole: Source) => Promise<T>): Promise<T> {
  // No redactions are passed on, so this can't come round to here again.
  const { bytes } = (await runJob('merge', [{ ...page, rotation: 0, marks: added }], 'page')).files[0]
  const id = newId()
  try {
    await openPdf(id, bytes)
    return await use({ id, name: 'page', kind: 'pdf', bytes, pageCount: 1 })
  } finally {
    releaseSource(id)
  }
}

/**
 * These pages with every redacted page replaced by its flattened picture, which has everything added to it burned in,
 * and the sources to use for them. Pages without redactions come back untouched.
 */
export async function withRedactions(pages: Page[]): Promise<{ pages: Page[]; sources: Record<string, Source> }> {
  if (!needsRedacting(pages)) return { pages, sources: { ...useStore.getState().sources } }
  // A page that is another view of something on a redacted one still holds what was covered there, out of sight.
  const views = new Set<Page>()
  for (const id of new Set(pages.filter((p) => hasRedactions(p.marks)).map((p) => p.sourceId))) {
    if (useStore.getState().sources[id].kind !== 'pdf') continue
    const of = pages.filter((p) => p.sourceId === id)
    const rest = of.filter((p) => !hasRedactions(p.marks))
    if (!rest.length) continue
    const found = await otherViewsOf(rest, [...new Set(of.filter((p) => hasRedactions(p.marks)).map((p) => p.index))])
    for (const p of rest) if (found.includes(p.index)) views.add(p)
  }
  const sources = { ...useStore.getState().sources }
  const out: Page[] = []
  for (const p of pages) {
    if (!hasRedactions(p.marks) && !views.has(p)) {
      out.push(p)
      continue
    }
    throwIfCancelled()
    const flat = await flatten(p, sources[p.sourceId])
    sources[flat.id] = flat
    out.push({ ...p, sourceId: flat.id, index: 0, marks: keptOf(p.marks) })
  }
  return { pages: out, sources }
}
