import { useStore } from './store'
import { DAMAGED } from './fileTrouble'
import { runJob } from './engine'
import { ingestFiles } from './ingest'
import { plain } from './bytes'
import { hasRedactions } from './marks'
import { canShare, share } from './share'

/** Actions apply to the selection, or to everything when nothing is selected. */
export function targets() {
  const { pages, selected } = useStore.getState()
  return selected.size ? pages.filter((p) => selected.has(p.id)) : pages
}

// Takes personal numbers out of a file's name (personal.ts). It comes with Fill and sign, the only place a redaction can
// be made, so the first download doesn't carry it. If it were ever missing, the name is left out altogether.
let cleanName = (_name: string) => 'redacted'
export const setNameCleaner = (clean: (name: string) => string) => void (cleanName = clean)

/**
 * What to call an export: after its file, or "merged" when it comes from several. Once anything in the file is redacted,
 * without the personal numbers its name may hold: "aadhaar 2345 6789 0124.pdf" would give away what the box covers.
 */
export function baseName(pageList: { sourceId: string }[]) {
  const { sources, pages } = useStore.getState()
  const ids = new Set(pageList.map((p) => p.sourceId))
  if (ids.size !== 1) return 'merged'
  const [id] = ids
  const { name } = sources[id]
  return pages.some((p) => p.sourceId === id && hasRedactions(p.marks)) ? cleanName(name) : name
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

/** Saves a file and says so, with a button to hand it on to another app where the device has a way to do that. */
export function saveAndSay(bytes: Uint8Array, name: string, type: string, text: string) {
  download(bytes, name, type)
  const { notify } = useStore.getState()
  const pass = () => share(bytes, name, type).catch(() => notify('This device didn’t take the file. It is saved, so you can send it from there.', { tone: 'error' }))
  notify(text, canShare(name, type) ? { action: { label: 'Share', run: () => void pass() } } : undefined)
}

export const message = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e)
  // What the PDF engine says about a file it can't follow is no use to anyone; say what it means.
  if (DAMAGED.test(text)) return 'one of the files is damaged in a way Cornerfold can’t repair.'
  return text
}

export async function exportPdf() {
  const st = useStore.getState()
  const list = targets()
  if (st.busy || !list.length) return
  const base = baseName(list)
  const name = base === 'merged' ? 'merged.pdf' : `${base}-edited.pdf`
  st.setBusy('Exporting')
  useStore.setState({ exporting: 0 })
  try {
    const [file] = (await runJob('merge', list, name, undefined, (exporting) => useStore.setState({ exporting }))).files
    saveAndSay(file.bytes, file.name, 'application/pdf', `Exported ${file.name}`)
    useStore.setState({ exporting: 'saved' })
    setTimeout(() => useStore.getState().exporting === 'saved' && useStore.setState({ exporting: null }), 1800)
  } catch (e) {
    st.notify(`Export failed: ${message(e)}`, { tone: 'error' })
    useStore.setState({ exporting: null })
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
  input.accept = `application/pdf,.pdf,${PICTURES},${OFFICE}`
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

/**
 * The pictures a file picker offers. Windows and Linux don't count HEIC among a browser's pictures, so it is named; an
 * iPhone turns its photos into JPEGs itself as long as it isn't.
 */
export const PICTURES = /iP(hone|ad|od)|Mac/.test(navigator.userAgent) ? 'image/*' : 'image/*,.heic,.heif'
const TYPE = 'application/vnd.openxmlformats-officedocument.'
/** Word, Excel and PowerPoint files and saved web pages, by name and by type: some phones only go by the type. */
const OFFICE = `.docx,.docm,.dotx,.xlsx,.xlsm,.xltx,.pptx,.pptm,.ppsx,.potx,${TYPE}wordprocessingml.document,${TYPE}spreadsheetml.sheet,${TYPE}presentationml.presentation,${TYPE}presentationml.slideshow,.html,.htm,.xhtml,.mhtml,.mht,text/html,multipart/related`

export const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
export const MOD = isMac ? '⌘' : 'Ctrl'

export { formatBytes, parseSize } from './format'
