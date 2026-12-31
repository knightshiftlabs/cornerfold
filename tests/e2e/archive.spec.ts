// Save for archiving, end to end. The files made here are kept in test-results/pdfa/, where CI has veraPDF, the
// reference checker, go through them (.github/workflows/ci.yml).
import { mkdirSync, writeFileSync } from 'node:fs'
import { test, expect } from './fixtures'
import { load, seenText } from './pdf'

const words = async (bytes: Uint8Array) => (await seenText(bytes)).flatMap((p) => p.items.map((i) => i.str)).join(' ')
mkdirSync('test-results/pdfa', { recursive: true })

const FILES: [file: string, says: RegExp | null, inside: string][] = [
  ['report.pdf', /Standard fonts that weren’t in the file/, 'Page'],
  ['contract-v1.pdf', /Standard fonts/, 'Tenancy agreement'],
  ['editable.pdf', /Standard fonts/, 'Due on 14 March 2026'],
  ['form.pdf', null, ''],
  ['scan.pdf', null, ''],
  ['jpeg-kinds.pdf', /printing colours \(CMYK\)/, ''],
  ['cjk.pdf', /went in as/, ''],
  ['hidden-layer.pdf', null, ''],
  ['photo.jpg', null, ''],
  ['invoice.xlsx', null, 'Asha Interiors'],
  ['locked-2007.docx', null, 'Quarterly report 2025'],
]
test('all kinds of files become PDF/A, and say what became of their pages', async ({ page, app }) => {
  test.setTimeout(240_000)
  for (const [file, says, inside] of FILES) {
    await app.open()
    await app.add(file)
    if (file.startsWith('locked')) {
      await app.dialog().locator('#lock-password').fill('secret123')
      await page.keyboard.press('Enter')
    }
    await expect(app.cards().first()).toBeVisible({ timeout: 30_000 })
    const count = await app.cards().count()
    await app.tool(/Save for archiving/)
    await app.dialog().getByRole('button', { name: 'Make the PDF/A' }).click()
    const save = app.dialog().getByRole('button', { name: 'Save the PDF/A' })
    await expect(save, file).toBeVisible({ timeout: 60_000 })
    if (says) await expect(app.dialog().getByRole('status'), file).toContainText(says)
    const { name, bytes } = await app.download(() => save.click())
    expect(name).toMatch(/\(PDF-A\)\.pdf$/)
    writeFileSync(`test-results/pdfa/${file}.pdf`, bytes)
    expect(Buffer.from(bytes).toString('latin1')).toContain('<pdfaid:part>2</pdfaid:part>')
    expect((await load(bytes)).getPageCount(), file).toBe(count)
    if (inside) expect((await words(bytes)).replace(/\s+/g, ''), file).toContain(inside.replace(/\s+/g, ''))
  }
})
