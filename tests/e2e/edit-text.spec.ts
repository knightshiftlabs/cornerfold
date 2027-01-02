// Edit text, end to end: lines of a page changed in its own font, undone, and gone from the exported file.
import { test, expect } from './fixtures'
import { load, seenText } from './pdf'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit text' })
const line = (page: Page, name: string) => editor(page).getByRole('button', { name, exact: true })
const say = (page: Page) => editor(page).getByRole('textbox', { name: 'What this line says' })
const told = (page: Page) => editor(page).getByRole('status').last()

test('a line is changed in the page’s own font, taken back, and changed for good', async ({ page, app }) => {
  await app.open()
  await app.add('editable.pdf')
  await app.tool(/Edit text/)
  await expect(editor(page)).toBeVisible()
  await expect(told(page)).toContainText('Click a line')
  await line(page, 'Due on 14 March 2026').click()
  await expect(say(page)).toHaveValue('Due on 14 March 2026')
  await say(page).fill('Due on 21 March 2026')
  await say(page).press('Enter')
  await expect(told(page)).toHaveText('Changed, in the page’s own font.')
  await expect(line(page, 'Due on 21 March 2026')).toBeVisible()
  await editor(page).getByRole('button', { name: 'Undo' }).click()
  await expect(line(page, 'Due on 14 March 2026')).toBeVisible()
  await line(page, 'Due on 14 March 2026').click()
  await say(page).fill('Due on 30 April 2026')
  await editor(page).getByRole('button', { name: 'Change it' }).click()
  await expect(line(page, 'Due on 30 April 2026')).toBeVisible()

  // Longer than there is room for, and taken out altogether.
  await line(page, 'Please pay the full amount').click()
  await say(page).fill('Please pay the full amount, with the late fee added')
  await say(page).press('Enter')
  await expect(told(page)).toContainText('runs into what’s beside it')
  await line(page, 'Rs 4,500').click()
  await say(page).fill('')
  await editor(page).getByRole('button', { name: 'Remove the line' }).click()
  await expect(line(page, 'Rs 4,500')).toHaveCount(0)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  const { bytes } = await app.exportPdf()
  const words = (await seenText(bytes))[0].items.map((i) => i.str).join(' ')
  expect(words).toContain('Due on 30 April 2026')
  for (const gone of ['14 March', '4,500']) expect(words).not.toContain(gone)
  expect((await load(bytes)).getPageCount()).toBe(1)
})

test('it says when the font lacks a letter, when nothing can be done, and why', async ({ page, app }) => {
  await app.open()
  await app.add('editable.pdf')
  await app.tool(/Edit text/)
  await line(page, 'Invoice for Asha').click()
  await say(page).fill('Invoice for Ravi')
  await say(page).press('Enter')
  await expect(told(page)).toContainText('doesn’t have “R”, so “Ravi” is in a standard font like it')
  await line(page, 'Rs 4,500').click()
  await say(page).fill('₹4,500')
  await say(page).press('Enter')
  await expect(told(page)).toContainText('has “₹”. Nothing was changed.')
  await expect(say(page)).toHaveValue('₹4,500')
  await page.keyboard.press('Escape')
  await line(page, 'Draft').click()
  await expect(told(page)).toContainText('a line at an angle can’t be changed here')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(editor(page)).toHaveCount(0)
})

test('a scan is told apart from a page of text', async ({ page, app }) => {
  await app.open()
  await app.add('scan.pdf')
  await app.tool(/Edit text/)
  await expect(told(page)).toContainText('This page is a picture')
})

/** A point on the page, as a share of it, in pixels on screen. */
const spot = async (page: Page, x: number, y: number) => {
  const b = (await editor(page).getByRole('img', { name: 'Page 1' }).boundingBox())!
  return [b.x + x * b.width, b.y + y * b.height] as const
}
const where = async (page: Page, name: string) => (await line(page, name).boundingBox())!

test('a line is dragged somewhere else, nudged with the keys, and given another look, and the export has it so', async ({ page, app }) => {
  await app.open()
  await app.add('editable.pdf')
  await app.tool(/Edit text/)
  const before = await where(page, 'Due on 14 March 2026')
  // In one go, without choosing it first.
  await page.mouse.move(before.x + 30, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + 130, before.y + 220, { steps: 6 })
  await page.mouse.up()
  await expect(told(page)).toHaveText('Moved.')
  const moved = await where(page, 'Due on 14 March 2026')
  expect(moved.x - before.x).toBeCloseTo(100, -1)
  expect(moved.y - before.y).toBeCloseTo(220 - before.height / 2, -1)

  // The line is still the one chosen, and the keys move it on.
  await expect(line(page, 'Due on 14 March 2026')).toBeFocused()
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight')
  await expect.poll(async () => (await where(page, 'Due on 14 March 2026')).x - moved.x).toBeGreaterThan(40)
  const bar = editor(page).getByRole('toolbar', { name: 'Chosen line' })
  await bar.getByRole('button', { name: 'Bold' }).click()
  await expect(told(page)).toContainText('Changed.')
  await expect(bar.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('button', { name: 'Colour: Red' }).click()
  await expect(bar.getByRole('button', { name: 'Colour: Red' })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('spinbutton', { name: 'Size' }).fill('20')
  await expect.poll(async () => (await where(page, 'Due on 14 March 2026')).height / before.height).toBeCloseTo(20 / 12, 1)
  await bar.getByRole('combobox', { name: 'Font' }).selectOption('Serif')
  await expect(bar.getByRole('combobox', { name: 'Font' })).toContainText('Times')
  // New words that were typed but not put in go in with the next change.
  await say(page).fill('Due today')
  await bar.getByRole('button', { name: 'Italic' }).click()
  await expect(line(page, 'Due today')).toBeVisible()

  await editor(page).getByRole('button', { name: 'Done' }).click()
  const { bytes } = await app.exportPdf()
  const [first] = await seenText(bytes)
  const due = first.items.find((i) => i.str === 'Due today')!
  // In Times at 20 points, and where it was put.
  expect(due.width).toBeCloseTo((0.722 + 0.5 + 0.5 + 0.25 + 0.278 + 0.5 + 0.5 + 0.5 + 0.444) * 20, -1)
  expect(due.x).toBeGreaterThan(40 + 60)
  expect(first.items.map((i) => i.str).join(' ')).not.toContain('14 March')
})

test('a paragraph is chosen at once, several lines with Shift or a frame, and all move, change or go together', async ({ page, app }) => {
  await app.open()
  await app.add('editable.pdf')
  await app.tool(/Edit text/)
  await line(page, 'Due on 14 March 2026').dblclick()
  await expect(told(page)).toContainText('2 lines chosen')
  await line(page, 'Rs 4,500').click({ modifiers: ['Shift'] })
  await expect(told(page)).toContainText('3 lines chosen')
  const before = await Promise.all(['Due on 14 March 2026', 'Please pay the full amount', 'Rs 4,500'].map((n) => where(page, n)))
  await editor(page).getByRole('button', { name: 'Colour: Blue' }).click()
  await expect(told(page)).toContainText('Changed.')
  await page.mouse.move(before[1].x + 20, before[1].y + 8)
  await page.mouse.down()
  await page.mouse.move(before[1].x + 20, before[1].y + 68, { steps: 5 })
  await page.mouse.up()
  await expect(told(page)).toHaveText('Moved.')
  const after = await Promise.all(['Due on 14 March 2026', 'Please pay the full amount', 'Rs 4,500'].map((n) => where(page, n)))
  for (const [i, b] of after.entries()) expect([b.x - before[i].x, b.y - before[i].y].map(Math.round)).toEqual([0, 60])

  await page.keyboard.press('Escape')
  // A frame drawn around them from an empty place.
  await page.mouse.move(...(await spot(page, 0.03, 0.03)))
  await page.mouse.down()
  await page.mouse.move(...(await spot(page, 0.9, 0.6)), { steps: 4 })
  await page.mouse.up()
  await expect(told(page)).toContainText('4 lines chosen')
  await editor(page).getByRole('button', { name: 'Remove the lines' }).click()
  await expect(told(page)).toHaveText('4 lines taken out of the page.')
  await expect(editor(page).locator('[data-line]')).toHaveCount(1)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(editor(page).locator('[data-line]')).toHaveCount(5)
  await editor(page).getByRole('button', { name: 'Add text, pictures or shapes' }).click()
  await expect(page.getByRole('dialog', { name: 'Fill and sign' })).toBeVisible()
})
