// iPhone photos (HEIC) in browsers that can't open them: decoded here, upright, in the right colours, and kept for offline.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { FILES, expect, test } from './fixtures'
import { exportedColours, pageSizes } from './pdf'

const PHOTO = 'tests/fixtures/photo-p3-turned.heic'
const add = async (page: Page, ...files: string[]) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Choose files|Add files)$/ }).first().click()])
  await chooser.setFiles(files)
}
/** Within a few steps: the photo was compressed twice on its way. */
const close = (got: number[], want: number[]) => expect(Math.max(...got.map((v, i) => Math.abs(v - want[i]))), `${got} is near ${want}`).toBeLessThan(7)

test('a turned photo in an iPhone’s colours comes out upright and true, whatever the file is called', async ({ page, app }) => {
  await app.open()
  // Photos sent on by other apps are often called .jpg without being one.
  const wrong = join(FILES, 'really-heic.jpg')
  writeFileSync(wrong, readFileSync(PHOTO))
  await add(page, PHOTO, 'tests/fixtures/photo-see-through.heic', wrong)
  await app.thumbnails(3)
  const { bytes } = await app.exportPdf()
  const [a, b, c] = await pageSizes(bytes)
  expect([a, b, c].map((s) => s.split('x').map(Number)).map(([w, h]) => w < h)).toEqual([true, false, true])
  for (const n of [1, 3]) {
    const seen = await exportedColours(bytes, [[0.75, 0.12], [0.75, 0.37], [0.75, 0.62], [0.75, 0.87], [0.1, 0.5]], n)
    ;[[255, 0, 0], [0, 183, 78], [128, 128, 128], [34, 61, 208], [255, 255, 255]].forEach((want, i) => close(seen[i], want))
  }
  // In the web's own colours, and see-through where it was.
  close((await exportedColours(bytes, [[0.37, 0.2]], 2))[0], [60, 180, 90])
})

test('a damaged one says so, and the others still come in', async ({ page, app }) => {
  await app.open()
  const cut = join(FILES, 'cut-short.heic')
  writeFileSync(cut, readFileSync(PHOTO).subarray(0, 2500))
  await add(page, cut, PHOTO)
  await app.thumbnails(1)
  await expect(app.notice()).toContainText('cut-short.heic couldn’t be opened as a HEIC photo')
})

test('when the decoder can’t be fetched it says that, not that the photo is bad', async ({ page, app, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test stop a worker’s own requests')
  await app.open()
  let stop = true
  await page.context().route(/libheif-.*\.wasm/, (route) => (stop ? route.abort() : route.continue()))
  await add(page, PHOTO)
  await expect(app.notice()).toContainText('couldn’t be loaded', { timeout: 20_000 })
  stop = false
  await add(page, PHOTO)
  await app.thumbnails(1)
})
