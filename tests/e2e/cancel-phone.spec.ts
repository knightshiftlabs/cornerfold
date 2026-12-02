// Cancel on a phone, where the status text in the top bar is hidden.
import { test, expect } from './fixtures'

test.beforeEach(async ({ app }) => app.open())

test('Cancel is reachable on a phone, where the status text in the top bar is hidden', async ({ page, app }) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, message: unknown, transfer?: Transferable[]) {
      if ((message as { op?: string })?.op === 'merge') return
      return send.call(this, message, transfer as Transferable[])
    } as typeof Worker.prototype.postMessage
  })
  await page.reload()
  await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await page.getByRole('button', { name: /^Export/ }).first().click()
  const cancel = page.getByRole('button', { name: 'Cancel' })
  await expect(cancel).toBeVisible()
  const box = (await cancel.boundingBox())!
  const view = page.viewportSize()!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(view.width) // fully on screen
  await cancel.click()
  await expect(cancel).toBeHidden()
})
