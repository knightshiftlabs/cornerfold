// Opening a page in a test. WebKit on Linux (the Safari engine as CI runs it) now and then never gets an answer to a
// navigation: the request is sent, nothing comes back, and the test times out on its first line, a different test
// each run. It has never happened in Chromium or Firefox, nor on a second try. So a page that hasn't even started
// loading after 15 seconds is asked for once more, and the test says so in its report; every check after that is
// unchanged. A page that starts loading but then fails or is slow is not retried.
import type { Page, Response } from '@playwright/test'
import { test } from '@playwright/test'

export async function visit(page: Page, url: string): Promise<Response | null> {
  let response: Response | null
  try {
    response = await page.goto(url, { waitUntil: 'commit', timeout: 15_000 })
  } catch (e) {
    if (!/Timeout/i.test(String(e))) throw e
    test.info().annotations.push({ type: 'navigation retried', description: `${url}: no answer within 15 s, asked again once` })
    response = await page.goto(url, { waitUntil: 'commit', timeout: 15_000 })
  }
  await page.waitForLoadState('domcontentloaded')
  // The page's styles and fonts in place, as "load" would mean, without waiting on that event (which WebKit on Linux
  // sometimes never fires).
  await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')).every((l) => l.sheet))
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  return response
}
