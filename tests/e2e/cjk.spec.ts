// Chinese and Japanese PDFs in the standard CJK encodings, with fonts the file doesn't carry (most CJK PDFs): their
// text is read, searched and drawn, also with the network off, since the character maps are in the offline copy.
import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const finder = (page: Page) => page.getByRole('dialog', { name: 'Find and redact' })

/**
 * How much dark ink the first page's card shows: none means the letters were not drawn. pdf.js 6 draws these
 * non-embedded CJK fonts in a lighter weight than 4.10 did (about 40 dark pixels on the card instead of about 130),
 * so the bar is set well above none rather than near the old count.
 */
async function inkOnCard(page: Page) {
  const card = page.getByRole('button', { name: 'Page 1' }).locator('img').first()
  await expect(card).toBeVisible({ timeout: 20_000 })
  return card.evaluate(async (img: HTMLImageElement) => {
    await img.decode().catch(() => {})
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = Math.round(img.naturalHeight * 0.2)
    const x = c.getContext('2d')!
    x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height).data
    let dark = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] < 140 && d[i + 3] > 0) dark++
    return dark
  })
}

test('Chinese and Japanese text is read, found and drawn', async ({ page, app }) => {
  await app.open()
  await app.add('cjk.pdf')
  await app.thumbnails(1)
  expect(await inkOnCard(page)).toBeGreaterThan(20)

  await app.tool(/^Save as text/)
  await app.dialog().getByRole('button', { name: 'Extract text' }).click()
  await expect(app.dialog().getByRole('status')).toContainText('Text found on the page.', { timeout: 30_000 })
  const text = await app.dialog().getByLabel('The text').inputValue()
  for (const words of ['发票号码', '王小明', '請求書', '東京都']) expect(text).toContain(words)
  await app.dialog().getByRole('button', { name: 'Close' }).click()

  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Find and redact' }).click()
  await finder(page).getByLabel('Words to find').fill('王小明')
  await finder(page).getByRole('button', { name: 'Find', exact: true }).click()
  await expect(finder(page).getByRole('status')).toContainText('1 match on 1 page.', { timeout: 20_000 })
})

test('with the network off after one visit, a Chinese and Japanese PDF still reads', async ({ page, app, context }) => {
  await app.open()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true)
  await page.waitForLoadState('networkidle')
  await context.setOffline(true)
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await app.add('cjk.pdf')
    await app.thumbnails(1)
    expect(await inkOnCard(page)).toBeGreaterThan(20)
    await app.tool(/^Save as text/)
    await app.dialog().getByRole('button', { name: 'Extract text' }).click()
    await expect(app.dialog().getByLabel('The text')).toHaveValue(/王小明[\s\S]*東京都/, { timeout: 30_000 })
  } finally {
    await context.setOffline(false)
  }
})
