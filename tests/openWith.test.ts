import { expect, it, vi } from 'vitest'
import { startOpenWith } from '../src/lib/openWith'

type Consumer = (l: { files?: { getFile: () => Promise<File> }[] }) => Promise<void>
function queue() {
  let consumer!: Consumer
  return { setConsumer: (c: unknown) => void (consumer = c as Consumer), launch: (files?: { getFile: () => Promise<File> }[]) => consumer({ files }) }
}
const handle = (name: string) => ({ getFile: async () => new File(['x'], name) })
const gone = { getFile: async (): Promise<File> => Promise.reject(new DOMException('gone', 'NotFoundError')) }

it('hands over the files the computer opened the app with', async () => {
  const [q, take, failed] = [queue(), vi.fn(), vi.fn()]
  startOpenWith(take, failed, q as never)
  await q.launch([handle('a.pdf'), handle('b.docx')])
  expect(take.mock.calls[0][0].map((f: File) => f.name)).toEqual(['a.pdf', 'b.docx'])
  expect(failed).not.toHaveBeenCalled()
})

it('opens what it can when one file has gone, and says so', async () => {
  const [q, take, failed] = [queue(), vi.fn(), vi.fn()]
  startOpenWith(take, failed, q as never)
  await q.launch([gone, handle('b.pdf')])
  expect(take.mock.calls[0][0]).toHaveLength(1)
  expect(failed).toHaveBeenCalledOnce()
})

it('does nothing when the app is opened with no file, or in a browser without this', async () => {
  const [q, take] = [queue(), vi.fn()]
  startOpenWith(take, vi.fn(), q as never)
  await q.launch()
  await q.launch([])
  expect(take).not.toHaveBeenCalled()
  expect(() => startOpenWith(take, vi.fn(), undefined)).not.toThrow()
})
