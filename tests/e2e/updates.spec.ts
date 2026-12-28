// A new version deployed while Cornerfold is open. Each test serves a copy of the build from a temporary folder,
// opens it, then "deploys" by changing the service worker file in that folder, which is what a real deploy does.
import { test, expect } from '@playwright/test'
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { App } from './fixtures'
import { startServer } from './server.mjs'

async function openSite(page: import('@playwright/test').Page) {
  const dir = mkdtempSync(join(tmpdir(), 'cornerfold-site-'))
  cpSync('dist', dir, { recursive: true })
  const server = await startServer({ root: dir })
  await page.goto(server.url)
  await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
  // Wait until the site's copy of itself is installed and in charge of this page.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true)
  await page.evaluate(() => ((window as unknown as { __old: boolean }).__old = true))
  /** A release: a new build named in version.json, and a changed service worker. With `sameBuild`, only the service worker changes. */
  const deploy = async ({ sameBuild = false } = {}) => {
    if (!sameBuild) release()
    appendFileSync(join(dir, 'sw.js'), `\n// deployed ${Date.now()}\n`)
    // The new version can take over and reload the page before this call returns (Firefox is that quick), which
    // takes this call's page away with it: that is the outcome the tests then look for, not a failure.
    await page.evaluate(async () => void (await (await navigator.serviceWorker.getRegistration())!.update())).catch((e) => {
      if (!/Execution context was destroyed|navigation/i.test(String(e))) throw e
    })
  }
  const release = () => writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '9.9.9', build: `release-${Date.now()}` }))
  // A page that is in the middle of reloading cannot be asked anything, which also means it is no longer the old one.
  const stillOld = () => page.evaluate(() => (window as unknown as { __old?: boolean }).__old === true).catch(() => false)
  return { dir, release, deploy, stillOld, done: async () => (await server.close(), rmSync(dir, { recursive: true, force: true })) }
}

test.describe('a new version while the page is open', () => {
  test('with nothing open, the page reloads into the new version by itself, with no hard refresh', async ({ page }) => {
    const site = await openSite(page)
    try {
      await site.deploy()
      await expect.poll(site.stillOld, { timeout: 20_000 }).toBe(false)
      await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
    } finally {
      await site.done()
    }
  })

  test('with files open, it asks first, keeps the files until told, and reloads when told', async ({ page }) => {
    const app = new App(page)
    const site = await openSite(page)
    try {
      // A returning visitor: the page starts under a version that is already installed.
      await page.reload()
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true)
      await page.evaluate(() => ((window as unknown as { __old: boolean }).__old = true))
      await app.add('report.pdf')
      await app.thumbnails(4)
      await site.deploy()
      const bar = page.getByRole('status').filter({ hasText: 'Cornerfold 9.9.9 is ready' })
      await expect(bar).toBeVisible({ timeout: 20_000 })
      expect(await site.stillOld()).toBe(true)
      await expect(app.cards()).toHaveCount(4)
      await bar.getByRole('button', { name: 'Later' }).click()
      await expect(bar).toBeHidden()
      expect(await site.stillOld()).toBe(true)
      // Asking again brings the bar back, and Reload now really reloads.
      await site.deploy()
      await expect(bar).toBeVisible({ timeout: 20_000 })
      await bar.getByRole('button', { name: 'Reload now' }).click()
      await expect.poll(site.stillOld, { timeout: 20_000 }).toBe(false)
    } finally {
      await site.done()
    }
  })

  test('the page itself comes fresh from the site whenever it answers, and from the saved copy when offline', async ({ page, context }) => {
    const site = await openSite(page)
    try {
      // A new release's page on the site; the copy saved for offline use still has the old one.
      const index = join(site.dir, 'index.html')
      writeFileSync(index, readFileSync(index, 'utf8').replace(/<title>[^<]*<\/title>/, '<title>Fresh from the site</title>'))
      await page.reload()
      await expect(page).toHaveTitle('Fresh from the site')
      await context.setOffline(true)
      await page.reload()
      // Offline it still opens. (Which page it shows depends on the browser: Firefox answers from its own store of
      // the page it just fetched, which is the fresh one; the others fall back to the saved copy.)
      await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
      await context.setOffline(false)
    } finally {
      await site.done()
    }
  })

  test('a new saved copy of the build the page already runs takes over quietly, with no reload', async ({ page }) => {
    const site = await openSite(page)
    try {
      await site.deploy({ sameBuild: true })
      // The new copy has installed and taken over: nothing is waiting or installing any more.
      const settled = () => page.evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration()
        return !!r && !r.installing && !r.waiting && r.active?.state === 'activated'
      })
      await expect.poll(settled, { timeout: 20_000 }).toBe(true)
      await page.waitForTimeout(1500)
      expect(await site.stillOld()).toBe(true)
      await expect(page.getByRole('status').filter({ hasText: /is (out|ready)/ })).toHaveCount(0)
    } finally {
      await site.done()
    }
  })

  test('says straight away when the site has a newer version, before it has downloaded', async ({ page }) => {
    const app = new App(page)
    const site = await openSite(page)
    try {
      await app.add('report.pdf')
      await app.thumbnails(4)
      site.release()
      // Coming back to the tab is one of the moments it asks the site.
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      const bar = page.getByRole('status').filter({ hasText: 'Cornerfold 9.9.9 is out' })
      await expect(bar).toBeVisible({ timeout: 10_000 })
      await expect(bar).toContainText('You’re on ')
      await expect(bar).toContainText('Reloading closes your open files')
      expect(await site.stillOld()).toBe(true)
      await bar.getByRole('button', { name: 'Later' }).click()
      await expect(bar).toBeHidden()
    } finally {
      await site.done()
    }
  })

  test('servers that disagree about which version is out don’t set the page reloading', async ({ page }) => {
    const server = await startServer()
    let loads = 0
    let asked = 0
    page.on('framenavigated', (f) => f === page.mainFrame() && loads++)
    await page.route('**/version.json', (r) => r.fulfill({ json: { version: '9.9.9', build: `build-${asked++ % 2}` } }))
    try {
      await page.goto(server.url).catch(() => {}) // a reload can come before the first load is over
      await page.waitForTimeout(6000)
      expect(asked).toBeGreaterThan(1)
      expect(loads).toBeLessThanOrEqual(3) // the visit, one reload, and at most one for the offline copy
      await expect(page.getByRole('status').filter({ hasText: 'Cornerfold 9.9.9' })).toBeVisible()
    } finally {
      await server.close()
    }
  })
})
