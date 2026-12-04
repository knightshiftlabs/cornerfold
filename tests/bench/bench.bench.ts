// How long the main jobs take in real Chrome, and how much memory the browser uses doing them, on files of the sizes
// people bring: 5, 100 and 500 pages of text, 20 full-page photos, and ten files at once. Run: npm run bench.
// Times depend on the machine, so the results are recorded with it (test-results/bench/results.json and
// docs/PERFORMANCE.md) rather than checked against fixed numbers.
import { test, expect, type Page, type Browser } from '@playwright/test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { cpus, totalmem, platform } from 'node:os'
import { join } from 'node:path'
import { BENCH_FILES } from './setup'

type Row = { case: string; mb: number; pages: number; open: number; export: number; split: number; compress: number; peakMb: number | null }
const rows: Row[] = []

/** The memory of every Chrome process (Linux), in MB. Chrome reports its process ids; the kernel reports their size. */
async function chromeMemory(browser: Browser) {
  if (platform() !== 'linux') return null
  const cdp = await browser.newBrowserCDPSession()
  const { processInfo } = (await cdp.send('SystemInfo.getProcessInfo')) as { processInfo: { id: number }[] }
  await cdp.detach()
  let kb = 0
  for (const { id } of processInfo) {
    try {
      kb += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${id}/status`, 'utf8'))?.[1] ?? 0)
    } catch {
      // the process has ended
    }
  }
  return kb / 1024
}

/** Runs `job`, returning how long it took in seconds and the most memory Chrome used meanwhile. */
async function measure(browser: Browser, job: () => Promise<unknown>) {
  let peak = (await chromeMemory(browser)) ?? 0
  let running = true
  const sampler = (async () => {
    while (running) {
      peak = Math.max(peak, (await chromeMemory(browser)) ?? 0)
      await new Promise((r) => setTimeout(r, 150))
    }
  })()
  const start = performance.now()
  await job()
  const seconds = (performance.now() - start) / 1000
  running = false
  await sampler
  return { seconds, peak }
}

const cards = (page: Page) => page.locator('li[aria-label^="Page "]')
const download = async (page: Page, trigger: () => Promise<unknown>) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 14 * 60_000 }), trigger()])
  await d.path()
}

const CASES = [
  { case: '5 pages of text', files: ['text-5.pdf'], pages: 5 },
  { case: '100 pages of text', files: ['text-100.pdf'], pages: 100 },
  { case: '500 pages of text', files: ['text-500.pdf'], pages: 500 },
  { case: '20 full-page photos', files: ['scans-20.pdf'], pages: 20 },
  { case: '10 files of 20 pages', files: Array.from({ length: 10 }, (_, i) => `part-${String(i + 1).padStart(2, '0')}.pdf`), pages: 200 },
]

for (const c of CASES) {
  test(c.case, async ({ page, browser }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
    let peak = 0
    const step = async (job: () => Promise<unknown>) => {
      const m = await measure(browser, job)
      peak = Math.max(peak, m.peak)
      return Math.round(m.seconds * 10) / 10
    }

    // Open: from choosing the files to every page in the list and the first thumbnail drawn.
    const open = await step(async () => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
      await chooser.setFiles(c.files.map((f) => join(BENCH_FILES, f)))
      await expect(cards(page)).toHaveCount(c.pages, { timeout: 10 * 60_000 })
      await expect.poll(() => page.evaluate(() => !!document.querySelector<HTMLImageElement>('li[aria-label^="Page "] img')?.complete), { timeout: 10 * 60_000 }).toBe(true)
    })
    const exportTime = await step(() => download(page, () => page.getByRole('button', { name: /^Export/ }).first().click()))
    const split = await step(() => download(page, () => page.getByRole('button', { name: 'Split into separate PDFs' }).click()))
    // Compress: from opening the window to the Balanced level showing its real, worked-out size.
    const compress = await step(async () => {
      await page.getByRole('button', { name: 'Compress' }).click()
      const balanced = page.getByRole('radiogroup', { name: 'Compression level' }).getByRole('radio').filter({ hasText: 'Balanced' })
      await expect(balanced).toContainText(/\d+(\.\d+)?\s?(KB|MB)/, { timeout: 14 * 60_000 })
    })

    const mb = c.files.reduce((sum, f) => sum + statSync(join(BENCH_FILES, f)).size, 0) / 1024 / 1024
    const row = { case: c.case, mb: Math.round(mb * 10) / 10, pages: c.pages, open, export: exportTime, split, compress, peakMb: platform() === 'linux' ? Math.round(peak) : null }
    rows.push(row)
    console.log(JSON.stringify(row))
  })
}

test.afterAll(async ({ browser }) => {
  const machine = { cpu: cpus()[0]?.model, cores: cpus().length, memoryGb: Math.round(totalmem() / 1024 ** 3), os: platform(), chrome: browser.version() }
  writeFileSync(join(BENCH_FILES, '..', 'results.json'), JSON.stringify({ date: new Date().toISOString(), machine, rows }, null, 2))
})
