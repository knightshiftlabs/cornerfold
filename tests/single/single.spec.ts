// The one-file build, opened from disk. Everything it needs is inside the file, so these run with the network
// switched off and fail on any request that is not the file itself, a blob made from it, or inline data.
import { test as base, expect, type Page } from '@playwright/test'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FILES } from '../e2e/global-setup'
import { isTesseractNote } from '../e2e/guard'
import { seenText } from '../e2e/pdf'
import { pretendCamera } from '../e2e/camera'

const PAGE = pathToFileURL(join(process.cwd(), 'dist-single', 'cornerfold.html')).href

const test = base.extend<{ app: Page }>({
  app: async ({ page, context }, use) => {
    const problems: string[] = []
    await context.route(/^(?!file:|blob:|data:)/, (route) => {
      problems.push(`request to ${route.request().url()}`)
      return route.abort()
    })
    page.on('pageerror', (e) => problems.push(`script error: ${e.message}`))
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource: net::ERR_FAILED/.test(m.text()) && !isTesseractNote(m.text()) && problems.push(`console error: ${m.text()}`))
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
    await use(page)
    expect(problems, 'nothing may leave the file').toEqual([])
  },
})

const add = async (page: Page, ...names: string[]) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Choose files|Add files)$/ }).first().click()])
  await chooser.setFiles(names.map((n) => join(FILES, n)))
}
const thumbnails = async (page: Page, count: number) => {
  const cards = page.locator('li[aria-label^="Page "]')
  await expect(cards).toHaveCount(count)
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('li[aria-label^="Page "] img')].filter((i) => i.complete && i.naturalWidth > 0).length), { timeout: 30_000 }).toBe(count)
}
const exportPdf = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: /^Export/ }).first().click()])
  return new Uint8Array(await (await import('node:fs/promises')).readFile((await download.path())!))
}
const notice = (page: Page) => page.locator('[role="status"][aria-live="polite"]').first()
/** Opens a tool from the rail beside the pages (these tests run at a desktop size). */
const tool = (page: Page, name: RegExp) => page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name }).click()

test('opens from disk, and merging a PDF and a photo exports a PDF', async ({ app: page }) => {
  await add(page, 'report.pdf', 'photo.jpg')
  await thumbnails(page, 5)
  const bytes = await exportPdf(page)
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
})

test('the sample PDF opens as three pages', async ({ app: page }) => {
  await page.getByRole('button', { name: 'Try with a sample PDF' }).click()
  await thumbnails(page, 3)
})

test('a Chinese PDF is drawn (pdf.js character maps come from the file)', async ({ app: page }) => {
  await add(page, 'cjk.pdf')
  await thumbnails(page, 1)
})

test('a JPEG 2000 picture is drawn (the pdf.js decoder comes from the file)', async ({ app: page }) => {
  await add(page, 'jpx.pdf')
  await thumbnails(page, 1)
  // Blue on the left, yellow on the right: the picture was decoded, not left blank.
  const [left, right] = await page.locator('li[aria-label^="Page "] img').first().evaluate(async (img: HTMLImageElement) => {
    await img.decode().catch(() => {})
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(img, 0, 0)
    const at = (fx: number) => [...x.getImageData(Math.round(fx * c.width), Math.round(c.height / 2), 1, 1).data]
    return [at(0.25), at(0.75)]
  })
  expect(left[2]).toBeGreaterThan(150)
  expect(right[0]).toBeGreaterThan(200)
  expect(right[2]).toBeLessThan(80)
})

test('links to the site pages go to the site', async ({ app: page }) => {
  await expect(page.locator('footer').getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', 'https://cornerfold.org/privacy.html')
})

test('Word files are converted', async ({ app: page }) => {
  await add(page, 'report.docx')
  await expect(page.locator('li[aria-label^="Page "]').first()).toBeVisible({ timeout: 60_000 })
})

test('Excel and PowerPoint files are converted', async ({ app: page }) => {
  await add(page, 'invoice.xlsx')
  await expect(page.locator('li[aria-label^="Page "]')).toHaveCount(1, { timeout: 60_000 })
  await add(page, 'deck.pptx')
  await expect(page.locator('li[aria-label^="Page "]')).toHaveCount(10, { timeout: 60_000 })
})

test('protect with a password works (qpdf runs from the file)', async ({ app: page }) => {
  await add(page, 'report.pdf')
  await thumbnails(page, 4)
  await tool(page, /Protect with password/)
  const dialog = page.getByRole('dialog', { name: 'Protect with password' })
  await dialog.getByLabel('Password to open the file').fill('open sesame')
  await dialog.getByLabel('Type it again').fill('open sesame')
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), dialog.getByRole('button', { name: 'Lock and export' }).click()])
  expect(download.suggestedFilename()).toBe('report-protected.pdf')
  const bytes = await (await import('node:fs/promises')).readFile((await download.path())!)
  expect(bytes.toString('latin1')).toContain('/Encrypt')
})

test('reads text in a scan (OCR engine and English data come from the file)', async ({ app: page }) => {
  await add(page, 'scanned-letter.pdf')
  await thumbnails(page, 1)
  await tool(page, /Read text in scans/)
  await page.getByRole('dialog').getByRole('button', { name: 'Read text' }).click()
  await expect(notice(page)).toContainText('Read the text on 1 page', { timeout: 200_000 })
  const words = (await seenText(await exportPdf(page)))[0].items.map((i) => i.str).join(' ')
  for (const w of ['INVOICE', '48213', '99887766']) expect(words).toContain(w)
})

test('a Hindi scan, read in Hindi, gives Hindi text (Hindi data comes from the file)', async ({ app: page }) => {
  await add(page, 'scan-hindi.png')
  await thumbnails(page, 1)
  await tool(page, /Read text in scans/)
  const panel = page.getByRole('dialog')
  await panel.getByRole('checkbox', { name: /English/ }).uncheck()
  await panel.getByRole('checkbox', { name: /Hindi/ }).check()
  await panel.getByRole('button', { name: 'Read text' }).click()
  await expect(notice(page)).toContainText('Read the text on 1 page.', { timeout: 200_000 })
  const text = (await seenText(await exportPdf(page)))[0].items.map((i) => i.str).join('').replace(/\s+/g, '')
  for (const w of ['भारत', 'सरकार', '556677']) expect(text).toContain(w)
})

test('a damaged copy says so instead of failing in the dark', async ({ app: page }) => {
  // Change one character in the English language data, as a cut-off download or a bad copy might.
  await page.evaluate(() => {
    const el = document.getElementById('cf:ocr/eng.traineddata.gz')!
    const t = el.textContent!
    el.textContent = t.slice(0, 5000) + (t[5000] === 'A' ? 'B' : 'A') + t.slice(5001)
  })
  await add(page, 'scanned-letter.pdf')
  await thumbnails(page, 1)
  await tool(page, /Read text in scans/)
  await page.getByRole('dialog').getByRole('button', { name: 'Read text' }).click()
  await expect(notice(page)).toContainText('is damaged', { timeout: 60_000 })
  await expect(notice(page)).toContainText('fresh copy')
})

test('choosing a tool from the list works from disk too: its page shows, files are asked for, and the tool opens', async ({ app }) => {
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('#tools').getByRole('link', { name: /^Add a watermark/ }).click()])
  // The address can't change for a file on disk, and the page never navigates away from it.
  expect(app.url()).toBe(PAGE)
  await expect(app.getByRole('heading', { level: 1 })).toHaveText('Watermark a PDF without uploading it.')
  await chooser.setFiles(join(FILES, 'report.pdf'))
  await expect(app.getByRole('dialog')).toContainText(/Watermark/i)
})

test('a page is scanned with the camera, by code that is all in the file', async ({ app: page }) => {
  const camera = await pretendCamera(page)
  await page.reload({ waitUntil: 'domcontentloaded' }) // the stand-in camera is there from the next opening on
  await page.locator('#tools').getByRole('link', { name: /^Scan with camera/ }).click()
  const scanner = page.getByRole('dialog', { name: 'Scan with camera' })
  await expect(scanner).toContainText('Point the camera at a page')
  await camera.show('page-photo.jpg')
  await scanner.getByRole('button', { name: 'Done' }).click({ timeout: 25_000 })
  await scanner.getByRole('button', { name: 'Add 1 page' }).click({ timeout: 30_000 })
  await thumbnails(page, 1)
  expect(page.url()).toBe(PAGE)
})

test('a PDF/A is made, with fonts that come from the file, and a locked workbook and a saved page open', async ({ app: page }) => {
  await add(page, 'contract-v1.pdf')
  await expect(page.locator('li[aria-label^="Page "]').first()).toBeVisible()
  await tool(page, /Save for archiving/)
  await page.getByRole('button', { name: 'Make the PDF/A' }).click()
  await expect(page.getByRole('dialog')).toContainText('Standard fonts that weren’t in the file', { timeout: 60_000 })
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  const before = await page.locator('li[aria-label^="Page "]').count()
  await add(page, 'locked-2010.xlsx')
  await page.locator('#lock-password').fill('पास word1')
  await page.locator('#lock-password').press('Enter')
  await expect.poll(() => page.locator('li[aria-label^="Page "]').count(), { timeout: 60_000 }).toBeGreaterThan(before)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add files' }).first().click()])
  await chooser.setFiles({ name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<h1>Saved</h1><p>Words</p>') })
  await expect.poll(() => page.locator('li[aria-label^="Page "]').count(), { timeout: 60_000 }).toBeGreaterThan(before + 1)
})
