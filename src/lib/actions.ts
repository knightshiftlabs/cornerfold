import { useStore } from './store'
import { runJob } from './engine'
import { ingestFiles } from './ingest'
import { plain } from './bytes'

/** Actions apply to the selection, or to everything when nothing is selected. */
export function targets() {
  const { pages, selected } = useStore.getState()
  return selected.size ? pages.filter((p) => selected.has(p.id)) : pages
}

export function baseName(pageList: { sourceId: string }[]) {
  const { sources } = useStore.getState()
  const ids = new Set(pageList.map((p) => p.sourceId))
  return ids.size === 1 ? sources[[...ids][0]].name : 'merged'
}

export function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([plain(bytes)], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export const message = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e)
  // The PDF engine's parser errors are unreadable; translate the common case.
  if (/parse|invalid object|xref/i.test(text)) return 'one of the files is damaged in a way Cornerfold can’t repair.'
  return text
}

export async function exportPdf() {
  const st = useStore.getState()
  const list = targets()
  if (st.busy || !list.length) return
  const base = baseName(list)
  const name = base === 'merged' ? 'merged.pdf' : `${base}-edited.pdf`
  st.setBusy('Exporting')
  try {
    const [file] = (await runJob('merge', list, name)).files
    download(file.bytes, file.name, 'application/pdf')
    st.notify(`Exported ${file.name}`)
  } catch (e) {
    st.notify(`Export failed: ${message(e)}`, { tone: 'error' })
  } finally {
    st.setBusy(null)
  }
}

export async function splitPages() {
  const st = useStore.getState()
  const list = targets()
  if (st.busy || !list.length) return
  if (list.length === 1) return exportPdf()
  st.setBusy('Splitting')
  try {
    const [file] = (await runJob('split', list, baseName(list))).files
    download(file.bytes, file.name, 'application/zip')
    st.notify(`Split into ${list.length} PDFs`)
  } catch (e) {
    st.notify(`Split failed: ${message(e)}`, { tone: 'error' })
  } finally {
    st.setBusy(null)
  }
}

export function deletePages(ids: Set<string>) {
  const st = useStore.getState()
  if (!ids.size) return
  st.remove(ids)
  st.notify(`Deleted ${ids.size} ${ids.size === 1 ? 'page' : 'pages'}`, {
    action: { label: 'Undo', run: () => useStore.getState().undo() },
  })
}

export const deleteSelected = () => deletePages(new Set(useStore.getState().selected))

export function rotateTargets(delta: number) {
  const st = useStore.getState()
  st.rotate(st.selected.size ? st.selected : new Set(st.pages.map((p) => p.id)), delta)
}

// The file picker's input stays in the page, hidden, until the picker closes. An input that is only made and
// clicked, never added to the page, has nothing holding on to it once this function returns, and Firefox and
// Safari can throw it away while the picker is still open, so the chosen files never arrive.
let picker: HTMLInputElement | null = null

/** Opens the bundled 3-page sample, so anyone can try every tool without handing over a real file. */
export async function openSample() {
  const { SAMPLE_PDF_BASE64 } = await import('./sampleData')
  const bytes = Uint8Array.from(atob(SAMPLE_PDF_BASE64), (c) => c.charCodeAt(0))
  await ingestFiles([new File([bytes], 'Cornerfold sample.pdf', { type: 'application/pdf' })])
}

export function pickFiles() {
  picker?.remove()
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = 'application/pdf,.pdf,image/*,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  input.hidden = true
  const done = () => {
    input.remove()
    if (picker === input) picker = null
  }
  input.onchange = () => {
    const files = input.files ? [...input.files] : []
    done()
    ingestFiles(files)
  }
  input.addEventListener('cancel', done)
  document.body.append(input)
  picker = input
  input.click()
}

export const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
export const MOD = isMac ? '⌘' : 'Ctrl'

export { formatBytes, parseSize } from './format'
