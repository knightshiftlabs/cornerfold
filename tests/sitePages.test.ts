// What search engines and link previews read on each page: a title, a description of a length they show in full, the
// page's own address as its canonical link, a share card, and a sitemap that lists every page.
import { TOOL_PAGES } from '../src/lib/toolPages'
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const root = new URL('../', import.meta.url)
// The release history page is made from CHANGELOG.md when the site is built; make it here if it hasn't been yet.
if (!existsSync(new URL('public/changes.html', root))) execFileSync('node', ['scripts/changelog.mjs'], { cwd: root })
const pages = ['index.html', ...readdirSync(new URL('public/', root)).filter((f) => f.endsWith('.html') && f !== '404.html').map((f) => `public/${f}`)]
const read = (p: string) => readFileSync(new URL(p, root), 'utf8')
const meta = (html: string, attr: string, key: string) => new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`).exec(html)?.[1]
const address = (p: string) => `https://cornerfold.org/${p === 'index.html' ? '' : p.replace('public/', '')}`

describe('every page can be found and previewed', () => {
  it.each(pages)('%s', (p) => {
    const html = read(p)
    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1]
    expect(title).toMatch(/Cornerfold/)
    const description = meta(html, 'name', 'description')!
    expect(description.length, description).toBeGreaterThanOrEqual(50)
    expect(description.length, description).toBeLessThanOrEqual(160)
    expect(/<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]).toBe(address(p))
    expect(meta(html, 'property', 'og:url')).toBe(address(p))
    expect(meta(html, 'property', 'og:title')).toBeTruthy()
    expect(meta(html, 'property', 'og:description')).toBeTruthy()
    expect(meta(html, 'property', 'og:image')).toBe('https://cornerfold.org/og.png')
  })

  it('titles and descriptions are each the page’s own', () => {
    const titles = pages.map((p) => /<title>([^<]+)<\/title>/.exec(read(p))![1])
    const descriptions = pages.map((p) => meta(read(p), 'name', 'description'))
    expect(new Set(titles).size).toBe(pages.length)
    expect(new Set(descriptions).size).toBe(pages.length)
  })

  it('the sitemap lists every page, and robots.txt points to it', () => {
    const sitemap = read('public/sitemap.xml')
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort()
    // Every page in public/, and each tool's own page (src/lib/toolPages.ts) at its short address.
    const tools = TOOL_PAGES.map((t) => `https://cornerfold.org${t.path}`)
    expect(listed).toEqual([...pages.filter((p) => p !== 'public/licenses.html').map(address), ...tools].sort())
    expect(read('public/robots.txt')).toContain('Sitemap: https://cornerfold.org/sitemap.xml')
  })

  it('the share picture can be shown by the sites a link is shared on, and the lite copy can read the reading-text data; nothing else can be loaded from elsewhere', async () => {
    const { parseHeaders, headersFor } = await import('./e2e/server.mjs')
    const rules = parseHeaders(read('public/_headers'))
    const policy = (p: string) => headersFor(rules, p)['cross-origin-resource-policy']
    const readers = (p: string) => headersFor(rules, p)['access-control-allow-origin']
    expect(policy('/og.png')).toBe('cross-origin')
    // The lite one-file copy, opened from disk, downloads languages it does not carry from /ocr/ (and checks them).
    expect(policy('/ocr/x/fra.traineddata.gz')).toBe('cross-origin')
    expect(readers('/ocr/x/fra.traineddata.gz')).toBe('*')
    for (const p of ['/', '/privacy.html', '/icon.svg', '/icon-512.png', '/assets/index.js', '/pdfjs/x/cmaps/a.bcmap']) {
      expect(policy(p), p).toBe('same-origin')
      expect(readers(p), p).toBeUndefined()
    }
  })

  it('without JavaScript, the app page still says what Cornerfold is and links to the other pages', () => {
    const fallback = /<noscript>([\s\S]*)<\/noscript>/.exec(read('index.html'))![1]
    expect(fallback).toContain('<h1>')
    for (const p of ['about', 'changes', 'privacy', 'verify', 'built', 'terms']) expect(fallback).toContain(`href="/${p}.html"`)
  })
})
