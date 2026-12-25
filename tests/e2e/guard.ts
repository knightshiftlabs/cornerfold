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
 *     blocked script still fails the test, and the Chrome tests still check the offline copy for real. The same
 *     happens to the site's own built scripts in /assets/ (the PDF engine's worker, say) when a test moves on to
 *     the next page while they load; a script from anywhere else still fails the test.
 *   - Firefox, when a page is reloaded or left while its service worker is still answering for one of the site's own
 *     built scripts, logs that the service worker "encountered an unexpected error" for it. The offline test still
 *     has to open the app and export with the network off, so a real failure to work offline still fails it.
 */
export function isBrowserNoise(message: string, origin: string): boolean {
  if (/chrome:\/\/juggler\//.test(message)) return true
  const host = new URL(origin).host
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`^/?${esc(host)}/(sw\\.js|assets/[\\w.-]+\\.m?js) due to access control checks\\.$`).test(message)) return true
  return new RegExp(`^\\[JavaScript Error: "Failed to load ‘${esc(origin)}/assets/[\\w.-]+\\.m?js’\\. A ServiceWorker intercepted the request and encountered an unexpected error\\." \\{file: "${esc(origin)}/workbox-[\\w]+\\.js" line: \\d+\\}\\]$`).test(message)
}

/**
 * Safari's engine draws the controls of its own video player with a style sheet it adds itself, and then reports its own
 * sheet as blocked by the page's policy. The scanner is the only place with a video, and it shows no controls. Used only
 * for the scanner's tests in that engine (fixtures.ts); in Chrome and Firefox a blocked style still fails them.
 */
export const isVideoPlayerStyle = (problem: string) =>
  problem === "console error: Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy." ||
  /^security policy: style-src-elem blocked inline on \/(scan)?$/.test(problem)

/**
 * Notes Tesseract (text recognition) prints as console errors while it works, which say nothing about privacy or
 * security: a language model naming a setting this engine build doesn't have, the detector guessing a picture's
 * resolution, or a page with too little text to judge its script. Matched exactly, so any other message still fails.
 */
export function isTesseractNote(message: string): boolean {
  return (
    /^Warning: Parameter not found: [a-z_]+$/.test(message) ||
    /^Warning\. Invalid resolution \d+ dpi\. Using \d+ instead\.$/.test(message) ||
    /^Too few characters\. Skipping this page$/.test(message) ||
    /^Estimating resolution as \d+$/.test(message)
  )
}
