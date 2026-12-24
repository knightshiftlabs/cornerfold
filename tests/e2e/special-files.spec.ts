// Files that are more than their pages: what Cornerfold says about them, and what it must not lose or let slip.
import { test, expect } from './fixtures'
import { load, seenText } from './pdf'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })

for (const [file, says] of [
  ['xfa-form.pdf', 'xfa-form.pdf is an XFA form, which only Adobe Acrobat or Reader can show.'],
  ['portfolio.pdf', 'portfolio.pdf is a PDF portfolio: the page here is only its cover.'],
  ['archival.pdf', 'archival.pdf is marked as PDF/A, for archiving. What you export is an ordinary PDF, so keep the original if you need that.'],
] as const)
  test(`${file}: says what to know before working on it`, async ({ app }) => {
    await app.open()
    await app.add(file)
    await expect(app.notice()).toContainText(says, { timeout: 20_000 })
  })

test('an ordinary PDF, and a form that works everywhere, get no warning', async ({ app }) => {
  await app.open()
  await app.add('report.pdf', 'form.pdf')
  await app.thumbnails(5)
  await expect(app.notice()).toHaveText('')
})

test('a tagged file is still tagged after export, compression and page numbers', async ({ app, page }) => {
  await app.open()
  await app.add('archival.pdf')
  await app.thumbnails(3)
  const tagged = async (bytes: Uint8Array) => (await load(bytes)).catalog.keys().map(String).includes('/StructTreeRoot')
  expect(await tagged((await app.exportPdf()).bytes)).toBe(true)
  await app.card(1).hover()
  await app.card(1).getByRole('button', { name: 'Rotate right' }).click() // a changed file is rebuilt before it is compressed
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  expect(await tagged((await app.download(() => page.getByRole('button', { name: /^Download/ }).click())).bytes)).toBe(true)
  await page.keyboard.press('Escape')
  await app.tool(/Page numbers/)
  expect(await tagged((await app.download(() => app.dialog().getByRole('button', { name: 'Export with page numbers' }).click())).bytes)).toBe(true)
})

test('redacting a page with a hidden layer does not bring the hidden words back', async ({ app, page }) => {
  await app.open()
  await app.add('hidden-layer.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const sheet = editor(page).getByRole('img', { name: 'Page 1' })
  await expect(sheet).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
  const b = (await sheet.locator('..').boundingBox())!
  await page.mouse.click(b.x + 0.25 * b.width, b.y + 0.09 * b.height)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  const words = (await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str).join(' ')
  expect(words).not.toMatch(/HIDDEN|99000/)
})
