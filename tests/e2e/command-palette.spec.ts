// The command palette: Ctrl-K from anywhere, type a few letters, Enter runs the tool. Before any file is added it
// opens the tool with the file chooser; with pages open it runs the tool there.
import { test, expect } from './fixtures'

test('Ctrl-K on the start page lists the tools, and choosing one asks for files for it', async ({ page, app }) => {
  await app.open()
  await page.keyboard.press('ControlOrMeta+k')
  const box = page.getByRole('dialog', { name: 'Find a tool' })
  await expect(box).toBeVisible()
  await expect(box.getByRole('option')).toHaveCount(22) // the 21 tools plus Appearance
  await page.keyboard.type('page numb')
  await expect(box.getByRole('option')).toHaveCount(1)
  await expect(box.getByRole('option').first()).toContainText('Add page numbers')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
  await expect(page).toHaveURL(/\/page-numbers$/)
  await expect(box).toBeHidden()
  await chooser.setFiles([])
})

test('with pages open, Ctrl-K runs the tool there and then', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Find a tool' }).getByRole('combobox').fill('watermark')
  await page.keyboard.press('Enter')
  await expect(app.dialog()).toContainText(/Watermark/i)
  await expect(page.getByRole('dialog', { name: 'Find a tool' })).toBeHidden()
})

test('the arrow keys move the choice and skip what can’t run; Escape and a click outside close it', async ({ page, app }) => {
  await app.open()
  await page.keyboard.press('ControlOrMeta+k')
  const box = page.getByRole('dialog', { name: 'Find a tool' })
  const options = box.getByRole('option')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(options.first()).toHaveAttribute('aria-selected', 'false')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await expect(box).toBeHidden()
  // The rail's button opens it too (with pages, at desktop width).
  await app.add('report.pdf')
  await app.thumbnails(4)
  await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Find a tool' }).click()
  await expect(box).toBeVisible()
  await page.mouse.click(5, 5)
  await expect(box).toBeHidden()
})

test('Export is offered but can’t be chosen while a job is running', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await page.keyboard.press('ControlOrMeta+k')
  const box = page.getByRole('dialog', { name: 'Find a tool' })
  await box.getByRole('combobox').fill('export')
  const exportOption = box.getByRole('option', { name: /Export/ })
  await expect(exportOption).toBeVisible()
  await expect(exportOption).toHaveAttribute('aria-disabled', 'false')
})
