// Read text in scans (OCR), end to end, with the real Tesseract engine served from the site: a page that is only a
// picture of text gets words that Find and redact can find and the export keeps, while the page looks the same.
import { test, expect } from './fixtures'
import { seenText } from './pdf'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const finder = (page: Page) => page.getByRole('dialog', { name: 'Find and redact' })

test('a scanned page gets text that can be found, redacted and exported', async ({ app }) => {
  test.setTimeout(180_000)
  const { page } = app
  await app.open()
  await app.add('scanned-letter.pdf', 'report.pdf')
  await app.thumbnails(5)
  await expect.poll(async () => (await seenText((await app.exportPdf()).bytes))[0].items.length).toBe(0) // a picture only

  await app.tool(/Read text in scans/)
  await expect(app.dialog()).toContainText('about 4.3 MB')
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  // report.pdf has two pages of text and two blank ones, where there is nothing to read.
  await expect(app.notice()).toHaveText(
    'Read the text on 1 page. You can now select, search and copy it, and Find and redact works on it. No words could be made out on 2 pages. 2 pages already had text and were left as they were.',
    { timeout: 150_000 },
  )

  // The words are there for every tool now: Find and redact sees them on the scan.
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Find and redact' }).click()
  await finder(page).getByLabel('Words to find').fill('99887766')
  await finder(page).getByRole('button', { name: 'Find', exact: true }).click()
  await expect(finder(page).getByRole('status')).toContainText('1 match on 1 page.', { timeout: 20_000 })
  await finder(page).getByRole('button', { name: 'Close' }).click()
  await editor(page).getByRole('button', { name: 'Done' }).click()

  const text = await seenText((await app.exportPdf()).bytes)
  const words = text[0].items.map((i) => i.str).join(' ')
  for (const w of ['INVOICE', '48213', 'Jane', 'Doe', '99887766', '1,250.00']) expect(words).toContain(w)
  expect(text).toHaveLength(5)

  // And it can be undone, like any change to the pages.
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await seenText((await app.exportPdf()).bytes))[0].items.length).toBe(0)
})

test('after it has been used once, text recognition works with the network switched off', async ({ app, context }) => {
  test.setTimeout(240_000)
  const { page } = app
  await app.open()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true)
  await app.add('scanned-letter.pdf')
  await app.thumbnails(1)
  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText('Read the text on 1 page.', { timeout: 150_000 })
  await page.waitForLoadState('networkidle')

  await context.setOffline(true)
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await app.add('scanned-letter.pdf')
    await app.thumbnails(1)
    await app.tool(/Read text in scans/)
    await app.dialog().getByRole('button', { name: 'Read text' }).click()
    await expect(app.notice()).toContainText('Read the text on 1 page.', { timeout: 150_000 })
    const words = (await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str).join(' ')
    expect(words).toContain('99887766')
  } finally {
    await context.setOffline(false)
  }
})

/** The text on every page of the export, with spaces taken out (Chinese is read one character at a time). */
async function exportedText(app: import('./fixtures').App) {
  return (await seenText((await app.exportPdf()).bytes)).map((p) => p.items.map((i) => i.str).join('').replace(/\s+/g, ''))
}

test('a Hindi scan, read in Hindi, gives Hindi text', async ({ app }) => {
  test.setTimeout(180_000)
  await app.open()
  await app.add('scan-hindi.png')
  await app.thumbnails(1)
  await app.tool(/Read text in scans/)
  const panel = app.dialog()
  await panel.getByRole('checkbox', { name: /English/ }).uncheck()
  await panel.getByRole('checkbox', { name: /Hindi/ }).check()
  await expect(panel).toContainText('about 2.8 MB') // the engine and Hindi only
  await panel.getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText('Read the text on 1 page.', { timeout: 150_000 })
  const [text] = await exportedText(app)
  for (const words of ['भारत', 'सरकार', '556677']) expect(text).toContain(words)

  // The choice is remembered for next time.
  await app.tool(/Read text in scans/)
  await expect(app.dialog().getByRole('checkbox', { name: /Hindi/ })).toBeChecked()
  await expect(app.dialog().getByRole('checkbox', { name: /English/ })).not.toBeChecked()
})

test('automatic detection reads each page in its own script', async ({ app }) => {
  test.setTimeout(300_000)
  await app.open()
  await app.add('scan-hindi.png', 'scan-chinese.png', 'scan-russian.png')
  await app.thumbnails(3)
  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('radio', { name: 'Detect automatically' }).click()
  // Detection knows Chinese and Russian on its own; Hindi it can't name, so it tries the ticked languages.
  await app.dialog().getByRole('checkbox', { name: /Hindi/ }).check()
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText('Read the text on 3 pages (found ', { timeout: 280_000 })
  for (const name of ['Hindi', 'Chinese (simplified)', 'Russian']) await expect(app.notice()).toContainText(name)
  const [hindi, chinese, russian] = await exportedText(app)
  expect(hindi).toContain('सरकार')
  expect(chinese).toContain('王小明')
  expect(chinese).toContain('48213')
  expect(russian).toContain('Покупатель')
  expect(russian).toContain('Иван')
})

test('Cancel in the middle of a page ends it, and Cornerfold carries on (regression: it stayed busy until reloaded)', async ({ app }) => {
  test.setTimeout(120_000)
  const { page } = app
  await app.open()
  await app.add('dense-scan.jpg')
  await app.thumbnails(1)
  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(page.getByText(/^Reading the page/).first()).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText(/^Reading the page/)).toHaveCount(0, { timeout: 5_000 })
  expect((await seenText((await app.exportPdf()).bytes))[0].items).toHaveLength(0) // still only a picture
})

test('words on shaded rows and tinted cards are read too (regression: they turned black and were lost)', async ({ app }) => {
  test.setTimeout(120_000)
  await app.open()
  await app.add('shaded-scan.jpg')
  await app.thumbnails(1)
  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText('Read the text on 1 page.', { timeout: 100_000 })
  const words = (await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str).join(' ')
  for (const w of ['December', '18,250.00', 'SPECIMEN', 'Asha', '0124']) expect(words).toContain(w)
})
