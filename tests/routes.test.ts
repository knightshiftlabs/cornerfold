// The shareable tool links (/sign, /redact, ...) work only if three things agree: the list in src/lib/routes.ts, the
// rewrites in public/_redirects that make the host serve the app for them, and the service worker's allowlist.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ROUTES, routeFor, takeRedactIntent } from '../src/lib/routes'
import { useStore } from '../src/lib/store'
// @ts-expect-error plain JavaScript script
import { parseRewrites } from './e2e/server.mjs'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

describe('shareable tool links', () => {
  it('public/_redirects rewrites exactly the paths in the route list, to the app', () => {
    const rewrites: Map<string, string> = parseRewrites(read('public/_redirects'))
    expect([...rewrites.keys()].sort()).toEqual(ROUTES.map((r) => r.path).sort())
    for (const to of rewrites.values()) expect(to).toBe('/index.html')
  })

  it('the service worker treats those paths, and only those, as the app', () => {
    const allow = /navigateFallbackAllowlist: \[(.*)\]/.exec(read('vite.config.ts'))![1]
    const names = /\(([a-z|]+)\)/.exec(allow)![1].split('|').map((n) => `/${n}`)
    expect(names.sort()).toEqual(ROUTES.map((r) => r.path).sort())
  })

  it('finds a route with or without a trailing slash, and nothing for anything else', () => {
    expect(routeFor('/sign')?.path).toBe('/sign')
    expect(routeFor('/sign/')?.path).toBe('/sign')
    expect(routeFor('/')).toBeNull()
    expect(routeFor('/nonsense')).toBeNull()
  })

  it('every route says what to do and has its own title', () => {
    expect(new Set(ROUTES.map((r) => r.title)).size).toBe(ROUTES.length)
    for (const r of ROUTES) expect(r.hint.length).toBeGreaterThan(20)
  })

  it('a 404 page exists, is not indexed, and is not in the sitemap', () => {
    const page = read('public/404.html')
    expect(page).toMatch(/noindex/)
    expect(read('public/sitemap.xml')).not.toMatch(/404/)
  })

  const open = (path: string) => routeFor(path)!.open?.()
  const reset = () => useStore.setState({ tool: null, compressOpen: false, previewPage: null })

  it('each link opens the tool it names once a file is loaded', () => {
    for (const [path, tool] of [['/split', 'split'], ['/ocr', 'ocr'], ['/protect', 'protect'], ['/sign', 'sign']] as const) {
      reset()
      open(path)
      expect(useStore.getState().tool, path).toBe(tool)
    }
    reset()
    open('/compress')
    expect(useStore.getState().compressOpen).toBe(true)
    reset()
    open('/merge') // merging needs no tool panel: the file list is the tool
    expect(useStore.getState().tool).toBeNull()
  })

  it('the redact link opens Sign and leaves a one-time note to start in Find and redact', () => {
    reset()
    expect(takeRedactIntent()).toBe(false)
    open('/redact')
    expect(useStore.getState().tool).toBe('sign')
    expect(takeRedactIntent()).toBe(true)
    expect(takeRedactIntent()).toBe(false) // used up: opening Sign by hand later does not start in redact
    reset()
    open('/sign')
    expect(takeRedactIntent()).toBe(false)
  })

  it('every route has a page title and a hint that names its tool', () => {
    for (const r of ROUTES) {
      expect(r.title, r.path).toMatch(/on your device$/)
      expect(r.hint.length, r.path).toBeGreaterThan(20)
    }
    expect(new Set(ROUTES.map((r) => r.path)).size).toBe(ROUTES.length)
  })
})
