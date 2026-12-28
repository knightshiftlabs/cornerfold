import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_EVERY_MS, RELOAD_GAP_MS, RELOAD_WAIT_MS, canReloadUnasked, checkLatest, startUpdates, useUpdate } from '../src/lib/updates'
import { useStore, type Page, type Source } from '../src/lib/store'
import type { RegisterOptions } from './stubs/pwaRegister'

const src = (id: string): Source => ({ id, name: id, kind: 'pdf', bytes: new Uint8Array(1), pageCount: 1 })
const page = (id: string): Page => ({ id, sourceId: 'a', index: 0, rotation: 0 })

/** Long enough for a reload that is on its way to happen. */
const waited = () => new Promise((done) => setTimeout(done, RELOAD_WAIT_MS + 50))

/** A stand-in for the browser's service worker registration that records what the app asks of it. */
function fake() {
  const reload = vi.fn(async () => {})
  const update = vi.fn(async () => undefined)
  let options: RegisterOptions = {}
  const register = ((o: RegisterOptions) => {
    options = o
    return reload
  }) as never
  return { reload, update, register, options: () => options, registration: { update } as unknown as ServiceWorkerRegistration }
}

beforeEach(() => {
  useStore.setState({ sources: {}, pages: [], selected: new Set(), anchor: null, past: [], future: [] })
  useUpdate.setState({ ready: false, behind: false, latest: null })
  vi.restoreAllMocks()
  Object.defineProperty(globalThis, 'document', { value: { addEventListener: vi.fn(), visibilityState: 'visible' }, configurable: true })
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, serviceWorker: { addEventListener: vi.fn() } }, configurable: true })
})

describe('a new version while Cornerfold is open', () => {
  it('only reloads unasked when nothing is open', () => {
    const idle = { pages: [], past: [], future: [], busy: null }
    expect(canReloadUnasked(idle)).toBe(true)
    expect(canReloadUnasked({ ...idle, pages: [1] })).toBe(false)
    expect(canReloadUnasked({ ...idle, past: [[1]] })).toBe(false) // all pages deleted, but Undo can bring them back
    expect(canReloadUnasked({ ...idle, future: [[1]] })).toBe(false)
    expect(canReloadUnasked({ ...idle, busy: 'Merging' })).toBe(false)
  })

  it('does not reload unasked when every page was deleted but Undo could still bring them back', () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    useStore.getState().remove(new Set(['p1']))
    expect(useStore.getState().pages).toHaveLength(0)
    expect(useStore.getState().past.length).toBeGreaterThan(0)
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    expect(f.reload).not.toHaveBeenCalled()
    expect(useUpdate.getState().ready).toBe(true)
  })

  it('after "Later", offers the update again once every page is closed', () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    useUpdate.getState().later()
    expect(useUpdate.getState().ready).toBe(false)
    useStore.getState().remove(new Set(['p1']))
    expect(useUpdate.getState().ready).toBe(true)
    expect(f.reload).not.toHaveBeenCalled()
  })

  it('after "Later", reloads by itself once nothing is left to lose', () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    useUpdate.getState().later()
    useStore.setState({ pages: [], past: [], future: [] }) // the person cleared everything, history included
    expect(f.reload).toHaveBeenCalledWith(true)
  })

  it('does not nag while pages are still open', () => {
    useStore.getState().addPages([src('a')], [page('p1'), page('p2')])
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    useUpdate.getState().later()
    useStore.getState().remove(new Set(['p1']))
    expect(useUpdate.getState().ready).toBe(false)
  })

  it('reloads straight away when no files are open, so nobody has to hard-refresh', () => {
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    expect(f.reload).toHaveBeenCalledWith(true)
    expect(useUpdate.getState().ready).toBe(false)
  })

  it('asks first when files are open, and does not reload', () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    expect(f.reload).not.toHaveBeenCalled()
    expect(useUpdate.getState().ready).toBe(true)
  })

  it('reloads when the person says so, and "later" puts the bar away without reloading', () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    const f = fake()
    startUpdates(f.register)
    f.options().onNeedRefresh?.()
    useUpdate.getState().later()
    expect(useUpdate.getState().ready).toBe(false)
    expect(f.reload).not.toHaveBeenCalled()
    useUpdate.getState().apply()
    expect(f.reload).toHaveBeenCalledWith(true)
  })

  it('checks for a newer version on a timer and when the tab comes back, but not while offline', () => {
    vi.useFakeTimers()
    const f = fake()
    const listeners: Record<string, () => void> = {}
    ;(document as unknown as { addEventListener: (n: string, cb: () => void) => void }).addEventListener = (n, cb) => void (listeners[n] = cb)
    startUpdates(f.register)
    f.options().onRegisteredSW?.('/sw.js', f.registration)
    vi.advanceTimersByTime(CHECK_EVERY_MS)
    expect(f.update).toHaveBeenCalledTimes(1)
    listeners.visibilitychange()
    expect(f.update).toHaveBeenCalledTimes(2)
    ;(navigator as unknown as { onLine: boolean }).onLine = false
    vi.advanceTimersByTime(CHECK_EVERY_MS)
    expect(f.update).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})

describe('knowing that the live site is newer', () => {
  /** A page built as `mine`, and a site that answers version.json with `live`. */
  function site(mine: string | null, live: unknown, ok = true) {
    const meta = mine ? { getAttribute: () => mine } : null
    Object.defineProperty(globalThis, 'document', { value: { addEventListener: vi.fn(), visibilityState: 'visible', querySelector: () => meta }, configurable: true })
    const reload = vi.fn()
    Object.defineProperty(globalThis, 'location', { value: { reload }, configurable: true })
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) }, configurable: true })
    const get = vi.fn(async () => ({ ok, json: async () => live }) as Response)
    return { get, reload }
  }

  it('says so at once when the site runs another build, with the new version’s number', async () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    const s = site('aaaa', { version: '1.30.0', build: 'bbbb' })
    await checkLatest(s.get as never)
    expect(s.get).toHaveBeenCalledWith('/version.json', { cache: 'no-store' })
    expect(useUpdate.getState()).toMatchObject({ behind: true, latest: '1.30.0' })
    await waited()
    expect(s.reload).not.toHaveBeenCalled() // files are open: the person decides
  })

  it('with nothing open, reloads straight into the new version, but only once for each new build', async () => {
    const s = site('aaaa', { version: '1.30.0', build: 'bbbb' })
    await checkLatest(s.get as never)
    await checkLatest(s.get as never)
    await waited()
    expect(s.reload).toHaveBeenCalledTimes(1)
  })

  it('asks instead when a file is added just before the reload, and then reloads when told', async () => {
    const s = site('aaaa', { version: '1.30.0', build: 'bbbb' })
    await checkLatest(s.get as never)
    useStore.getState().addPages([src('a')], [page('p1')])
    await waited()
    expect(s.reload).not.toHaveBeenCalled()
    expect(useUpdate.getState().ready).toBe(true)
    useUpdate.getState().apply()
    await waited()
    expect(s.reload).toHaveBeenCalledTimes(1)
  })

  it('waits until the new version is fully in charge: a page reloaded sooner can stay blank in Chrome 161', async () => {
    const s = site('aaaa', { version: '1.30.0', build: 'bbbb' })
    const heard: (() => void)[] = []
    const worker = { state: 'activating', addEventListener: (_: string, f: () => void) => heard.push(f) }
    ;(navigator.serviceWorker as unknown as { controller: unknown }).controller = worker
    await checkLatest(s.get as never)
    await waited()
    expect(s.reload).not.toHaveBeenCalled()
    worker.state = 'activated'
    heard.forEach((f) => f())
    await Promise.resolve()
    expect(s.reload).not.toHaveBeenCalled()
    await waited()
    expect(s.reload).toHaveBeenCalledTimes(1)
  })

  it('says nothing when the site runs this very build, when offline, or in the one-file copy', async () => {
    let s = site('aaaa', { version: '1.29.0', build: 'aaaa' })
    await checkLatest(s.get as never)
    expect(useUpdate.getState().behind).toBe(false)
    s = site(null, { version: '1.30.0', build: 'bbbb' }) // the one-file copy has no build name and no site
    await checkLatest(s.get as never)
    expect(s.get).not.toHaveBeenCalled()
    s = site('aaaa', null, false) // the site answered with an error
    await checkLatest(s.get as never)
    expect(useUpdate.getState().behind).toBe(false)
    ;(navigator as unknown as { onLine: boolean }).onLine = false
    s = site('aaaa', { version: '1.30.0', build: 'bbbb' })
    await checkLatest(s.get as never)
    expect(s.get).not.toHaveBeenCalled()
  })

  it('a new offline copy of the very build this page runs takes over quietly, with no reload', async () => {
    const s = site('aaaa', { version: '1.29.0', build: 'aaaa' })
    const f = fake()
    startUpdates(f.register, s.get as never)
    await checkLatest(s.get as never)
    f.options().onNeedRefresh?.()
    await vi.waitFor(() => expect(f.reload).toHaveBeenCalledWith(true)) // asked the site again, then told to take over
    f.options().onNeedReload?.() // and when it has, the page stays as it is
    expect(s.reload).not.toHaveBeenCalled()
    expect(useUpdate.getState().ready).toBe(false)
  })

  it('a release that went out after the page was found current is not taken over quietly', async () => {
    useStore.getState().addPages([src('a')], [page('p1')])
    const s = site('aaaa', { version: '1.29.0', build: 'aaaa' })
    const f = fake()
    startUpdates(f.register, s.get as never)
    await checkLatest(s.get as never)
    s.get.mockImplementation(async () => ({ ok: true, json: async () => ({ version: '1.30.0', build: 'cccc' }) }) as Response)
    f.options().onNeedRefresh?.()
    await vi.waitFor(() => expect(useUpdate.getState().ready).toBe(true))
    expect(useUpdate.getState().latest).toBe('1.30.0')
    expect(f.reload).not.toHaveBeenCalled()
  })
})

describe('servers that disagree about which build is out', () => {
  const setup = () => {
    const kept = new Map<string, string>()
    const reload = vi.fn()
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) })
    vi.stubGlobal('location', { reload })
    Object.defineProperty(globalThis, 'document', { value: { addEventListener: vi.fn(), visibilityState: 'visible', querySelector: () => ({ getAttribute: () => 'mine' }) }, configurable: true })
    const says = (body: unknown) => checkLatest((async () => new Response(typeof body === 'string' ? body : JSON.stringify(body))) as never)
    return { reload, says }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reloads by itself once, not for each answer, and offers it in the bar meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { reload, says } = setup()
    for (let i = 0; i < 20; i++) await says({ build: `b${i % 2}`, version: '9.9.9' })
    await waited()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(useUpdate.getState().behind).toBe(true)
    // A build that really comes out later is taken as before; the same one never twice.
    vi.setSystemTime(Date.now() + RELOAD_GAP_MS)
    await says({ build: 'b0', version: '9.9.9' })
    await waited()
    expect(reload).toHaveBeenCalledTimes(1)
    await says({ build: 'later', version: '9.9.10' })
    await waited()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('reloads after the clock was set back, and not at all where nothing can be remembered', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { reload, says } = setup()
    await says({ build: 'one' })
    vi.setSystemTime(Date.now() - 86_400_000)
    await says({ build: 'two' })
    await waited()
    expect(reload).toHaveBeenCalledTimes(2)
    vi.stubGlobal('sessionStorage', undefined)
    await says({ build: 'three' })
    await waited()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('makes nothing of an answer that is not what the site sends', async () => {
    const { reload, says } = setup()
    for (const body of ['<html>Sign in</html>', '[1,2]', 'null', '7', '""', '['.repeat(100_000), { build: 7 }, { build: { x: 1 } }, {}]) await says(body)
    await waited()
    expect(reload).not.toHaveBeenCalled()
    expect(useUpdate.getState().behind).toBe(false)
  })
})
