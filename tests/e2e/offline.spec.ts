// "It works offline": after one visit, the app opens and does its work with no network at all, from the copy of
// its own files the browser keeps. This is the claim on the Check our claims page; this test is what backs it.
import { test, expect } from './fixtures'
import { PDFDocument } from '@cantoo/pdf-lib'

test('after one visit, the app opens and exports with the network switched off', async ({ page, app, context }) => {
  await app.open()
  // The app's own files are cached once the service worker is in charge of the page.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true)
  await page.evaluate(() => navigator.serviceWorker.ready)
  // Let the engines load (and so be cached) the way they do for a visitor.
  await page.mouse.move(10, 10)
  await page.mouse.down()
  await page.mouse.up()
  // and let those loads finish: going offline mid-load makes Firefox log the cut-off request as an error.
  await page.waitForLoadState('networkidle')

  await context.setOffline(true)
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
    await app.add('report.pdf')
    await app.thumbnails(4)
    // A Word file too: its converter is a separate file, loaded only when one arrives, so it must be kept as well.
    await app.add('report.docx')
    await app.thumbnails(6)
    const out = await app.exportPdf()
    expect((await PDFDocument.load(out.bytes)).getPageCount()).toBe(6)
  } finally {
    await context.setOffline(false)
  }
})
