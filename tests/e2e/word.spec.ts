// Word to PDF in the real app: a .docx added like any file becomes pages that look as they do in Word, with selectable
// text, offline-safe (no request leaves the site), and the export keeps that.
import { test, expect } from './fixtures'
import { exportedColours, fontNames, seenText } from './pdf'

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

test('it looks as it does in Word: fonts, colours, a box with the text beside it, a table, and page numbers', async ({ app }) => {
  const { page } = app
  const fonts: string[] = []
  page.on('response', (r) => void (/\/type\/|standard_fonts/.test(r.url()) && fonts.push(new URL(r.url()).pathname.split('/').at(-1)!)))
  await app.open()
  await app.add('letter.docx')
  await app.thumbnails(2)
  const out = (await app.exportPdf()).bytes
  // Only the fonts it is set in, each fetched once, from this site, and the letters it uses are in the file.
  expect(await fontNames(out)).toEqual(['Caladea-Bold', 'Carlito-Regular', 'LiberationSans-Regular'])
  expect(new Set(fonts).size).toBe(fonts.length)
  const [first, second] = await seenText(out)
  const at = (words: string) => first.items.find((i) => i.str.includes(words))!
  expect(at('Dear reader').x).toBeCloseTo(50, 0)
  const beside = first.items.filter((i) => i.y > at('Dear reader').y + 5 && i.y < at('Dear reader').y + 60)
  expect(Math.min(...beside.map((i) => i.x))).toBeGreaterThan(135)
  expect(at('1,250.00').x + at('1,250.00').width).toBeCloseTo(345, 0)
  expect(first.items.map((i) => i.str).join('')).toMatch(/Page 1 of 2$/)
  expect(second.items.map((i) => i.str).join('')).toMatch(/^The last page\..*Page 2 of 2$/)
  const head = at('Item').y / 500
  const [blue, yellow, paper] = await exportedColours(out, [[90 / 400, (at('Dear reader').y + 30) / 500], [0.45, head - 0.004], [0.02, 0.02]])
  expect(blue).toEqual([0x2f, 0x54, 0x96])
  expect(yellow).toEqual([0xff, 0xe6, 0x99])
  expect(paper).toEqual([255, 255, 255])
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
