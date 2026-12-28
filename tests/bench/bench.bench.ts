// How long the main jobs take in real Chrome, and how much memory the browser uses doing them, on files of the sizes
// people bring: 5, 100 and 500 pages of text, 20 full-page photos, and ten files at once. Run: npm run bench.
// STEP_MEMORY=1 also prints each step's peak; DEVICE_MEMORY=4 makes the page report a 4 GB device, as a phone would, and
// CPU_SLOWDOWN=4 slows the page (not its worker) by that much.
// Times depend on the machine, so the results are recorded with it (test-results/bench/results.json and
// docs/PERFORMANCE.md) rather than checked against fixed numbers.
import { test, expect, type Page, type Browser } from '@playwright/test'
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { PDFDocument } from '@cantoo/pdf-lib'
import { cpus, totalmem, platform } from 'node:os'
import { join } from 'node:path'
import { BENCH_FILES } from './setup'

type Row = { case: string; mb: number; pages: number; open: number; export: number; split: number; compress: number; peakMb: number | null }
// Each result is written as soon as it is measured: a failed case restarts the test worker, which forgets memory.
// tests/bench/setup.ts clears the file at the start of each run.
const RESULTS = join(BENCH_FILES, '..', 'rows.jsonl')

/**
 * The memory of every Chrome process (Linux), in MB. Chrome reports its process ids; the kernel reports their size, with
 * what several of them share divided between them (PSS). Added up as RSS, shared parts count once for each process, so
 * one more process looked like 100 MB more.
 */
async function chromeMemory(browser: Browser) {
  if (platform() !== 'linux') return null
  const cdp = await browser.newBrowserCDPSession()
  const { processInfo } = (await cdp.send('SystemInfo.getProcessInfo')) as { processInfo: { id: number }[] }
  await cdp.detach()
  let kb = 0
  for (const { id } of processInfo) {
    try {
      kb += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${id}/smaps_rollup`, 'utf8'))?.[1] ?? 0)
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
  { case: '5 pages of text', files: ['text-5.pdf'] },
  { case: '100 pages of text', files: ['text-100.pdf'] },
  { case: '500 pages of text', files: ['text-500.pdf'] },
  { case: '20 full-page photos', files: ['scans-20.pdf'] },
  { case: '60 full-page photos', files: ['scans-60.pdf'] },
  { case: '10 files of 20 pages', files: Array.from({ length: 10 }, (_, i) => `part-${String(i + 1).padStart(2, '0')}.pdf`) },
]

for (const c of CASES) {
  test(c.case, async ({ page, browser }) => {
    let pages = 0
    for (const f of c.files) pages += (await PDFDocument.load(readFileSync(join(BENCH_FILES, f)))).getPageCount()
    if (process.env.DEVICE_MEMORY) await page.addInitScript((gb) => Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => gb }), Number(process.env.DEVICE_MEMORY))
    if (process.env.CPU_SLOWDOWN) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU_SLOWDOWN) })
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Choose files' }).first()).toBeVisible()
    let peak = 0
    const step = async (job: () => Promise<unknown>) => {
      const m = await measure(browser, job)
      if (process.env.STEP_MEMORY) console.log(`step peak ${Math.round(m.peak)} MB, ${m.seconds.toFixed(1)} s`)
      peak = Math.max(peak, m.peak)
      return Math.round(m.seconds * 10) / 10
    }

    // Open: from choosing the files to every page in the list and the first thumbnail drawn.
    const open = await step(async () => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
      await chooser.setFiles(c.files.map((f) => join(BENCH_FILES, f)))
      await expect(cards(page)).toHaveCount(pages, { timeout: 10 * 60_000 })
      await expect.poll(() => page.evaluate(() => !!document.querySelector<HTMLImageElement>('li[aria-label^="Page "] img')?.complete), { timeout: 10 * 60_000 }).toBe(true)
    })
    const exportTime = await step(() => download(page, () => page.getByRole('button', { name: /^Export/ }).first().click()))
    const split = await step(() => download(page, () => page.getByRole('button', { name: 'Split into separate PDFs' }).click()))
    // Compress: from opening the window to the Balanced level showing its real, worked-out size.
    const compress = await step(async () => {
      await page.getByRole('button', { name: 'Compress', exact: true }).click()
      const balanced = page.getByRole('radiogroup', { name: 'Compression level' }).getByRole('radio').filter({ hasText: 'Balanced' })
      await expect(balanced).toContainText(/\d+(\.\d+)?\s?(KB|MB)/, { timeout: 14 * 60_000 })
    })

    const mb = c.files.reduce((sum, f) => sum + statSync(join(BENCH_FILES, f)).size, 0) / 1024 / 1024
    const row = { case: c.case, mb: Math.round(mb * 10) / 10, pages, open, export: exportTime, split, compress, peakMb: platform() === 'linux' ? Math.round(peak) : null }
    appendFileSync(RESULTS, JSON.stringify(row) + '\n')
    // Loose limits, around five times what an ordinary 2-core machine takes (docs/PERFORMANCE.md): they catch a job
    // becoming many times slower, not the normal ups and downs of a shared CI machine.
    const limit = c.case.includes('60 full-page') ? 45 : 15
    expect.soft(open, 'open').toBeLessThanOrEqual(limit)
    expect.soft(exportTime, 'export').toBeLessThanOrEqual(limit)
    expect.soft(split, 'split').toBeLessThanOrEqual(limit)
    expect.soft(compress, 'compress').toBeLessThanOrEqual(limit)
    console.log(JSON.stringify(row))
  })
}

test.afterAll(async ({ browser }) => {
  const machine = { cpu: cpus()[0]?.model, cores: cpus().length, memoryGb: Math.round(totalmem() / 1024 ** 3), os: platform(), chrome: browser.version() }
  const rows: Row[] = existsSync(RESULTS) ? readFileSync(RESULTS, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
  writeFileSync(join(BENCH_FILES, '..', 'results.json'), JSON.stringify({ date: new Date().toISOString(), machine, rows }, null, 2))
})
