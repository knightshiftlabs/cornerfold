// Files made to attack the page that opens them. Every name and every word in a file is someone else's text: it must
// show as text, never run, and never make the page ask for anything. (The fixtures fail any test in which the page
// makes a request it shouldn't, or logs an error.)
import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'
import { PDFDocument } from '@cantoo/pdf-lib'
import { sampleDocx } from '../helpers/word'
import { test, expect } from './fixtures'
import { seenText, unzip } from './pdf'
import type { Page } from '@playwright/test'

const ATTACK = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>'

async function addFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Choose files|Add files)$/ }).first().click()])
  await chooser.setFiles(files)
}
const safe = async (page: Page) => {
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined()
  expect(await page.locator('img[src="x"]').count()).toBe(0)
}

test('script in a PDF’s name, details, bookmarks and form fields stays text', async ({ page, app }) => {
  const doc = await PDFDocument.create()
  const sheet = doc.addPage([400, 500])
  doc.setTitle(ATTACK)
  doc.setAuthor(ATTACK)
  const field = doc.getForm().createTextField(ATTACK.replaceAll('.', ' '))
  field.setText(ATTACK)
  field.addToPage(sheet, { x: 40, y: 300, width: 300, height: 30 })
  // A script the PDF itself asks to run when opened: Cornerfold has no PDF scripting, so nothing should.
  doc.addJavaScript('attack', 'app.alert(1); window.pwned = 1')
  await app.open()
  await addFiles(page, [{ name: `${ATTACK}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }])
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  await expect(editor.getByRole('textbox').first()).toHaveValue(ATTACK, { timeout: 20_000 })
  await editor.getByRole('button', { name: 'Done' }).click()
  await app.tool(/Document details/)
  await expect(app.dialog()).toBeVisible()
  await safe(page)
  await page.keyboard.press('Escape')
  // The saved file's name carries nothing a save dialog or an archive could trip over.
  expect((await app.exportPdf()).name).not.toMatch(/[<>:"/\\|?*]/)
  await safe(page)
})

test('script and markup typed in a Word file come out as words', async ({ page, app }) => {
  await app.open()
  await addFiles(page, [{ name: 'letter.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(await sampleDocx({ extra: [ATTACK] })) }])
  await app.thumbnails(2)
  await safe(page)
  const words = (await seenText((await app.exportPdf()).bytes)).flatMap((p) => p.items.map((i) => i.str)).join(' ')
  expect(words).toContain('onerror')
})

test('a Word file that unpacks to far more than it should is refused, with the reason, and the page carries on', async ({ page, app }) => {
  const bomb = zipSync({ '[Content_Types].xml': strToU8('<x/>'), 'word/document.xml': new Uint8Array(90 * 1024 * 1024) }, { level: 9 })
  expect(bomb.length).toBeLessThan(200_000)
  await app.open()
  await addFiles(page, [{ name: 'invoice.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(bomb) }])
  await expect(page.getByText(/invoice\.docx unpacks to far more/)).toBeVisible({ timeout: 20_000 })
  await app.add('report.pdf')
  await app.thumbnails(4)
})

test('a PDF of 2 KB that says it has 33 million pages is refused, and one that says it has fewer than none is repaired; the page carries on', async ({ page, app }) => {
  const pdf = (objects: string[]) => {
    let out = '%PDF-1.7\n'
    const at = objects.map((o, i) => ((out += `${i + 1} 0 obj\n${o}\nendobj\n`), out.lastIndexOf(`${i + 1} 0 obj`)))
    return Buffer.from(`${out}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`)
  }
  // Each list of pages names the next one twice, 25 deep: 2 to the 25th.
  const endless = pdf(['<</Type/Catalog/Pages 2 0 R>>', ...Array.from({ length: 25 }, (_, i) => `<</Type/Pages/Count ${2 ** (25 - i)}/Kids[${i + 3} 0 R ${i + 3} 0 R]>>`), '<</Type/Page/MediaBox[0 0 300 300]>>'])
  await app.open()
  await addFiles(page, [{ name: 'endless.pdf', mimeType: 'application/pdf', buffer: endless }])
  await expect(page.getByText(/endless\.pdf says it has 33,554,432 pages, more than Cornerfold can open/)).toBeVisible({ timeout: 20_000 })
  const words = '<</Length 18>>stream\n0 0 100 100 re f  \nendstream'
  await addFiles(page, [{ name: 'minus.pdf', mimeType: 'application/pdf', buffer: pdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count -5/Kids[3 0 R]>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R>>', words]) }])
  await expect(page.getByText(/minus\.pdf was damaged\. Cornerfold repaired a copy/)).toBeVisible({ timeout: 20_000 })
  await app.thumbnails(1)
  await app.add('report.pdf')
  await app.thumbnails(5)
})

test('a name that tries to climb out of a folder gives plain names inside the zip', async ({ page, app }) => {
  const doc = await PDFDocument.create()
  doc.addPage([300, 300])
  doc.addPage([300, 300])
  await app.open()
  // Browsers strip folders from a chosen file's name, so it is dropped in as a script could make it.
  const bytes = [...(await doc.save())]
  await page.evaluate((b) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(b)], '..\\..\\evil.pdf', { type: 'application/pdf' }))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  }, bytes)
  await app.thumbnails(2)
  await app.tool(/Save as images/)
  const out = await app.download(() => app.dialog().getByRole('button', { name: /Save 2 images/ }).click())
  const names = Object.keys(unzip(out.bytes))
  expect(names).toHaveLength(2)
  for (const n of [...names, out.name]) expect(n).not.toMatch(/\.\.|[/\\]/)
})

test('a saved page made to flood the page it is opened in does no such thing, and its pictures are kept however often they come', async ({ page, app }) => {
  await app.open()
  // A heartbeat: how long the page on screen was ever held up.
  await page.evaluate(() => {
    const w = window as unknown as { __longest: number }
    let last = performance.now()
    w.__longest = 0
    setInterval(() => {
      const now = performance.now()
      w.__longest = Math.max(w.__longest, now - last)
      last = now
    }, 20)
  })
  const flood = {
    'cells.html': `<table>${`<tr>${'<td rowspan=1000 colspan=12>a'.repeat(3)}`.repeat(6000)}</table>`, // 200 million cells, if they were made
    'left-open.html': Array.from({ length: 20_000 }, (_, i) => `<p><font size=${i}>w`).join(''), // 400 million elements
    'spaces.html': `<p>a${' '.repeat(3_000_000)}b`,
  }
  await addFiles(page, Object.entries(flood).map(([name, text]) => ({ name, mimeType: 'text/html', buffer: Buffer.from(text) })))
  await expect(app.notice()).toContainText('left-open.html', { timeout: 60_000 })
  await expect(app.cards().first()).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __longest: number }).__longest)).toBeLessThan(5000)
  const dot = (color: string) => `<img width="80" height="40" src="data:image/svg+xml,x"><img width="80" height="40" src="data:image/png;base64,${color}">`
  const [red, blue] = ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC']
  await app.open()
  await addFiles(page, [{ name: 'twice.html', mimeType: 'text/html', buffer: Buffer.from(`<h1>Twice</h1>${dot(red)}<p>and</p>${dot(blue)}<p>again</p>${dot(red)}`) }])
  await expect(app.cards()).toHaveCount(1, { timeout: 30_000 })
  const { bytes } = await app.exportPdf()
  const drawn = (await PDFDocument.load(bytes)).getPages()[0].node.Resources()!.toString()
  expect(drawn.match(/Picture/g)!.length).toBeGreaterThanOrEqual(3)
})

test('a file that unpacks to far more than it should is refused behind a password too', async ({ page, app }) => {
  await app.open()
  await addFiles(page, [{ name: 'bomb.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: readFileSync('tests/fixtures/office/locked-bomb.docx') }])
  await app.dialog().locator('#lock-password').fill('secret123')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/bomb\.docx unpacks to far more/)).toBeVisible({ timeout: 30_000 })
  await app.add('report.pdf')
  await app.thumbnails(4)
})

/** Makes the engine swallow one kind of question, as if it were stuck, or fall over when asked. */
const sabotage = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __stuck?: string; __crash?: string }
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, message: unknown, transfer?: Transferable[]) {
      const op = (message as { op?: string })?.op
      if (op && op === w.__stuck) return
      if (op && op === w.__crash) return void setTimeout(() => this.dispatchEvent(new ErrorEvent('error')), 50)
      return send.call(this, message, transfer as Transferable[])
    } as typeof Worker.prototype.postMessage
  })

test('a text change that gets stuck can be stopped, and one that fails leaves the page as it was', async ({ page, app }) => {
  await sabotage(page)
  await app.open()
  await app.add('editable.pdf')
  await app.tool(/Edit text/)
  const editor = page.getByRole('dialog', { name: 'Edit text' })
  const change = async (to: string) => {
    await editor.getByRole('button', { name: 'Due on 14 March 2026', exact: true }).click()
    await editor.getByRole('textbox', { name: 'What this line says' }).fill(to)
    await editor.getByRole('textbox', { name: 'What this line says' }).press('Enter')
  }
  await page.evaluate(() => void ((window as unknown as { __stuck?: string }).__stuck = 'edit-text'))
  await change('Due on 15 March 2026')
  await editor.getByRole('button', { name: 'Stop' }).click()
  await expect(editor.getByRole('status').last()).toHaveText('Stopped. Nothing was changed.')
  await page.evaluate(() => Object.assign(window, { __stuck: undefined, __crash: 'edit-text' }))
  await change('Due on 16 March 2026')
  await expect(editor.getByRole('status').last()).toContainText('engine stopped')
  await page.evaluate(() => Object.assign(window, { __crash: undefined }))
  await change('Due on 17 March 2026')
  await expect(editor.getByRole('button', { name: 'Due on 17 March 2026', exact: true })).toBeVisible()
  await editor.getByRole('button', { name: 'Done' }).click()
  const words = (await seenText((await app.exportPdf()).bytes))[0].items.map((i) => i.str).join(' ')
  expect(words).toContain('Due on 17 March 2026')
})

test('reading a saved page, and making a PDF/A, can be cancelled while stuck, and work the next time', async ({ page, app }) => {
  await sabotage(page)
  await app.open()
  await page.evaluate(() => void ((window as unknown as { __stuck?: string }).__stuck = 'read-web'))
  const article = { name: 'tea.html', mimeType: 'text/html', buffer: Buffer.from('<h1>Tea</h1><p>It was raining.</p>') }
  await addFiles(page, [article])
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(app.cards()).toHaveCount(0)
  await page.evaluate(() => void ((window as unknown as { __stuck?: string }).__stuck = 'archive'))
  await addFiles(page, [article])
  await app.thumbnails(1)
  await app.tool(/Save for archiving/)
  await app.dialog().getByRole('button', { name: 'Make the PDF/A' }).click()
  await app.dialog().getByRole('button', { name: 'Cancel' }).click()
  await page.evaluate(() => void ((window as unknown as { __stuck?: string }).__stuck = undefined))
  await app.dialog().getByRole('button', { name: 'Make the PDF/A' }).click()
  await expect(app.dialog().getByRole('button', { name: 'Save the PDF/A' })).toBeVisible({ timeout: 30_000 })
})
