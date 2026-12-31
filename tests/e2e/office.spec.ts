// PDF to Word and to Excel, end to end: what is on the pages is in the files, and what was redacted is nowhere in them.
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib'
import { strFromU8, unzipSync } from 'fflate'
import type { Page } from '@playwright/test'
import { test, expect, type App } from './fixtures'

const ROWS = [
  ['Date', 'Item', 'Amount'],
  ['25/12/2026', 'Gypsum board', '1,24,050.00'],
  ['04/12/2026', 'Metal stud', '98,900.50'],
  ['05/12/2026', '000123', '(400.00)'],
]
/** A heading, a paragraph and a table with lines, on each page; the second also says a name. */
async function report(pages = 2) {
  const doc = await PDFDocument.create()
  const [plain, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)]
  for (let n = 0; n < pages; n++) {
    const page = doc.addPage([600, 800])
    page.drawText(n ? 'More of the same' : 'Yearly report', { x: 60, y: 720, size: 22, font: bold, color: rgb(0.1, 0.3, 0.6) })
    if (n === 1) page.drawText('Patient Zebedee', { x: 60, y: 690, size: 12, font: plain })
    page.drawText('What was sold', { x: 60, y: 660, size: 11, font: bold })
    ;['The table below lists what was sold in the last month of the year, as it was written', 'down on the day.'].forEach((t, i) => page.drawText(t, { x: 60, y: 640 - i * 14, size: 11, font: plain }))
    ROWS.forEach((r, i) => r.forEach((t, k) => page.drawText(t, { x: 64 + k * 150, y: 586 - i * 20, size: 10, font: i ? plain : bold })))
    for (let i = 0; i <= ROWS.length; i++) page.drawLine({ start: { x: 60, y: 600 - i * 20 }, end: { x: 510, y: 600 - i * 20 }, thickness: 0.5 })
    for (let k = 0; k <= 3; k++) page.drawLine({ start: { x: 60 + k * 150, y: 600 }, end: { x: 60 + k * 150, y: 520 }, thickness: 0.5 })
  }
  return Buffer.from(await doc.save())
}
async function open(page: Page, app: App, buffer: Buffer, pages: number) {
  await app.open()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
  await chooser.setFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer })
  await expect(app.cards()).toHaveCount(pages)
}
const BUTTONS = { Word: ['Make the Word file', 'Save as .docx'], Excel: ['Find the tables', 'Save as .xlsx'], PowerPoint: ['Make the presentation', 'Save as .pptx'] }
async function convert(app: App, kind: keyof typeof BUTTONS) {
  await app.tool(new RegExp(`^Save as ${kind}`))
  await app.dialog().getByRole('button', { name: BUTTONS[kind][0] }).click()
  const save = app.dialog().getByRole('button', { name: BUTTONS[kind][1] })
  await expect(save).toBeVisible({ timeout: 60_000 })
  const said = await app.dialog().getByRole('status').innerText()
  const { name, bytes } = await app.download(() => save.click())
  await app.dialog().getByRole('button', { name: 'Close', exact: true }).last().click()
  const parts = unzipSync(bytes)
  return { name, said, parts, text: Object.entries(parts).filter(([n]) => /\.(xml|rels)$/.test(n)).map(([, b]) => strFromU8(b)).join('\n') }
}

test('a Word document with headings, paragraphs and a table', async ({ page, app }) => {
  await open(page, app, await report(), 2)
  const { name, said, parts, text } = await convert(app, 'Word')
  expect(name).toBe('report.docx')
  expect(said).toContain('2 tables found')
  const doc = strFromU8(parts['word/document.xml'])
  expect(doc).toMatch(/<w:pStyle w:val="Heading1"\/>(?:(?!<\/w:p>).)*Yearly report/)
  expect(doc).toContain('as it was written down on the day.') // its two lines are one paragraph again
  expect(doc.match(/<w:tbl>/g)).toHaveLength(2)
  expect(doc.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1)
  expect(doc).toMatch(/w:color w:val="1[9A]4[CD]99"/)
  expect(text).toContain('Zebedee')
})

test('an Excel workbook: amounts and dates are real, codes stay text', async ({ page, app }) => {
  await open(page, app, await report(1), 1)
  const { name, said, parts } = await convert(app, 'Excel')
  expect(name).toBe('report.xlsx')
  expect(said).toContain('1 table found')
  const sheet = strFromU8(parts['xl/worksheets/sheet1.xml'])
  for (const v of ['<v>46381</v>', '<v>46360</v>', '<v>124050</v>', '<v>98900.5</v>', '<v>-400</v>', '>000123</t>']) expect(sheet).toContain(v)
  expect(strFromU8(parts['xl/worksheets/sheet2.xml'])).toContain('Yearly report')
})

test('a PowerPoint presentation: a slide for each page, its title, text and table where they stood', async ({ page, app }) => {
  await open(page, app, await report(), 2)
  const { name, said, parts, text } = await convert(app, 'PowerPoint')
  expect(name).toBe('report.pptx')
  expect(said).toContain('2 tables found')
  expect(Object.keys(parts).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(2)
  expect(strFromU8(parts['ppt/presentation.xml'])).toContain('<p:sldSz cx="7620000" cy="10160000"/>')
  const slide = strFromU8(parts['ppt/slides/slide1.xml'])
  expect(slide).toMatch(/<p:ph type="title"\/>(?:(?!<\/p:sp>).)*Yearly report/)
  expect(slide.match(/<a:tr /g)).toHaveLength(4)
  expect(slide).toContain('1,24,050.00')
  expect(text).toContain('Zebedee')
  // It opens again here, as slides.
  await app.open()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
  await chooser.setFiles({ name, mimeType: '', buffer: Buffer.from((await import('fflate')).zipSync(parts)) })
  await expect(app.cards()).toHaveCount(2)
})

test('what was redacted is in none of the files: its page goes into Word as a picture, and not into Excel', async ({ page, app }) => {
  await open(page, app, await report(), 2)
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  await editor.getByRole('button', { name: 'Next page' }).click()
  const img = editor.getByRole('img', { name: 'Page 2' })
  await expect(img).toBeVisible({ timeout: 20_000 })
  await editor.getByRole('button', { name: 'Redact', exact: true }).click()
  const b = (await img.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.05, b.y + b.height * 0.115)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.15, { steps: 6 })
  await page.mouse.up()
  await editor.getByRole('button', { name: 'Done' }).click()
  const word = await convert(app, 'Word')
  expect(word.said).toContain('1 page has redactions, so it went in as a picture')
  expect(word.text).toContain('Yearly report')
  expect(word.text).not.toContain('Zebedee')
  expect(word.text).not.toContain('More of the same') // nothing of that page is read at all
  expect(Object.keys(word.parts).filter((n) => n.startsWith('word/media/'))).toHaveLength(1)
  const slides = await convert(app, 'PowerPoint')
  expect(slides.said).toContain('1 page has redactions, so it went in as a picture')
  expect(slides.text).toContain('Yearly report')
  expect(slides.text).not.toMatch(/Zebedee|More of the same/)
  const excel = await convert(app, 'Excel')
  expect(excel.said).toContain('1 page has redactions, so it was skipped')
  expect(excel.text).not.toContain('Zebedee')
})

test('pages that are pictures say so, and what to do about it', async ({ page, app }) => {
  await app.open()
  await app.add('photo.jpg')
  await app.thumbnails(1)
  await app.tool(/^Save as Excel/)
  await app.dialog().getByRole('button', { name: 'Find the tables' }).click()
  await expect(app.dialog().getByRole('status')).toContainText('Run Read text in scans first', { timeout: 60_000 })
  await expect(app.dialog().getByRole('button', { name: 'Save as .xlsx' })).toHaveCount(0)
  await app.dialog().getByRole('button', { name: 'Close', exact: true }).last().click()
  const { said, parts } = await convert(app, 'Word')
  expect(said).toContain('1 page is a scan or a picture')
  expect(Object.keys(parts).filter((n) => n.startsWith('word/media/'))).toHaveLength(1)
  expect(page.url()).not.toContain('#')
})

test('Cancel stops it part way, and it can be done again', async ({ page, app }) => {
  // The PDF reader never answers about the words of page 4, so the work can't be over before Cancel is pressed.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, message: unknown, transfer?: Transferable[]) {
      const { action, data } = (message ?? {}) as { action?: string; data?: { pageIndex?: number } }
      if ((window as unknown as { __stuck?: boolean }).__stuck && action === 'GetTextContent' && data?.pageIndex === 3) return
      return send.call(this, message, transfer as Transferable[])
    } as typeof Worker.prototype.postMessage
  })
  await open(page, app, await report(8), 8)
  await page.evaluate(() => ((window as unknown as { __stuck: boolean }).__stuck = true))
  await app.tool(/^Save as Word/)
  await app.dialog().getByRole('button', { name: 'Make the Word file' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Reading page 4 of 8' })).toBeVisible({ timeout: 30_000 })
  await app.dialog().getByRole('button', { name: 'Cancel' }).click()
  await expect(app.dialog().getByRole('button', { name: 'Make the Word file' })).toBeEnabled({ timeout: 20_000 })
  await expect(app.dialog().getByText(/is ready|Couldn’t/)).toHaveCount(0)
  await page.evaluate(() => ((window as unknown as { __stuck: boolean }).__stuck = false))
  await app.dialog().getByRole('button', { name: 'Make the Word file' }).click()
  await expect(app.dialog().getByRole('button', { name: 'Save as .docx' })).toBeVisible({ timeout: 90_000 })
})

test('each has a page of its own that opens it', async ({ page, app }) => {
  for (const [path, title] of [['/pdf-to-word', 'Save as Word'], ['/pdf-to-excel', 'Save as Excel'], ['/pdf-to-powerpoint', 'Save as PowerPoint']]) {
    await page.goto(path)
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
    await chooser.setFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: await report(1) })
    await expect(app.dialog()).toContainText(title, { timeout: 20_000 })
  }
})

test('Markdown from an untagged file: bold headings, and tables as tables', async ({ page, app }) => {
  await open(page, app, await report(1), 1)
  await app.tool(/^Save as text/)
  await app.dialog().getByText('Markdown', { exact: true }).click()
  await app.dialog().getByRole('button', { name: 'Extract text' }).click()
  await expect(app.dialog().getByRole('textbox', { name: 'The text' })).toHaveValue(
    ['# Yearly report', '## What was sold', 'The table below lists what was sold in the last month of the year, as it was written down on the day.', '| Date | Item | Amount |\n| --- | --- | --- |\n| 25/12/2026 | Gypsum board | 1,24,050.00 |\n| 04/12/2026 | Metal stud | 98,900.50 |\n| 05/12/2026 | 000123 | (400.00) |'].join('\n\n') + '\n',
    { timeout: 20_000 },
  )
})
