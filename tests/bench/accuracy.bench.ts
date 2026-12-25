// How many words Read text in scans gets right, through the app in real Chrome, on pages whose words are known: drawn
// here, then made worse in the ways scans are. Run: npm run bench:accuracy. Results: docs/ACCURACY.md.
// A word counts as right only when it comes back exactly, punctuation and capitals included.
import { test, expect, type Page } from '@playwright/test'
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas, GlobalFonts, type Canvas } from '@napi-rs/canvas'
import { PDFDocument } from '@cantoo/pdf-lib'

const OUT = join(process.cwd(), 'test-results', 'bench')
const RESULTS = join(OUT, 'accuracy.jsonl')
mkdirSync(OUT, { recursive: true })

const ENGLISH = [
  'The tenant shall pay the monthly rent of 24,500 rupees on or before the fifth day of each calendar month.',
  'A deposit equal to three months of rent is held by the landlord and returned within 30 days of the end of the lease, less the cost of any repairs.',
  'Repairs costing under 1,000 rupees are paid for by the tenant; larger repairs, and all structural work, are the duty of the owner.',
  'Either party may end this agreement by giving two months of notice in writing to the address shown above.',
  'The flat may be used only as a home. It must not be sublet, in whole or in part, without written consent.',
  'Electricity, water and gas are billed by meter. The readings on 1 April 2026 were 48213, 7790 and 1166.',
  'Any dispute is first discussed by both sides, and then placed before a single arbitrator in Lucknow.',
  'Signed by both parties in the presence of two witnesses, whose names and addresses are given below.',
]
const HINDI = [
  'यह समझौता मकान मालिक और किरायेदार के बीच किया गया है।',
  'किरायेदार हर महीने की पाँच तारीख तक किराया जमा करेगा।',
  'बिजली और पानी का खर्च किरायेदार स्वयं देगा।',
  'दोनों पक्ष दो महीने की लिखित सूचना देकर समझौता समाप्त कर सकते हैं।',
  'मकान का उपयोग केवल रहने के लिए किया जाएगा।',
  'किसी भी विवाद का निपटारा आपसी बातचीत से होगा।',
]

/** A4 at 300 dots to the inch, with the words set in lines. Returns the page and its words. */
function draw(paragraphs: string[], font: string, size: number, shade?: string): { page: Canvas; words: string[] } {
  const page = createCanvas(2480, 3508)
  const x = page.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, 2480, 3508)
  x.fillStyle = '#1a1a1a'
  x.font = `${size}px ${font}`
  let y = 360
  const words: string[] = []
  for (const [n, p] of paragraphs.entries()) {
    let line = ''
    if (shade && n % 2) {
      // Every other paragraph on a shaded box, as forms, tables and cards have.
      let [lines, width] = [1, 0]
      for (const w of p.split(' ')) {
        const by = x.measureText(` ${w}`).width
        if (width + by > 1900) lines++, (width = 0)
        width += by
      }
      x.fillStyle = shade
      x.fillRect(240, y - size * 1.3, 2000, size * (1.6 * lines + 0.7))
      x.fillStyle = '#1a1a1a'
    }
    for (const w of p.split(' ')) {
      if (x.measureText(`${line} ${w}`).width > 1900) {
        x.fillText(line, 290, y)
        y += size * 1.6
        line = w
      } else line = line ? `${line} ${w}` : w
      words.push(w)
    }
    x.fillText(line, 290, y)
    y += size * 2.3
  }
  return { page, words }
}
/** The words on a tinted card, on a white sheet: as an identity card comes out of a scanner. */
function onCard(paragraphs: string[]) {
  const { page, words } = draw(paragraphs, 'Liberation Serif, serif', 46)
  const c = createCanvas(page.width, page.height)
  const x = c.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.fillStyle = '#dfe6ea'
  x.fillRect(200, 240, 2080, 2300)
  x.globalCompositeOperation = 'multiply'
  x.drawImage(page, 0, 0)
  return { page: c, words }
}
/** The same page as a worse scan. */
function worsen(page: Canvas, o: { dpi?: number; grey?: boolean; tilt?: number; noise?: number }): Canvas {
  const k = (o.dpi ?? 300) / 300
  const c = createCanvas(Math.round(page.width * k), Math.round(page.height * k))
  const x = c.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.imageSmoothingQuality = 'high'
  x.translate(c.width / 2, c.height / 2)
  x.rotate(((o.tilt ?? 0) * Math.PI) / 180)
  x.drawImage(page, -c.width / 2, -c.height / 2, c.width, c.height)
  x.setTransform(1, 0, 0, 1, 0, 0)
  if (o.grey) {
    const g = x.createLinearGradient(0, 0, c.width, c.height)
    g.addColorStop(0, '#d9d6cc')
    g.addColorStop(1, '#6f6c66')
    x.globalCompositeOperation = 'multiply'
    x.fillStyle = g
    x.fillRect(0, 0, c.width, c.height)
    x.globalCompositeOperation = 'source-over'
    x.fillStyle = '#080808'
    x.fillRect(0, 0, c.width * 0.02, c.height)
  }
  if (o.noise) {
    const px = x.getImageData(0, 0, c.width, c.height)
    let seed = 11
    for (let i = 0; i < px.data.length; i += 4) {
      seed = (seed * 48271) % 2147483647
      const n = (seed / 2147483647 - 0.5) * 2 * o.noise
      for (let ch = 0; ch < 3; ch++) px.data[i + ch] += n
    }
    x.putImageData(px, 0, 0)
  }
  return c
}

const WOFF = 'node_modules/@fontsource/caveat/files/caveat-latin-400-normal.woff2'
GlobalFonts.register(readFileSync(WOFF), 'Written')
const print = () => draw(ENGLISH, 'Liberation Serif, serif', 46)
const CASES: { name: string; language?: 'Hindi'; make: () => { page: Canvas; words: string[] }; how?: Parameters<typeof worsen>[1]; clean?: boolean }[] = [
  { name: 'Clean print, 300 dpi', make: print },
  { name: 'Clean print, 150 dpi', make: print, how: { dpi: 150 } },
  { name: 'Clean print, 100 dpi', make: print, how: { dpi: 100 } },
  { name: 'Clean print, 72 dpi', make: print, how: { dpi: 72 } },
  { name: 'Speckled, 200 dpi', make: print, how: { dpi: 200, noise: 90 } },
  { name: 'The same, after Clean up scans', make: print, how: { dpi: 200, noise: 90 }, clean: true },
  { name: 'Grey, shadowed and 3° crooked, 200 dpi', make: print, how: { dpi: 200, grey: true, tilt: 3 } },
  { name: 'The same, after Clean up scans', make: print, how: { dpi: 200, grey: true, tilt: 3 }, clean: true },
  { name: 'Grey, shadowed and 6° crooked, 200 dpi', make: print, how: { dpi: 200, grey: true, tilt: 6 } },
  { name: 'The same, after Clean up scans', make: print, how: { dpi: 200, grey: true, tilt: 6 }, clean: true },
  { name: 'Half of it on grey boxes, 200 dpi', make: () => draw(ENGLISH, 'Liberation Serif, serif', 46, '#cfd3d6'), how: { dpi: 200 } },
  { name: 'All of it on a tinted card on white, 200 dpi', make: () => onCard(ENGLISH), how: { dpi: 200 } },
  { name: 'A neat handwriting font, 300 dpi', make: () => draw(ENGLISH, 'Written', 66) },
  { name: 'Hindi print, 300 dpi', language: 'Hindi', make: () => draw(HINDI, 'FreeSerif', 56) },
  { name: 'Hindi print, 150 dpi', language: 'Hindi', make: () => draw(HINDI, 'FreeSerif', 56), how: { dpi: 150 } },
]

/** Words in common, in any order, each counted once. */
function matched(truth: string[], read: string[]) {
  const left = new Map<string, number>()
  for (const w of read) left.set(w, (left.get(w) ?? 0) + 1)
  let n = 0
  for (const w of truth) if (left.get(w)) left.set(w, left.get(w)! - 1), n++
  return n
}
async function tool(page: Page, name: RegExp) {
  const button = page.getByRole('button', { name }).first()
  await button.scrollIntoViewIfNeeded()
  await button.click()
  return page.getByRole('dialog')
}

test.beforeAll(() => rmSync(RESULTS, { force: true }))
CASES.forEach((c, i) =>
  test(`${i + 1}. ${c.name}`, async ({ page }) => {
    const { page: original, words } = c.make()
    const scan = worsen(original, c.how ?? {})
    const d = await PDFDocument.create()
    d.addPage([595.28, 841.89]).drawImage(await d.embedJpg(await scan.encode('jpeg', 85)), { x: 0, y: 0, width: 595.28, height: 841.89 })
    await page.goto('/')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
    await chooser.setFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await d.save()) })
    await expect(page.locator('li[aria-label^="Page "]')).toHaveCount(1)
    const notice = page.locator('[role="status"][aria-live="polite"]').first()
    if (c.clean) {
      const dialog = await tool(page, /Clean up scans/)
      await dialog.getByRole('button', { name: 'Clean up', exact: true }).click()
      await expect(notice).toContainText('Cleaned 1 page', { timeout: 60_000 })
    }
    const dialog = await tool(page, /Read text in scans/)
    if (c.language) {
      await dialog.getByRole('checkbox', { name: /English/ }).uncheck()
      await dialog.getByRole('checkbox', { name: new RegExp(c.language) }).check()
    }
    await dialog.getByRole('button', { name: 'Read text' }).click()
    await expect(notice).toContainText(/Read the text|No words/, { timeout: 180_000 })
    const save = await tool(page, /^Save as text/)
    await save.getByRole('button', { name: 'Extract text' }).click()
    const read = (await save.getByLabel('The text').inputValue()).replace(/--- Page \d+ ---/g, '').split(/\s+/).filter(Boolean)
    const right = matched(words, read)
    const row = { case: c.name, words: words.length, right, percent: Math.round((right / words.length) * 1000) / 10, read: read.length }
    appendFileSync(RESULTS, `${JSON.stringify(row)}\n`)
    console.log(JSON.stringify(row))
  }),
)
