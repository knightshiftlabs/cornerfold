// Hindi, as programs write it into PDFs: its letters join and change places, so what is typed has to be found by what the
// file says its writing says. In the real browser, with the real engine.
import { strFromU8, unzipSync } from 'fflate'
import { test, expect } from './fixtures'
import { inkAt, seenText } from './pdf'

const NAME = 'सीता कुमारी'
for (const file of ['hindi-chrome', 'hindi-libreoffice'])
  test(`${file}: read, saved as Word, found and redacted`, async ({ page, app }) => {
    await app.open()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
    await chooser.setFiles(`tests/fixtures/${file}.pdf`)
    await app.thumbnails(1)

    await app.tool(/^Save as text/)
    await app.dialog().getByRole('button', { name: 'Extract text' }).click()
    const text = app.dialog().getByRole('textbox', { name: 'The text' })
    await expect(text).toHaveValue(/वार्षिक रिपोर्ट/, { timeout: 20_000 })
    await expect(text).toHaveValue(new RegExp(`रोगी का नाम ${NAME} है।`))
    await page.keyboard.press('Escape')

    await app.tool(/^Save as Word/)
    await app.dialog().getByRole('button', { name: 'Make the Word file' }).click()
    const save = app.dialog().getByRole('button', { name: 'Save as .docx' })
    await expect(save).toBeVisible({ timeout: 60_000 })
    const word = strFromU8(unzipSync((await app.download(() => save.click())).bytes)['word/document.xml'])
    expect([...word.matchAll(/<w:t [^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')).toContain(`इसमें हिंदी पाठ है और रोगी का नाम ${NAME} है।`)
    await app.dialog().getByRole('button', { name: 'Close', exact: true }).last().click()

    await app.tool(/Fill and sign/)
    const editor = page.getByRole('dialog', { name: 'Fill and sign' })
    await expect(editor.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
    await editor.getByRole('button', { name: 'Find and redact' }).click()
    const finder = page.getByRole('dialog', { name: 'Find and redact' })
    await finder.getByLabel('Words to find').fill(NAME)
    await finder.getByRole('button', { name: 'Find', exact: true }).click()
    await expect(finder.getByRole('status')).toContainText('1 match', { timeout: 20_000 })
    await finder.getByRole('button', { name: 'Add 1 redaction' }).click()
    await editor.getByRole('button', { name: 'Done' }).click()
    const out = (await app.exportPdf()).bytes
    const seen = (await seenText(out))[0].items.map((i) => i.str).join(' ')
    expect(seen).toContain('Plain English') // the rest of the page can still be searched
    expect(seen).not.toMatch(/सी|मारी/)
    // Black over the whole of the name.
    const y = file === 'hindi-chrome' ? 122 : 116
    const [from, to] = file === 'hindi-chrome' ? [373, 430] : [363, 420]
    expect(await inkAt(out, [from + 3, (from + to) / 2, to - 4].map((x): [number, number] => [x / 595, y / 842]), 1, true)).toEqual([true, true, true])
  })
