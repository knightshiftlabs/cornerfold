// Word to PDF in the real app: a .docx added like any file becomes pages with selectable text, offline-safe
// (no request leaves the site), and the export keeps that text.
import { test, expect } from './fixtures'
import { seenText } from './pdf'

test('a Word file becomes pages, and the export keeps its text', async ({ app }) => {
  const { page } = app
  await app.open()
  await app.add('report.docx')
  await app.thumbnails(2)
  const text = await seenText((await app.exportPdf()).bytes)
  expect(text).toHaveLength(2)
  const first = text[0].items.map((i) => i.str).join(' ')
  for (const words of ['Quarterly report', 'Summary', 'twelve percent', 'Nested point', 'Check the totals', 'Revenue', '4,200', 'αβγ']) expect(first).toContain(words)
  expect(text[1].items.map((i) => i.str).join(' ')).toContain('Appendix')
})

test('a Word file in Hindi, Chinese and Arabic keeps every script as searchable text', async ({ app }) => {
  await app.open()
  await app.add('scripts.docx')
  await app.thumbnails(2)
  await expect(app.notice()).not.toContainText('became')
  const out = (await app.exportPdf()).bytes
  if (process.env.DUMP) (await import('node:fs')).writeFileSync(process.env.DUMP, out)
  const first = (await seenText(out))[0].items.map((i) => i.str).join(' ').replace(/\s+/g, '')
  for (const t of ['हिन्दीमेंएकवाक्य', '这是一段中文文字，没有空格。', 'بالعالم']) expect(first).toContain(t)
})

test('an old .doc file gets a plain way forward', async ({ app }) => {
  await app.open()
  await app.add('memo.doc')
  await expect(app.notice()).toHaveText('memo.doc is in Word’s older .doc format, which Cornerfold can’t read. Open it in Word and save it as .docx, then add it again.')
})
