// Find and redact on a phone: the dialog has to fit the screen, with the keyboard-sized room left for the list.
import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const finder = (page: Page) => page.getByRole('dialog', { name: 'Find and redact' })

test('the search dialog fits a phone and still reaches its buttons', async ({ page, app }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Find and redact' }).click()
  await finder(page).getByLabel('Words to find').fill('line 1')
  await finder(page).getByRole('button', { name: 'Find', exact: true }).click()
  await expect(finder(page).getByRole('status')).toContainText('matches on 2 pages.', { timeout: 20_000 })
  const box = (await finder(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(360)
  expect(box.y + box.height).toBeLessThanOrEqual(640)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  // Its footer buttons are on screen.
  await expect(finder(page).getByRole('button', { name: 'Cancel' })).toBeInViewport()
  await expect(finder(page).getByRole('button', { name: /^Add \d+ redactions$/ })).toBeInViewport()
})

test('the personal numbers panel fits a phone, reaches its buttons, and shows a long list by scrolling inside itself', async ({ page, app }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await app.open()
  await app.add('personal.pdf')
  await app.thumbnails(2)
  await app.tool(/Hide personal numbers/)
  const panel = page.getByRole('dialog', { name: 'Hide personal numbers' })
  await expect(panel.getByRole('status')).toHaveText('9 found.', { timeout: 30_000 })
  const box = (await panel.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(360)
  expect(box.y + box.height).toBeLessThanOrEqual(640.5)
  expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await expect(panel.getByRole('button', { name: 'Cancel' })).toBeInViewport()
  await expect(panel.getByRole('button', { name: 'Cover 9 items' })).toBeInViewport()
  const last = panel.getByRole('region', { name: 'QR codes' }).getByRole('checkbox')
  await last.scrollIntoViewIfNeeded()
  await last.tap()
  await expect(panel.getByRole('button', { name: 'Cover 8 items' })).toBeInViewport()
})
