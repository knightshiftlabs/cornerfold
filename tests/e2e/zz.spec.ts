import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'
async function addFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^(Choose files|Add files)$/ }).first().click()])
  await chooser.setFiles(files)
}
import { readFileSync } from 'node:fs'
test('zz', async ({ page, app }) => {
  test.setTimeout(120_000)
  await app.open()
  for (const [f, type] of [['/tmp/m/ox/mine/charts.xlsx', 'x'], ['/tmp/m/ox/poi/test-data/slideshow/themes.pptx', 'x'], ['/tmp/m/ox/poi/test-data/slideshow/bug62513.pptx', 'x'], ['/tmp/m/ox/mine/sales.xlsx', 'x']]) {
    const t = Date.now()
    const before = await page.locator('[data-page-id], [data-card]').count().catch(() => 0)
    await addFiles(page, [{ name: f.split('/').at(-1)!, mimeType: '', buffer: readFileSync(f) }])
    await page.waitForTimeout(3500)
    console.log(f, Date.now() - t, before, await page.locator('body').innerText().then((s) => s.slice(0, 300).replace(/\n/g, ' | ')))
  }
  await page.screenshot({ path: '/tmp/m/ox/see.png' })
})
