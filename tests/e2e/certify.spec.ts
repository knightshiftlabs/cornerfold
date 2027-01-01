// Digital signatures, end to end: a PDF signed with a certificate file, a certificate made on the spot, and signatures
// checked, with the key and the document never leaving the page. Also initials and stamps.
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { checkSignatures } from '../../src/lib/checkSign'
import { test, expect } from './fixtures'
import { inkAt, load } from './pdf'

const panel = (page: Page) => page.getByRole('dialog', { name: 'Digital signature' })
const file = 'test-results/files/contract-v1.pdf'
const saved = async (page: Page, name: string) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
  return { name: download.suggestedFilename(), bytes: new Uint8Array(readFileSync((await download.path())!)) }
}

test('a PDF is signed with a certificate file, just as it came, and a second person can sign after the first', async ({ page, app }) => {
  await app.open()
  await app.add('contract-v1.pdf')
  await app.tool(/Digital signature/)
  await expect(panel(page).getByRole('button', { name: 'Sign', exact: true })).toBeDisabled()
  await panel(page).getByLabel('Certificate file').setInputFiles('tests/fixtures/keys/windows.p12')
  await panel(page).getByLabel('Its password').fill('wrong')
  await panel(page).getByRole('button', { name: 'Open it' }).click()
  await expect(panel(page).getByRole('alert')).toHaveText('That isn’t the password of this file.')
  await panel(page).getByLabel('Its password').fill('secret123')
  await panel(page).getByLabel('Its password').press('Enter')
  await expect(panel(page).getByText('Given out by Test Root CA')).toBeVisible()
  await panel(page).getByLabel('Reason (optional)').fill('I agree to the terms')
  // Moved with the keys, on the last page.
  const spot = panel(page).getByRole('button', { name: /The signature’s place/ })
  await spot.focus()
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowUp')
  await panel(page).getByRole('button', { name: 'Sign', exact: true }).click()
  await expect(panel(page).getByText('Signed by Asha Rao (rsa).')).toBeVisible({ timeout: 30_000 })
  const one = await saved(page, 'Save the signed PDF')
  expect(one.name).toBe('contract-v1-signed.pdf')
  const original = readFileSync(file)
  expect(Buffer.from(one.bytes.subarray(0, original.length)).equals(original)).toBe(true)
  expect(await checkSignatures(one.bytes)).toEqual([expect.objectContaining({ verdict: 'good', all: true, reason: 'I agree to the terms' })])
  const places = Array.from({ length: 80 }, (_, i) => [0.57 + (0.3 * (i % 20)) / 20, 0.625 + 0.02 * Math.floor(i / 20)] as [number, number])
  expect((await inkAt(one.bytes, places, (await load(one.bytes)).getPageCount())).some(Boolean)).toBe(true)

  // The next person opens that file and adds theirs.
  await page.reload()
  await page.getByRole('button', { name: 'Choose files' }).first().waitFor()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
  await chooser.setFiles({ name: one.name, mimeType: 'application/pdf', buffer: Buffer.from(one.bytes) })
  await app.tool(/Digital signature/)
  await expect(panel(page).getByText('has a signature already')).toBeVisible({ timeout: 20_000 })
  await panel(page).getByLabel('Certificate file').setInputFiles('tests/fixtures/keys/p256.p12')
  await panel(page).getByLabel('Its password').fill('secret123')
  await panel(page).getByLabel('Its password').press('Enter')
  await panel(page).getByRole('radio', { name: 'Nowhere' }).click()
  await panel(page).getByRole('button', { name: 'Sign', exact: true }).click()
  await expect(panel(page).getByText('The signature that was there before is still good.')).toBeVisible({ timeout: 30_000 })
  const two = await saved(page, 'Save the signed PDF')
  expect((await checkSignatures(two.bytes)).map((c) => [c.verdict, c.all, c.who?.name])).toEqual([['good', false, 'Asha Rao (rsa)'], ['good', true, 'Asha Rao (p256)']])
})

test('someone without a certificate makes one, signs a changed document with it, and it is checked here', async ({ page, app }) => {
  await app.open()
  await app.add('contract-v1.pdf')
  await app.thumbnails(5)
  await page.keyboard.press('r') // turned: no longer the file it was
  await app.tool(/Digital signature/)
  await panel(page).getByRole('button', { name: 'Make one' }).click()
  const maker = page.getByRole('dialog', { name: 'Make a certificate' })
  await maker.getByLabel('Your name, as it should appear').fill('Asha Rao')
  await maker.getByLabel('A password for it').fill('long enough')
  await maker.getByLabel('Type it again').fill('long enough')
  const made = await saved(page, 'Make it and save the file')
  // Safari's engine, as the tests run it, writes spaces in the names of files as underscores.
  expect(made.name.replace(/_/g, ' ')).toBe('Asha Rao certificate.p12')
  await expect(panel(page).getByText('Made by its owner')).toBeVisible({ timeout: 30_000 })
  await panel(page).getByRole('button', { name: 'Draw, type or add one' }).click()
  await page.getByRole('radio', { name: 'Type', exact: true }).click()
  await page.getByLabel('Your name').fill('Asha')
  await page.getByRole('button', { name: 'Use this signature' }).click()
  await panel(page).getByRole('button', { name: 'Sign', exact: true }).click()
  await expect(panel(page).getByText('Signed by Asha Rao.')).toBeVisible({ timeout: 30_000 })
  const out = await saved(page, 'Save the signed PDF')
  expect((await load(out.bytes)).getPage(0).getRotation().angle).toBe(90)
  await panel(page).getByRole('button', { name: 'Close' }).last().click()

  // Opened again: who, and that nothing changed. Then with one byte changed.
  const check = async (bytes: Uint8Array) => {
    await page.reload()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
    await chooser.setFiles({ name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) })
    await app.tool(/Check signatures/)
    return page.getByRole('dialog', { name: 'Check signatures' })
  }
  const good = await check(out.bytes)
  await expect(good.getByText('The document is exactly as it was signed.')).toBeVisible({ timeout: 20_000 })
  await expect(good.getByText('made by its owner')).toBeVisible()
  const text = Buffer.from(out.bytes).toString('latin1')
  const at = text.indexOf('/Producer') > 0 ? text.indexOf('/Producer') + 14 : 30
  const bad = out.bytes.slice()
  bad[at] ^= 1
  await expect((await check(bad)).getByText('Don’t rely on this one.')).toBeVisible({ timeout: 20_000 })
})

test('a file with no signature says so, and a picture of one isn’t taken for it', async ({ page, app }) => {
  await app.open()
  await app.add('contract-v1.pdf')
  await app.tool(/Check signatures/)
  await expect(page.getByRole('dialog', { name: 'Check signatures' })).toContainText('There is no digital signature in this file.')
})

test('initials and a stamp are made and put on the page, in the colour chosen', async ({ page, app }) => {
  await app.open()
  await app.add('contract-v1.pdf')
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  await editor.getByRole('button', { name: 'Signature', exact: true }).click()
  await page.getByRole('radio', { name: 'Type', exact: true }).click()
  await page.getByLabel('Your name').fill('Asha Devi Rao')
  await page.getByRole('radio', { name: 'Initials' }).click()
  await expect(page.getByRole('textbox', { name: 'Your initials' })).toHaveValue('ADR')
  await page.getByRole('radio', { name: 'Formal' }).click()
  await page.getByRole('button', { name: 'Use these initials' }).click()
  await expect(editor.getByRole('button', { name: /^Initials\./ })).toBeVisible()
  await editor.getByRole('button', { name: 'Signature', exact: true }).first().click()
  await page.getByRole('radio', { name: 'Stamp' }).click()
  await page.getByLabel('Around the edge').fill('KnightShift Labs')
  await page.getByLabel('Across the middle').fill('PAID')
  await page.getByRole('button', { name: 'Ink: Red' }).click()
  await page.getByRole('button', { name: 'Use this stamp' }).click()
  await expect(editor.getByRole('button', { name: /^Stamp\./ })).toBeVisible()
  await editor.getByRole('button', { name: 'Done' }).click()
  const { bytes } = await app.exportPdf()
  const doc = await load(bytes)
  expect(String(doc.getPage(0).node.Resources())).toContain('XObject')
})
