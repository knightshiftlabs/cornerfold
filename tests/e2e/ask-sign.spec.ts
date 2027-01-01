// Ask for signatures, all the way round: two people are given places, the file goes to the first, who signs it, and then
// to the second. Each finds their own places, and what the first one signed can't be changed by the other.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { test, expect, FILES } from './fixtures'
import { seenText } from './pdf'
import type { Page } from '@playwright/test'

const asker = (page: Page) => page.getByRole('dialog', { name: 'Ask for signatures' })
const signer = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const fieldsOf = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getForm().getFields().map((f) => f.getName())

test('two people are asked, and sign one after the other', async ({ page, app }) => {
  await app.open()
  await app.add('contract-v1.pdf')
  await app.thumbnails(5)
  await app.tool(/^Ask for signatures/)
  const sheet = asker(page).getByRole('img', { name: 'Page 1' })
  await expect(sheet).toBeVisible({ timeout: 20_000 })
  const put = async (what: string, x: number, y: number) => {
    await asker(page).getByRole('button', { name: what, exact: true }).click()
    const b = (await sheet.boundingBox())!
    await page.mouse.click(b.x + b.width * x, b.y + b.height * y)
    await expect(asker(page).getByRole('button', { name: what, exact: true })).toHaveAttribute('aria-pressed', 'false')
  }
  // Nobody has a place yet, so there is nothing to send.
  await asker(page).getByRole('button', { name: 'Send' }).click()
  await expect(asker(page).getByRole('status')).toContainText('Nobody has a place to sign yet')

  await asker(page).getByLabel('Name of the person').fill('Asha Rao')
  await put('Signature', 0.1, 0.8)
  await put('Full name', 0.1, 0.86)
  await put('Date signed', 0.1, 0.9)
  await asker(page).getByRole('button', { name: 'Add a person' }).click()
  await asker(page).getByLabel('Name of the person').fill('R. Iyer: tenant')
  await page.keyboard.press('Enter')
  await put('Signature', 0.6, 0.8)
  await put('Initials', 0.8, 0.1)
  await expect(asker(page).getByRole('button', { name: 'Signature: Asha Rao: Signature' })).toBeVisible()
  await expect(asker(page).getByRole('button', { name: 'Initials: R. Iyer tenant: Initials' })).toBeVisible()

  await asker(page).getByRole('button', { name: 'Send' }).click()
  const sending = page.getByRole('dialog', { name: 'Send it to be signed' })
  await expect(sending.getByText('signs in 2 places')).toBeVisible()
  await expect(sending.getByLabel('A message to send with it')).toHaveValue(/Hello Asha Rao and R\. Iyer tenant,[\s\S]*Asha Rao, then R\. Iyer tenant/)
  const first = await app.download(() => sending.getByRole('button', { name: 'Save the file' }).click())
  expect(first.name).toBe('contract-v1-to-sign.pdf')
  expect((await fieldsOf(first.bytes)).sort()).toEqual(['Asha Rao: Date signed', 'Asha Rao: Full name', 'Asha Rao: Signature', 'R Iyer tenant: Initials', 'R Iyer tenant: Signature'])

  const openAs = async (bytes: Uint8Array, name: string, who: string | null) => {
    writeFileSync(join(FILES, name), bytes)
    await app.open()
    await app.add(name)
    await app.thumbnails(5)
    await app.tool(/Fill and sign/)
    await expect(signer(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
    if (who) await signer(page).getByLabel('Who is signing').selectOption(who)
  }
  const typeIt = async (tab: 'Your signature' | 'Your initials', words: string) => {
    const maker = page.getByRole('dialog', { name: tab })
    await maker.getByRole('radio', { name: 'Type', exact: true }).click()
    // The document says who signs, so the name is there already.
    await expect(maker.locator('input[autocomplete]')).toHaveValue(words)
    await maker.getByRole('button', { name: /^Use th/ }).click()
    await expect(maker).toBeHidden()
  }

  // Asha: three places, one after the other. Her name and today's date are filled in for her.
  await openAs(first.bytes, 'first.pdf', 'Asha Rao')
  const asked = signer(page).getByRole('group', { name: 'What is asked of you' })
  await expect(asked).toContainText('3 places left')
  await expect(signer(page).getByRole('button', { name: 'Sign here: R. Iyer tenant: Signature' })).toBeDisabled()
  await asked.getByRole('button', { name: 'Next place' }).click()
  await expect(signer(page).getByRole('button', { name: 'Sign here: Asha Rao: Signature' })).toBeFocused()
  await page.keyboard.press('Enter')
  await typeIt('Your signature', 'Asha Rao')
  await page.keyboard.press('Escape')
  await expect(asked).toContainText('2 places left')
  await asked.getByRole('button', { name: 'Next place' }).click()
  await expect(signer(page).getByLabel('Asha Rao: Full name')).toHaveValue('Asha Rao')
  await asked.getByRole('button', { name: 'Next place' }).click()
  await expect(signer(page).getByLabel('Asha Rao: Date signed')).toHaveValue(/^\d{1,2} \w+ \d{4}$/)
  await expect(asked).toContainText('All done')
  await signer(page).getByRole('button', { name: 'Done' }).click()
  const second = await app.exportPdf()
  // What she signed and filled in is part of the page now; his places are still there.
  expect((await fieldsOf(second.bytes)).sort()).toEqual(['R Iyer tenant: Initials', 'R Iyer tenant: Signature'])
  expect((await seenText(second.bytes))[0].items.map((i) => i.str).join(' ')).toContain('Asha Rao')

  // The second person is the only one left, so nobody asks who it is.
  await openAs(second.bytes, 'second.pdf', null)
  await expect(asked).toContainText('2 places left')
  await expect(signer(page).getByLabel('Who is signing')).toHaveCount(0)
  await signer(page).getByRole('button', { name: 'Initials here: R. Iyer tenant: Initials' }).click()
  await typeIt('Your initials', 'RIT')
  await page.keyboard.press('Escape')
  await signer(page).getByRole('button', { name: 'Sign here: R. Iyer tenant: Signature' }).click()
  await typeIt('Your signature', 'R. Iyer tenant')
  await page.keyboard.press('Escape')
  await expect(asked).toContainText('All done')
  await signer(page).getByRole('button', { name: 'Done' }).click()
  expect(await fieldsOf((await app.exportPdf()).bytes)).toEqual([])
})

test('a device that can hand files to other apps offers that, for the file to sign and after any export', async ({ page, app }) => {
  // Browsers on Linux have no share sheet, so this one stands in for it.
  await page.addInitScript(() => {
    const shared: string[] = []
    Object.assign(window, { shared })
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: ShareData) => !!d.files?.every((f) => /\.pdf$/.test(f.name)) })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void shared.push(`copied: ${text}`) } })
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: ShareData) => void shared.push(`${d.files![0].name}, ${d.files![0].type}, ${navigator.userActivation?.isActive ?? true}`) })
  })
  await app.open()
  await app.add('contract-v1.pdf')
  await app.thumbnails(5)
  await app.exportPdf()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const shared = () => page.evaluate(() => (window as unknown as { shared: string[] }).shared)
  expect(await shared()).toEqual(['contract-v1-edited.pdf, application/pdf, true'])

  await app.tool(/^Ask for signatures/)
  await expect(asker(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await asker(page).getByRole('button', { name: 'Signature', exact: true }).press('Enter')
  await asker(page).getByRole('button', { name: 'Send' }).click()
  await page.getByRole('button', { name: 'Share the file' }).click()
  await expect(page.getByText('The message is copied too')).toBeVisible()
  expect((await shared())[1]).toContain('copied: Hello Signer 1,')
  expect((await shared())[2]).toBe('contract-v1-to-sign.pdf, application/pdf, true')
})
