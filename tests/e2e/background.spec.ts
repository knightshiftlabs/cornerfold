// Work goes on when the tab is hidden. A browser gives a hidden tab no frames to draw in, and the PDF reader draws only
// when it is given one, so without help a job stops where it is until the tab is looked at again, and says nothing.
import { test, expect } from './fixtures'
import { load } from './pdf'

test('cleaning scans, and saving pages as images, finish while no frames are given', async ({ app, page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    const w = window as unknown as { __frames: boolean }
    w.__frames = true
    const real = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => (w.__frames ? real(cb) : 0)
  })
  await app.open()
  await app.add('crooked-scan.pdf')
  await app.thumbnails(1)
  await app.tool(/Clean up scans/)
  await expect(app.dialog().getByRole('img', { name: 'Page 1 cleaned' })).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => ((window as unknown as { __frames: boolean }).__frames = false))
  await app.dialog().getByRole('button', { name: 'Clean up' }).click()
  await expect(app.notice()).toContainText('Cleaned 1 page', { timeout: 30_000 })
  await app.tool(/^Save as images/)
  await app.download(() => app.dialog().getByRole('button', { name: /^Save .*image/ }).click())
  expect((await load((await app.exportPdf()).bytes)).getPageCount()).toBe(1)
})
