// Clean up scans, end to end: a crooked, grey scan with a dark edge comes out straight, white and clear of it, can be
// undone, and pages that would lose something by being cleaned are left exactly as they were.
import { test, expect } from './fixtures'
import { inkAt, pageSizes, seenText } from './pdf'
import { redactTopOfPageOne } from './redacted'

// Long enough for the PDF reader to be started again, which takes 45 seconds when a browser leaves it unanswered.
test.describe.configure({ timeout: 180_000 })

/** The average brightness of a small patch of a page, 0 to 255, at each point (as fractions of the page). */
async function brightness(bytes: Uint8Array, points: [number, number][]) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise
  const page = await doc.getPage(1)
  const vp = page.getViewport({ scale: 1.5 })
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height))
  const ctx = canvas.getContext('2d')
  await page.render({ canvasContext: ctx as never, viewport: vp }).promise
  await doc.loadingTask.destroy()
  return points.map(([x, y]) => {
    const d = ctx.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 4, 4).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3
    return sum / 16
  })
}
/** Blank paper above the writing, left and right; and the scanner's dark strip. */
const PAPER: [number, number][] = [[0.1, 0.04], [0.9, 0.04]]
const STRIP: [number, number] = [0.01, 0.5]

test('a crooked grey scan comes out straight and white, and Undo brings it back', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('crooked-scan.pdf')
  await app.thumbnails(1)
  const before = (await app.exportPdf()).bytes
  const was = await brightness(before, [...PAPER, STRIP])
  expect(was[0]).toBeLessThan(200)
  expect(was[2]).toBeLessThan(40)

  await app.tool(/Clean up scans/)
  await expect(app.dialog().getByRole('img', { name: 'Page 1 as it is' })).toBeVisible({ timeout: 20_000 })
  await expect(app.dialog().getByRole('img', { name: 'Page 1 cleaned' })).toBeVisible()
  await expect(app.dialog()).toContainText(/After, turned (2\.[89]|3\.[012])°/)
  await app.dialog().getByRole('button', { name: 'Clean up' }).click()
  await expect(app.notice()).toHaveText(/Cleaned 1 page, and straightened it\./, { timeout: 100_000 })
  // The page's own card shows the clean copy too: its left edge is no longer dark.
  const edge = () => app.card(1).locator('img').evaluate((i: HTMLImageElement) => {
    const c = document.createElement('canvas')
    ;[c.width, c.height] = [i.naturalWidth, i.naturalHeight]
    const x = c.getContext('2d')!
    x.drawImage(i, 0, 0)
    return x.getImageData(3, Math.floor(c.height / 2), 1, 1).data[0]
  })
  await expect.poll(edge, { timeout: 15_000 }).toBeGreaterThan(240)

  const after = (await app.exportPdf()).bytes
  for (const b of await brightness(after, [...PAPER, STRIP])) expect(b).toBeGreaterThan(248)
  expect(await pageSizes(after)).toEqual(await pageSizes(before))
  // A row between two lines of writing: crossed by them while crooked, clear across the page once straight.
  const rows = Array.from({ length: 60 }, (_, i) => 0.3 + i * 0.002)
  let clear = 0
  for (const y of rows) if ((await inkAt(after, Array.from({ length: 30 }, (_, i) => [0.15 + i * 0.02, y] as [number, number]))).every((ink) => !ink)) clear++
  expect(clear).toBeGreaterThan(4)

  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await brightness((await app.exportPdf()).bytes, [STRIP]))[0]).toBeLessThan(40)
})

test('a photo of paper is cleaned too, and each fix can be switched off', async ({ app }) => {
  await app.open()
  await app.add('crooked-scan.jpg')
  await app.thumbnails(1)
  await app.tool(/Clean up scans/)
  await app.dialog().getByLabel('Straighten').uncheck()
  await app.dialog().getByLabel('Clear dark edges').uncheck()
  await app.dialog().getByRole('button', { name: 'Clean up' }).click()
  await expect(app.notice()).toHaveText(/Cleaned 1 page\./, { timeout: 100_000 })
  await app.tool(/Clean up scans/)
  await expect(app.dialog()).toContainText(/After, turned/, { timeout: 20_000 }) // still crooked
  for (const name of ['Straighten', 'Whiten the paper', 'Clear dark edges']) await app.dialog().getByLabel(name).uncheck()
  await expect(app.dialog().getByRole('button', { name: 'Clean up' })).toBeDisabled()
})

test('pages with text are left alone, and it says so', async ({ app }) => {
  await app.open()
  await app.add('crooked-scan.pdf', 'report.pdf')
  await app.thumbnails(5)
  const before = (await seenText((await app.exportPdf()).bytes)).map((p) => p.items.length)
  await app.tool(/Clean up scans/)
  await app.dialog().getByRole('button', { name: 'Clean up' }).click()
  await expect(app.notice()).toContainText('Cleaned 1 page', { timeout: 100_000 })
  await expect(app.notice()).toContainText('4 pages with text, links or form fields aren’t plain scans and were left alone.')
  expect((await seenText((await app.exportPdf()).bytes)).map((p) => p.items.length)).toEqual(before)
})

test('a page with a redaction is never touched, so nothing can slide out from under the box', async ({ app }) => {
  await redactTopOfPageOne(app)
  await app.tool(/Clean up scans/)
  await expect(app.dialog()).toContainText('There’s no scan to clean here.', { timeout: 20_000 })
  await expect(app.dialog().getByRole('button', { name: 'Clean up' })).toBeDisabled()
})
