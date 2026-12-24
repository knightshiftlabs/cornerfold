// The site as served: the security headers really arrive, and every page loads under them.
import { test, expect } from './fixtures'
import { visit } from './visit'
import { test as base } from '@playwright/test'

test('the app opens under the real security headers', async ({ page, app }) => {
  const response = await visit(page, '/')
  const headers = response!.headers()
  expect(headers['content-security-policy']).toContain("default-src 'none'")
  expect(headers['content-security-policy']).toContain("connect-src 'self'")
  expect(headers['referrer-policy']).toBe('no-referrer')
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['cross-origin-opener-policy']).toBe('same-origin')
  expect(headers['origin-agent-cluster']).toBe('?1')
  // The camera is for Scan with camera, and only for our own pages. The browser still asks first.
  expect(headers['permissions-policy']).toContain('camera=(self)')
  for (const off of ['microphone', 'clipboard-read', 'display-capture', 'usb']) expect(headers['permissions-policy']).toContain(`${off}=()`)
  await app.open()
  await expect(page).toHaveTitle(/Cornerfold/)
})

for (const path of ['/privacy', '/terms', '/about', '/changes', '/verify', '/built', '/support', '/licenses.txt', '/.well-known/security.txt']) {
  test(`${path} loads`, async ({ page }) => {
    const response = await visit(page, path)
    expect(response!.status()).toBe(200)
    await expect(page.locator('body')).not.toBeEmpty()
  })
}

// Promised on the Check our claims page.
test('using the app sets no cookies, and no response tries to', async ({ page, context, app }) => {
  const setCookie: string[] = []
  page.on('response', (r) => r.headers()['set-cookie'] && setCookie.push(r.url()))
  await app.open()
  await app.add('report.pdf', 'photo.jpg')
  await app.thumbnails(5)
  await app.exportPdf()
  expect(await context.cookies()).toEqual([])
  expect(await page.evaluate(() => document.cookie)).toBe('')
  expect(setCookie).toEqual([])
})

// A page of its own, outside the guard that fails a test for any security violation: here they are the point.
base('text cannot become HTML or a script, even by mistake, in browsers that can enforce it', async ({ browser, baseURL }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  for (const path of ['/', '/merge']) {
    await visit(page, path)
    const tried = await page.evaluate(() => {
      const attempt = (what: () => void) => {
        try {
          what()
          return 'allowed'
        } catch (e) {
          return (e as Error).name
        }
      }
      return {
        enforced: 'trustedTypes' in window,
        html: attempt(() => (document.createElement('div').innerHTML = '<img src=x onerror=alert(1)>')),
        insert: attempt(() => document.body.insertAdjacentHTML('beforeend', '<b>x</b>')),
        parse: attempt(() => new DOMParser().parseFromString('<b>x</b>', 'text/html')),
        script: attempt(() => (document.createElement('script').text = 'alert(1)')),
        foreign: attempt(() => void new Worker('/no/such/worker.js')),
        another: attempt(() => (window as unknown as { trustedTypes: { createPolicy(n: string, r: object): void } }).trustedTypes.createPolicy('mine', { createHTML: (s: string) => s })),
      }
    })
    if (!tried.enforced) return base.info().annotations.push({ type: 'note', description: 'This browser has no Trusted Types.' })
    expect(tried, path).toEqual({ enforced: true, html: 'TypeError', insert: 'TypeError', parse: 'TypeError', script: 'TypeError', foreign: 'TypeError', another: 'TypeError' })
  }
  expect(baseURL).toBeTruthy()
  await context.close()
})
