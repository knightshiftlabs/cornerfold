// Registers the service worker that keeps the app working offline, and reports when a newer version is waiting.
//
// This is vite-plugin-pwa's own "prompt" registration (its virtual:pwa-register module, src/client/build/register.ts
// in vite-plugin-pwa 2.0.0), written out here. The plugin's virtual module has an id that looks like a path outside
// the project, and with Vite 8 that made the built files' names depend on how deep the folder the build ran in is,
// so two builds of the same source gave different files. Imported from here, the build is the same wherever it runs.
import type { RegisterSWOptions } from 'vite-plugin-pwa/types'

export function registerSW(options: RegisterSWOptions = {}) {
  const { immediate = false, onNeedReload, onNeedRefresh, onOfflineReady, onRegistered, onRegisteredSW, onRegisterError } = options
  let sendSkipWaitingMessage: (() => void) | undefined
  const registerPromise = (async () => {
    if (!('serviceWorker' in navigator)) return
    const wb = await import('workbox-window')
      .then(({ Workbox }) => new Workbox('/sw.js', { scope: '/', type: 'classic' }))
      .catch((e: unknown) => void onRegisterError?.(e))
    if (!wb) return
    sendSkipWaitingMessage = () => wb.messageSkipWaiting()
    let onNeedRefreshCalled = false
    const showSkipWaitingPrompt = () => {
      onNeedRefreshCalled = true
      wb.addEventListener('controlling', (event) => {
        if (event.isUpdate) {
          if (onNeedReload) onNeedReload()
          else window.location.reload()
        }
      })
      onNeedRefresh?.()
    }
    wb.addEventListener('installed', (event) => {
      if (typeof event.isUpdate === 'undefined') {
        if (typeof event.isExternal !== 'undefined' && event.isExternal) showSkipWaitingPrompt()
        else if (!onNeedRefreshCalled) onOfflineReady?.()
      } else if (!event.isUpdate) onOfflineReady?.()
    })
    wb.addEventListener('waiting', showSkipWaitingPrompt)
    wb.register({ immediate })
      .then((r) => (onRegisteredSW ? onRegisteredSW('/sw.js', r) : onRegistered?.(r)))
      .catch((e: unknown) => onRegisterError?.(e))
  })()
  return async (_reloadPage = true) => {
    await registerPromise
    sendSkipWaitingMessage?.()
  }
}
