// The rule behind the privacy guard in fixtures.ts, kept apart from the browser so it can be tested on its own
// (tests/guard.test.ts). A request is fine if it stays on the site and only asks for something: the app is a
// static site and has no reason to send anything, even to itself. Anything else is reported.
export const MAX_PATH = 120

/**
 * `isKnownPath` says whether the site really has a file or page at that path. Without it a request could still carry
 * data in its path (GET /collect/<document data>), so with it only addresses the site actually serves are allowed.
 */
export function badRequest(
  origin: string,
  r: { url: string; method: string; hasBody: boolean },
  isKnownPath?: (pathname: string) => boolean,
): string | null {
  const { url, method, hasBody } = r
  if (url.startsWith('blob:') || url.startsWith('data:')) return null
  if (!url.startsWith(origin + '/') && url !== origin) return `request left the site: ${url}`
  if (method !== 'GET' && method !== 'HEAD') return `the site sent a ${method} to itself: ${url}`
  if (hasBody) return `a request to the site carried a body: ${url}`
  const u = new URL(url)
  if (u.search.length > 200) return `a request to the site carried a long query: ${url.slice(0, 80)}…`
  const path = decodeURIComponent(u.pathname)
  if (path.length > MAX_PATH) return `a request to the site carried a long path: ${url.slice(0, 80)}…`
  if (isKnownPath && !isKnownPath(path)) return `a request to a path the site does not have: ${url.slice(0, 80)}`
  return null
}

/**
 * Messages that come from the test browser's own machinery, not from Cornerfold, so the guard does not count them.
 * Kept as narrow as possible: each names exactly where it comes from.
 *   - Playwright drives Firefox through its own add-on, "juggler", which sometimes logs that it aborted one of its
 *     own loads (NS_BINDING_ABORTED in chrome://juggler/...). No page can make that message.
 *   - WebKit reports a service worker script whose download was cut short by the next page load as blocked "due to
 *     access control checks", even on the same site. Only the site's own /sw.js is let through, so any other
 *     blocked script still fails the test, and the Chrome tests still check the offline copy for real.
 */
export function isBrowserNoise(message: string, origin: string): boolean {
  if (/chrome:\/\/juggler\//.test(message)) return true
  const host = new URL(origin).host
  return message === `${host}/sw.js due to access control checks.` || message === `/${host}/sw.js due to access control checks.`
}
