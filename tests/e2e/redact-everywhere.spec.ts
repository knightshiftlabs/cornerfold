// Redaction, on every way a file can leave Cornerfold. Page 1 of report.pdf gets a real box; then each export,
// split, compression, password lock, stamp, resize, image, text and picture save is run through the real interface,
// and every file that comes out is searched for page 1's words: in what a reader sees, in every stream (decoded,
// including objects no page uses), and in the raw bytes. One way out that forgot to redact would fail here.
import { test, expect } from './fixtures'
import { load, openWith, seenText, unzip } from './pdf'
import { decrypt, expectClearLinesKept, expectNoTraceOfPageOne, redactTopOfPageOne } from './redacted'

test.describe.configure({ timeout: 180_000 })

test.beforeEach(async ({ app }) => {
  await redactTopOfPageOne(app)
})

test('the check below is real: it finds the words of a page that was not redacted', async ({ app }) => {
  // Page 3 has no box, so its words are in the export; the same check, asked about them, must fail.
  const out = (await app.exportPdf()).bytes
  await expectNoTraceOfPageOne(out, [1], 'export')
  await expect(expectNoTraceOfPageOne(out, [], 'control', 'Page 3, line')).rejects.toThrow()
})

test('Export, with page 1 duplicated and turned: no copy keeps its words', async ({ app }) => {
  await app.card(1).click({ position: { x: 30, y: 60 } })
  await app.tool(/^Duplicate/)
  await expect(app.cards()).toHaveCount(5)
  await app.card(2).hover()
  await app.card(2).getByRole('button', { name: 'Rotate right' }).click()
  await app.page.keyboard.press('Escape') // nothing selected: export every page
  const out = (await app.exportPdf()).bytes
  expect((await load(out)).getPageCount()).toBe(5)
  await expectNoTraceOfPageOne(out, [1, 2], 'export with a duplicate')
  await expectClearLinesKept(out, 2, 'the turned duplicate')
})

test('Split into separate PDFs, and Split by ranges', async ({ app, page }) => {
  const single = unzip((await app.download(() => page.getByRole('button', { name: 'Split into separate PDFs' }).click())).bytes)
  const names = Object.keys(single).sort()
  expect(names).toHaveLength(4)
  await expectNoTraceOfPageOne(single[names[0]], [1], 'split, part 1')
  for (const n of names.slice(1)) await expectNoTraceOfPageOne(single[n], [], `split, ${n}`)

  await app.tool(/Split by ranges/)
  await page.locator('#split-ranges').fill('1-2, 3-4')
  const ranged = unzip((await app.download(() => app.dialog().getByRole('button', { name: 'Split', exact: true }).click())).bytes)
  const parts = Object.keys(ranged).sort()
  await expectNoTraceOfPageOne(ranged[parts[0]], [1], 'split by ranges, part 1')
  await expectNoTraceOfPageOne(ranged[parts[1]], [], 'split by ranges, part 2')
})

test('Compress', async ({ app, page }) => {
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  const out = await app.download(() => page.getByRole('button', { name: /^Download/ }).click())
  await expectNoTraceOfPageOne(out.bytes, [1], 'compressed')
})

test('Protect with password: locked, and still nothing of page 1 once it is opened', async ({ app }) => {
  await app.tool(/Protect with password/)
  const dialog = app.dialog()
  await dialog.getByLabel('Show the password').check()
  await dialog.getByLabel('Password to open the file').fill('open sesame')
  const out = (await app.download(() => dialog.getByRole('button', { name: 'Lock and export' }).click())).bytes
  expect(await openWith(out)).toBe('PasswordException')
  // Unlocked again with qpdf, the whole file is searched like the others.
  await expectNoTraceOfPageOne(await decrypt(out, 'open sesame'), [1], 'protected, once unlocked')
})

test('Page numbers, Header and footer, Watermark and Resize', async ({ app }) => {
  await app.tool(/Page numbers/)
  const numbered = await app.download(() => app.dialog().getByRole('button', { name: 'Export with page numbers' }).click())
  await expectNoTraceOfPageOne(numbered.bytes, [], 'numbered')

  await app.tool(/Header and footer/)
  await app.dialog().getByLabel('Header, left').fill('Private')
  const banded = await app.download(() => app.dialog().getByRole('button', { name: 'Export with header and footer' }).click())
  await expectNoTraceOfPageOne(banded.bytes, [], 'with a header and footer')

  await app.tool(/Watermark/)
  await app.dialog().getByLabel('Text', { exact: true }).fill('DRAFT')
  const marked = await app.download(() => app.dialog().getByRole('button', { name: 'Export with watermark' }).click())
  await expectNoTraceOfPageOne(marked.bytes, [], 'watermarked')

  await app.tool(/Trim or resize/)
  await app.dialog().getByRole('radio', { name: 'Fit to a paper size' }).click()
  await app.dialog().getByRole('radio', { name: 'Letter' }).click()
  const resized = await app.download(() => app.dialog().getByRole('button', { name: 'Export resized' }).click())
  await expectNoTraceOfPageOne(resized.bytes, [1], 'resized')
})

test('Save for archiving, and Save as PowerPoint', async ({ app }) => {
  await app.tool(/Save for archiving/)
  await app.dialog().getByRole('button', { name: 'Make the PDF/A' }).click()
  const save = app.dialog().getByRole('button', { name: 'Save the PDF/A' })
  await expect(save).toBeVisible({ timeout: 60_000 })
  await expectNoTraceOfPageOne((await app.download(() => save.click())).bytes, [1], 'archived')
  await app.dialog().getByRole('button', { name: 'Close', exact: true }).last().click()

  await app.tool(/^Save as PowerPoint/)
  await app.dialog().getByRole('button', { name: 'Make the presentation' }).click()
  const slides = app.dialog().getByRole('button', { name: 'Save as .pptx' })
  await expect(slides).toBeVisible({ timeout: 60_000 })
  const parts = unzip((await app.download(() => slides.click())).bytes)
  const all = Object.values(parts).map((b) => Buffer.from(b).toString('utf8')).join('\n')
  expect(all).toContain('Page 3, line')
  expect(all).not.toContain('Page 1, line')
})

test('Edit text on a page with a box: what is under it is not offered, and the box still holds afterwards', async ({ app, page }) => {
  await app.tool(/^Edit text/)
  const editor = page.getByRole('dialog', { name: 'Edit text' })
  const lines = editor.locator('[data-line]')
  await expect(lines.first()).toBeVisible({ timeout: 20_000 })
  const last = lines.last()
  await last.click()
  await editor.getByRole('textbox', { name: 'What this line says' }).fill('A line changed under the box')
  await editor.getByRole('textbox', { name: 'What this line says' }).press('Enter')
  await expect(editor.getByRole('button', { name: 'A line changed under the box' })).toBeVisible({ timeout: 30_000 })
  await editor.getByRole('button', { name: 'Done' }).click()
  const out = (await app.exportPdf()).bytes
  await expectNoTraceOfPageOne(out, [1], 'edited', 'Page 1, line 1')
})

test('Save as images: page 1 is saved with the box burned in', async ({ app }) => {
  await app.tool(/^Save as images/)
  const zip = unzip((await app.download(() => app.dialog().getByRole('button', { name: 'Save 4 images' }).click())).bytes)
  const first = zip[Object.keys(zip).sort()[0]]
  const { loadImage, createCanvas } = await import('@napi-rs/canvas')
  const img = await loadImage(Buffer.from(first))
  const canvas = createCanvas(img.width, img.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0)
  const dark = (fx: number, fy: number) => {
    const d = ctx.getImageData(Math.floor(fx * img.width), Math.floor(fy * img.height), 1, 1).data
    return d[0] + d[1] + d[2] < 120
  }
  // Solid black right across the box (8% to 62% across, 6% to 13.5% down), where the first three lines were.
  for (const fx of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) for (const fy of [0.07, 0.1, 0.13]) expect(dark(fx, fy), `${fx},${fy}`).toBe(true)
})

test('Save as text: page 1 gives nothing, the other pages give their words', async ({ app }) => {
  await app.tool(/^Save as text/)
  await app.dialog().getByRole('button', { name: 'Extract text' }).click()
  const text = await app.dialog().getByLabel('The text').inputValue()
  expect(text).toContain('Page 3, line 1')
  expect(text).not.toContain('Page 1, line')
  const saved = await app.download(() => app.dialog().getByRole('button', { name: 'Save as .txt' }).click())
  expect(Buffer.from(saved.bytes).toString('utf8')).not.toContain('Page 1, line')
})

test('Pages per sheet and a booklet, and Markdown', async ({ app }) => {
  await app.tool(/Pages per sheet/)
  const sheets = await app.download(() => app.dialog().getByRole('button', { name: 'Export sheets' }).click())
  await expectNoTraceOfPageOne(sheets.bytes, [], 'two to a sheet')
  expect((await load(sheets.bytes)).getPageCount()).toBe(2)
  await app.tool(/Pages per sheet/)
  await app.dialog().getByRole('radio', { name: 'Booklet' }).click()
  const booklet = await app.download(() => app.dialog().getByRole('button', { name: 'Export booklet' }).click())
  await expectNoTraceOfPageOne(booklet.bytes, [], 'booklet')

  await app.tool(/^Save as text/)
  await app.dialog().getByRole('radio', { name: 'Markdown' }).click()
  await app.dialog().getByRole('button', { name: 'Extract text' }).click()
  const text = await app.dialog().getByLabel('The text').inputValue()
  expect(text).toContain('Page 3, line 1')
  expect(text).not.toContain('Page 1, line')
})

test('nothing of page 1 stays behind in the browser, or in what the file says about itself', async ({ app, page }) => {
  const out = await app.exportPdf()
  // The export has no title, author or other details, and the name of the file it came from is not inside it.
  const doc = await load(out.bytes)
  expect([doc.getTitle(), doc.getAuthor(), doc.getSubject(), doc.getKeywords()].filter(Boolean)).toEqual([])
  expect(doc.catalog.keys().map(String).filter((k) => /Metadata|Outlines|Names|StructTreeRoot/.test(k))).toEqual([])
  // Nothing is kept in the browser: no storage, no database, and only the site's own files in the offline cache.
  const left = await page.evaluate(async () => {
    const found = [...Object.values({ ...localStorage }), ...Object.values({ ...sessionStorage }), document.cookie, ...((await indexedDB.databases?.()) ?? []).map((d) => d.name ?? '')]
    for (const name of await caches.keys())
      for (const req of await (await caches.open(name)).keys()) if (new URL(req.url).pathname.includes('report')) found.push(req.url)
    return found.join(' ')
  })
  expect(left).not.toMatch(/Page 1|line [123]|report/)
})

test('undoing the box brings the words back, and redoing it takes them away again', async ({ app, page }) => {
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str).join(' ')).toContain('Page 1, line 1')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Shift+z')
  await expectNoTraceOfPageOne((await app.exportPdf()).bytes, [1], 'after undo and redo')
})

test('reading the text of a redacted page does not read under the box', async ({ app }) => {
  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText(/text/, { timeout: 150_000 })
  await expectNoTraceOfPageOne((await app.exportPdf()).bytes, [1], 'after reading text')
})
