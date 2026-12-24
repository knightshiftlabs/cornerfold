// What a visitor sees from a shared link: a tool link opens the app and then the tool, the sample opens a real
// document, the privacy badge leads to the checks, a made-up address is a real 404, and phones get their own hint.
// The start page lists every tool; choosing one shows its page and asks for files; with files open, a rail beside the
// pages keeps every tool in view.
import { join } from 'node:path'
import { test, expect, FILES } from './fixtures'
import { visit } from './visit'
import { TOOL_PAGES } from '../../src/lib/toolPages'

test('a tool link shows what to do, then opens that tool once a file is added', async ({ page, app }) => {
  const response = await visit(page, '/sign')
  expect(response!.status()).toBe(200)
  await expect(page).toHaveTitle(/Sign a PDF/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fill in and sign a PDF without uploading it.')
  await expect(page.getByText('Choose a file, then draw or type your signature.')).toBeVisible()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await expect(page.getByRole('button', { name: /Find and redact/ })).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})

test('the redact link opens straight into Find and redact', async ({ page, app }) => {
  await visit(page, '/redact')
  await app.add('report.pdf')
  await expect(page.getByRole('button', { name: /^(Find|Search)/i }).first()).toBeVisible({ timeout: 20_000 })
})

test('the mask-aadhaar link opens straight into Hide personal numbers, already looking', async ({ page, app }) => {
  await visit(page, '/mask-aadhaar')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Mask Aadhaar')
  await app.add('personal.pdf')
  await expect(page.getByRole('dialog', { name: 'Hide personal numbers' }).getByRole('status')).toHaveText('9 found.', { timeout: 30_000 })
})

test('an address that is not a page is a real 404 with a way back', async ({ page }) => {
  // Asked outside the page, because the privacy guard rightly treats a page request for a missing path as a mistake.
  const missing = await page.request.get('/no-such-page')
  expect(missing.status()).toBe(404)
  expect(await missing.text()).toContain('That page isn’t here')
  await visit(page, '/404.html')
  await expect(page.getByRole('heading', { name: /isn’t here/ })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open Cornerfold' }).first()).toBeVisible()
})

test('the sample PDF opens as three real pages', async ({ page, app }) => {
  await app.open()
  await page.getByRole('button', { name: 'Try with a sample PDF' }).click()
  await app.thumbnails(3)
})

test('"Nothing uploaded" leads to the page that checks it', async ({ page, app }) => {
  await app.open()
  await expect(page.getByRole('link', { name: 'Nothing uploaded' })).toHaveAttribute('href', '/verify.html')
})

test('the start page lists every tool, each a link to its own page', async ({ page, app }) => {
  await app.open()
  const list = page.locator('#tools')
  await expect(list.getByRole('heading', { name: `All ${TOOL_PAGES.length} tools` })).toBeVisible()
  await expect(list.getByRole('link')).toHaveCount(TOOL_PAGES.length)
  for (const t of TOOL_PAGES) await expect(list.getByRole('link', { name: new RegExp(`^${t.name}`) })).toHaveAttribute('href', t.path)
  // The headline area says how many there are and leads to them.
  await page.getByRole('link', { name: `See all ${TOOL_PAGES.length} tools` }).click()
  await expect(list.getByRole('heading').first()).toBeInViewport()
})

test('each tool’s page is its own HTML, with its own title, description and address for search engines', async ({ page }) => {
  for (const t of TOOL_PAGES) {
    const res = await page.request.get(t.path)
    expect(res.status(), t.path).toBe(200)
    const html = await res.text()
    expect(html, t.path).toContain(`<link rel="canonical" href="https://cornerfold.org${t.path}" />`)
    expect(html, t.path).toContain(`<title>${t.title} | Cornerfold</title>`)
  }
})

test('choosing a tool on the start page shows its page and asks for files, then opens the tool with them', async ({ page, app }) => {
  await app.open()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#tools').getByRole('link', { name: /^Add page numbers/ }).click()])
  await expect(page).toHaveURL(/\/page-numbers$/)
  await expect(page).toHaveTitle(/Add page numbers to a PDF/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add page numbers to a PDF on your device.')
  await expect(page.locator('#tools').getByRole('link', { name: /^Add page numbers/ })).toHaveAttribute('aria-current', 'page')
  await chooser.setFiles([])
  // Back goes to the start page, and All tools does too.
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('PDF tools that never see your files.')
  await page.goForward()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add page numbers to a PDF on your device.')
  await page.getByRole('link', { name: 'All tools' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page).toHaveTitle('Cornerfold: PDF tools that never see your files')
  // Choose it again, and this time add a file: the tool opens.
  const [again] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#tools').getByRole('link', { name: /^Add page numbers/ }).click()])
  await again.setFiles(join(FILES, 'report.pdf'))
  await expect(app.dialog()).toContainText(/Page numbers/i)
  await expect(page).toHaveURL(/\/$/)
})

test('with files open, every tool stays in view in a rail that folds to icons and remembers it', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  const rail = page.getByRole('navigation', { name: 'Tools' })
  await expect(rail).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tools', exact: true })).toBeHidden()
  for (const name of ['Read text in scans…', 'Compare two PDFs…', 'Redact…', 'Compress…', 'Save as images…']) await expect(rail.getByRole('button', { name })).toBeVisible()
  // The rail sits beside the pages, not over them.
  const railBox = (await rail.boundingBox())!
  const firstCard = (await app.card(1).boundingBox())!
  expect(firstCard.x).toBeGreaterThan(railBox.x + railBox.width)
  await rail.getByRole('button', { name: 'Fold the tools to icons' }).click()
  await expect(rail.getByText('Read text in scans…')).toBeHidden()
  await expect(rail.getByRole('button', { name: 'Read text in scans…' })).toBeVisible() // still named, for screen readers
  await page.reload()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await expect(rail.getByRole('button', { name: 'Show the tools’ names' })).toBeVisible()
  await rail.getByRole('button', { name: 'Redact…' }).click()
  await expect(page.getByRole('button', { name: /^(Find|Search)/i }).first()).toBeVisible({ timeout: 20_000 })
})
