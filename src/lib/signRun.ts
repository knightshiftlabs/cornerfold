// Signing with a certificate, and checking signatures, from the page on screen. The key file and its password go to the
// export engine and nowhere else, and are forgotten when the panel closes.
import { baseName, targets } from './actions'
import type { SignCheck } from './checkSign'
import { ask, askAbout, runJob } from './engine'
import type { KeyOutcome, SignAsk, SignOutcome } from './signPdf'
import { useStore, type Page, type Source } from './store'

/** The file these pages are, if nothing at all was done to it here: then it can be signed as it is. */
export function asItCame(pages: readonly Page[]): Source | null {
  const { sources, fieldValues, details } = useStore.getState()
  const source = sources[pages[0]?.sourceId]
  if (source?.kind !== 'pdf' || source.copy || details || pages.length !== source.pageCount) return null
  if (Object.keys(fieldValues[source.id] ?? {}).length) return null
  return pages.every((p, i) => p.sourceId === source.id && p.index === i && p.rotation % 360 === 0 && !p.marks?.length) ? source : null
}
export interface ToSign {
  bytes: Uint8Array
  name: string
  /** It goes out as it came in, and signatures in it stay good. */
  asItCame: boolean
  /** The signatures it has, and the empty places for one. */
  signed: number
  empty: string[]
  /** A file among these was signed, and what was done here undoes that. */
  undone: boolean
}
/** The document as it will be signed: put together as for an export, unless nothing was changed. */
export async function toSign(): Promise<ToSign> {
  const pages = targets()
  const source = asItCame(pages)
  const base = baseName(pages)
  const bytes = source?.bytes ?? (await runJob('merge', pages, base)).files[0].bytes
  const { empty, signed } = await askAbout<{ empty: string[]; signed: number }>('sign-places', bytes)
  const { sources } = useStore.getState()
  const undone = !source && [...new Set(pages.map((p) => p.sourceId))].some((id) => sources[id]?.kind === 'pdf' && isSigned(sources[id].bytes))
  return { bytes, name: `${base}-signed.pdf`, asItCame: !!source, signed: source ? signed : 0, empty, undone }
}
const MARK = Uint8Array.from('/ByteRange', (c) => c.charCodeAt(0))
/** Every digital signature says which bytes it covers, in letters anyone can find. */
export function isSigned(bytes: Uint8Array) {
  for (let i = bytes.indexOf(MARK[0]); i >= 0; i = bytes.indexOf(MARK[0], i + 1)) if (MARK.every((b, k) => bytes[i + k] === b)) return true
  return false
}

export const describeKeyFile = (bytes: Uint8Array, password: string) => askAbout<KeyOutcome>('describe-key', bytes, { password })
export const makeKey = (name: string, email: string, password: string) => ask<Uint8Array>('make-key', { name, email, password }, [])
export const checkFile = (bytes: Uint8Array) => askAbout<SignCheck[]>('check-signatures', bytes)

export type Signed = { status: 'ok'; bytes: Uint8Array } | Exclude<SignOutcome, { status: 'ok' }>
/** Signs, and looks the result over like any other signed file before it is handed out. */
export async function signDocument(doc: ToSign, how: Omit<SignAsk, 'now' | 'when'>): Promise<Signed> {
  const now = new Date()
  const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset' }).format(now)
  const done = await askAbout<SignOutcome>('sign', doc.bytes, { ask: { ...how, now: now.getTime(), when } })
  if (done.status !== 'ok') return done
  const all = await checkFile(done.bytes)
  const good = all.filter((c) => c.verdict === 'good')
  if (all.length !== doc.signed + 1 || !good.some((c) => c.all)) return { status: 'broken' }
  return { status: 'ok', bytes: done.bytes }
}
