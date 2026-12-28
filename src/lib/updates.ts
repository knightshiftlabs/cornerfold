import { create } from 'zustand'
import { registerSW } from './registerSW'
import { useStore } from './store'

/**
 * Getting a new version to the person who has Cornerfold open. The site keeps a copy of itself in the browser
 * so it works offline; that copy is replaced in the background when a new version is deployed, but the page already
 * on screen keeps running the old code until it is reloaded. So: when a new version is ready, reload at once if
 * nothing would be lost, and otherwise ask, because files only live in the open tab and a reload closes them.
 */
interface UpdateState {
  /** A new version is ready and waiting for the person to say when. */
  ready: boolean
  /** The live site has a newer version than this page (from version.json), whether or not it is downloaded yet. */
  behind: boolean
  /** That newer version's number, when known. */
  latest: string | null
  /** Reloads into the new version. */
  apply: () => void
  later: () => void
}

export const useUpdate = create<UpdateState>((set) => ({ ready: false, behind: false, latest: null, apply: () => {}, later: () => set({ ready: false, behind: false }) }))

/** This page's build, written into it by the build (vite.config.ts). Not there in the one-file copy, which has no site. */
export const pageBuild = () => (typeof document === 'undefined' ? null : (document.querySelector?.('meta[name="cornerfold-build"]')?.getAttribute('content') ?? null))

/** True once the live site has been seen to run this very build. */
let current = false
let findUpdate = () => {}

/**
 * Asks the live site which build it runs (version.json, never from a cache) and compares it with this page's. When
 * the page is behind, the update bar says so at once, instead of waiting until the new version has downloaded.
 */
let getter: typeof fetch | null = null
export async function checkLatest(get: typeof fetch = getter ?? fetch) {
  getter = get
  const mine = pageBuild()
  if (!mine || !navigator.onLine) return
  try {
    const res = await get('/version.json', { cache: 'no-store' })
    if (!res.ok) return
    const live = (await res.json()) as { version?: unknown; build?: unknown }
    if (typeof live.build !== 'string') return
    current = live.build === mine
    if (current) return useUpdate.setState({ behind: false, latest: null })
    useUpdate.setState({ behind: true, latest: typeof live.version === 'string' ? live.version : null })
    findUpdate()
    // With nothing open, reloading loses nothing, and the page comes fresh from the site. Once only for each new
    // build, in case the copy in charge of this tab is an older one that still answers from its own store.
    if (canReloadUnasked(useStore.getState()) && once(live.build)) void reloadPage()
  } catch {
    // Offline, or the site is unreachable: nothing to say.
  }
}

/**
 * While a release spreads, one server can answer with the new build and the next with the old one. A page that reloaded
 * for each answer would never stop, so it does so by itself only this often; in between, the bar offers it.
 */
export const RELOAD_GAP_MS = 5 * 60_000
const once = (build: string) => {
  try {
    const [last, when] = (sessionStorage.getItem('cornerfold.reloadedFor') ?? '').split(' ')
    const since = Date.now() - Number(when)
    if (last === build || (since >= 0 && since < RELOAD_GAP_MS)) return false
    sessionStorage.setItem('cornerfold.reloadedFor', `${build} ${Date.now()}`)
    return true
  } catch {
    return false
  }
}

/**
 * Reloading closes whatever is open, so it is only done unasked when nothing is. No pages on screen is not enough:
 * pages that were all deleted can still be brought back with Undo, and that history, along with the files behind it,
 * is gone after a reload. Work in progress counts too, and so
 * does the scanner, which may hold pictures that aren't pages yet.
 */
export const holdsWork = (s: { pages: unknown[]; past: unknown[]; future: unknown[]; busy: string | null; tool?: string | null }) =>
  s.tool === 'scan' || s.pages.length > 0 || s.past.length > 0 || s.future.length > 0 || s.busy !== null
export const canReloadUnasked = (s: Parameters<typeof holdsWork>[0]) => !holdsWork(s)

/**
 * Reloads once the new version has fully taken over. The browser says so while it is still settling in, and a page
 * reloaded just then can lose its first requests and stay blank: in Chrome 161, between one update in seven and one in
 * three; with this wait, none in 500.
 */
export const RELOAD_WAIT_MS = 300
async function reloadPage(asked = false) {
  const worker = navigator.serviceWorker?.controller
  if (worker && worker.state !== 'activated')
    await new Promise<void>((done) => {
      worker.addEventListener('statechange', () => worker.state === 'activated' && done())
      setTimeout(done, 3000)
    })
  await new Promise((done) => setTimeout(done, RELOAD_WAIT_MS))
  // Files may have been added during the wait. The new version is in charge by now, so all the bar has left to do is reload.
  if (asked || canReloadUnasked(useStore.getState())) location.reload()
  else useUpdate.setState({ ready: true, apply: () => void reloadPage(true) })
}

/** How often a tab left open is asked whether there is a newer version. */
export const CHECK_EVERY_MS = 30 * 60_000

export function startUpdates(register: typeof registerSW = registerSW, get: typeof fetch = fetch) {
  getter = get
  // The plugin reloads once the new version takes over, but only for a page that began under an older version.
  // A tab opened at the very moment of a first install would otherwise stay on old code, so this does it as well.
  let reloading = false
  let asked = false
  const take = () => {
    navigator.serviceWorker?.addEventListener(
      'controllerchange',
      () => {
        if (reloading) return
        reloading = true
        void reloadPage(asked)
      },
      { once: true },
    )
    void reload(true)
  }
  // A new version that has been found but not yet taken. "Later" only hides the bar; it stays waiting, and is
  // looked at again whenever the files change: reloaded as soon as nothing is left to lose, or offered again once
  // every page has been closed (what remains is only Undo history, which is the person's call).
  let waiting = false
  const unwatch = useStore.subscribe((s) => {
    if (!waiting) return
    if (canReloadUnasked(s)) {
      waiting = false
      unwatch()
      take()
    } else if (s.pages.length === 0 && !useUpdate.getState().ready && s.busy === null) {
      useUpdate.setState({ ready: true })
    }
  })
  // A new copy for offline use that is the very build this page already runs (the page came fresh from the site):
  // it takes over quietly, with no reload.
  let quiet = false
  // A new version has downloaded and is waiting (even if the bar was put away with Later).
  let downloaded = false
  const reload = register({
    immediate: true,
    onNeedReload() {
      if (!quiet) void reloadPage(asked)
    },
    onNeedRefresh() {
      const decide = () => {
        if (current) {
          quiet = true
          void reload(true)
          return
        }
        downloaded = true
        if (canReloadUnasked(useStore.getState())) take()
        else {
          waiting = true
          useUpdate.setState({ ready: true })
        }
      }
      // Seen as current before? A release may have gone out since: ask again before taking over quietly.
      if (current) void checkLatest().then(decide)
      else decide()
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return
      findUpdate = () => void registration.update().catch(() => {})
      const check = () => {
        if (!navigator.onLine) return
        registration.update().catch(() => {})
        void checkLatest()
      }
      setInterval(check, CHECK_EVERY_MS)
      // Coming back to a tab that sat in the background is the moment a new version is most likely to be waiting.
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check())
    },
  })
  // Reload now: into the downloaded new version if there is one, otherwise straight from the site.
  useUpdate.setState({
    apply: () => {
      asked = true
      if (downloaded) take()
      else void reloadPage(true)
    },
  })
  void checkLatest(get)
  return unwatch
}
