// Hide personal numbers, end to end: what it lists, what it covers, and that what it covered is gone from the file.
import { test, expect } from './fixtures'
import { CODE_MIDDLES } from './global-setup'
import { inkAt, seenText } from './pdf'
import type { Page } from '@playwright/test'
import { PDFDocument, StandardFonts, type PDFFont } from '@cantoo/pdf-lib'

let HELVETICA: PDFFont
test.beforeAll(async () => {
  HELVETICA = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica)
})

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Hide personal numbers' })
const status = (page: Page) => panel(page).getByRole('status')

async function openPanel(app: import('./fixtures').App, file: string, pages: number) {
  const { page } = app
  await app.open()
  await app.add(file)
  await app.thumbnails(pages)
  await app.tool(/Hide personal numbers/)
  await expect(panel(page)).toBeVisible({ timeout: 20_000 })
}
const cover = async (page: Page) => {
  await panel(page).getByRole('button', { name: /^Cover/ }).click()
  await expect(panel(page)).toHaveCount(0)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  await expect(editor(page)).toHaveCount(0)
}
const words = async (bytes: Uint8Array) => (await seenText(bytes)).map((p) => p.items.map((i) => i.str).join(' '))

test('every kind is listed under its name, and covering them removes them for good', async ({ app }) => {
  const { page } = app
  await openPanel(app, 'personal.pdf', 2)
  await expect(status(page)).toHaveText('9 found.', { timeout: 30_000 })
  for (const [kind, text] of [
    ['Aadhaar', '2345 6789 0124'], ['PAN', 'ABCPE1234F'], ['Phone numbers', '98765 43210'], ['Phone numbers', '91234 56780'], ['Email and UPI', 'asha@example.com'],
    ['Bank cards', '4111 1111 1111 1111'], ['Bank accounts', '00123456789012'], ['Dates of birth', '14/08/1990'], ['QR codes', 'QR code'],
  ])
    await expect(panel(page).getByRole('region', { name: kind }).getByRole('listitem').filter({ hasText: text }), kind).toHaveCount(1)
  await cover(page)

  const { bytes, name } = await app.exportPdf()
  expect(name).toBe('personal-edited.pdf')
  const [one, two] = await words(bytes)
  expect(one).not.toMatch(/2345|0124|ABCPE|43210|56780|asha|4111|001234|1990/)
  expect(one).toContain('Loan application 2026')
  expect(two).toContain('Nothing personal on this page')
  const raw = Buffer.from(bytes).toString('latin1')
  expect(raw).not.toMatch(/ABCPE1234F|91234 56780|asha@example/)
  // The QR code is black from edge to edge; so is the form field's answer.
  const spots = (x0: number, x1: number, y: number) => Array.from({ length: 12 }, (_, i): [number, number] => [(x0 + ((x1 - x0) * i) / 11) / 595, y / 842])
  expect((await inkAt(bytes, [...spots(402, 497, 842 - 200), ...spots(175, 365, 842 - 483)], 1, true)).every(Boolean)).toBe(true)
})

test('the last four digits can be left showing, and a kind can be left out', async ({ app }) => {
  const { page } = app
  await openPanel(app, 'personal.pdf', 2)
  await expect(status(page)).toHaveText('9 found.', { timeout: 30_000 })
  await panel(page).getByRole('button', { name: 'Untick all: Email and UPI' }).click()
  const number = panel(page).getByRole('region', { name: 'Aadhaar' }).locator('mark')
  await expect(number).toHaveText('2345 6789 0124')
  await panel(page).getByLabel(/Leave the last 4 digits showing/).check()
  await expect(number).toHaveText('2345 6789') // at once, with no new search, and what was unticked stays so
  await expect(panel(page).getByRole('region', { name: 'Email and UPI' }).getByRole('checkbox')).not.toBeChecked()
  await cover(page)
  const { bytes } = await app.exportPdf()
  const [one] = await words(bytes)
  expect(one).not.toMatch(/2345|6789/)
  // What matters is what is seen, along the middle of a line: black through and through under a box, and readable beside it.
  const line = (n: number, x0: number, x1: number) => Array.from({ length: 30 }, (_, i): [number, number] => [(x0 + ((x1 - x0) * i) / 29) / 595, (842 - 784 + n * 30) / 842])
  const solid = async (at: [number, number][]) => (await inkAt(bytes, at, 1, true)).filter(Boolean).length
  const width = (text: string) => HELVETICA.widthOfTextAtSize(text, 13)
  const from = (label: string) => 60 + width(label)
  for (const [n, label, gone, left] of [[1, 'Aadhaar: ', '2345 6789', ' 0124'], [5, 'Card: ', '4111 1111 1111', ' 1111'], [6, 'Account no: ', '0012345678', '9012']] as const) {
    expect(await solid(line(n, from(label) + 3, from(label + gone) - 3)), label).toBe(30)
    expect(await solid(line(n, from(label + gone) + 4, from(label + gone + left))), label).toBe(0)
  }
  expect(await solid(line(4, 60, 220)), 'the email that was unticked').toBe(0)
})

test('a scan is read first when asked, and its numbers are covered like any others', async ({ app }) => {
  test.setTimeout(120_000)
  const { page } = app
  await openPanel(app, 'personal-scan.jpg', 1)
  await expect(status(page)).toHaveText('None found.', { timeout: 30_000 })
  await expect(panel(page)).toContainText('1 page is a picture')
  await panel(page).getByRole('button', { name: 'Read it and look again' }).click()
  await expect(status(page)).toHaveText('2 found.', { timeout: 90_000 })
  await expect(panel(page).getByRole('region', { name: 'Aadhaar' })).toContainText('2345 6789 0124')
  await cover(page)
  const { bytes } = await app.exportPdf()
  const [one] = await words(bytes)
  expect(one).not.toMatch(/2345|6789|0124|asha/)
  const at = (x: number, line: number): [number, number] => [x / 1654, (185 + line * 140) / 1100]
  expect(await inkAt(bytes, [at(360, 1), at(500, 1), at(620, 1), at(300, 2), at(600, 2)], 1, true)).toEqual([true, true, true, true, true])
})

test('QR codes are found and covered however they were put on the page', async ({ app }) => {
  const { page } = app
  await openPanel(app, 'codes.pdf', 6)
  await expect(status(page)).toHaveText('5 found.', { timeout: 60_000 })
  await cover(page)
  const { bytes } = await app.exportPdf()
  for (const [i, middle] of CODE_MIDDLES.entries()) {
    const text = (await words(bytes))[i]
    if (!middle) {
      expect(text).toContain('No code here')
      continue
    }
    const [x, y] = middle
    const [w, h] = i === 1 ? [842, 595] : [595, 842]
    // Black through and through from the middle out to where each side of the code nearly ends.
    const around = [[0, 0], [38, 0], [-38, 0], [0, 38], [0, -38]].map(([dx, dy]): [number, number] => [x + dx / w, y + dy / h])
    expect(await inkAt(bytes, i === 2 ? around.slice(0, 1) : around, i + 1, true), `page ${i + 1}`).not.toContain(false)
  }
})

test('text typed in Cornerfold is looked through too, and a number in the file’s name is left out of the export’s', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('Aadhaar 2345 6789 0124 asha.pdf')
  await app.thumbnails(2)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  const b = (await editor(page).getByRole('img', { name: 'Page 1' }).locator('..').boundingBox())!
  await editor(page).getByRole('button', { name: 'Text', exact: true }).click()
  await page.mouse.click(b.x + 0.2 * b.width, b.y + 0.9 * b.height)
  await page.keyboard.type('Call 99887 76655')
  await page.keyboard.press('Escape')
  await editor(page).getByRole('button', { name: 'Find and redact' }).click()
  await page.getByRole('dialog', { name: 'Find and redact' }).getByRole('radio', { name: 'Personal numbers' }).click()
  await expect(status(page)).toHaveText('10 found.', { timeout: 30_000 })
  await cover(page)
  const { bytes, name } = await app.exportPdf()
  expect(name).toMatch(/^Aadhaar[ _]asha-edited\.pdf$/) // Safari's engine hands the test its spaces as underscores
  expect((await words(bytes)).join(' ')).not.toMatch(/99887|76655/)
  expect(await inkAt(bytes, [[0.22, 0.9], [0.3, 0.9]], 1, true)).toEqual([true, true])
})

test('nothing found says so plainly', async ({ app }) => {
  const { page } = app
  await openPanel(app, 'report.pdf', 4)
  await expect(status(page)).toHaveText('None found.', { timeout: 30_000 })
  await expect(panel(page)).toContainText('It can’t find names')
  await expect(panel(page).getByRole('button', { name: /^Cover/ })).toBeDisabled()
})

test('reading a scan can be stopped, by its own button or by closing the panel, and changes nothing', async ({ app }) => {
  const { page } = app
  await openPanel(app, 'dense-scan.jpg', 1)
  await expect(status(page)).toHaveText('None found.', { timeout: 30_000 })
  const read = panel(page).getByRole('button', { name: 'Read it and look again' })
  await read.click()
  await expect(status(page)).toContainText('Reading the page', { timeout: 60_000 }) // in the middle of it, not before it starts
  await panel(page).getByRole('button', { name: 'Stop reading' }).click()
  await expect(status(page)).toHaveText('None found.', { timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(1) // the panel's own, with no second bar behind it
  await read.click()
  await expect(panel(page).getByRole('button', { name: 'Stop reading' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  // The next job isn't mistaken for the one that was stopped, and the page wasn't swapped for one with text.
  const { bytes } = await app.exportPdf()
  expect((await words(bytes)).join('')).toBe('')
})
