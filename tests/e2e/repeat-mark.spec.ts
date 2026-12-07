// Putting one redaction box on other pages, end to end: the copies sit in the same place, what they cover is gone
// from the export, and pages of another size are left alone and named.
import { test, expect, type App } from './fixtures'
import { inkAt, seenText } from './pdf'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const repeat = (page: Page) => page.getByRole('dialog', { name: 'Put this box on other pages' })

/** Opens `file` in the editor and puts a redaction box at the top of page 1 (8% to 38% across, 6% to 10% down), selected. */
async function boxOnPageOne(app: App, file: string, pages: number) {
  const { page } = app
  await app.open()
  await app.add(file)
  await app.thumbnails(pages)
  await app.tool(/Fill and sign/)
  const first = editor(page).getByRole('img', { name: 'Page 1' })
  await expect(first).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
  const b = (await first.locator('..').boundingBox())!
  await page.mouse.click(b.x + 0.23 * b.width, b.y + 0.08 * b.height)
  await editor(page).getByRole('button', { name: 'Put this box on other pages' }).click()
  await expect(repeat(page)).toBeVisible()
}

test('a box put on every other page covers the same place on each, and what it covered is gone from the export', async ({ app }) => {
  const { page } = app
  await boxOnPageOne(app, 'report.pdf', 4)
  await repeat(page).getByRole('button', { name: 'Add to pages' }).click()
  await expect(repeat(page)).toHaveCount(0)
  await expect(editor(page).getByRole('status')).toHaveText('Added the box to 3 more pages.', { timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Done' }).click()

  const out = (await app.exportPdf()).bytes
  const text = await seenText(out)
  // Pages 1 and 3 had text; both are pictures now. The covered lines are gone; lines well below the box stay searchable.
  for (const n of [0, 2]) {
    const seen = text[n].items.map((i) => i.str).join(' ')
    expect(seen).not.toMatch(/line [12]:/)
    expect(seen).toContain('line 10:')
  }
  for (const n of [1, 2, 3, 4]) {
    const [covered, below] = await inkAt(out, [[0.3, 0.08], [0.3, 0.2]], n)
    expect(covered, `box on page ${n}`).toBe(true)
    // Below the box, pages with text still show it; blank pages stay blank. Either way, the box did not spread.
    if (n % 2 === 0) expect(below, `page ${n} below the box`).toBe(false)
  }
})

test('typed pages get the box, and adding it again to the same pages adds nothing', async ({ app }) => {
  const { page } = app
  await boxOnPageOne(app, 'report.pdf', 4)
  await repeat(page).getByLabel('Pages to add it to').fill('9')
  await repeat(page).getByRole('button', { name: 'Add to pages' }).click()
  await expect(repeat(page).getByRole('alert')).toContainText('There is no page 9')
  await repeat(page).getByLabel('Pages to add it to').fill('3')
  await repeat(page).getByRole('button', { name: 'Add to pages' }).click()
  await expect(editor(page).getByRole('status')).toHaveText('Added the box to 1 more page.', { timeout: 20_000 })

  await editor(page).getByRole('button', { name: 'Put this box on other pages' }).click()
  await repeat(page).getByLabel('Pages to add it to').fill('3')
  await repeat(page).getByRole('button', { name: 'Add to pages' }).click()
  await expect(editor(page).getByRole('status')).toHaveText('No pages were changed. Page 3 already has it.', { timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Done' }).click()

  const text = await seenText((await app.exportPdf()).bytes)
  for (const n of [0, 2]) expect(text[n].items.map((i) => i.str).join(' ')).not.toMatch(/line [12]:/)
  expect(text[1].items).toHaveLength(0) // blank to begin with
})

test('pages of another size are skipped and named, not given a box in the wrong place', async ({ app }) => {
  const { page } = app
  await boxOnPageOne(app, 'mixed-sizes.pdf', 4)
  await repeat(page).getByRole('button', { name: 'Add to pages' }).click()
  await expect(editor(page).getByRole('status')).toHaveText(
    'No pages were changed. Skipped pages 2-4: they are a different size, so the box would land in another place.',
    { timeout: 20_000 },
  )
})
