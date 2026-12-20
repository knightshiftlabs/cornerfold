// Photos on pages are drawn as a PDF shows them, whichever JPEG decoder the browser uses: one marked as turned by
// its camera (EXIF orientation) is shown as stored, not turned, and a CMYK photo keeps its colours. A browser's own
// decoder applies the camera's turn unless told not to, which is why this is checked.
import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

/** The average colour of a part of a page's card, as fractions of its width and height. */
async function colourAt(page: Page, n: number, [x0, y0, x1, y1]: number[]) {
  const img = page.getByRole('button', { name: `Page ${n}` }).locator('img').first()
  await expect(img).toBeVisible({ timeout: 20_000 })
  return img.evaluate(async (el: HTMLImageElement, box) => {
    await el.decode().catch(() => {})
    const c = document.createElement('canvas')
    c.width = el.naturalWidth
    c.height = el.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(el, 0, 0)
    const [a, b, w, h] = [box[0] * c.width, box[1] * c.height, (box[2] - box[0]) * c.width, (box[3] - box[1]) * c.height].map(Math.round)
    const d = x.getImageData(a, b, w, h).data
    const sum = [0, 0, 0]
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k]
    return sum.map((s) => Math.round(s / (d.length / 4)))
  }, [x0, y0, x1, y1])
}

test('photo pages are drawn as stored, with their colours', async ({ page, app }) => {
  await app.open()
  await app.add('jpeg-kinds.pdf')
  await app.thumbnails(4)
  const left = await colourAt(page, 1, [0.02, 0.05, 0.12, 0.2])
  const right = await colourAt(page, 1, [0.88, 0.05, 0.98, 0.2])
  const cmyk = await colourAt(page, 2, [0.3, 0.3, 0.7, 0.7])
  // Stored as it is: red down the left side, pale grey down the right. Turned, the top would be red all the way.
  expect(left[0]).toBeGreaterThan(180)
  expect(left[1]).toBeLessThan(90)
  for (const c of right) expect(c).toBeGreaterThan(200)
  // The CMYK photo comes out a mid grey (each channel about 117 of 255), not black, white or with its colours inverted.
  for (const c of cmyk) expect(Math.abs(c - 117)).toBeLessThan(25)
  // JPEG 2000: blue on the left, yellow on the right (decoded by pdf.js's own decoder, a separate file it loads).
  const blue = await colourAt(page, 3, [0.1, 0.3, 0.4, 0.7])
  const yellow = await colourAt(page, 3, [0.6, 0.3, 0.9, 0.7])
  expect(blue[2]).toBeGreaterThan(150)
  expect(blue[0]).toBeLessThan(80)
  expect(yellow[0]).toBeGreaterThan(200)
  expect(yellow[2]).toBeLessThan(80)
})

test('the large preview keeps a photo at its full detail, though page cards may read it smaller', async ({ page, app }) => {
  await app.open()
  await app.add('jpeg-kinds.pdf')
  await app.thumbnails(4)
  await app.card(4).hover()
  await app.card(4).getByRole('button', { name: 'Enlarge page' }).click()
  const image = page.getByRole('dialog', { name: 'Page 4 of 4' }).locator('img')
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth), { timeout: 20_000 }).toBeGreaterThan(1000)
  // Across the middle of the page, a fine checkerboard varies sharply from pixel to pixel; read at a reduced size and
  // enlarged again, it would be an even grey. Read until it is drawn: Safari's engine (WebKit) can report the size of a
  // picture before it will paint it, and a canvas then gets nothing (a spread of 0, seen once in CI).
  const spread = () => image.evaluate(async (el: HTMLImageElement) => {
    await el.decode().catch(() => {})
    const c = document.createElement('canvas')
    c.width = el.naturalWidth
    c.height = el.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(el, 0, 0)
    const row = x.getImageData(0, Math.round(c.height / 2), c.width, 1).data
    const v = Array.from({ length: row.length / 4 }, (_, i) => row[i * 4])
    const mean = v.reduce((a, b) => a + b, 0) / v.length
    return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length)
  })
  await expect.poll(spread, { timeout: 20_000 }).toBeGreaterThan(40)
})
