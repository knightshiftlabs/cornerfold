// Save for archiving (PDF/A): the export as it would be, looked over and put right by the engine (archive.ts), with the
// pages that can't be put right drawn as pictures, their words laid over them so that they can still be searched.
import { baseName, targets } from './actions'
import type { Archived, Face, Reason } from './archive'
import { throwIfCancelled } from './cancel'
import { archiveInWorker, forgetSources, mergeWith, runJob } from './engine'
import { clearWords, openPdf, pdfPageSize, releaseSource, renderRedacted } from './pdf'
import { standardFont } from './platform'
import { newId, useStore, type Page, type Source } from './store'

export interface ArchiveResult {
  name: string
  bytes: Uint8Array
  pages: number
  /** Pages that went in as pictures, by why. */
  pictures: Partial<Record<Reason, number>>
  /** Fonts that weren't in the file, and now are. */
  fonts: boolean
}

export async function toArchiveFile(): Promise<ArchiveResult | null> {
  const st = useStore.getState()
  const list = targets()
  if (st.busy || !list.length) return null
  st.setBusy('Getting the pages ready')
  const made: string[] = []
  try {
    const name = baseName(list)
    const plain = (await runJob('merge', list, name, { flatten: true })).files[0].bytes
    const fonts: Partial<Record<Face, Uint8Array>> = {}
    const look = async (bytes: Uint8Array): Promise<Archived> => {
      throwIfCancelled()
      const out = await archiveInWorker(bytes, fonts)
      if (out.status !== 'fonts') return out
      const { FACE_FILES } = await import('./archive')
      for (const f of out.faces) fonts[f] = await standardFont(FACE_FILES[f])
      return archiveInWorker(bytes, fonts)
    }
    useStore.getState().setBusy('Looking the pages over')
    let out = await look(plain)
    const pictures: ArchiveResult['pictures'] = {}
    if (out.status === 'pictures') {
      const id = newId()
      made.push(id)
      const doc = await openPdf(id, plain)
      const whole: Source = { id, name, kind: 'pdf', bytes: plain, pageCount: doc.numPages }
      const sources: Record<string, Source> = { [id]: whole }
      const pages: Page[] = Array.from({ length: doc.numPages }, (_, index) => ({ id: `${id}-${index}`, sourceId: id, index, rotation: 0 }))
      for (const [n, { index, why }] of out.pages.entries()) {
        throwIfCancelled()
        useStore.getState().setBusy(`Drawing page ${n + 1} of ${out.pages.length}`)
        pictures[why] = (pictures[why] ?? 0) + 1
        const { bytes, width, height } = await renderRedacted(whole, index, [])
        const words = await clearWords(whole, index, [])
        const key = `${id}-picture-${index}`
        made.push(key)
        sources[key] = { id: key, name, kind: 'image', mime: 'image/jpeg', bytes, pageCount: 1, width, height, pointSize: await pdfPageSize(whole, index), ...(words.length ? { words } : {}) }
        pages[index] = { ...pages[index], sourceId: key, index: 0 }
      }
      useStore.getState().setBusy('Putting it together')
      out = await look((await mergeWith(pages, sources, name)).files[0].bytes)
    }
    throwIfCancelled()
    if (out.status === 'size') throw new Error('A page is larger or smaller than PDF/A allows.')
    if (out.status !== 'ok') throw new Error('These pages can’t be made into a PDF/A.')
    return { name: `${name} (PDF-A).pdf`, bytes: out.bytes, pages: list.length, pictures, fonts: Object.keys(fonts).length > 0 }
  } finally {
    forgetSources(made)
    for (const id of made) if (!id.includes('-picture-')) releaseSource(id)
    useStore.getState().setBusy(null)
  }
}

const WHY: Record<Reason, string> = { font: 'uses a font that isn’t in the file', colour: 'uses printing colours (CMYK)', other: 'holds something PDF/A doesn’t allow' }
/** What to know about the file that was made. */
export function describeArchive(r: ArchiveResult): string[] {
  const out = (Object.entries(r.pictures) as [Reason, number][]).map(([why, n]) => `${n === 1 ? 'One page' : `${n} pages`} ${n === 1 ? WHY[why] : WHY[why].replace('uses', 'use').replace('holds', 'hold')}, so ${n === 1 ? 'it' : 'they'} went in as ${n === 1 ? 'a picture' : 'pictures'}. The words can still be searched and copied.`)
  if (r.fonts) out.push('Standard fonts that weren’t in the file are now part of it, as free ones of the same widths.')
  return out
}
