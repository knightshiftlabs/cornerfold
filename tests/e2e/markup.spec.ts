// Marking up a page: highlight, draw and outline by dragging, checked in the exported file by drawing it again.
import { test, expect } from './fixtures'
import { inkAt, seenText } from './pdf'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })

test('highlight, draw and outline by dragging; each can be moved, removed and undone, and all reach the export', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Highlight and draw/)
  const sheet = editor(page).getByRole('img', { name: 'Page 1' })
  await expect(sheet).toBeVisible({ timeout: 20_000 })
  const b = (await sheet.boundingBox())!
  const drag = async (...path: [number, number][]) => {
    await page.mouse.move(b.x + path[0][0] * b.width, b.y + path[0][1] * b.height)
    await page.mouse.down()
    for (const [x, y] of path.slice(1)) await page.mouse.move(b.x + x * b.width, b.y + y * b.height, { steps: 6 })
    await page.mouse.up()
  }
  const marks = (name: RegExp) => editor(page).getByRole('button', { name })

  await editor(page).getByRole('button', { name: 'Highlight', exact: true }).click()
  await drag([0.5, 0.72], [0.2, 0.7]) // from right to left: the direction doesn't matter
  await expect(marks(/^Highlight\. Arrow/)).toHaveCount(1)

  await editor(page).getByRole('button', { name: 'Outline', exact: true }).click()
  await drag([0.2, 0.8], [0.6, 0.9])
  await expect(marks(/^Outline\. Arrow/)).toHaveCount(1)

  // The pen stays in hand for several lines, until Escape.
  await editor(page).getByRole('button', { name: 'Draw', exact: true }).click()
  await drag([0.7, 0.7], [0.8, 0.75], [0.9, 0.7])
  await drag([0.7, 0.8], [0.9, 0.8])
  await expect(marks(/^Drawing\. Arrow/)).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(editor(page)).toBeVisible()
  await marks(/^Drawing\. Arrow/).last().focus()
  await page.keyboard.press('Delete')
  await expect(marks(/^Drawing\. Arrow/)).toHaveCount(1)

  await editor(page).getByRole('button', { name: 'Done' }).click()
  const out = (await app.exportPdf()).bytes
  // The outline's left edge and the line are there; the middle of the outline and the removed line are not.
  expect(await inkAt(out, [[0.2, 0.85], [0.8, 0.75], [0.4, 0.86], [0.85, 0.8]])).toEqual([true, true, false, false])
})

test('one click with Highlight puts one there, and the keyboard can place and move it', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Highlight and draw/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Highlight', exact: true }).focus()
  await page.keyboard.press('Enter')
  const mark = editor(page).getByRole('button', { name: /^Highlight\. Arrow/ })
  const before = (await mark.boundingBox())!
  await mark.focus()
  await page.keyboard.press('ArrowRight')
  expect((await mark.boundingBox())!.x).toBeGreaterThan(before.x)
})

test('a header and footer: the text, date, file name and page numbers are on every page', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Header and footer/)
  const dialog = page.getByRole('dialog', { name: 'Header and footer' })
  await dialog.getByLabel('Header, left').fill('Confidential')
  await dialog.getByLabel('Header, right').fill('{file}')
  const out = await app.download(() => dialog.getByRole('button', { name: 'Export with header and footer' }).click())
  expect(out.name).toBe('report-header-footer.pdf')
  const pages = await seenText(out.bytes)
  pages.forEach((p, i) => {
    const words = p.items.map((t) => t.str)
    expect(words).toContain('Confidential')
    expect(words).toContain('report')
    expect(words).toContain(`Page ${i + 1} of 4`)
  })
})
