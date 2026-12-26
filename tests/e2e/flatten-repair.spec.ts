// Flatten a photo, Repair, and Markdown, end to end.
import { test, expect } from './fixtures'
import { load, pageSizes, seenText } from './pdf'

test.describe.configure({ timeout: 180_000 })

test('a photo taken at an angle becomes a flat page that can be read', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('page-photo.jpg')
  await app.thumbnails(1)
  await app.tool(/Flatten a photo/)
  await expect(app.dialog()).toContainText('Found the paper.', { timeout: 20_000 })
  // Found where it is: the top edge is 54% of the photo wide, the bottom 94%.
  const left = async (name: RegExp) => Number(/(\d+)% across/.exec((await app.dialog().getByRole('button', { name }).getAttribute('aria-label'))!)![1])
  expect(Math.abs((await left(/^Top left/)) - 23)).toBeLessThanOrEqual(2)
  expect(Math.abs((await left(/^Bottom left/)) - 3)).toBeLessThanOrEqual(2)
  await app.dialog().getByRole('button', { name: 'Flatten', exact: true }).click()
  await expect(app.notice()).toContainText('Flattened 1 photo.', { timeout: 100_000 })
  expect(await pageSizes((await app.exportPdf()).bytes)).toEqual(['595x842'])

  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText('Read the text on 1 page.', { timeout: 150_000 })
  const words = (await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str).join(' ')
  expect(words).toContain('7781')
  expect(words.match(/December/g)?.length).toBeGreaterThanOrEqual(18)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await pageSizes((await app.exportPdf()).bytes))[0]).toBe('1125x1500')
})

test('when the paper can’t be told from the table, the corners are placed by hand', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('white-photo.jpg')
  await app.thumbnails(1)
  await app.tool(/Flatten a photo/)
  const dialog = app.dialog()
  await expect(dialog).toContainText('Couldn’t tell where the paper ends.', { timeout: 20_000 })
  await expect(dialog.getByRole('button', { name: 'Flatten', exact: true })).toBeDisabled()
  const corner = dialog.getByRole('button', { name: /^Top left corner/ })
  // By keyboard, and by dragging.
  await corner.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await expect(corner).toHaveAttribute('aria-label', /15% across, 10% down/)
  const photo = (await dialog.getByRole('img', { name: 'Photo 1' }).boundingBox())!
  const from = (await corner.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(photo.x + photo.width * 0.23, photo.y + photo.height * 0.13, { steps: 5 })
  await page.mouse.up()
  await expect(corner).toHaveAttribute('aria-label', /2[23]% across, 1[23]% down/)
  await dialog.getByRole('button', { name: 'Flatten', exact: true }).click()
  await expect(app.notice()).toContainText('Flattened 1 photo.', { timeout: 100_000 })
})

test('pages with text can’t be flattened, and it says so', async ({ app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Flatten a photo/)
  await expect(app.dialog()).toContainText('There’s no photo to flatten here.', { timeout: 20_000 })
})

test('a file cut short gives back its pages, and says what happened', async ({ app }) => {
  await app.open()
  await app.add('cut-short.pdf')
  await expect(app.notice()).toContainText('cut-short.pdf is badly damaged, probably cut short. Cornerfold saved the 3 pages it could find', { timeout: 30_000 })
  await app.thumbnails(3)
  const text = await seenText((await app.exportPdf()).bytes)
  expect(text.map((p) => p.items.map((i) => i.str).join(''))).toEqual(['Rescued page 1', 'Rescued page 2', 'Rescued page 3'])
})

test('a file that shows but could not be written is repaired on the way out', async ({ app }) => {
  await app.open()
  await app.add('headless.pdf')
  await app.thumbnails(3)
  const out = (await app.exportPdf()).bytes
  expect((await load(out)).getPageCount()).toBe(3)
  expect((await seenText(out))[2].items.map((i) => i.str).join('')).toBe('Rescued page 3')
})

test('the Markdown page opens the text panel ready for it, and keeps a table', async ({ app, page }) => {
  await page.goto('/pdf-to-markdown')
  await app.add('archival.pdf')
  await expect(app.dialog().getByRole('radio', { name: 'Markdown' })).toBeChecked({ timeout: 20_000 })
  await app.dialog().getByRole('button', { name: 'Extract text' }).click()
  const text = app.dialog().getByLabel('The text')
  await expect(text).toHaveValue(/\| Item \| Cost \|\n\| --- \| --- \|\n\| Paper \|  \|\n\| Ink \| 40 \|/)
  await expect(text).toHaveValue(/## SECOND-PAGE heading/)
  expect((await app.download(() => app.dialog().getByRole('button', { name: 'Save as .md' }).click())).name).toMatch(/\.md$/)
})
