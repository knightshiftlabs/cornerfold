// Scan with camera on a phone, upright and sideways: everything on screen, large enough to press, and nothing cut off.
import { test, expect } from './fixtures'
import { pretendCamera } from './camera'
import { visit } from './visit'

const SCREENS = [
  { name: 'a small phone', width: 320, height: 568 },
  { name: 'a phone', width: 390, height: 780 },
  { name: 'a phone held sideways', width: 740, height: 340 },
]
for (const { name, width, height } of SCREENS)
  test(`the scanner fits ${name}`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height })
    const camera = await pretendCamera(page)
    await visit(page, '/')
    await page.getByRole('button', { name: 'Scan paper' }).tap() // offered beside Choose files, on phones
    const dialog = page.getByRole('dialog', { name: 'Scan with camera' })
    const fits = async (names: (string | RegExp)[], least = 40) => {
      for (const n of names) {
        const button = dialog.getByRole('button', { name: n }).first()
        await expect(button, String(n)).toBeInViewport({ ratio: 1 })
        const b = (await button.boundingBox())!
        expect(Math.min(b.width, b.height), String(n)).toBeGreaterThanOrEqual(least)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
    await expect(dialog).toContainText('Point the camera at a page')
    await fits(['Close', 'Auto on', 'Choose photos', 'Take the picture', 'Use the phone’s camera app'], 38)
    await expect(dialog.getByRole('radio', { name: 'ID card' })).toBeInViewport({ ratio: 1 })
    const video = (await dialog.getByLabel('What the camera sees').boundingBox())!
    expect(video.height).toBeGreaterThan(height * 0.4)
    await camera.show('page-photo.jpg')
    await expect(dialog.getByRole('button', { name: 'Look over 1 page' })).toBeVisible({ timeout: 25_000 })
    await fits(['Look over 1 page', 'Take the picture', 'Done'])
    await dialog.getByRole('button', { name: 'Done' }).tap()
    await fits(['Scan more', 'Throw away', 'Add 1 page'], 34)
    await dialog.getByRole('button', { name: 'Page 1: put it right' }).tap()
    await fits(['All pages', 'Move earlier', 'Turn', 'Delete this page', 'Retake', 'Corners'], 34)
    await dialog.getByRole('button', { name: 'Corners', exact: true }).tap()
    await fits(['Cancel', 'Whole photo', 'Use these corners'], 34)
    await expect(dialog.getByRole('button', { name: /^Bottom right corner/ })).toBeInViewport()
    await dialog.getByRole('button', { name: 'Use these corners' }).tap()
    await expect(dialog.getByRole('img', { name: 'The page as it will be added' })).toBeInViewport({ ratio: 0.99 })
  })

for (const theme of ['light', 'dark', 'midnight'])
  test(`what is chosen can be read over the camera, in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('cornerfold.look', JSON.stringify({ theme: t })), theme)
    await pretendCamera(page)
    await visit(page, '/scan')
    await page.getByRole('button', { name: 'Open the camera' }).last().tap()
    const chosen = page.getByRole('radio', { name: 'Pages' })
    // The white behind it is the pill that glides from choice to choice, so it must be white, and be under this word.
    const pill = page.locator('.scan-seg .seg-pill').first()
    await expect(pill).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect.poll(async () => Math.abs((await pill.boundingBox())!.x - (await chosen.boundingBox())!.x)).toBeLessThan(1.5)
    await expect(chosen).toHaveCSS('color', 'rgb(16, 24, 38)')
  })
