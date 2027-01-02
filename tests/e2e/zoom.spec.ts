// The page in the editors, made larger: by the buttons and with Ctrl and the wheel, with what is pointed at staying put.
import { test, expect } from './fixtures'
import { seenText } from './pdf'

test('zoom in an editor: the spot under the pointer stays, and what is placed lands where it was clicked', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  const sheet = editor.getByRole('img', { name: 'Page 1' })
  await expect(sheet).toBeVisible({ timeout: 20_000 })
  const fitted = (await sheet.boundingBox())!

  // Pointing at a spot a third of the way down, zoom in on it.
  const spot = { x: fitted.x + fitted.width * 0.4, y: fitted.y + fitted.height * 0.35 }
  await page.mouse.move(spot.x, spot.y)
  await page.keyboard.down('Control')
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -60)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await sheet.boundingBox())!.width / fitted.width).toBeGreaterThan(1.8)
  const large = (await sheet.boundingBox())!
  const [across, down] = [(spot.x - large.x) / large.width, (spot.y - large.y) / large.height]
  // Sideways it stays in the middle for as long as it is narrower than the window.
  expect(Math.abs(across - 0.4)).toBeLessThan(0.1)
  expect(down).toBeCloseTo(0.35, 1)

  await editor.getByRole('button', { name: 'Text', exact: true }).click()
  await page.mouse.click(spot.x, spot.y)
  await page.keyboard.type('Zoomed')
  await page.keyboard.press('Escape')

  // A signature or a tick placed from the keyboard comes into view rather than somewhere off the screen.
  await editor.getByRole('button', { name: 'Tick', exact: true }).press('Enter')
  await expect(editor.getByRole('button', { name: /^Tick\. Arrow/ })).toBeInViewport()

  // And back with the buttons, until the whole page is there again.
  const out = editor.getByRole('button', { name: 'Zoom out' })
  while (await out.isEnabled()) await out.click()
  expect((await sheet.boundingBox())!.width).toBeCloseTo(fitted.width, 0)
  const box = (await editor.getByRole('button', { name: /^Text: Zoomed/ }).boundingBox())!
  expect(Math.abs(box.x - (fitted.x + across * fitted.width))).toBeLessThan(6)
  expect(Math.abs(box.y + box.height / 2 - (fitted.y + down * fitted.height))).toBeLessThan(12)
  await editor.getByRole('button', { name: 'Done' }).click()
  expect((await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str)).toContain('Zoomed')
})

test('the other editors zoom too', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  for (const [tool, name] of [[/^Make a form/, 'Make a form'], [/^Edit text/, 'Edit text']] as const) {
    await app.tool(tool)
    const editor = page.getByRole('dialog', { name })
    const sheet = editor.getByRole('img', { name: 'Page 1' })
    await expect(sheet).toBeVisible({ timeout: 20_000 })
    const before = (await sheet.boundingBox())!.width
    await editor.getByRole('button', { name: 'Zoom in' }).click()
    await expect(editor.getByText('125%')).toBeVisible()
    expect((await sheet.boundingBox())!.width / before).toBeCloseTo(1.25, 1)
    await editor.getByRole('button', { name: 'Done' }).click()
  }
})
