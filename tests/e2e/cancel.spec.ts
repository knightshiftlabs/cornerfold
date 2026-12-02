// Stopping work in a real browser, with the real PDF engine: a job that is stuck can be cancelled, the engine is
// replaced, and the next export works.
import { test, expect } from './fixtures'

test.beforeEach(async ({ app }) => app.open())

test('Cancel stops a stuck export, says so, and the next export works', async ({ page, app }) => {
  // Make the engine swallow merge jobs, as if it were stuck. Everything else about it is real.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, message: unknown, transfer?: Transferable[]) {
      if ((window as unknown as { __stuck?: boolean }).__stuck && (message as { op?: string })?.op === 'merge') return
      return send.call(this, message, transfer as Transferable[])
    } as typeof Worker.prototype.postMessage
  })
  await page.reload()
  await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
  await app.add('report.pdf')
  await app.thumbnails(4)

  await page.evaluate(() => ((window as unknown as { __stuck: boolean }).__stuck = true))
  await page.getByRole('button', { name: /^Export/ }).first().click()

  const cancel = page.getByRole('button', { name: 'Cancel' })
  await expect(cancel).toBeVisible() // appears once the job is clearly not instant
  await expect(page.getByRole('status').filter({ hasText: 'Exporting' })).toBeVisible()
  await cancel.click()

  await expect(app.notice()).toContainText('Cancelled')
  await expect(cancel).toBeHidden()
  await expect(page.getByRole('button', { name: /^Export/ }).first()).toBeEnabled() // the page is usable again
  await expect(page.getByText(/Export failed/)).toHaveCount(0) // a cancel is not reported as a failure

  await page.evaluate(() => ((window as unknown as { __stuck: boolean }).__stuck = false))
  const out = await app.exportPdf() // a fresh engine, sent its files again
  expect(out.name).toMatch(/\.pdf$/)
  expect(out.bytes.length).toBeGreaterThan(1000)
})
