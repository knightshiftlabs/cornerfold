import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { App } from './fixtures'
import { startServer } from './server.mjs'

// A network can answer with a page of its own (a Wi-Fi sign-in, an error page) and say all is well. Kept as a script,
// it would leave Cornerfold blank on that device for good, on any network.
test.describe('a network that answers with the wrong thing', () => {
  /** Every file kept for offline use that isn't the one the site has. */
  const wrongFiles = (page: Page) =>
    page.evaluate(async () => {
      const wrong: string[] = []
      for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        for (const key of await cache.keys()) if ((await (await cache.match(key))!.clone().text()).includes('Sign in to the Wi-Fi')) wrong.push(key.url)
      }
      return wrong
    })
  const opened = (page: Page) => expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()

  test('while the offline copy is being made: nothing wrong is kept, and the next visit makes a good one', async ({ page }) => {
    let bad = true
    let answered = 0
    // Only what the offline copy asks for: the page's own scripts are asked for as scripts, these as plain files.
    const site = await startServer({ hijack: (path: string, headers: Record<string, string>) => bad && /^\/assets\/(index|pdf|worker)-.*js$/.test(path) && headers['sec-fetch-dest'] === 'empty' && ++answered > 0 })
    try {
      await page.goto(site.url)
      await opened(page)
      await expect.poll(() => answered, { timeout: 30_000 }).toBeGreaterThan(0)
      await page.waitForTimeout(1500)
      expect(await wrongFiles(page)).toEqual([])
      expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(false)
      bad = false
      await page.reload()
      await opened(page)
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true)
      expect(await wrongFiles(page)).toEqual([])
    } finally {
      await site.close()
    }
  })

  test('the first time an iPhone photo is added: it says so, and works once the network does', async ({ page }) => {
    let bad = true
    const site = await startServer({ hijack: (path: string) => bad && /heic\.worker|libheif/.test(path) })
    const app = new App(page)
    try {
      await page.goto(site.url)
      await opened(page)
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true)
      const add = async () => {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
        await chooser.setFiles('tests/fixtures/photo-p3-turned.heic')
      }
      await add()
      // Safari reads these photos itself, so there it simply works.
      await expect.poll(async () => (await app.cards().count()) || /couldn’t be loaded|HEIC/.test(await app.notice().innerText()), { timeout: 20_000 }).toBeTruthy()
      expect(await wrongFiles(page)).toEqual([])
      bad = false
      await page.reload()
      await opened(page)
      await add()
      await expect(app.cards()).toHaveCount(1, { timeout: 20_000 })
    } finally {
      await site.close()
    }
  })
})

test('every file in the offline copy is held to its fingerprint', async () => {
  const list = [...readFileSync('dist/sw.js', 'utf8').matchAll(/\{url:"([^"]+)",revision:([^,}]+)(,integrity:"sha256-[^"]+")?\}/g)]
  expect(list.length).toBeGreaterThan(200)
  expect(list.filter(([, , revision, integrity]) => revision === 'null' || !integrity).map(([, url]) => url)).toEqual(['manifest.webmanifest'])
  expect(new Set(list.map(([, url]) => url)).size).toBe(list.length) // one listed twice would have the whole list refused
})
