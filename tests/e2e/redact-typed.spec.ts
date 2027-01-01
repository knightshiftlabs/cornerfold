// Things added in Cornerfold itself (typed text, signatures, form answers) are covered by a redaction like anything else.
import { test, expect } from './fixtures'
import { inkAt, seenText } from './pdf'
import type { Page } from '@playwright/test'

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const stage = (page: Page) => editor(page).getByRole('img', { name: /^Page \d+$/ }).locator('..')

test('text typed on a page and then covered is gone from the export, and text beside the box stays', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  const b = (await stage(page).boundingBox())!
  const type = async (words: string, x: number, y: number) => {
    await editor(page).getByRole('button', { name: 'Text', exact: true }).click()
    await page.mouse.click(b.x + x * b.width, b.y + y * b.height)
    await page.keyboard.type(words)
    await page.keyboard.press('Escape')
  }
  await type('SECRET 4417', 0.2, 0.9)
  await type('KEPT WORDS', 0.6, 0.9)
  await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
  await page.mouse.move(b.x + 0.15 * b.width, b.y + 0.87 * b.height)
  await page.mouse.down()
  await page.mouse.move(b.x + 0.5 * b.width, b.y + 0.94 * b.height, { steps: 5 })
  await page.mouse.up()
  await editor(page).getByRole('button', { name: 'Done' }).click()
  const out = (await app.exportPdf()).bytes
  const words = (await seenText(out))[0].items.map((i) => i.str).join(' ')
  expect(words).not.toMatch(/SECRET|4417/)
  expect(words).toContain('KEPT')
  expect(await inkAt(out, [[0.3, 0.9]], 1)).toEqual([true])
})

test('the box for new text has the keyboard at once, so the first letter typed is never lost (regression)', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Text', exact: true }).click()
  const at = await stage(page).evaluate(async (el) => {
    const r = el.getBoundingClientRect()
    let drawn = false
    requestAnimationFrame(() => (drawn = true))
    const where = { clientX: r.left + r.width * 0.6, clientY: r.top + r.height * 0.9, bubbles: true, cancelable: true }
    const settle = async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve()
    }
    const focused = () => document.activeElement?.getAttribute('aria-label')
    for (const kind of ['down', 'up']) {
      el.dispatchEvent(new PointerEvent(`pointer${kind}`, { ...where, pointerType: 'mouse', pointerId: 1 }))
      await settle()
      el.dispatchEvent(new MouseEvent(`mouse${kind}`, where))
      await settle()
    }
    const before = focused() // no box yet: a browser would take the keyboard away from it as the button goes down or up
    el.dispatchEvent(new MouseEvent('click', { ...where, detail: 1 }))
    await settle()
    return { before, focused: focused(), drawn }
  })
  expect(at).toMatchObject({ focused: 'Text to add', drawn: false })
  expect(at.before).not.toBe('Text to add')
})

test('answers in a form on a redacted page are kept, except the ones covered', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  const field = editor(page).getByRole('textbox').first()
  await field.fill('MY-ANSWER-55')
  const f = (await field.boundingBox())!
  const b = (await stage(page).boundingBox())!
  // The middle of the answer, on the page, as fractions.
  const spot: [number, number] = [(f.x + 12 - b.x) / b.width, (f.y + f.height / 2 - b.y) / b.height]
  const cover = async (x0: number, y0: number, x1: number, y1: number) => {
    await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
    await page.mouse.move(x0, y0)
    await page.mouse.down()
    await page.mouse.move(x1, y1, { steps: 5 })
    await page.mouse.up()
  }
  // A box somewhere else on the page: the answer is still there to be seen, as part of the picture.
  await cover(b.x + 0.7 * b.width, b.y + 0.93 * b.height, b.x + 0.9 * b.width, b.y + 0.97 * b.height)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  const row = (at: [number, number]) => Array.from({ length: 24 }, (_, i): [number, number] => [at[0] + i * 0.002, at[1]])
  const kept = (await app.exportPdf()).bytes
  expect((await inkAt(kept, row(spot), 1)).filter(Boolean).length).toBeGreaterThan(1)
  expect(Buffer.from(kept).toString('latin1')).not.toContain('MY-ANSWER')
  // Now over the answer itself: nothing but black there, and the words are nowhere in the file.
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await cover(f.x - 6, f.y - 4, f.x + f.width + 6, f.y + f.height + 4)
  await editor(page).getByRole('button', { name: 'Done' }).click()
  const gone = (await app.exportPdf()).bytes
  expect((await inkAt(gone, row(spot), 1)).every(Boolean)).toBe(true)
  expect((await seenText(gone))[0].items.map((i) => i.str).join(' ')).not.toContain('ANSWER')
})

test('text typed on a photo and then covered is gone too', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('page-photo.jpg')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  const b = (await stage(page).boundingBox())!
  await editor(page).getByRole('button', { name: 'Text', exact: true }).click()
  await page.mouse.click(b.x + 0.3 * b.width, b.y + 0.5 * b.height)
  await page.keyboard.type('SECRET 4417')
  await page.keyboard.press('Escape')
  await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
  await page.mouse.move(b.x + 0.25 * b.width, b.y + 0.45 * b.height)
  await page.mouse.down()
  await page.mouse.move(b.x + 0.95 * b.width, b.y + 0.55 * b.height, { steps: 5 })
  await page.mouse.up()
  await editor(page).getByRole('button', { name: 'Done' }).click()
  const out = (await app.exportPdf()).bytes
  expect((await seenText(out))[0].items.map((i) => i.str).join(' ')).not.toMatch(/SECRET|4417/)
  expect(await inkAt(out, [[0.3, 0.5]], 1)).toEqual([true])
})
