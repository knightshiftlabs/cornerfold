import './lib/trustedStart' // first: see the file
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { loadPdfEngine, releaseSource } from './lib/pdf'
import { forgetSources, getWorker } from './lib/engine'
import { onRelease, useStore } from './lib/store'
import { startPrefs } from './lib/prefs'
import { startUpdates } from './lib/updates'
import { SINGLE } from './lib/platform'
import { startOpenWith } from './lib/openWith'
import { ingestFiles } from './lib/ingest'
import { warmUpSoon } from './lib/warm'

startPrefs()
// The one-file build has no server and no newer version to ask about.
if (!SINGLE) startUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

startOpenWith(
  (files) => void ingestFiles(files),
  () => useStore.getState().notify('A file couldn’t be opened from its folder. Add it with Choose files instead.', { tone: 'error' }),
)

// Free memory for files that no page or undo step uses any more.
onRelease((ids) => {
  ids.forEach(releaseSource)
  forgetSources(ids)
})

// Start both PDF engines before they are needed (src/lib/warm.ts says when). The first drop then feels instant, and
// the engines are already in memory if a new version is deployed while this tab stays open.
warmUpSoon(() => {
  loadPdfEngine().catch(() => {})
  getWorker()
})

// If a newer deploy replaced code this tab still needs, say so plainly instead of failing quietly.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  useStore.getState().notify('Cornerfold was updated while this tab was open. Reload to keep going.', {
    tone: 'error',
    action: { label: 'Reload', run: () => location.reload() },
  })
})
