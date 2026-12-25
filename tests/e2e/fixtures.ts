// What every browser test shares: the documents, a guard that holds every test to the privacy promise,
// and an `app` helper so tests read like what a person does.
import { badRequest, isBrowserNoise, isTesseractNote, isVideoPlayerStyle } from './guard'
import { test as base, expect, type Page } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { visit } from './visit'

/** Every address the built site can answer: its files, and its pages with or without the .html. */
const builtPaths = (() => {
  const found = new Set<string>(['/', '/favicon.ico'])
  const walk = (dir: string, prefix: string) => {
    for (const e of readdirSync(join(process.cwd(), 'dist', dir), { withFileTypes: true })) {
      const path = `${prefix}${e.name}`
      if (e.isDirectory()) walk(join(dir, e.name), `${path}/`)
      else {
        found.add(path)
        if (path.endsWith('.html')) found.add(path.slice(0, -'.html'.length))
      }
    }
  }
  walk('', '/')
  // The tools' short addresses (public/_redirects) are answered with their pages.
  for (const m of readFileSync(join(process.cwd(), 'public', '_redirects'), 'utf8').matchAll(/^(\/\S+) (\/\S+) 200$/gm)) if (found.has(m[2])) found.add(m[1])
  return found
})()
const isBuiltPath = (pathname: string) => builtPaths.has(pathname)

export { expect }
export const FILES = join(process.cwd(), 'test-results', 'files')

export class App {
  constructor(readonly page: Page) {}

  async open() {
    // Not waiting for the "load" event, which WebKit on Linux sometimes never fires; the button below is what counts.
    await visit(this.page, '/')
    await expect(this.page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
  }

  /** Adds test documents through the real file picker. */
  async add(...names: string[]) {
    const [chooser] = await Promise.all([
      this.page.waitForEvent('filechooser'),
      this.page.getByRole('button', { name: /^(Choose files|Add files)$/ }).first().click(),
    ])
    await chooser.setFiles(names.map((n) => join(FILES, n)))
  }

  cards = () => this.page.locator('li[aria-label^="Page "]')
  card = (n: number) => this.page.locator(`li[aria-label="Page ${n}"]`)
  notice = () => this.page.locator('[role="status"][aria-live="polite"]').first()

  /** Waits until this many page thumbnails have really been drawn, not just laid out. */
  async thumbnails(count: number) {
    await expect(this.cards()).toHaveCount(count)
    await expect
      .poll(() => this.page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('li[aria-label^="Page "] img')].filter((i) => i.complete && i.naturalWidth > 0).length), { timeout: 20_000 })
      .toBe(count)
  }

  /** Opens a tool: from the tool rail on wide screens, from the Tools menu on narrower ones. */
  async tool(name: string | RegExp) {
    const rail = this.page.getByRole('navigation', { name: 'Tools' })
    const menu = this.page.getByRole('button', { name: 'Tools', exact: true })
    // Either appears once the first page is in; until then neither is there.
    await expect(rail.or(menu)).toBeVisible()
    if (await rail.isVisible()) return rail.getByRole('button', { name }).click()
    await menu.click()
    await this.page.getByRole('menuitem', { name }).click()
  }

  dialog = () => this.page.getByRole('dialog')

  /** Runs `trigger` and returns the file it downloads. */
  async download(trigger: () => Promise<unknown>, timeout = 60_000) {
    const [download] = await Promise.all([this.page.waitForEvent('download', { timeout }), trigger()])
    return { name: download.suggestedFilename(), bytes: new Uint8Array(readFileSync((await download.path())!)) }
  }

  exportPdf = () => this.download(() => this.page.getByRole('button', { name: /^Export/ }).first().click())
}

type Fixtures = { guard: void; app: App }

export const test = base.extend<Fixtures>({
  // Every test, automatically: no request may leave the site, nothing may break the security policy, and
  // there may be no script errors. A tool that quietly phoned home would fail every test that touches it.
  guard: [
    async ({ page, context, baseURL, browserName }, use, info) => {
      const problems: string[] = []
      const origin = new URL(baseURL!).origin
      await context.addInitScript(() => {
        addEventListener('securitypolicyviolation', (e) => {
          const w = window as unknown as { __violations?: string[] }
          // Where it happened and the first characters of what was blocked, so a failure says what to fix.
          const where = `${location.pathname}${e.sourceFile ? ` (${e.sourceFile.replace(location.origin, '')}:${e.lineNumber})` : ''}`
          ;(w.__violations ??= []).push(`${e.effectiveDirective} blocked ${e.blockedURI || 'inline'} on ${where}${e.sample ? `: ${e.sample}` : ''}`)
        })
      })
      context.on('request', (r) => {
        const problem = badRequest(origin, { url: r.url(), method: r.method(), hasBody: r.postDataBuffer() !== null }, isBuiltPath)
        if (problem) problems.push(problem)
      })
      page.on('pageerror', (e) => isBrowserNoise(e.message, origin) || problems.push(`script error: ${e.message}`))
      page.on('console', (m) => m.type() === 'error' && !isBrowserNoise(m.text(), origin) && !isTesseractNote(m.text()) && problems.push(`console error: ${m.text()}`))
      await use()
      const violations = await page.evaluate(() => (window as unknown as { __violations?: string[] }).__violations ?? []).catch(() => [])
      problems.push(...violations.map((v) => `security policy: ${v}`))
      const own = browserName === 'webkit' && /scan\.spec\.ts$/.test(info.file)
      expect(problems.filter((p) => !(own && isVideoPlayerStyle(p))), 'privacy and security guard').toEqual([])
    },
    { auto: true },
  ],
  app: async ({ page }, use) => use(new App(page)),
})
