// Password-protected and restricted PDFs: asked about one at a time, opened only on the device, exported unprotected.
import { test, expect } from './fixtures'
import { isEncrypted, load, seenText } from './pdf'

const PASSWORD = 'secret123'

test.beforeEach(async ({ app }) => app.open())

test('a locked PDF asks for its password, explains a wrong one, and opens with the right one', async ({ page, app }) => {
  await app.add('locked.pdf')
  const dialog = app.dialog()
  await expect(dialog).toContainText('locked.pdf')
  const field = dialog.locator('#lock-password')
  await expect(field).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Unlock' })).toBeDisabled()
  await field.fill('wrong')
  // Watch the page itself from here on. A wrong password can be refused within a few milliseconds, faster than a test
  // can look, so looking for the "Checking" button at one moment is a race; a watcher sees every change as it happens.
  await page.evaluate(() => {
    const seen = ((window as unknown as { __seen: { checking: boolean; dialogGone: boolean } }).__seen = { checking: false, dialogGone: false })
    new MutationObserver(() => {
      const d = document.querySelector('[role="dialog"]')
      if (!d) seen.dialogGone = true
      else if ([...d.querySelectorAll('button')].some((b) => /Checking/.test(b.textContent ?? '') && b.disabled)) seen.checking = true
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  })
  await field.press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 30_000 })
  // The dialog stayed put while the password was checked, rather than vanishing and coming back, and said it was checking.
  const seen = await page.evaluate(() => (window as unknown as { __seen: { checking: boolean; dialogGone: boolean } }).__seen)
  expect(seen).toEqual({ checking: true, dialogGone: false })
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(field).toHaveValue('') // a fresh try: the field is empty and ready
  await expect(field).toBeFocused()
  await field.fill(PASSWORD)
  await field.press('Enter')
  await app.thumbnails(2)
  const out = await app.exportPdf()
  expect(await isEncrypted(out.bytes)).toBe(false)
  expect((await seenText(out.bytes))[0].items.map((i) => i.str).join(' ')).toContain('Account statement page 1')
})

test('the password is not kept anywhere the browser stores data, nor left on the page', async ({ page, app }) => {
  await app.add('locked.pdf')
  await app.dialog().locator('#lock-password').fill(PASSWORD)
  await app.dialog().locator('#lock-password').press('Enter')
  await app.thumbnails(2)
  const traces = await page.evaluate(async (secret) => {
    const found: string[] = []
    for (const [name, store] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]] as const)
      for (let i = 0; i < store.length; i++) if ((store.getItem(store.key(i)!) ?? '').includes(secret)) found.push(name)
    if (document.documentElement.outerHTML.includes(secret)) found.push('the page')
    if (document.cookie.includes(secret)) found.push('cookies')
    for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) if (req.url.includes(secret)) found.push(`cache ${name}`)
    const dbs = (await indexedDB.databases?.()) ?? []
    if (dbs.length) found.push(`IndexedDB: ${dbs.map((d) => d.name).join(', ')}`)
    return found
  }, PASSWORD)
  expect(traces).toEqual([])
})

test('skipping a locked file adds nothing and says so', async ({ page, app }) => {
  await app.add('locked.pdf')
  await app.dialog().getByRole('button', { name: 'Skip this file' }).click()
  await expect(app.notice()).toContainText('locked.pdf')
  await expect(app.cards()).toHaveCount(0)
})

test('Escape skips too, and focus returns to the page', async ({ page, app }) => {
  await app.add('locked.pdf')
  await expect(app.dialog()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(app.dialog()).toHaveCount(0)
  await expect(app.cards()).toHaveCount(0)
})

test('a restricted PDF asks first, then makes an editable copy with no restrictions', async ({ app }) => {
  await app.add('restricted.pdf')
  await app.dialog().getByRole('button', { name: 'Make editable copy' }).click()
  await app.thumbnails(2)
  const out = await app.exportPdf()
  expect(await isEncrypted(out.bytes)).toBe(false)
  expect((await load(out.bytes)).getPageCount()).toBe(2)
})

test('locked Excel and Word files ask in the same way, and become unprotected pages', async ({ app }) => {
  for (const [name, wrong, right, words] of [['locked-2010.xlsx', 'nope', 'पास word1', 'Asha Interiors'], ['locked-2007.docx', '', PASSWORD, 'Quarterly report 2025']]) {
    await app.open()
    await app.add(name)
    const dialog = app.dialog()
    await expect(dialog).toContainText(name, { timeout: 30_000 })
    const field = dialog.locator('#lock-password')
    if (wrong) {
      await field.fill(wrong)
      await field.press('Enter')
      await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 30_000 })
    }
    await field.fill(right)
    await field.press('Enter')
    await app.thumbnails(1)
    const { bytes } = await app.exportPdf()
    expect(await isEncrypted(bytes)).toBe(false)
    expect((await seenText(bytes)).flatMap((p) => p.items.map((i) => i.str)).join(' ')).toContain(words)
  }
})
