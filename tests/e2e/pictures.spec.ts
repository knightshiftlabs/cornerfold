// Pictures in the pages, end to end: the stored pictures come out at their own size, once each, and never from a page
// with a redaction on it.
import { test, expect } from './fixtures'
import { imageSize, unzip } from './pdf'

const editor = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: 'Fill and sign' })

test.beforeEach(async ({ app }) => {
  await app.open()
  await app.add('scan.pdf') // three pages that are each one 2400 x 3400 photo, and a page with a 1400 x 1000 PNG that has see-through parts
  await app.thumbnails(4)
})

test('every stored picture comes out once, at its own size, as PNG, keeping its transparency', async ({ page, app }) => {
  // Page 1 twice: the same picture must not come out twice.
  await app.card(1).click()
  await app.tool(/^Duplicate/)
  await app.thumbnails(5)
  // Page 1 is still selected, and a tool works on the selected pages. Clearing the selection with its button, not with
  // the Escape key, which is ignored while the menu is still closing (slower browsers pressed it too early).
  await page.getByRole('button', { name: 'Clear selection' }).click()
  await expect(page.getByRole('button', { name: 'Clear selection' })).toHaveCount(0)
  await app.tool(/Pictures in the pages/)
  await expect(app.dialog()).toContainText('all 5 pages')
  // The notice is up for a few seconds only, so it is watched for from the moment the button is pressed: in slower
  // browsers (Firefox in CI) it could come and go while the download was still being collected.
  test.setTimeout(180_000)
  const pressed = Date.now()
  const [out] = await Promise.all([
    app.download(() => app.dialog().getByRole('button', { name: 'Save pictures' }).click(), 110_000),
    // Long enough for a reader that stops answering to be replaced (45 seconds), as the app does for people. That has
    // happened twice on GitHub's machines, for a cause not found yet; it is noted below, so it doesn't go unseen.
    expect(app.notice()).toContainText('Saved 4 pictures', { timeout: 100_000 }),
  ])
  const took = Date.now() - pressed
  if (took > 30_000) test.info().annotations.push({ type: 'the PDF reader had to be replaced', description: `${took} ms` })
  expect(out.name).toBe('scan-pictures.zip')
  const files = unzip(out.bytes)
  expect(Object.keys(files).sort()).toEqual(['scan-page-01-picture-1.png', 'scan-page-03-picture-1.png', 'scan-page-04-picture-1.png', 'scan-page-05-picture-1.png'])
  expect(Object.values(files).map((b) => imageSize(b).join('x'))).toEqual(['2400x3400', '2400x3400', '2400x3400', '1400x1000'])
  expect(files['scan-page-05-picture-1.png'][25]).toBe(6) // PNG colour type 6: with an alpha channel
})

test('a page with a redaction box gives no pictures, and the notice says it was skipped', async ({ page, app }) => {
  await app.tool(/Fill and sign/)
  const stageImg = editor(page).getByRole('img', { name: 'Page 1' })
  await expect(stageImg).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
  const b = (await stageImg.locator('..').boundingBox())!
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  await expect(editor(page)).toHaveCount(0)
  await app.tool(/Pictures in the pages/)
  const out = await app.download(() => app.dialog().getByRole('button', { name: 'Save pictures' }).click())
  expect(Object.keys(unzip(out.bytes)).sort()).toEqual(['scan-page-02-picture-1.png', 'scan-page-03-picture-1.png', 'scan-page-04-picture-1.png'])
  await expect(app.notice()).toContainText('1 page with redactions skipped')
})

/**
 * Makes the reader that opens full-size copies go silent: its next `times` pictures never arrive. Everything else is real.
 * pdf.js listens to one worker in two places (for the reader, and for the file), so a picture has to be kept from both:
 * kept from the first alone it still arrived, and these tests passed, most of the time, without any silence to test.
 */
async function silence(page: import('@playwright/test').Page, times: number) {
  await page.evaluate((times) => {
    const w = window as unknown as { __silent: number; __swallowed: number }
    w.__silent = times
    w.__swallowed = 0
    const kept = new WeakSet<Event>()
    const listen = Worker.prototype.addEventListener
    Worker.prototype.addEventListener = function (this: Worker, type: string, on: EventListener, options?: AddEventListenerOptions) {
      if (type !== 'message') return listen.call(this, type, on, options)
      const heard = (e: Event) => {
        const { action, data } = (e as MessageEvent).data ?? {}
        if (kept.has(e)) return
        if (action === 'obj' && data?.[2] === 'Image' && w.__silent > 0) return void (kept.add(e), w.__silent--, w.__swallowed++)
        on(e)
      }
      return listen.call(this, type, heard as EventListener, options)
    } as typeof Worker.prototype.addEventListener
  }, times)
}

test('if the PDF reader stops answering, a fresh one takes over and nothing is lost (regression: it stayed busy for good)', async ({ page, app }) => {
  await page.clock.install()
  await silence(page, 1)
  await app.tool(/Pictures in the pages/)
  const saved = app.download(() => app.dialog().getByRole('button', { name: 'Save pictures' }).click())
  await expect.poll(() => page.evaluate(() => (window as unknown as { __swallowed: number }).__swallowed), { timeout: 20_000 }).toBe(1)
  // It really is stuck: long after a page is normally done, it is still on the first.
  await page.clock.runFor(30_000)
  await expect(page.getByText('Looking for pictures on page 1 of 4').first()).toBeVisible()
  await page.clock.fastForward(16_000) // longer in all than any ordinary step takes
  expect(Object.keys(unzip((await saved).bytes))).toHaveLength(4)
})

test('Cancel ends it even while the PDF reader isn’t answering, and it works the next time', async ({ page, app }) => {
  await silence(page, 1)
  await app.tool(/Pictures in the pages/)
  await app.dialog().getByRole('button', { name: 'Save pictures' }).click()
  // It really is stuck: seconds later, it is still on the first page.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __swallowed: number }).__swallowed), { timeout: 20_000 }).toBe(1)
  await page.waitForTimeout(3000)
  await expect(page.getByText('Looking for pictures on page 1 of 4').first()).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText(/^Looking for pictures/)).toHaveCount(0)
  await app.tool(/Pictures in the pages/)
  const out = await app.download(() => app.dialog().getByRole('button', { name: 'Save pictures' }).click())
  expect(Object.keys(unzip(out.bytes))).toHaveLength(4)
})
