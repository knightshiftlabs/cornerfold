// When to start the PDF engines before they are needed: at the first sign the person is about to do something (a
// press, a touch, a key, a file dragged over the page), or a few seconds after the page has loaded, whichever comes
// first. Starting them at once, as soon as the browser was idle, made the page busy for most of a second on a slow
// phone just as it appeared; by the time anyone adds a file, they are ready either way.
export const WARM_AFTER_LOAD_MS = 4000
const SIGNS = ['pointerdown', 'touchstart', 'keydown', 'dragenter'] as const

/** Runs `start` once, at the first sign of use or WARM_AFTER_LOAD_MS after the page has loaded. */
export function warmUpSoon(start: () => void, win: Window = window) {
  let done = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const go = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    for (const sign of SIGNS) win.removeEventListener(sign, go, true)
    win.removeEventListener('load', afterLoad)
    start()
  }
  const afterLoad = () => (timer = setTimeout(go, WARM_AFTER_LOAD_MS))
  for (const sign of SIGNS) win.addEventListener(sign, go, { capture: true, passive: true })
  if (win.document.readyState === 'complete') afterLoad()
  else win.addEventListener('load', afterLoad, { once: true })
}
