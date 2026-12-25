// Form fields can be called anything, "constructor" and "toString" included: names that JavaScript's own objects answer
// to. Answering any other field used to write "function Object() { [native code] }" into a text field of such a name.
import { beforeAll, expect, it } from 'vitest'
import { PDFDocument } from '@cantoo/pdf-lib'
import { own } from '../src/lib/fileTrouble'
import { installBrowserImageApis } from './helpers/canvas'

type Reply = { ok: boolean; files: { bytes: Uint8Array }[] }
let handler: (e: { data: unknown }) => Promise<void>
const received: Reply[] = []
beforeAll(async () => {
  installBrowserImageApis()
  const self = { postMessage: (m: Reply) => received.push(m) } as { postMessage: unknown; onmessage?: typeof handler }
  ;(globalThis as Record<string, unknown>).self = self
  await import('../src/lib/worker')
  handler = self.onmessage!
})

const ODD = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']

it('a field with the name of something built in keeps what it had until it is answered itself', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage()
  const form = doc.getForm()
  for (const [i, name] of ['plain', ...ODD].entries()) {
    const f = form.createTextField(name)
    f.setText('before')
    f.addToPage(page, { x: 50, y: 50 + i * 40, width: 200, height: 20 })
  }
  const bytes = await doc.save()
  const read = async (answers: Record<string, string>) => {
    received.length = 0
    await handler({ data: { id: 1, op: 'merge', name: 'x', pages: [{ sourceId: 's', index: 0, rotation: 0 }], sources: [{ id: 's', kind: 'pdf', pageCount: 1, bytes: bytes.slice() }], options: { fields: { s: answers } } } })
    expect(received[0].ok).toBe(true)
    const out = (await PDFDocument.load(received[0].files[0].bytes)).getForm()
    return Object.fromEntries(['plain', ...ODD].map((n) => [`${n}:`, out.getTextField(n).getText()]))
  }
  expect(await read({ plain: 'mine' })).toEqual({ 'plain:': 'mine', ...Object.fromEntries(ODD.map((n) => [`${n}:`, 'before'])) })
  // And each can be answered. (The store writes answers this way: as the record's own, whatever they are called.)
  const all = ODD.reduce((r, n) => ({ ...r, [n]: 'mine' }), {} as Record<string, string>)
  expect(await read(all)).toEqual({ 'plain:': 'before', ...Object.fromEntries(ODD.map((n) => [`${n}:`, 'mine'])) })
})

it('own finds only what was put there', () => {
  expect(own({ a: 1 }, 'a')).toBe(1)
  expect(own<unknown>({ a: 1 }, 'constructor')).toBeUndefined()
  expect(own(undefined, 'a')).toBeUndefined()
})
