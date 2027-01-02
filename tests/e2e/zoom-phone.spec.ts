// Two fingers on the page of an editor make it larger, and the bars around it stay as they are.
import { test, expect } from './fixtures'

test('pinching the page in Fill and sign', async ({ page, app }) => {
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  const sheet = editor.getByRole('img', { name: 'Page 1' })
  await expect(sheet).toBeVisible({ timeout: 20_000 })
  const before = (await sheet.boundingBox())!
  const bar = (await editor.getByRole('button', { name: 'Done' }).boundingBox())!
  const mid = { x: before.x + before.width / 2, y: before.y + before.height / 2 }

  // The pen is in hand, and the first finger starts to draw before the second one lands: that stroke doesn't stay.
  await editor.getByRole('button', { name: 'Draw', exact: true }).click()
  const touch = await page.context().newCDPSession(page)
  const fingers = (apart: number, n = 2) => [{ x: mid.x - apart, y: mid.y, id: 0 }, { x: mid.x + apart, y: mid.y, id: 1 }].slice(0, n)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30, 1) })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) })
  for (let d = 35; d <= 90; d += 5) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(d) })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

  await expect.poll(async () => (await sheet.boundingBox())!.width / before.width).toBeGreaterThan(2)
  expect((await editor.getByRole('button', { name: 'Done' }).boundingBox())!).toEqual(bar)
  await expect(editor.getByRole('button', { name: /^Drawing\. Arrow/ })).toHaveCount(0)
})
