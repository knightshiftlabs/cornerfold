// Every tool, with a page of its own: cornerfold.org/merge, /ocr, /compare and the rest. The start page lists them all,
// and each address opens the app with that tool in mind. The page needs a file first, so it says what to pick, and the
// tool opens as soon as a file is loaded.
//
// The addresses, names and words are in src/lib/toolPages.ts. The build writes one HTML page per tool from it, with
// that tool's title and description (vite.config.ts); public/_redirects serves those pages at the short addresses;
// the service worker treats the same addresses as the app; the sitemap lists them. tests/routes.test.ts keeps all
// of those in step with the list.
import { useSyncExternalStore } from 'react'
import { useStore } from './store'
import { TOOL_PAGES, type ToolPage } from './toolPages'
export { GROUPS, type Group } from './toolPages'

export interface Route extends ToolPage {
  /** What happens once a file is loaded. */
  open?: () => void
  /** For a tool that makes its own pages, so it starts with no file: what its button does instead of asking for one. */
  start?: () => void
}

const openSign = () => {
  const st = useStore.getState()
  useStore.setState({ tool: 'sign', previewPage: st.pages.find((p) => st.selected.has(p.id))?.id ?? st.pages[0]?.id ?? null })
}
const openForm = () => {
  openSign()
  useStore.setState({ tool: 'form' })
}
const openAsk = () => {
  openSign()
  useStore.setState({ tool: 'ask' })
}
const openEdit = () => {
  openSign()
  useStore.setState({ tool: 'edit' })
}
const tool = (name: Parameters<ReturnType<typeof useStore.getState>['openTool']>[0]) => () => useStore.getState().openTool(name)

export type Finding = 'words' | 'numbers'
let wantsFinding: Finding | null = null
/** Which finder the Sign panel should open into, once: for /redact and /mask-aadhaar. */
export const takeRedactIntent = () => {
  const v = wantsFinding
  wantsFinding = null
  return v
}

let wantsMarkdown = false
/** True once if the link was /pdf-to-markdown, so the text panel opens with Markdown chosen. */
export const takeMarkdownIntent = () => {
  const v = wantsMarkdown
  wantsMarkdown = false
  return v
}

const OPENERS: Record<string, () => void> = {
  '/split': tool('split'),
  // Loaded when used: it draws pages, which the start page doesn't need.
  '/remove-blank-pages': () => void import('./pageTools').then((m) => m.selectBlankPages()),
  '/crop': tool('layout'),
  '/sign': openSign,
  '/redact': () => {
    wantsFinding = 'words'
    openSign()
  },
  '/mask-aadhaar': () => {
    wantsFinding = 'numbers'
    openSign()
  },
  '/page-numbers': tool('numbers'),
  '/header-footer': tool('bands'),
  '/add-text': openSign,
  '/digital-signature': tool('certify'),
  '/check-signatures': tool('signatures'),
  '/highlight': openSign,
  '/edit-text': openEdit,
  '/make-form': openForm,
  '/request-signatures': openAsk,
  '/watermark': tool('watermark'),
  '/metadata': tool('details'),
  '/compress': () => useStore.getState().setCompressOpen(true),
  '/protect': tool('protect'),
  '/pdf-to-jpg': tool('images'),
  '/pdf-to-word': tool('word'),
  '/pdf-to-excel': tool('excel'),
  '/pdf-to-pdfa': tool('archive'),
  '/pdf-to-powerpoint': tool('powerpoint'),
  '/pdf-to-text': tool('text'),
  '/extract-images': tool('pictures'),
  '/ocr': tool('ocr'),
  '/clean-scans': tool('clean'),
  '/flatten-photo': tool('flatten'),
  '/pages-per-sheet': tool('sheets'),
  '/pdf-to-markdown': () => {
    wantsMarkdown = true
    useStore.getState().openTool('text')
  },
  '/compare': tool('compare'),
}

/** Tools that make pages rather than work on them. They start when chosen, and have nothing to open afterwards. */
const STARTERS: Record<string, () => void> = {
  '/scan': tool('scan'),
}

export const ROUTES: Route[] = TOOL_PAGES.map((page) => ({ ...page, open: OPENERS[page.path], start: STARTERS[page.path] }))

export const routeFor = (pathname: string) => ROUTES.find((r) => r.path === pathname.replace(/\/+$/, '')) ?? null

const START_TITLE = 'Cornerfold: PDF tools that never see your files'

// The tool this tab was opened for (by its address, or by choosing it on the start page), until a file has been
// loaded and its tool opened.
let pending: Route | null = typeof location === 'undefined' ? null : routeFor(location.pathname)
const listeners = new Set<() => void>()
const setPending = (route: Route | null) => {
  pending = route
  if (typeof document !== 'undefined') document.title = route ? `${route.title} | Cornerfold` : START_TITLE
  listeners.forEach((l) => l())
}
if (pending) setPending(pending)

export const pendingRoute = () => pending

/** The tool the start page is showing, kept current as it changes. */
export const usePendingRoute = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => pending,
  )

/** Pages served from disk (the one-file copy) can't change their address, so only the tool in mind changes there. */
const canMove = () => typeof location !== 'undefined' && location.protocol.startsWith('http')

/** A tool chosen on the start page: its page is shown, at its own address, ready for a file. */
export function chooseRoute(route: Route) {
  if (canMove() && location.pathname !== route.path) history.pushState(null, '', route.path)
  setPending(route)
}

// Back and Forward move between the start page and tool pages, while no file is loaded.
if (typeof window !== 'undefined')
  window.addEventListener('popstate', () => {
    if (!useStore.getState().pages.length) setPending(routeFor(location.pathname))
  })

/** Back to the start page and its list of every tool. */
export function chooseStart() {
  if (canMove() && location.pathname !== '/') history.pushState(null, '', '/')
  setPending(null)
}

/** Called once the first file is in: opens the tool the page named, and tidies the address back to "/". */
export function openPendingRoute() {
  const route = pending
  if (!route) return
  if (canMove()) history.replaceState(null, '', '/')
  setPending(null)
  route.open?.()
}
