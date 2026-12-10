// Shareable tool links: cornerfold.org/sign, /redact and the rest open the app with that tool in mind. The page needs
// a file first, so the link shows a line saying what to pick, and the tool opens as soon as a file is loaded.
// public/_redirects serves the app for exactly these paths (anything else gets the real 404 page), and
// tests/routes.test.ts keeps that file in step with this list.
import { useStore } from './store'

export interface Route {
  path: string
  /** The line shown on the start screen. */
  hint: string
  /** The page title, for tabs and bookmarks. */
  title: string
  /** What happens once a file is loaded. */
  open?: () => void
}

const openSign = () => {
  const st = useStore.getState()
  useStore.setState({ tool: 'sign', previewPage: st.pages.find((p) => st.selected.has(p.id))?.id ?? st.pages[0]?.id ?? null })
}

let wantsRedact = false
/** True once if the link was /redact, so the Sign panel opens straight into Find and redact. */
export const takeRedactIntent = () => {
  const v = wantsRedact
  wantsRedact = false
  return v
}

export const ROUTES: Route[] = [
  { path: '/merge', title: 'Merge PDFs on your device', hint: 'Merge PDFs: choose two or more files and they are joined in the order you pick.' },
  { path: '/split', title: 'Split a PDF on your device', hint: 'Split a PDF: choose a file, then split it by page or range.', open: () => useStore.getState().openTool('split') },
  { path: '/compress', title: 'Compress a PDF on your device', hint: 'Compress a PDF: choose a file, then pick a size.', open: () => useStore.getState().setCompressOpen(true) },
  { path: '/sign', title: 'Sign a PDF on your device', hint: 'Sign a PDF: choose a file, then draw or type your signature.', open: openSign },
  {
    path: '/redact',
    title: 'Redact a PDF on your device',
    hint: 'Redact a PDF: choose a file, then black out what must not be seen.',
    open: () => {
      wantsRedact = true
      openSign()
    },
  },
  { path: '/ocr', title: 'Read text in scanned PDFs on your device', hint: 'Read text in scans: choose a scanned PDF or photos, and the text is recognised on your device.', open: () => useStore.getState().openTool('ocr') },
  { path: '/protect', title: 'Password-protect a PDF on your device', hint: 'Protect a PDF: choose a file, then set a password.', open: () => useStore.getState().openTool('protect') },
]

export const routeFor = (pathname: string) => ROUTES.find((r) => r.path === pathname.replace(/\/+$/, '')) ?? null

// The link this tab was opened with, until a file has been loaded and its tool opened.
let pending: Route | null = typeof location === 'undefined' ? null : routeFor(location.pathname)
if (pending && typeof document !== 'undefined') document.title = `${pending.title} | Cornerfold`

export const pendingRoute = () => pending

/** Called once the first file is in: opens the tool the link named, and tidies the address back to "/". */
export function openPendingRoute() {
  const route = pending
  if (!route) return
  pending = null
  history.replaceState(null, '', '/')
  document.title = 'Cornerfold: PDF tools that never see your files'
  route.open?.()
}
