// Redacting a page whose words another page has a hold of: through a list of drawings they share, a button that jumps to
// it, or by being the other half of the same drawing. In real files all three are common.
import { PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib'
import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { pageSizes, seenText } from './pdf'

const N = PDFName.of
type Kind = 'one list of drawings' | 'a button' | 'halves of one drawing'
/** Two pages: the first says who the patient is, the second doesn't. */
async function file(kind: Kind) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const c = doc.context
  const form = (t: string) => c.register(c.stream(`BT /F1 24 Tf 60 700 Td (${t}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Resources: { Font: { F1: font.ref } } }))
  const [a, b] = [doc.addPage([600, 800]), doc.addPage([600, 800])]
  if (kind === 'halves of one drawing') {
    const both = c.register(c.stream('BT /F1 24 Tf 60 700 Td (Patient Zebedee) Tj 600 0 Td (Nothing private) Tj ET'))
    for (const p of [a, b]) p.node.set(N('Contents'), both), p.node.set(N('Resources'), c.obj({ Font: { F1: font.ref } }))
    b.setMediaBox(600, 0, 600, 800)
    return doc.save()
  }
  const [one, two] = [form('Patient Zebedee'), form('Nothing private')]
  const list = c.register(c.obj({ XObject: { P1: one, P2: two } }))
  for (const [p, x] of [[a, 'P1'], [b, 'P2']] as const) {
    p.node.set(N('Contents'), c.register(c.stream(`/${x} Do`)))
    p.node.set(N('Resources'), kind === 'a button' ? c.obj({ XObject: { [x]: x === 'P1' ? one : two } }) : list)
  }
  if (kind === 'a button') b.node.set(N('Annots'), c.obj([c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 60, 200, 90], P: b.ref, A: { S: 'URI', URI: PDFString.of('https://example.com'), Next: { S: 'GoTo', D: [a.ref, 'Fit'] } } }))]))
  return doc.save()
}
/** Everything written in a PDF, used or not. */
async function everything(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  let text = ''
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    text += o.toString()
    if (o instanceof PDFRawStream)
      try {
        text += Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')
      } catch {
        // a JPEG
      }
  }
  return text
}
const editor = (page: Page) => page.getByRole('dialog', { name: 'Fill and sign' })

for (const kind of ['one list of drawings', 'a button', 'halves of one drawing'] as const)
  test(`page 1 redacted, tied to page 2 by ${kind}: its words are nowhere in the export, and page 2 is still readable`, async ({ page, app }) => {
    await app.open()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).first().click()])
    await chooser.setFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await file(kind)) })
    await app.thumbnails(2)
    expect(await everything((await app.exportPdf()).bytes)).toContain('Zebedee') // the check below is real
    await app.tool(/Fill and sign/)
    const img = editor(page).getByRole('img', { name: 'Page 1' })
    await expect(img).toBeVisible({ timeout: 20_000 })
    await editor(page).getByRole('button', { name: 'Redact', exact: true }).click()
    const b = (await img.boundingBox())!
    await page.mouse.move(b.x + b.width * 0.05, b.y + b.height * 0.08)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.2, { steps: 6 })
    await page.mouse.up()
    await editor(page).getByRole('button', { name: 'Done' }).click()
    const { bytes } = await app.exportPdf()
    expect(await everything(bytes)).not.toContain('Zebedee')
    const seen = await seenText(bytes)
    const words = seen.map((p) => p.items.map((i) => i.str).join(' '))
    expect(words.join()).not.toContain('Zebedee')
    expect(words[1].replace(/\s+/g, ' ')).toContain('Nothing private')
    expect(await pageSizes(bytes)).toEqual(['600x800', '600x800'])
    // And the same when page 1 is thrown away instead.
    if (kind === 'halves of one drawing') return
    await page.keyboard.press('Control+z')
    await app.card(1).click()
    await page.keyboard.press('Delete')
    await app.thumbnails(1)
    expect(await everything((await app.exportPdf()).bytes)).not.toContain('Zebedee')
  })
