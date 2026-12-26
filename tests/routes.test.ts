// Each tool's own page (/sign, /ocr, ...) works only if these agree: the list in src/lib/toolPages.ts, the pages the
// build writes from it, the rewrites in public/_redirects that serve them at their short addresses, the headers and
// the sitemap, and the service worker's allowlist.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ROUTES, routeFor, takeRedactIntent } from '../src/lib/routes'
import { describe as describePage, GROUPS, TOOL_PAGES, toolPageHtml } from '../src/lib/toolPages'
import { useStore } from '../src/lib/store'
// @ts-expect-error plain JavaScript script
import { parseRewrites, parseHeaders, headersFor } from './e2e/server.mjs'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

describe('shareable tool links', () => {
  it('public/_redirects serves exactly the tools in the list, each from its own page', () => {
    const rewrites: Map<string, string> = parseRewrites(read('public/_redirects'))
    expect([...rewrites.keys()].sort()).toEqual(ROUTES.map((r) => r.path).sort())
    for (const [from, to] of rewrites) expect(to).toBe(`/tool${from}`)
  })

  it('the service worker treats the start page and the tools’ addresses as the app, from the same list', () => {
    expect(read('vite.config.ts')).toContain("urlPattern: new RegExp(`^https?://[^/]+/(?:(?:${TOOL_PAGES.map((p) => p.path.slice(1)).join('|')})/?)?(?:\\\\?.*)?$`)")
  })

  it('every tool page is in the sitemap, and is never cached for long or rewritten in transit', () => {
    const sitemap = read('public/sitemap.xml')
    const rules = parseHeaders(read('public/_headers'))
    for (const r of ROUTES) {
      expect(sitemap, r.path).toContain(`<loc>https://cornerfold.org${r.path}</loc>`)
      for (const path of [r.path, `/tool${r.path}`, `/tool${r.path}.html`]) expect(headersFor(rules, path)['cache-control'], path).toBe('public, max-age=0, must-revalidate, no-transform')
    }
  })

  it('a tool page has its own title, description, address and words, and is otherwise the start page', () => {
    const index = read('index.html')
    const page = TOOL_PAGES.find((p) => p.path === '/ocr')!
    const html = toolPageHtml(index, page)
    expect(html).toContain('<title>Read text in scanned PDFs on your device | Cornerfold</title>')
    expect(html).toContain('<link rel="canonical" href="https://cornerfold.org/ocr" />')
    expect(html).toContain('<meta property="og:url" content="https://cornerfold.org/ocr" />')
    expect(html).toContain(`<meta name="description" content="${describePage(page)}" />`)
    expect(html).toContain('<h1>Read the text in scanned PDFs on your device.</h1>')
    // The scripts, styles and everything else are untouched, so the page is the app.
    // Everything outside the head's words and the noscript text: they must be identical.
    const rest = (h: string) => h.replace(/<title>[^<]*<\/title>|<meta (name="description"|property="og:(title|description|url)") content="[^"]*" \/>|<link rel="canonical" href="[^"]*" \/>|<noscript>[\s\S]*<\/noscript>/g, '')
    expect(rest(html)).toBe(rest(index))
    // Text is escaped, so a name with an ampersand or quote can't break the page.
    expect(toolPageHtml(index, { ...page, title: 'A & "B"' })).toContain('<title>A &amp; &quot;B&quot; | Cornerfold</title>')
  })

  it('every tool belongs to a group, and has words for its card and its page', () => {
    for (const r of TOOL_PAGES) {
      expect(GROUPS, r.path).toContain(r.group)
      expect(r.blurb.length, r.path).toBeGreaterThan(20)
      expect(r.heading, r.path).toMatch(/\.$/)
      expect(describePage(r).length, r.path).toBeLessThan(170) // search results cut longer descriptions
    }
    expect(new Set(TOOL_PAGES.map((r) => r.name)).size).toBe(TOOL_PAGES.length)
    for (const g of GROUPS) expect(TOOL_PAGES.some((r) => r.group === g), g).toBe(true)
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
    for (const path of ['/crop', '/page-numbers', '/watermark', '/metadata', '/pdf-to-jpg', '/pdf-to-text', '/extract-images', '/compare']) {
      reset()
      open(path)
      expect(useStore.getState().tool, path).toBe({ '/crop': 'layout', '/page-numbers': 'numbers', '/watermark': 'watermark', '/metadata': 'details', '/pdf-to-jpg': 'images', '/pdf-to-text': 'text', '/extract-images': 'pictures', '/compare': 'compare' }[path])
    }
    // These need no tool panel: the pages themselves are the tool.
    for (const path of ['/merge', '/organise', '/rotate', '/unlock', '/word-to-pdf', '/excel-to-pdf', '/ppt-to-pdf', '/heic-to-pdf', '/jpg-to-pdf']) {
      reset()
      open(path)
      expect(useStore.getState().tool, path).toBeNull()
    }
  })

  it('the redact and mask links open Sign, and leave a one-time note of which finder to start in', () => {
    reset()
    expect(takeRedactIntent()).toBe(null)
    for (const [path, finder] of [['/redact', 'words'], ['/mask-aadhaar', 'numbers']]) {
      reset()
      open(path)
      expect(useStore.getState().tool).toBe('sign')
      expect(takeRedactIntent()).toBe(finder)
      expect(takeRedactIntent()).toBe(null) // used up: opening Sign by hand later doesn't start in a finder
    }
    reset()
    open('/sign')
    expect(takeRedactIntent()).toBe(null)
  })

  it('every route has a page title and a hint that names its tool', () => {
    for (const r of ROUTES) {
      expect(r.title, r.path).toMatch(/on your device$/)
      expect(r.hint.length, r.path).toBeGreaterThan(20)
    }
    expect(new Set(ROUTES.map((r) => r.path)).size).toBe(ROUTES.length)
  })
})
