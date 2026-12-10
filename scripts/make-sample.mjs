// Builds src/lib/sampleData.ts, the 3-page document behind "Try with a sample PDF". Run by hand when the text changes:
//   node scripts/make-sample.mjs
// Everything in it is invented. It has a name and an account number to redact, a line to sign, and plain text to search.
import { writeFileSync } from 'node:fs'
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib'

const doc = await PDFDocument.create()
doc.setTitle('Cornerfold sample')
doc.setAuthor('Cornerfold')
doc.setCreationDate(new Date('2026-01-01T00:00:00Z'))
doc.setModificationDate(new Date('2026-01-01T00:00:00Z'))
const body = await doc.embedFont(StandardFonts.Helvetica)
const bold = await doc.embedFont(StandardFonts.HelveticaBold)

const pages = [
  {
    title: 'Welcome to Cornerfold',
    lines: [
      'This is a sample document with three pages. Nothing here is real, and nothing you do to it leaves this tab.',
      '',
      'Try these:',
      '  Drag a page to reorder it, or rotate it.',
      '  Split it into single pages, or compress it.',
      '  Use Find to search for the word "invoice".',
    ],
  },
  {
    title: 'Sample invoice',
    lines: [
      'Invoice 2026-014',
      'Billed to: Alex Example, 12 Sample Street, Exampleton',
      'Account number: 0000 1111 2222 3333',
      '',
      'Design work, 12 hours ............ 960.00',
      'Hosting, one year ................ 120.00',
      'Total ............................ 1,080.00',
      '',
      'Try Redact on the name and the account number.',
    ],
  },
  {
    title: 'Agreement',
    lines: [
      'Both sides agree to the work described on the previous page.',
      '',
      'Try Sign: draw your signature, or type it, and drop it on the line below.',
      '',
      '',
      '______________________________        Date: ______________',
    ],
  },
]

for (const [i, p] of pages.entries()) {
  const page = doc.addPage([595.28, 841.89])
  page.drawText(p.title, { x: 56, y: 760, size: 26, font: bold, color: rgb(0.1, 0.1, 0.12) })
  page.drawLine({ start: { x: 56, y: 744 }, end: { x: 539, y: 744 }, thickness: 1, color: rgb(0.8, 0.8, 0.82) })
  p.lines.forEach((t, n) => page.drawText(t, { x: 56, y: 710 - n * 24, size: 13, font: body, color: rgb(0.15, 0.15, 0.18) }))
  page.drawText(`Page ${i + 1} of ${pages.length}`, { x: 56, y: 40, size: 10, font: body, color: rgb(0.5, 0.5, 0.55) })
}

const bytes = await doc.save({ useObjectStreams: false })
// Kept as text in the code, loaded only when the link is used: the app never fetches anything (tests/static.test.ts).
writeFileSync(
  new URL('../src/lib/sampleData.ts', import.meta.url),
  `// Made by scripts/make-sample.mjs. Do not edit by hand.\nexport const SAMPLE_PDF_BASE64 =\n  '${Buffer.from(bytes).toString('base64')}'\n`,
)
console.log('src/lib/sampleData.ts written')
