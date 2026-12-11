// The shareable tool links (/sign, /redact, ...) work only if three things agree: the list in src/lib/routes.ts, the
// rewrites in public/_redirects that make the host serve the app for them, and the service worker's allowlist.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ROUTES, routeFor } from '../src/lib/routes'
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
})
