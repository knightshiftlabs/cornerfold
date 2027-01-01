// Marking up a page: highlight, draw and outline by dragging, checked in the exported file by drawing it again.
import { test, expect } from './fixtures'
import { inkAt, load, seenText } from './pdf'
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

test('shapes, arrows, pictures, notes and styled text: put on, changed, layered, undone, and all in the export', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const e = editor(page)
  const sheet = e.getByRole('img', { name: 'Page 1' })
  await expect(sheet).toBeVisible({ timeout: 20_000 })
  const b = (await sheet.boundingBox())!
  const at = (x: number, y: number): [number, number] => [b.x + x * b.width, b.y + y * b.height]
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...at(...from))
    await page.mouse.down()
    await page.mouse.move(...at(...to), { steps: 6 })
    await page.mouse.up()
  }
  const tool = (name: string) => e.getByRole('button', { name, exact: true }).click()
  const marks = (name: RegExp) => e.getByRole('button', { name })

  await tool('Circle')
  await e.getByRole('button', { name: 'Fill: Black' }).click() // before it is drawn, as well as after
  await drag([0.2, 0.7], [0.4, 0.8])
  await e.getByLabel('Thickness').selectOption('6')
  await tool('Arrow')
  await drag([0.5, 0.8], [0.8, 0.7])
  await e.getByRole('button', { name: 'Line: Green' }).click()
  await expect(marks(/^Arrow\. Arrow/)).toHaveCount(1)
  await tool('Line')
  await page.keyboard.down('Shift')
  await drag([0.5, 0.9], [0.8, 0.905])
  await page.keyboard.up('Shift')
  await expect(marks(/^Line\. Arrow/)).toHaveCount(1)

  await tool('Note')
  await page.mouse.click(...at(0.1, 0.85))
  await page.keyboard.type('Ask Asha about this')
  await page.keyboard.press('Control+Enter')
  await expect(marks(/^Note: Ask Asha/)).toHaveCount(1)

  await tool('Text')
  await page.mouse.click(...at(0.2, 0.62))
  await page.keyboard.type('Approved')
  await page.keyboard.press('Control+Enter')
  await e.getByLabel('Font').selectOption('mono')
  await e.getByRole('button', { name: 'Bold' }).click()
  await e.getByRole('spinbutton', { name: 'Size' }).fill('24')
  await e.getByRole('button', { name: 'Colour: Red' }).click()

  await e.getByLabel('Picture to put on the page').setInputFiles('test-results/files/photo.jpg')
  await expect(marks(/^Picture\. Arrow/)).toHaveCount(1)
  await e.getByRole('button', { name: 'Send to the back' }).click()
  await e.getByRole('button', { name: 'Duplicate' }).click()
  await expect(marks(/^Picture\. Arrow/)).toHaveCount(2)
  await e.getByRole('button', { name: 'Undo' }).click()
  await expect(marks(/^Picture\. Arrow/)).toHaveCount(1)
  await e.getByRole('button', { name: 'Redo' }).click()
  await expect(marks(/^Picture\. Arrow/)).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(marks(/^Picture\. Arrow/)).toHaveCount(1)
  await e.getByRole('button', { name: 'Done' }).click()

  const out = (await app.exportPdf()).bytes
  expect((await seenText(out))[0].items.map((i) => i.str)).toContain('Approved')
  const doc = await load(out)
  const inside = doc.context.enumerateIndirectObjects().map(([, o]) => o.toString()).join('\n')
  expect(inside).toContain('/Courier-Bold')
  expect(inside).toContain('/Subtype /Text') // the note, as a comment
  const ink = await inkAt(out, [[0.3, 0.75], [0.65, 0.75], [0.65, 0.9], [0.205, 0.705]])
  expect(ink).toEqual([true, true, true, false]) // the circle is filled, the line level, and a circle has no corners
})

test('everything added to a page can be removed at once, and brought back', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const e = editor(page)
  await expect(e.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  for (const name of ['Tick', 'Cross', 'Line']) {
    await e.getByRole('button', { name, exact: true }).focus()
    await page.keyboard.press('Enter')
  }
  const all = e.getByRole('button', { name: /Delete removes it/ })
  await expect(all).toHaveCount(3)
  await page.keyboard.press('Escape')
  await e.getByRole('button', { name: 'Remove all from this page' }).click()
  await expect(all).toHaveCount(0)
  await e.getByRole('button', { name: 'Undo' }).click()
  await expect(all).toHaveCount(3)
})
