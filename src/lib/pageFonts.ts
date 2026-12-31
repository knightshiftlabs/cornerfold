// The fonts a page writes with, as pdf.js knows them. Its list of drawing steps can be there before the browser has
// finished taking the fonts in (Firefox often takes longer), and until then nothing is known of them: not their letters,
// nor whether they are bold. So they are waited for, though not for ever.
import type { PDFPageProxy } from 'pdfjs-dist'

const PATIENCE = 5000

export async function fontsOf(page: PDFPageProxy, steps: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }, OPS: Record<string, number>, patience = PATIENCE): Promise<(id: string) => Record<string, unknown> | null> {
  const ids = new Set<string>()
  for (let i = 0; i < steps.fnArray.length; i++) {
    const args = (steps.argsArray[i] ?? []) as unknown[]
    if (steps.fnArray[i] === OPS.setFont) ids.add(String(args[0]))
    else if (steps.fnArray[i] === OPS.setGState) for (const [k, v] of (args[0] as [string, unknown][] | null) ?? []) if (k === 'Font' && Array.isArray(v)) ids.add(String(v[0]))
  }
  const store = page.commonObjs as unknown as { get(id: string, done?: (font: unknown) => void, failed?: () => void): unknown; has(id: string): boolean }
  const missing = [...ids].filter((id) => !store.has(id))
  if (missing.length) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.all(missing.map((id) => new Promise<void>((done) => store.get(id, () => done(), () => done())))), new Promise((late) => (timer = setTimeout(late, patience)))])
    clearTimeout(timer)
  }
  return (id) => {
    try {
      return store.has(id) ? (store.get(id) as Record<string, unknown> | null) : null
    } catch {
      return null
    }
  }
}
