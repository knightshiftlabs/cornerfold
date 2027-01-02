// Fetches the open fonts that stand in for Office's (typefaces.ts), each once. They come from this site, like everything.
import { standardFont, typeface } from './platform'
import type { Typefaces } from './officeToPdf'

const kept = new Map<string, Promise<Uint8Array | null>>()
/** Font files by name. Null for one that can't be had just now: offline, and not used before. */
export async function typefaces(names: readonly string[]): Promise<Typefaces> {
  const got = await Promise.all(
    names.map(async (name) => {
      let p = kept.get(name)
      if (!p) {
        p = (name.endsWith('.ttf') ? standardFont(name) : typeface(name)).catch(() => null)
        kept.set(name, p)
      }
      const bytes = await p
      // Asked for again the next time, when there may be a connection.
      if (!bytes) kept.delete(name)
      return [name, bytes] as const
    }),
  )
  return Object.fromEntries(got)
}
