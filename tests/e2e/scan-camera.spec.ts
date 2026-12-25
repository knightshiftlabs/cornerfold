// Scan with camera, with Chrome's own pretend camera: the browser's real permission, its real getUserMedia, and the
// site's real Permissions-Policy, which scan.spec.ts replaces. The camera "sees" a video made from a photo of a page.
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, FILES } from './fixtures'
import { visit } from './visit'

const args = process.env.CHROMIUM_ARGS ? (JSON.parse(process.env.CHROMIUM_ARGS) as string[]) : []
const video = join(process.cwd(), 'test-results', 'camera.mjpeg')
test.use({
  launchOptions: {
    // The whole of Chrome: the cut-down one Playwright runs tests in otherwise has no camera, not even a pretend one.
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    args: [...args, '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
  },
})
test.skip(({ browserName }) => browserName !== 'chromium', 'only Chrome has a pretend camera')
test.beforeAll(() => {
  // A video in which each frame is a JPEG of its own: the same photo, over and over.
  const frame = readFileSync(join(FILES, 'page-photo.jpg'))
  writeFileSync(video, Buffer.concat(Array.from({ length: 30 }, () => frame)))
})

test('the camera is allowed to our own pages, and a page is scanned from it', async ({ page, app, context }) => {
  test.setTimeout(90_000)
  await context.grantPermissions(['camera'])
  await visit(page, '/scan')
  await page.getByRole('button', { name: 'Open the camera' }).last().click()
  const dialog = page.getByRole('dialog', { name: 'Scan with camera' })
  await dialog.getByRole('button', { name: 'Done' }).click({ timeout: 30_000 })
  await dialog.getByRole('button', { name: 'Add 1 page' }).click({ timeout: 30_000 })
  await app.thumbnails(1)
})

test('refused by the person, it says so', async ({ page }) => {
  await visit(page, '/scan')
  await page.getByRole('button', { name: 'Open the camera' }).last().click()
  await expect(page.getByRole('dialog', { name: 'Scan with camera' }).getByRole('alert')).toContainText('isn’t allowed to use the camera')
})

test('a camera that opens but sends no picture is opened again by itself, and then it says so', async ({ page }) => {
  test.setTimeout(60_000)
  await page.addInitScript(() => {
    const w = window as unknown as { __opened: number; __quiet: boolean; MediaStreamTrackGenerator: new (o: { kind: string }) => MediaStreamTrack }
    w.__opened = 0
    w.__quiet = true
    const real = MediaDevices.prototype.getUserMedia
    MediaDevices.prototype.getUserMedia = async function (asked) {
      w.__opened++
      return w.__quiet ? new MediaStream([new w.MediaStreamTrackGenerator({ kind: 'video' })]) : real.call(this, asked)
    }
  })
  await page.context().grantPermissions(['camera'])
  await visit(page, '/scan')
  await page.getByRole('button', { name: 'Open the camera' }).last().click()
  const dialog = page.getByRole('dialog', { name: 'Scan with camera' })
  await expect(dialog.getByRole('alert')).toContainText('no picture is coming from it', { timeout: 30_000 })
  expect(await page.evaluate(() => (window as unknown as { __opened: number }).__opened)).toBe(3)
  await page.evaluate(() => void ((window as unknown as { __quiet: boolean }).__quiet = false))
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(dialog.getByRole('button', { name: 'Look over 1 page' })).toBeVisible({ timeout: 30_000 })
})
