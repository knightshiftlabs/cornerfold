// Compare two PDFs, in a real browser with the real PDF engine: pages added, taken out and changed, words changed,
// a page with no text compared by how it looks, and a file chosen only for comparing.
import { readFileSync } from 'node:fs'
import { test, expect } from './fixtures'

test.beforeEach(async ({ app }) => {
  await app.open()
})

test('compares two added files: words changed, a page added, one taken out, a drawing moved', async ({ app, page }) => {
  await app.add('contract-v1.pdf', 'contract-v2.pdf')
  await expect(app.cards()).toHaveCount(10)
  await app.tool(/Compare two PDFs/)
  const dialog = app.dialog()
  await expect(dialog.getByLabel('Old version')).toHaveValue(/.+/)
  await expect(dialog.getByLabel('Old version').locator('option:checked')).toHaveText('contract-v1 (5 pages)')
  await expect(dialog.getByLabel('New version').locator('option:checked')).toHaveText('contract-v2 (5 pages)')
  await dialog.getByRole('button', { name: 'Compare', exact: true }).click()

  await expect(dialog.getByRole('status')).toHaveText('3 pages changed, 1 page added and 1 page taken out. 1 word taken out and 1 put in.')
  const changes = dialog.getByRole('list', { name: 'Changes' }).getByRole('listitem')
  await expect(changes).toHaveCount(5)
  await expect(changes.nth(0).getByRole('heading')).toHaveText('Page 2')
  await expect(changes.nth(0).locator('del')).toHaveText(/500/)
  await expect(changes.nth(0).locator('ins')).toHaveText(/650/)
  await expect(changes.nth(1).getByRole('heading')).toHaveText('New page 3')
  // The schedule's words are the same; its logo changed colour.
  await expect(changes.nth(2).getByRole('heading')).toHaveText('Old page 3, now page 4')
  await expect(changes.nth(2)).toContainText('The words are the same, but the page looks different')
  await expect(changes.nth(3).getByRole('heading')).toHaveText('Old page 4, now page 5')
  await expect(changes.nth(3)).toContainText('they look different')
  await expect(changes.nth(4).getByRole('heading')).toHaveText('Old page 5, taken out')

  const saved = await app.download(() => dialog.getByRole('button', { name: 'Save as .txt' }).click())
  const text = Buffer.from(saved.bytes).toString('utf8')
  expect(saved.name).toMatch(/^contract-v1[ _]vs[ _]contract-v2\.txt$/) // Safari turns spaces in download names into _
  expect(text).toContain('The rent is [-500-] {+650+} a month')
  expect(text).toContain('--- New page 3 ---')
  expect(text).toContain('--- Old page 3, now page 4 ---\n\n(The words are the same, but the page looks different: a picture, colour or layout changed.)')
  // Comparing changes nothing about the pages themselves.
  await page.keyboard.press('Escape')
  await expect(app.cards()).toHaveCount(10)
})

test('a file chosen only for comparing is not added to the pages, and the same file twice is refused', async ({ app, page }) => {
  await app.add('contract-v1.pdf')
  await app.tool(/Compare two PDFs/)
  const dialog = app.dialog()
  await expect(dialog.getByRole('button', { name: 'Compare', exact: true })).toBeDisabled()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByLabel('New version').selectOption({ label: 'Choose a PDF on this device…' })])
  await chooser.setFiles('test-results/files/contract-v1.pdf')
  await expect(dialog.getByRole('alert')).toHaveText('Choose two different files.')
  const [again] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByLabel('New version').selectOption({ label: 'Choose a PDF on this device…' })])
  await again.setFiles('test-results/files/contract-v2.pdf')
  await expect(dialog.getByLabel('New version').locator('option:checked')).toHaveText('contract-v2 (5 pages)')
  await dialog.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('3 pages changed')
  await page.keyboard.press('Escape')
  await expect(app.cards()).toHaveCount(5)
})

test('the same text saved differently: no differences', async ({ app }) => {
  // Same pages and words, different bytes: written again without object streams.
  expect(readFileSync('test-results/files/contract-v1.pdf').equals(readFileSync('test-results/files/contract-v1-resaved.pdf'))).toBe(false)
  await app.add('contract-v1.pdf', 'contract-v1-resaved.pdf')
  await expect(app.cards()).toHaveCount(10)
  await app.tool(/Compare two PDFs/)
  await app.dialog().getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(app.dialog().getByRole('status')).toHaveText('No differences found.', { timeout: 20_000 })
  await expect(app.dialog().getByRole('list', { name: 'Changes' })).toHaveCount(0)
})
