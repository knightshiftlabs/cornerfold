// Hands a file to another app on the device, through the device's own list of them (its share sheet): most phones have
// one for web pages, and some computers. Nothing goes through Cornerfold, which has no server for it.
import { download } from './download'
import { plain } from './bytes'
import { useStore } from './store'

const fileOf = (bytes: Uint8Array, name: string, type: string) => new File([plain(bytes)], name, { type })

/** Whether this device would take a file of this name and kind. */
export function canShare(name = 'a.pdf', type = 'application/pdf'): boolean {
  try {
    return !!navigator.canShare?.({ files: [fileOf(new Uint8Array([37, 80, 68, 70]), name, type)] })
  } catch {
    return false
  }
}

/** Opens the share sheet. To be called straight from a click, which browsers insist on. False if it was closed again. */
export async function share(bytes: Uint8Array, name: string, type: string): Promise<boolean> {
  try {
    await navigator.share({ files: [fileOf(bytes, name, type)] })
    return true
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return false
    throw e
  }
}

/** Saves a file and says so, with a button to hand it on to another app where the device has a way to do that. */
export function saveAndSay(bytes: Uint8Array, name: string, type: string, text: string) {
  download(bytes, name, type)
  const { notify } = useStore.getState()
  const pass = () => share(bytes, name, type).catch(() => notify('This device didn’t take the file. It is saved, so you can send it from there.', { tone: 'error' }))
  notify(text, canShare(name, type) ? { action: { label: 'Share', run: () => void pass() } } : undefined)
}
