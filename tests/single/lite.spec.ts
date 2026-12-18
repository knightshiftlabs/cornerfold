// The lite one-file copy, opened from disk: the same app with only English and Hindi built in for reading text in scans.
// Other languages, and automatic detection's model and engine, come from one folder of cornerfold.org, each used only
// if it matches the SHA-256 fingerprint written into the file. Here the site is played by these tests: requests to
// that folder are answered with the files the site serves, and every other request fails the test.
import { test as base, expect, type Page, type Route } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FILES } from '../e2e/global-setup'
import { isTesseractNote } from '../e2e/guard'
import { seenText } from '../e2e/pdf'

const PATH = join(process.cwd(), 'dist-single', 'cornerfold-lite.html')
const PAGE = pathToFileURL(PATH).href
const version = (pkg: string) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, 'utf8')).version as string
const FOLDER = `https://cornerfold.org/ocr/${version('tesseract.js')}-${version('tesseract.js-core')}-${version('@tesseract.js-data/eng')}/`

/** The file the site serves at an address in the OCR folder (see vite.config.ts). */
const served = (file: string) =>
  file === 'osd.traineddata.gz'
    ? 'node_modules/@tesseract.js-data/osd/4.0.0/osd.traineddata.gz'
    : file.endsWith('.traineddata.gz')
      ? `node_modules/@tesseract.js-data/${file.split('.')[0]}/4.0.0_best_int/${file}`
      : `node_modules/tesseract.js-core/${file}`

type Site = 'serves' | 'changed' | 'offline'
const test = base.extend<{ site: Site; downloads: string[]; app: Page }>({
  site: ['serves', { option: true }],
  downloads: async ({}, use) => use([]),
  app: async ({ page, context, site, downloads }, use) => {
    const problems: string[] = []
    await context.route(/^(?!file:|blob:|data:)/, (route: Route) => {
      const url = route.request().url()
      if (!url.startsWith(FOLDER)) {
        problems.push(`request to ${url}`)
        return route.abort()
      }
      const file = url.slice(FOLDER.length)
      downloads.push(file)
      if (site === 'offline') return route.abort('internetdisconnected')
      const body = readFileSync(served(file))
      if (site === 'changed') body[1000] ^= 1
      return route.fulfill({ status: 200, body, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' } })
    })
    page.on('pageerror', (e) => problems.push(`script error: ${e.message}`))
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text()) && !isTesseractNote(m.text()) && problems.push(`console error: ${m.text()}`))
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
    await use(page)
    expect(problems, 'nothing but the OCR folder may be asked for').toEqual([])
  },
})

// Releases before 1.28.0 have no lite copy; when one is checked (see verify-release.yml), these have nothing to test.
test.skip(!existsSync(PATH), 'no lite copy here')

const notice = (page: Page) => page.locator('[role="status"][aria-live="polite"]').first()
const open = async (page: Page, name: string) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Choose files|Add files)$/ }).first().click()])
  await chooser.setFiles([join(FILES, name)])
  await expect(page.locator('li[aria-label^="Page "]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Tools' }).click()
  await page.getByRole('menuitem', { name: /Read text in scans/ }).click()
  return page.getByRole('dialog')
}
const words = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: /^Export/ }).first().click()])
  return (await seenText(new Uint8Array(readFileSync((await download.path())!))))[0].items.map((i) => i.str).join(' ')
}
const french = async (panel: import('@playwright/test').Locator) => {
  await panel.getByRole('checkbox', { name: /English/ }).uncheck()
  await panel.getByRole('checkbox', { name: /French/ }).check()
}

test('allows requests to the OCR folder of cornerfold.org and nowhere else', async ({ app: page }) => {
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(policy).toContain(`connect-src data: blob: ${FOLDER};`)
  expect(policy?.match(/https?:/g)).toHaveLength(1)
})

test('reads English with nothing downloaded, and says what is built in', async ({ app: page, downloads }) => {
  const panel = await open(page, 'scanned-letter.pdf')
  await expect(panel).toContainText('English and Hindi are inside this lite copy')
  await panel.getByRole('button', { name: 'Read text' }).click()
  await expect(notice(page)).toContainText('Read the text on 1 page', { timeout: 200_000 })
  expect(await words(page)).toContain('INVOICE')
  expect(downloads).toEqual([])
})

test('downloads a language it does not carry, once, and reads with it', async ({ app: page, downloads }) => {
  const panel = await open(page, 'scanned-letter.pdf')
  await french(panel)
  await panel.getByRole('button', { name: 'Read text' }).click()
  await expect(notice(page)).toContainText('Read the text on 1 page', { timeout: 200_000 })
  expect(await words(page)).toContain('99887766')
  expect(downloads).toEqual(['fra.traineddata.gz'])
})

test('automatic detection downloads its model and engine', async ({ app: page, downloads }) => {
  const panel = await open(page, 'scanned-letter.pdf')
  await panel.getByRole('radio', { name: /Detect automatically/ }).check()
  await panel.getByRole('button', { name: 'Read text' }).click()
  await expect(notice(page)).toContainText('Read the text on 1 page', { timeout: 200_000 })
  expect(downloads).toContain('osd.traineddata.gz')
  expect(downloads.some((f) => /^tesseract-core(-simd|-relaxedsimd)?\.wasm\.js$/.test(f))).toBe(true)
})

test.describe('when the download differs from the fingerprint in the file', () => {
  test.use({ site: 'changed' })
  test('it is not used, and the notice says so', async ({ app: page }) => {
    const panel = await open(page, 'scanned-letter.pdf')
    await french(panel)
    await panel.getByRole('button', { name: 'Read text' }).click()
    await expect(notice(page)).toContainText('didn’t match the fingerprint', { timeout: 60_000 })
  })
})

test.describe('with no connection', () => {
  test.use({ site: 'offline' })
  test('a language it does not carry gives a clear notice', async ({ app: page }) => {
    const panel = await open(page, 'scanned-letter.pdf')
    await french(panel)
    await panel.getByRole('button', { name: 'Read text' }).click()
    await expect(notice(page)).toContainText('Couldn’t download French', { timeout: 60_000 })
  })
})
