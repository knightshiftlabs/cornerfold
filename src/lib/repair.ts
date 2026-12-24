// Opening damaged PDFs: the file is put together again in the engine's worker (rebuild.ts), on this device.
import { rebuildInWorker } from './engine'

export interface Repaired<T> {
  opened: T
  bytes: Uint8Array
  gathered: boolean
  empty: number
}

/** A repaired copy that `open` accepts, or null. */
export async function repairPdf<T extends { numPages: number }>(bytes: Uint8Array, open: (bytes: Uint8Array) => Promise<T>): Promise<Repaired<T> | null> {
  const fixed = await rebuildInWorker(bytes).catch(() => null)
  const opened = fixed && (await open(fixed.bytes).catch(() => null))
  return fixed && opened?.numPages ? { opened, bytes: fixed.bytes, gathered: fixed.gathered, empty: fixed.empty } : null
}

/** What to tell someone about a file that was repaired. */
export function describeRepair(name: string, r: { gathered: boolean; empty: number; pages: number }) {
  const lost = r.empty ? ` ${r.empty === 1 ? '1 page has' : `${r.empty} pages have`} lost what was on ${r.empty === 1 ? 'it' : 'them'}.` : ''
  if (r.gathered) return `${name} is badly damaged, probably cut short. Cornerfold saved the ${r.pages === 1 ? 'one page' : `${r.pages} pages`} it could find; others may be missing.${lost}`
  return `${name} was damaged. Cornerfold repaired a copy, and ${r.pages === 1 ? 'its page opens. Check it before you rely on it.' : `its ${r.pages} pages open. Check them before you rely on them.`}${lost}`
}
