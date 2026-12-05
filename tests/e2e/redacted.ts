// Shared by the redaction tests: a page with a real box on it, and a check that what the box covered is gone from a file.
import { PDFDocument, PDFRawStream } from '@cantoo/pdf-lib'
import { unzlibSync } from 'fflate'
import { expect, type App } from './fixtures'
import { seenText } from './pdf'
import type { Page } from '@playwright/test'
import { createRequire } from 'node:module'

/** Takes the password off a locked PDF with the real qpdf, run here in Node, so the whole file can be searched. */
export async function decrypt(bytes: Uint8Array, password: string) {
  const require = createRequire(import.meta.url)
  const wasm = require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm')
  const create = require('@neslinesli93/qpdf-wasm') as (o: object) => Promise<{ FS: { writeFile(p: string, d: Uint8Array): void; readFile(p: string): Uint8Array }; callMain(a: string[]): number }>
  const q = await create({ locateFile: () => wasm, noInitialRun: true, print: () => {}, printErr: () => {} })
  q.FS.writeFile('/in.pdf', bytes)
  q.callMain([`--password=${password}`, '--decrypt', '/in.pdf', '/out.pdf'])
  return q.FS.readFile('/out.pdf')
}

const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })
const stage = (page: Page) => editor(page).getByRole('img', { name: 'Page 1' }).locator('..')

/** Opens report.pdf in the editor and draws a box over its first three lines of text (about 8% to 62% across, 6% to 13.5% down). */
export async function redactTopOfPageOne(app: App) {
  const { page } = app
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Fill and sign/)
  await expect(editor(page).getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 20_000 })
  await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
  const b = (await stage(page).boundingBox())!
  const at = (fx: number, fy: number) => [b.x + fx * b.width, b.y + fy * b.height] as const
  await page.mouse.click(...at(0.23, 0.08)) // a 30% x 4% box, centred here: 8% to 38% across, 6% to 10% down
  const corner = at(0.38, 0.1)
  await page.mouse.move(...corner)
  await page.mouse.down()
  await page.mouse.move(...at(0.5, 0.12), { steps: 6 })
  await page.mouse.move(...at(0.62, 0.135), { steps: 6 })
  await page.mouse.up()
  await editor(page).getByRole('button', { name: 'Done' }).click()
  await expect(editor(page)).toHaveCount(0)
}


/** Every way words could be written into a PDF here: as text, or as the hex pdf-lib uses. */
const forms = (words: string) => [words, [...words].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')].map((f) => f.toLowerCase())

/** Every stream in the file, decoded where it is compressed: including objects no page uses any more. */
async function everyStream(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
  const out: string[] = []
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue
    let data = obj.contents
    try {
      data = unzlibSync(data) // compressed content, fonts and object streams
    } catch {
      // not a zlib stream (a JPEG picture, say): searched as it is
    }
    out.push(Buffer.from(data).toString('latin1').toLowerCase())
  }
  return out
}

/**
 * Asserts that nothing of page 1's text is anywhere in this PDF: not in what a reader sees or can select, not in any
 * stream (decoded), and not in the raw bytes. `redactedPages` are the pages, counted from 1, that were page 1.
 */
export async function expectNoTraceOfPageOne(bytes: Uint8Array, redactedPages: number[], label: string, words = 'Page 1, line') {
  const text = await seenText(bytes)
  for (const n of redactedPages) expect(text[n - 1].items, `${label}: text on page ${n}`).toHaveLength(0)
  expect(text.flatMap((p) => p.items.map((i) => i.str)).join('\n'), `${label}: selectable text`).not.toContain(words)
  const raw = Buffer.from(bytes).toString('latin1').toLowerCase()
  const streams = await everyStream(bytes)
  for (const form of forms(words)) {
    expect(raw.includes(form), `${label}: raw bytes contain "${form}"`).toBe(false)
    expect(streams.filter((s) => s.includes(form)).length, `${label}: streams containing "${form}"`).toBe(0)
  }
}
