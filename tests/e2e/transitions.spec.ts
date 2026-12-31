// The small movements: each one is there, ends where it should, and stays out of the way of reduced motion.
import { test, expect } from './fixtures'

const still = async (page: import('@playwright/test').Page) => page.emulateMedia({ reducedMotion: 'reduce' })

test('Export fills, says Saved for a moment, and is Export again', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  const button = page.getByRole('button', { name: /^Export/ }).first()
  const width = (await button.boundingBox())!.width
  await app.exportPdf()
  await expect(button).toHaveAttribute('data-step', 'saved')
  await expect(button).toHaveAccessibleName(/^Export/)
  expect((await button.boundingBox())!.width, 'the button keeps its size').toBeCloseTo(width, 0)
  await expect(button).not.toHaveAttribute('data-step')
  await expect(button).toBeEnabled()
})

test('a page’s blank sheet hands over to its picture and is gone', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf', 'photo.jpg')
  await app.thumbnails(5)
  await expect(page.locator('.sheet.is-blank')).toHaveCount(0)
})

test('the pill in a choice lies exactly under the chosen word', async ({ page, app }) => {
  await app.open()
  await page.getByRole('button', { name: 'Appearance' }).first().click()
  const group = page.getByRole('radiogroup', { name: 'Corners' })
  const off = () =>
    group.evaluate((el) => {
      const [pill, word] = [el.querySelector('.seg-pill')!, el.querySelector('[aria-checked="true"]')!].map((n) => n.getBoundingClientRect())
      return Math.abs(pill.left - word.left) + Math.abs(pill.width - word.width)
    })
  await expect.poll(off).toBeLessThan(1.5)
  await group.getByRole('radio', { name: 'Sharp' }).click()
  await expect.poll(off).toBeLessThan(1.5)
  // Larger text makes every word wider; the pill keeps up.
  await page.getByRole('radio', { name: 'Largest' }).click()
  await expect.poll(off).toBeLessThan(1.5)
})

test('search on the start page: opens, narrows the list, Enter opens the first tool, Escape puts it all back', async ({ page, app }) => {
  await app.open()
  const list = page.getByRole('region', { name: /tools/i })
  const all = await list.getByRole('link').count()
  await list.getByRole('button', { name: 'Search the tools' }).click()
  const box = list.getByRole('textbox', { name: 'Search the tools' })
  await expect(box).toBeFocused()
  await page.keyboard.type('aadhaar')
  await expect.poll(() => list.getByRole('link').count()).toBeLessThan(all)
  await page.keyboard.press('Escape')
  await expect(list.getByRole('link')).toHaveCount(all)
  await expect(list.getByRole('button', { name: 'Search the tools' })).toBeFocused()
  await page.keyboard.press('Enter')
  await box.fill('zzz')
  await expect(list.getByText('No tool matches “zzz”.')).toBeVisible()
  await box.fill('page numb')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
  await expect(page).toHaveURL(/\/page-numbers$/)
  await chooser.setFiles([])
})

test('a menu that closes leaves nothing behind', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await page.getByRole('button', { name: /About your privacy/ }).click()
  await expect(page.getByRole('dialog', { name: 'Your privacy' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Your privacy' })).toHaveCount(0)
  await expect(page.locator('body > [inert]')).toHaveCount(0)
})

test.describe('with a mouse', () => {
  test.skip(({ isMobile }) => !!isMobile, 'a phone has no mouse')

  test('the main button leans towards the pointer and goes home when it leaves', async ({ page, app, browserName }) => {
    await app.open()
    test.skip(!(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)), `${browserName} here reports no mouse`)
    const magnet = page.locator('.magnet')
    const at = () => magnet.evaluate((el) => el.style.translate)
    const box = (await magnet.boundingBox())!
    await page.mouse.move(box.x + box.width + 10, box.y + box.height / 2)
    await expect.poll(at).toMatch(/^[1-9]/)
    await page.mouse.move(5, 5)
    await expect.poll(at).toBe('')
    await still(page)
    await page.mouse.move(box.x + box.width + 10, box.y + box.height / 2)
    expect(await at()).toBe('')
  })

  test('a page in the hand leans with its speed, hangs straight when held still, and is put down flat', async ({ page, app }) => {
    await app.open()
    await app.add('report.pdf')
    await app.thumbnails(4)
    const from = (await app.card(1).boundingBox())!
    const to = (await app.card(3).boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + 60)
    await page.mouse.down()
    let most = 0
    // After the next frame is drawn: a slow machine can take several moves in one.
    const lean = () => page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)))).then(() => page.evaluate(() => Number(/rotate\((-?[\d.]+)deg/.exec(document.querySelector('.card.is-lifted')?.parentElement?.style.transform ?? '')?.[1] ?? 0)))
    for (let i = 1; i <= 14; i++) {
      await page.mouse.move(from.x + from.width / 2 + ((to.x - from.x) * i) / 14, from.y + 60)
      most = Math.max(most, await lean())
    }
    expect(most, 'it leaned the way it went').toBeGreaterThan(0.3)
    await expect.poll(lean).toBe(0)
    await page.mouse.up()
    await expect(page.locator('.card.is-lifted')).toHaveCount(0)
    await expect(app.notice()).not.toContainText('failed')
  })
})
