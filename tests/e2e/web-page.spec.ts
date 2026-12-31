// Saved web pages to PDF: read, never run. Any request made on the way would fail the test (see guard.ts).
import { createCanvas } from '@napi-rs/canvas'
import type { Page } from '@playwright/test'
import { test, expect, type App } from './fixtures'
import { seenText } from './pdf'

const words = async (bytes: Uint8Array) => (await seenText(bytes)).flatMap((p) => p.items.map((i) => i.str)).join(' ').replace(/\s+/g, ' ')
const picture = (color: string) => {
  const c = createCanvas(80, 40)
  const ctx = c.getContext('2d')
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 80, 40)
  return c.toBuffer('image/png').toString('base64')
}
async function add(page: Page, app: App, name: string, text: string) {
  await app.open()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
  await chooser.setFiles({ name, mimeType: '', buffer: Buffer.from(text) })
}

const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"><title>The tea shop on the corner</title>
<meta http-equiv="refresh" content="0;url=https://tracker.example/refresh"><link rel="stylesheet" href="https://tracker.example/a.css">
<style>@import url(https://tracker.example/b.css); body{background:url(https://tracker.example/c.png)}</style>
<script>window.top.__ran = 1; document.title = 'Changed by a script'</script></head>
<body onload="window.top.__ran = 1"><nav><a href="/">Home</a> <a href="/x">Menu entry</a></nav>
<article><h2>How it   began</h2><p>It was <b>always</b> raining,
  and the <a href="https://example.com">tea</a> was hot.<br>Second line.</p>
<ul><li>Cardamom<ul><li>green</li></ul></li><li><p>Ginger</p></li></ul><ol start="3"><li>Boil</li><li>Pour</li></ol>
<table><tr><th>Cup</th><th>Price</th></tr><tr><td>Small</td><td>10.00</td></tr><tr><td>Large</td><td>18.00</td></tr></table>
<pre>one
  two</pre>
<img src="data:image/png;base64,${picture('#c03030')}" width="160" height="80" onerror="window.top.__ran = 1">
<img src="https://tracker.example/beacon.gif"><img src="https://tracker.example/dot.gif" width="1" height="1">
<iframe src="https://tracker.example/frame"></iframe><p hidden>Hidden words</p><p style="display: none">More hidden words</p>
<p>नमस्ते दुनिया. ${'A long paragraph, so that this is most of what the page says. '.repeat(8)}</p></article>
<footer>All rights reserved</footer></body></html>`

test('a saved page becomes a document: its article, with its lists, table and pictures, and nothing is run or fetched', async ({ page, app }) => {
  await add(page, app, 'tea.html', ARTICLE)
  await expect(app.cards().first()).toBeVisible({ timeout: 30_000 })
  await expect(app.notice()).toContainText('a picture isn’t in the file')
  const { bytes } = await app.exportPdf()
  const said = await words(bytes)
  for (const w of ['The tea shop on the corner', 'How it began', 'It was always raining, and the tea was hot.', 'Second line.', 'Cardamom', 'green', '3. Boil', '4. Pour', 'Small 10.00', 'two', 'नमस्ते']) expect(said).toContain(w)
  for (const w of ['Menu entry', 'rights reserved', 'idden words', 'Changed by', 'tracker', 'font-']) expect(said).not.toContain(w)
  expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran)).toBeUndefined()
  expect(Buffer.from(bytes).toString('latin1').match(/\/Subtype ?\/Image/g)?.length ?? 0).toBeGreaterThanOrEqual(1)
})

test('one saved with its pictures (.mhtml) keeps them, and an e-mail’s layout tables are taken apart', async ({ page, app }) => {
  const mhtml = ['From: <Saved>', 'Content-Type: multipart/related; boundary="BB"', '', '--BB', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: 8bit', 'Content-Location: https://shop.example/mail/1', '',
    '<html><body><table width="600"><tr><td><table><tr><td><h1>Your order</h1><p>Thank you, Asha.</p><img src="../logo.png"><img src="cid:two@x"></td></tr></table></td></tr></table></body></html>', '--BB', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-Location: https://shop.example/logo.png', '', picture('#3030c0'), '--BB', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-ID: <two@x>', '', picture('#30c030'), '--BB--', ''].join('\r\n')
  await add(page, app, 'order.mhtml', mhtml)

  await app.thumbnails(1)
  await expect(app.notice()).not.toContainText('order.mhtml')
  const said = await words((await app.exportPdf()).bytes)
  expect(said).toContain('Your order')
  expect(said).toContain('Thank you, Asha.')
})

test('a file with nothing to read in it says so', async ({ page, app }) => {
  for (const [name, text] of [['app.html', '<html><body><div id="root"></div><script>go()</script></body></html>'], ['bad.mhtml', 'nothing of the kind']]) {
    await add(page, app, name, text)
    await expect(app.notice()).toContainText(`Couldn’t find anything to read in ${name}`, { timeout: 20_000 })
  }
})
