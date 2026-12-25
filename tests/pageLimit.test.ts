// A PDF only claims a number of pages. A card for each of 33 million stopped the tab before anything could be said.
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'

const counts = new Map<number, number>()
const released: string[] = []
const rebuilt = { bytes: new Uint8Array([99]), pages: 2, empty: 0, gathered: false }
vi.mock('../src/lib/pdf', () => ({
  EngineError: class extends Error {},
  openPdf: async (_id: string, bytes: Uint8Array) => ({ numPages: counts.get(bytes[0]) ?? 1 }),
  releaseSource: (id: string) => released.push(id),
}))
vi.mock('../src/lib/engine', () => ({ getWorker: () => {}, runJob: vi.fn(), unlockInWorker: vi.fn(), rebuildInWorker: async () => rebuilt }))

let ingest: typeof import('../src/lib/ingest')
let useStore: typeof import('../src/lib/store').useStore
/** A stand-in PDF that says it has `pages` pages; the first byte tells the stand-in reader which it is. */
const file = (name: string, tag: number, pages: number) => (counts.set(tag, pages), new File([new Uint8Array([tag]), ' 1 0 obj'], `${name}.pdf`, { type: 'application/pdf' }))
const said = () => useStore.getState().toast?.text
const open = () => useStore.getState().pages.length

beforeAll(async () => {
  ;(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false })
  ingest = await import('../src/lib/ingest')
  ;({ useStore } = await import('../src/lib/store'))
})
beforeEach(() => {
  useStore.setState({ sources: {}, pages: [], past: [], future: [], toast: null, busy: null })
  counts.clear()
  released.length = 0
})

it('refuses a file that claims more pages than can be open, says so, and lets go of it', async () => {
  await ingest.ingestFiles([file('huge', 1, 33_554_432), file('fine', 2, 3)])
  expect(open()).toBe(3)
  expect(said()).toBe('huge.pdf says it has 33,554,432 pages, more than Cornerfold can open (the limit is 10,000). Split it in another program first.')
  expect(released).toHaveLength(1)
})

it('takes exactly as many as the limit, and then nothing more until some are closed', async () => {
  await ingest.ingestFiles([file('long', 1, ingest.MOST_PAGES)])
  expect(open()).toBe(10_000)
  await ingest.ingestFiles([file('one', 2, 1)])
  expect(open()).toBe(10_000)
  expect(said()).toBe('Adding 1 page to the 10,000 open here would be more than Cornerfold can have open at once (the limit is 10,000), so nothing was added. Work on fewer files at a time.')
  expect(released).toHaveLength(1)
})

it('counts files added together', async () => {
  await ingest.ingestFiles([file('a', 1, 6000), file('b', 2, 6000)])
  expect(open()).toBe(0)
  expect(said()).toMatch(/^12,000 pages together would be more/)
  expect(released).toHaveLength(2)
})

it('looks for the pages of a file that says it has none, which used to open as nothing, with no word said', async () => {
  counts.set(99, 2)
  await ingest.ingestFiles([file('none', 1, 0)])
  expect(open()).toBe(2)
  expect(said()).toMatch(/^none\.pdf was damaged\. Cornerfold repaired a copy/)
})
