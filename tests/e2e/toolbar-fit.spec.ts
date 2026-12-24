// The top bar never runs off the edge, at any width from a small phone to a desktop, with or without pages selected:
// what doesn't fit steps into the Tools menu (Compress, Split) or loses its words and keeps its icon.
import { test, expect } from './fixtures'

test('the top bar fits at every width, with and without a selection', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf', 'photo.jpg')
  await app.thumbnails(5)
  const header = page.locator('header')
  for (const selected of [false, true]) {
    if (selected) await page.keyboard.press('ControlOrMeta+a')
    for (const width of [320, 360, 390, 430, 600, 640, 700, 767, 768, 820, 900, 1023, 1024, 1180, 1279, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      const [scroll, client] = await header.evaluate((h) => [h.scrollWidth, h.clientWidth])
      expect(scroll, `${width}px wide${selected ? ', pages selected' : ''}`).toBeLessThanOrEqual(client)
      await expect(page.getByRole('button', { name: 'Export' })).toBeInViewport({ ratio: 1 })
    }
  }
})
