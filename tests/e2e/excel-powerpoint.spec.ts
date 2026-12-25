// Excel and PowerPoint to PDF in the real app, in every browser: files added like any other become pages, with nothing
// leaving the device, and the export keeps their text, charts and pictures.
import { test, expect } from './fixtures'
import { seenText } from './pdf'

const words = async (bytes: Uint8Array) => (await seenText(bytes)).map((p) => p.items.map((i) => i.str).join(' '))

test('a workbook becomes pages, and the export keeps every figure', async ({ app }) => {
  await app.open()
  await app.add('invoice.xlsx')
  await app.thumbnails(1)
  const [page] = await words((await app.exportPdf()).bytes)
  const bare = page.replace(/\s+/g, '')
  for (const t of ['TAX INVOICE', 'Asha Interiors Pvt Ltd', '25-Dec-2026', '₹89,460.00', 'Gypsum board']) expect(bare).toContain(t.replace(/\s+/g, ''))
})

test('charts and drawings on a sheet are drawn, and what was left out of a workbook is said', async ({ app }) => {
  await app.open()
  await app.add('charts.xlsx')
  await app.thumbnails(3)
  await expect(app.notice()).not.toContainText('charts.xlsx')
  await app.add('sales.xlsx')
  await expect(app.notice()).toHaveText('sales.xlsx: 1 hidden sheet was left out.', { timeout: 30_000 })
  const all = (await words((await app.exportPdf()).bytes)).join(' ')
  for (const t of ['bar stacked', 'Two axes', 'A text box on the sheet', 'Jammu and Kashmir']) expect(all).toContain(t)
})

test('a presentation becomes a page per slide, with its scripts and signs as text', async ({ app }) => {
  await app.open()
  await app.add('deck.pptx')
  await app.thumbnails(9)
  const pages = await words((await app.exportPdf()).bytes)
  expect(pages).toHaveLength(9)
  expect(pages[0]).toContain('Columns')
  expect(pages[7]).toContain('Back to the first')
  const signs = pages[8].replace(/\s+/g, '')
  for (const t of ['α→β', '✓done✗not', 'हिंदी', '总计金额', 'Ελληνικά']) expect(signs).toContain(t)
})

test('an older .xls file gets a plain way forward', async ({ app }) => {
  await app.open()
  await app.add('accounts.xls')
  await expect(app.notice()).toHaveText('accounts.xls is in Excel’s older .xls format, which Cornerfold can’t read. Open it in Excel and save it as .xlsx, then add it again.')
})

test('each has a page of its own that asks for the right file', async ({ page, app }) => {
  for (const [path, heading] of [['/excel-to-pdf', 'Turn Excel sheets into PDFs without uploading them.'], ['/ppt-to-pdf', 'Turn slides into a PDF without uploading them.'], ['/heic-to-pdf', 'Turn iPhone photos into a PDF on your device.']]) {
    await page.goto(path, { waitUntil: 'commit' })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading)
  }
  await page.goto('/excel-to-pdf', { waitUntil: 'commit' })
  await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
  await app.add('letterhead.xlsx')
  await app.thumbnails(1)
})
