// Scan with camera, end to end, with photos held in front of a stand-in camera (camera.ts).
import { test, expect, FILES } from './fixtures'
import { pretendCamera } from './camera'
import { pageSizes, seenText } from './pdf'
import { visit } from './visit'
import { join } from 'node:path'
import type { Page } from '@playwright/test'

test.describe.configure({ timeout: 180_000 })
const START = { name: 'Open the camera' }
/** Opens the scanner from its own page. */
async function scanner(page: Page, refuse?: string, can?: object) {
  const camera = await pretendCamera(page, refuse, can)
  await visit(page, '/scan')
  await page.getByRole('button', START).last().click()
  const dialog = page.getByRole('dialog', { name: 'Scan with camera' })
  await expect(dialog).toBeVisible()
  const have = async (n: number) => {
    const seen = await dialog.getByRole('button', { name: `Look over ${n} page${n === 1 ? '' : 's'}` }).waitFor({ timeout: 25_000 }).then(() => true, () => false)
    // What it was showing instead, so that a failure on another machine can be understood.
    const state = seen ? '' : await dialog.evaluate((d) => { const v = d.querySelector('video'); return JSON.stringify([(d as HTMLElement).innerText, v?.readyState, v?.videoWidth, v?.paused, v?.currentTime]) })
    expect(seen, `${n} taken; the scanner said ${state}`).toBe(true)
  }
  return { camera, dialog, have }
}

test('pages are taken by themselves, one picture each, and become a PDF that can be read', async ({ page, app }) => {
  const camera = await pretendCamera(page)
  await visit(page, '/scan')
  await expect(page).toHaveTitle('Scan documents to PDF on your device | Cornerfold')
  expect(await camera.asked()).toEqual([]) // not until the button is pressed
  await page.getByRole('button', START).last().click()
  const scanner = page.getByRole('dialog', { name: 'Scan with camera' })
  await expect(scanner).toContainText('Point the camera at a page')
  expect((await camera.asked())[0].audio).toBe(false)

  await camera.show('page-photo.jpg')
  await expect(scanner.getByRole('button', { name: 'Look over 1 page' })).toBeVisible({ timeout: 20_000 })
  await expect(scanner).toContainText('Got it. Bring in the next page')
  await page.waitForTimeout(2500) // the same page stays in view, and isn't taken again
  await expect(scanner.getByRole('button', { name: 'Look over 1 page' })).toBeVisible()
  await camera.show('table-photo.jpg')
  await expect(scanner).toContainText('Point the camera at a page')
  await camera.show('page-photo-2.jpg')
  await expect(scanner.getByRole('button', { name: 'Look over 2 pages' })).toBeVisible({ timeout: 20_000 })

  await scanner.getByRole('button', { name: 'Done' }).click()
  await expect(scanner).toContainText('2 pages scanned')
  await scanner.getByRole('button', { name: 'Add 2 pages' }).click({ timeout: 30_000 })
  await expect(app.notice()).toContainText('Added 2 pages.')
  await expect(scanner).toBeHidden()
  expect(await camera.live()).toBe(0) // the camera is off
  await app.thumbnails(2)
  expect(new URL(page.url()).pathname).toBe('/')
  const out = await app.exportPdf()
  expect(out.name).toMatch(/^Scan[ _]\d+[ _][A-Z][a-z]{2}[ _]\d{4}/) // Safari's engine gives spaces as underscores here
  expect(await pageSizes(out.bytes)).toEqual(['595x842', '595x842'])
  // Nothing about the phone or the photo goes into the file.
  expect(Buffer.from(out.bytes).toString('latin1')).not.toMatch(/Exif|GPS/)

  await app.tool(/Read text in scans/)
  await app.dialog().getByRole('button', { name: 'Read text' }).click()
  await expect(app.notice()).toContainText('Read the text on 2 pages.', { timeout: 150_000 })
  const text = (await seenText((await app.exportPdf()).bytes)).map((p) => p.items.map((i) => i.str).join(' '))
  expect(text[0]).toContain('7781')
  expect(text[1]).toContain('4452')
})

test('both sides of a card go on one page, at their real size, and its number can then be hidden', async ({ page, app }) => {
  const { camera, dialog, have } = await scanner(page)
  await dialog.getByRole('radio', { name: 'ID card' }).click()
  await expect(dialog).toContainText('Point the camera at the card')
  await camera.show('card-front.jpg')
  await have(1)
  await expect(dialog).toContainText('Got it. Now the other side')
  await camera.show('table-photo.jpg')
  await expect(dialog).toContainText('Now the other side of the card')
  await camera.show('card-back.jpg')
  // Two sides are all there is, so it moves on by itself.
  await dialog.getByRole('button', { name: 'Add 1 page' }).click({ timeout: 40_000 })
  await expect(app.notice()).toContainText('Added 1 page.')
  await app.thumbnails(1)
  expect(await pageSizes((await app.exportPdf()).bytes)).toEqual(['595x842'])
  await app.tool(/Hide personal numbers/)
  const hide = page.getByRole('dialog', { name: 'Hide personal numbers' })
  await hide.getByRole('button', { name: /^Read/ }).click()
  await expect(hide.getByRole('region', { name: 'Aadhaar' })).toContainText('2345 6789 0124', { timeout: 120_000 })
})

test('a scan can be put right before it is added: corners, turn, order, look, and out', async ({ page, app }) => {
  const { camera, dialog, have } = await scanner(page)
  await camera.show('page-photo.jpg')
  await have(1)
  await camera.show(null)
  await expect(dialog).toContainText('Point the camera at a page')
  await camera.show('page-photo-2.jpg')
  await have(2)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await dialog.getByRole('button', { name: 'Page 2: put it right' }).click()
  const made = dialog.getByRole('img', { name: 'The page as it will be added' })
  const shape = () => made.evaluate((i: HTMLImageElement) => (i.complete && i.naturalWidth ? i.naturalWidth > i.naturalHeight : null))
  await expect.poll(shape).toBe(false)
  await dialog.getByRole('button', { name: 'Turn' }).click()
  await expect.poll(shape, { timeout: 20_000 }).toBe(true)
  await dialog.getByRole('button', { name: 'Move earlier' }).click()
  await expect(dialog).toContainText('Page 1 of 2')
  await expect(dialog.getByRole('button', { name: 'Move earlier' })).toBeDisabled()

  await dialog.getByRole('button', { name: 'Corners' }).click()
  const corner = dialog.getByRole('button', { name: /^Top left corner/ })
  const before = await corner.getAttribute('aria-label')
  await corner.focus()
  await page.keyboard.press('Shift+ArrowDown')
  expect(await corner.getAttribute('aria-label')).not.toBe(before)
  await dialog.getByRole('button', { name: 'Use these corners' }).click()
  await dialog.getByRole('button', { name: 'All pages' }).click()
  await dialog.getByRole('radio', { name: 'Black and white' }).click()
  await dialog.getByLabel('Page size').selectOption('Letter')

  await dialog.getByRole('button', { name: 'Page 2: put it right' }).click()
  await dialog.getByRole('button', { name: 'Delete this page' }).click()
  await expect(dialog).toContainText('1 page scanned')
  await dialog.getByRole('button', { name: 'Add 1 page' }).click({ timeout: 30_000 })
  await app.thumbnails(1)
  expect(await pageSizes((await app.exportPdf()).bytes)).toEqual(['792x612'])
  // It is one step to undo, like anything else that is added.
  await page.keyboard.press('Control+z')
  await expect(app.cards()).toHaveCount(0)
})

test('without the camera, it says why, and photos do instead', async ({ page, app }) => {
  const { camera, dialog } = await scanner(page, 'NotAllowedError')
  await expect(dialog.getByRole('alert')).toContainText('isn’t allowed to use the camera')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'Choose photos' }).last().click()])
  await chooser.setFiles(['page-photo.jpg', 'white-photo.jpg', 'report.pdf'].map((f) => join(FILES, f)))
  await expect(dialog).toContainText('2 pages scanned', { timeout: 20_000 })
  await expect(dialog.getByRole('alert')).toContainText('report.pdf couldn’t be opened as a photo.')
  await expect(dialog.getByRole('button', { name: 'Page 2: put it right' })).toContainText('Check the corners') // white on white
  // Allowed after all.
  await camera.allow()
  await dialog.getByRole('button', { name: 'Scan more' }).click()
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(dialog).toContainText('Point the camera at a page')
  expect(await camera.live()).toBe(1)
  await dialog.getByRole('button', { name: 'Look over 2 pages' }).click()
  await dialog.getByRole('button', { name: 'Add 2 pages' }).click({ timeout: 30_000 })
  await app.thumbnails(2)
  expect(await camera.live()).toBe(0)
})

test('the button takes a picture when asked, with Auto off or nothing found', async ({ page }) => {
  const { camera, dialog, have } = await scanner(page)
  await dialog.getByRole('button', { name: 'Auto on' }).click()
  await camera.show('page-photo.jpg')
  await expect(dialog).toContainText('Ready. Press the button')
  await page.waitForTimeout(1500)
  await expect(dialog.getByRole('button', { name: /^Look over/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Take the picture' }).click()
  await have(1)
  await camera.show('white-photo.jpg')
  await expect(dialog).toContainText('Point the camera at a page')
  await dialog.getByRole('button', { name: 'Take the picture' }).click()
  await have(2)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog.getByRole('button', { name: 'Page 2: put it right' })).toContainText('Check the corners')
})

test('Back goes back inside the scanner, and scans aren’t thrown away without asking', async ({ page, app }) => {
  const { camera, dialog, have } = await scanner(page)
  await camera.show('page-photo.jpg')
  await have(1)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await dialog.getByRole('button', { name: 'Page 1: put it right' }).click()
  const title = dialog.getByRole('heading', { level: 2 })
  await expect(title).toHaveText('Page 1 of 1')
  await page.goBack()
  await expect(title).toHaveText('1 page scanned')
  const ask = page.getByRole('alertdialog')
  await page.goBack()
  await expect(ask).toContainText('Throw away 1 page?')
  await expect(ask.getByRole('button', { name: 'Keep scanning' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  await page.keyboard.press('Escape')
  await ask.getByRole('button', { name: 'Throw away' }).click()
  await expect(dialog).toBeHidden()
  expect(await camera.live()).toBe(0)
  expect(new URL(page.url()).pathname).toBe('/scan')
  await expect(app.cards()).toHaveCount(0)
  // The scanner has tidied up after itself: one more Back is where the person came from.
  await expect.poll(() => page.evaluate(() => (history.state as { scanning?: boolean } | null)?.scanning)).toBeFalsy()
})

test('the camera goes off with the tab, and comes back with it', async ({ page }) => {
  const { camera, dialog } = await scanner(page)
  await expect.poll(camera.live).toBe(1)
  const hide = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await hide(true)
  await expect.poll(camera.live).toBe(0)
  await hide(false)
  await expect.poll(camera.live).toBe(1)
  await expect(dialog).toContainText('Point the camera at a page')
})

test('scans are added after the pages already open', async ({ page, app }) => {
  const camera = await pretendCamera(page)
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Scan with camera/)
  await camera.show('page-photo.jpg')
  const dialog = page.getByRole('dialog', { name: 'Scan with camera' })
  await dialog.getByRole('button', { name: 'Done' }).click({ timeout: 25_000 })
  await dialog.getByRole('button', { name: 'Add 1 page' }).click({ timeout: 30_000 })
  await app.thumbnails(5)
  await expect(app.card(5)).toContainText('Scan')
})

test('an open book gives two pages at once, named and with their words read', async ({ page, app }) => {
  const { camera, dialog, have } = await scanner(page)
  await dialog.getByRole('radio', { name: 'Open book' }).click()
  await expect(dialog).toContainText('Point the camera at both open pages')
  await camera.show('book-photo.jpg')
  await have(2)
  await expect(dialog).toContainText('Got both. Turn the page')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toContainText('2 pages scanned')
  await dialog.getByLabel('Name').fill('Monsoon chapters')
  await dialog.getByRole('checkbox', { name: /Read the words/ }).check()
  await dialog.getByRole('button', { name: 'Add 2 pages' }).click({ timeout: 40_000 })
  await expect(app.notice()).toContainText('Read the text on 2 pages.', { timeout: 150_000 })
  await app.thumbnails(2)
  const out = await app.exportPdf()
  expect(out.name).toMatch(/^Monsoon[ _]chapters/)
  const text = (await seenText(out.bytes)).map((p) => p.items.map((i) => i.str).join(' '))
  expect(text[0]).toContain('41')
  expect(text[0]).not.toContain('42')
  expect(text[1]).toContain('42')
})

test('a page can be taken again in its place, and have a look of its own', async ({ page, app }) => {
  const { camera, dialog, have } = await scanner(page)
  await camera.show('page-photo.jpg')
  await have(1)
  await camera.show(null)
  await expect(dialog).toContainText('Point the camera at a page')
  await camera.show('page-photo-2.jpg')
  await have(2)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await dialog.getByRole('button', { name: 'Page 1: put it right' }).click()
  const made = dialog.getByRole('img', { name: 'The page as it will be added' })
  const src = () => made.getAttribute('src')
  const first = await src()
  await dialog.getByRole('radiogroup', { name: 'Look of this page' }).getByRole('radio', { name: 'Grey' }).click()
  await expect.poll(src, { timeout: 20_000 }).not.toBe(first)

  // Back leaves everything as it was; then the wrong page is taken in its place, and it says so.
  await dialog.getByRole('button', { name: 'Retake' }).click()
  await expect(dialog).toContainText('Taking page 1 again')
  await camera.show(null)
  await expect(dialog).toContainText('Bring that page back into view')
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Page 1 of 2')
  await dialog.getByRole('button', { name: 'Retake' }).click()
  await camera.show('page-photo-2.jpg')
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Page 1 of 2', { timeout: 25_000 })
  await dialog.getByRole('button', { name: 'All pages' }).click()
  await expect(dialog).toContainText('2 pages scanned')
  await expect(dialog.getByRole('button', { name: 'Page 2: put it right' })).toContainText('Same as 1?', { timeout: 20_000 })
  await expect(dialog.getByRole('radiogroup', { name: 'Look', exact: true }).getByRole('radio', { name: 'Colour' })).toBeChecked()
  await dialog.getByRole('button', { name: 'Add 2 pages' }).click({ timeout: 30_000 })
  await app.thumbnails(2)
})

test('zoom and pressing to focus, on a phone that can', async ({ page }) => {
  const { camera, dialog } = await scanner(page, undefined, { zoom: { min: 1, max: 8, step: 0.1 }, focusMode: ['continuous', 'single-shot'], torch: true })
  await dialog.getByRole('button', { name: '2 times' }).click()
  await expect(dialog.getByRole('button', { name: '2 times' })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByLabel('What the camera sees').click()
  await expect.poll(camera.told).toContain('single-shot')
  expect(await camera.told()).toContain('"zoom":2')
  await dialog.getByRole('button', { name: 'Light' }).click()
  await expect.poll(camera.told).toContain('"torch":true')
})
