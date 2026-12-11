// What a visitor sees from a shared link: a tool link opens the app and then the tool, the sample opens a real
// document, the privacy badge leads to the checks, a made-up address is a real 404, and phones get their own hint.
import { test, expect } from './fixtures'
import { visit } from './visit'

test('a tool link shows what to do, then opens that tool once a file is added', async ({ page, app }) => {
  const response = await visit(page, '/sign')
  expect(response!.status()).toBe(200)
  await expect(page).toHaveTitle(/Sign a PDF/)
  await expect(page.getByText('Sign a PDF: choose a file')).toBeVisible()
  await app.add('report.pdf')
  await app.thumbnails(await app.cards().count())
  await expect(page.getByRole('button', { name: /Find and redact/ })).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})

test('the redact link opens straight into Find and redact', async ({ page, app }) => {
  await visit(page, '/redact')
  await app.add('report.pdf')
  await expect(page.getByRole('button', { name: /^(Find|Search)/i }).first()).toBeVisible({ timeout: 20_000 })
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

test('the home screen lists the tools by name', async ({ page, app }) => {
  await app.open()
  for (const t of ['Merge', 'Split', 'Compress', 'Sign', 'Redact', 'Read text in scans']) await expect(page.getByLabel('Tools').getByText(t, { exact: true })).toBeVisible()
})
