// Makes the test documents once per run, into test-results/files/ (not committed): real PDFs and images
// from the same generators the unit tests use, plus the locked samples.
import { paperForm } from '../helpers/paperForm'
import { editablePage } from '../helpers/editable'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib'
import { manyPagesPdf, mixedSizesPdf, photoJpeg, scanPdf } from '../helpers/fixtures'
import { lockedPdf } from '../helpers/lockedSamples'
import { sampleDocx } from '../helpers/word'
import { docx, run, sect, wp, wtbl, wtc, wtr } from '../helpers/parts'
import { qrLike } from '../helpers/qr'

export const FILES = join(process.cwd(), 'test-results', 'files')

/** Four A4 pages; 1 and 3 have lines of text, 2 and 4 are blank. */
async function reportPdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= 4; n++) {
    const page = doc.addPage([595, 842])
    if (n % 2) for (let line = 1; line <= 30; line++) page.drawText(`Page ${n}, line ${line}: some real text on this page.`, { x: 60, y: 800 - line * 22, size: 12, font })
  }
  return doc.save()
}

/** A picture with stripes and, optionally, a see-through hole in the middle. */
function picture(w: number, h: number, hole: boolean) {
  const canvas = createCanvas(w, h)
  const ctx = canvas.getContext('2d')
  for (let x = -h; x < w; x += 24) {
    ctx.fillStyle = `hsl(${(x * 3) % 360} 70% 50%)`
    ctx.beginPath()
    ctx.moveTo(x, h)
    ctx.lineTo(x + 12, h)
    ctx.lineTo(x + 12 + h, 0)
    ctx.lineTo(x + h, 0)
    ctx.fill()
  }
  if (hole) {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.arc(w / 2, h / 2, Math.min(w, h) / 4, 0, Math.PI * 2)
    ctx.fill()
  }
  return canvas
}

/** A 24-bit BMP, written by hand: no library makes them. */
function bmp(w: number, h: number) {
  const row = Math.ceil((w * 3) / 4) * 4
  const out = Buffer.alloc(54 + row * h)
  out.write('BM', 0)
  out.writeUInt32LE(out.length, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(w, 18)
  out.writeInt32LE(h, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(row * h, 34)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set([(x * 5) % 256, (y * 3) % 256, 200], 54 + y * row + x * 3)
  return out
}

// The smallest valid GIF: one pixel. Enough to prove the format is read.
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')

/** Two pages of photographic content: light enough to compress three ways quickly, real enough to shrink. */
async function smallScanPdf() {
  const doc = await PDFDocument.create()
  for (let i = 0; i < 2; i++) doc.addPage([595, 842]).drawImage(await doc.embedJpg(await photoJpeg(1200, 1700, i * 40, 95)), { x: 0, y: 0, width: 595, height: 842 })
  return doc.save()
}

/** A form with every kind of field: text, a tick box, radio buttons and a dropdown. */
async function formPdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([595, 842])
  const form = doc.getForm()
  page.drawText('Application form', { x: 40, y: 790, size: 20, font })
  page.drawText('Full name', { x: 40, y: 745, size: 11, font })
  form.createTextField('applicant.name').addToPage(page, { x: 140, y: 738, width: 300, height: 22 })
  page.drawText('I agree to the terms', { x: 70, y: 705, size: 11, font })
  form.createCheckBox('agree').addToPage(page, { x: 40, y: 700, width: 18, height: 18 })
  page.drawText('Plan:   Basic        Premium', { x: 40, y: 665, size: 11, font })
  const plan = form.createRadioGroup('plan')
  plan.addOptionToPage('basic', page, { x: 120, y: 662, width: 14, height: 14 })
  plan.addOptionToPage('premium', page, { x: 190, y: 662, width: 14, height: 14 })
  page.drawText('City', { x: 40, y: 625, size: 11, font })
  const city = form.createDropdown('city')
  city.addOptions(['Bengaluru', 'Delhi', 'Mumbai'])
  city.addToPage(page, { x: 140, y: 618, width: 160, height: 22 })
  page.drawText('Signature', { x: 40, y: 200, size: 11, font })
  return doc.save()
}

/**
 * An application with personal numbers of every kind Cornerfold looks for: in lines of text, in a form field, and in a
 * QR code. All made up: the numbers pass their check digits, and belong to nobody.
 */
async function personalPdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([595, 842])
  const lines = ['Loan application 2026', 'Aadhaar: 2345 6789 0124', 'PAN: ABCPE1234F', 'Mobile: +91 98765 43210', 'Email: asha@example.com', 'Card: 4111 1111 1111 1111', 'Account no: 00123456789012', 'Date of birth: 14/08/1990', 'Amount: Rs 250000 over 36 months']
  lines.forEach((l, i) => page.drawText(l, { x: 60, y: 780 - i * 30, size: 13, font }))
  page.drawText('Nominee mobile', { x: 60, y: 480, size: 11, font })
  const field = doc.getForm().createTextField('nominee.mobile')
  field.setText('91234 56780')
  field.addToPage(page, { x: 170, y: 472, width: 200, height: 22 })
  qrLike(33, 5).forEach((row, r) => row.forEach((on, c) => on && page.drawRectangle({ x: 400 + c * 3, y: 250 - r * 3, width: 3.05, height: 3.05 })))
  doc.addPage([595, 842]).drawText('Nothing personal on this page: order 12, 40 boxes, 3 March 2026.', { x: 60, y: 780, size: 13, font })
  return doc.save()
}

/**
 * QR codes put on pages in the ways PDFs do it: as a picture beside a logo, on a page turned a quarter, inside a page
 * placed on another at half size, cut into strips, and at a slant. The last page has only a logo. Each code's middle is
 * at the place written here, as fractions of the page as seen.
 */
export const CODE_MIDDLES: ([number, number] | null)[] = [[0.7, 0.3], [0.25, 0.6], [0.35, 0.15], [0.5, 0.5], [0.3, 0.7], null]
async function codesPdf() {
  const [size, unit] = [33, 6]
  const canvas = createCanvas((size + 8) * unit, (size + 8) * unit)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#000'
  qrLike(size, 9).forEach((row, r) => row.forEach((on, c) => on && ctx.fillRect((c + 4) * unit, (r + 4) * unit, unit, unit)))
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const png = await doc.embedPng(await canvas.encode('png'))
  const logo = await doc.embedPng(await picture(120, 40, false).encode('png'))
  const add = (words: string) => {
    const page = doc.addPage([595, 842])
    page.drawText(words, { x: 60, y: 780, size: 13, font })
    page.drawImage(logo, { x: 470, y: 30, width: 60, height: 20 })
    return page
  }
  const put = (page: ReturnType<typeof add>, x: number, y: number, side = 110) => page.drawImage(png, { x: x - side / 2, y: y - side / 2, width: side, height: side })
  put(add('A picture'), 0.7 * 595, 0.7 * 842)
  // Turned a quarter clockwise, what is seen 25% across and 60% down is 60% across the page itself and 25% up it.
  const turned = add('On a turned page')
  put(turned, 0.6 * 595, 0.25 * 842)
  turned.setRotation(degrees(90))
  const inner = await PDFDocument.create()
  const page = inner.addPage([595, 842])
  page.drawImage(await inner.embedPng(await canvas.encode('png')), { x: 0.7 * 595 - 90, y: 0.7 * 842 - 90, width: 180, height: 180 })
  add('Inside another page').drawPage((await doc.embedPdf(await inner.save()))[0], { x: 0, y: 842 / 2, width: 595 / 2, height: 842 / 2 })
  const strips = add('In strips')
  for (let i = 0; i < 4; i++) {
    const h = canvas.height / 4
    const part = createCanvas(canvas.width, h)
    part.getContext('2d').drawImage(canvas, 0, -i * h)
    strips.drawImage(await doc.embedPng(await part.encode('png')), { x: 595 / 2 - 60, y: 421 + 60 - (i + 1) * 30, width: 120, height: 30 })
  }
  // Turned about its own bottom left corner, so the corner is put where the middle comes out right.
  const [a, side] = [(25 * Math.PI) / 180, 130]
  const [dx, dy] = [(side / 2) * (Math.cos(a) - Math.sin(a)), (side / 2) * (Math.sin(a) + Math.cos(a))]
  add('At a slant').drawImage(png, { x: 0.3 * 595 - dx, y: 0.3 * 842 - dy, width: side, height: side, rotate: degrees(25) })
  add('No code here')
  return doc.save()
}

/** A full page of small print as a picture, which takes the reader several seconds. */
async function denseScan() {
  const canvas = createCanvas(2480, 3508)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 2480, 3508)
  ctx.fillStyle = '#111'
  ctx.font = '34px Helvetica, Arial, sans-serif'
  for (let l = 0; l < 75; l++) ctx.fillText(`Line ${l} of a long letter with so many words that reading it takes a good while, number ${l * 7919}`, 150, 150 + l * 44)
  return canvas.encode('jpeg', 90)
}

/** The same kind of thing as a scan: a picture of printed lines, with no text behind it. */
async function personalScan() {
  const canvas = createCanvas(1654, 1100)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 1654, 1100)
  ctx.fillStyle = '#111'
  ctx.font = '44px Helvetica, Arial, sans-serif'
  ;['Loan application', 'Aadhaar: 2345 6789 0124', 'Email: asha@example.com', 'Thank you for your visit.'].forEach((l, i) => ctx.fillText(l, 150, 200 + i * 140))
  return canvas.encode('jpeg', 92)
}

/** A scan with a shaded table row and a tinted card on it, darker than the paper but far lighter than the ink. */
async function shadedScan() {
  const c = createCanvas(1654, 1300)
  const x = c.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, 1654, 1300)
  x.fillStyle = '#c9ced2'
  x.fillRect(120, 290, 1400, 110)
  x.fillStyle = '#dfe6ea'
  x.fillRect(120, 560, 1100, 560)
  x.fillStyle = '#1c1c20'
  x.font = '44px Helvetica, Arial, sans-serif'
  x.fillText('Rent for December', 150, 200)
  x.fillText('Total due 18,250.00', 150, 360)
  ;['SPECIMEN CARD', 'Asha Example', '2345 6789 0124'].forEach((l, i) => x.fillText(l, 180, 680 + i * 150))
  return c.encode('jpeg', 92)
}

/**
 * Two versions of a contract for Compare. v1: intro, terms (rent 500), schedule, a drawn plan (no text), an annex.
 * v2: intro, terms (rent 650), a new page, schedule, the plan drawn differently; the annex is gone.
 */
async function contractPdf(version: 1 | 2) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = (lines: string[]) => {
    const p = doc.addPage([595, 842])
    lines.forEach((l, i) => p.drawText(l, { x: 60, y: 780 - i * 22, size: 12, font }))
    return p
  }
  page(['Tenancy agreement', 'This agreement is between the landlord and the tenant.'])
  page(['Terms', `The rent is ${version === 1 ? 500 : 650} a month, paid on the first day.`, 'The deposit is two months of rent.'])
  if (version === 2) page(['Pets', 'One cat is allowed in the flat.'])
  // Same words in both versions; only the colour of the logo changes, which only comparing by look can find.
  page(['Schedule', 'The tenancy starts in March and runs for a year.']).drawRectangle({ x: 400, y: 700, width: 120, height: 80, color: version === 1 ? rgb(0.2, 0.4, 0.8) : rgb(0.85, 0.3, 0.2) })
  const plan = page([])
  plan.drawRectangle(version === 1 ? { x: 80, y: 400, width: 200, height: 300 } : { x: 300, y: 100, width: 220, height: 260 })
  if (version === 1) page(['Annex', 'An old inventory of the furniture.'])
  return doc.save()
}

/** A Word file with a look of its own: 400 by 500 points, a title in Cambria, a box with the text beside it, a table in colours, a second page. */
function styledLetter() {
  const E = 12_700
  const calibri = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/>'
  const box = `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="${9 * E}" relativeHeight="1" behindDoc="0"><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${80 * E}" cy="${60 * E}"/><wp:wrapSquare wrapText="bothSides"/><a:graphic><a:graphicData uri="x"><wps:wsp><wps:spPr><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="2F5496"/></a:solidFill></wps:spPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`
  const field = (code: string) => `<w:fldSimple w:instr=" ${code} "><w:r><w:t>9</w:t></w:r></w:fldSimple>`
  return docx(
    wp(run('Dear reader', '<w:rFonts w:ascii="Cambria" w:hAnsi="Cambria"/><w:b/><w:sz w:val="40"/><w:color w:val="C00000"/>')) +
      wp(box + run('The text goes round the box on the left for as long as the box is tall, and then under it, as it would in any word processor. '.repeat(3), calibri), '<w:jc w:val="both"/>') +
      wtbl([wtr([wtc('Item', 200, '<w:shd w:val="clear" w:fill="FFE699"/>'), wtc('Price', 100, '<w:shd w:val="clear" w:fill="FFE699"/>')], '<w:tblHeader/>'), wtr([wtc('Pens', 200), wtc(wp('₹ 1,250.00', '<w:jc w:val="right"/>'), 100)])], [200, 100]) +
      wp('<w:r><w:br w:type="page"/></w:r>') + wp(run('The last page.', calibri)) + sect('<w:footerReference w:type="default" r:id="foot"/>'),
    { links: [['foot', 'footer', 'footer1.xml']], parts: { 'word/footer1.xml': wp(`${run('Page ')}${field('PAGE')}${run(' of ')}${field('NUMPAGES')}`, '<w:jc w:val="center"/>') } },
  )
}

export default async function globalSetup() {
  mkdirSync(FILES, { recursive: true })
  const write = (name: string, bytes: Uint8Array | Buffer) => writeFileSync(join(FILES, name), bytes)
  write('report.pdf', await reportPdf())
  write('report.docx', await sampleDocx())
  write('scripts.docx', await sampleDocx({ extra: ['हिन्दी में एक वाक्य, जो खोजा जा सकता है।', '这是一段中文文字，没有空格。', 'مرحبا بالعالم'] }))
  write('letter.docx', styledLetter())
  write('scanned-letter.pdf', await scannedLetterPdf())
  write('xfa-form.pdf', await xfaPdf())
  write('portfolio.pdf', await portfolioPdf())
  write('hidden-layer.pdf', await hiddenLayerPdf())
  write('archival.pdf', readFileSync('tests/fixtures/tagged.pdf'))
  write('page-photo.jpg', await pagePhoto())
  write('white-photo.jpg', await pagePhoto(false))
  write('page-photo-2.jpg', await pagePhoto(true, ['TAX INVOICE 4452', 'Payable within thirty days of the last delivery']))
  write('book-photo.jpg', await bookPhoto())
  write('table-photo.jpg', await pagePhoto(true, null))
  write('card-front.jpg', await cardPhoto('front'))
  write('card-back.jpg', await cardPhoto('back'))
  const sound = Buffer.from(await reportLike()).toString('latin1')
  // The reader copes with a file whose first bytes are gone; the writer doesn't. And one cut short, its page list with it.
  write('headless.pdf', Buffer.from('\0'.repeat(300) + sound.slice(60), 'latin1'))
  write('cut-short.pdf', Buffer.from(sound.replace(/1 0 obj[\s\S]*?endobj/, '').replace(/2 0 obj[\s\S]*?endobj/, '').replace(/xref[\s\S]*$/, ''), 'latin1'))
  write('crooked-scan.pdf', await crookedScanPdf())
  write('crooked-scan.jpg', await crookedScan())
  write('jpeg-kinds.pdf', await jpegKindsPdf())
  // Scans in other scripts, drawn once by a browser with the fonts they need (see tests/fixtures/scans).
  for (const name of ['hindi', 'chinese', 'russian']) write(`scan-${name}.png`, readFileSync(join('tests/fixtures/scans', `${name}.png`)))
  // Chinese and Japanese text in fonts the file doesn't carry, in the standard CJK encodings (made with ReportLab's
  // STSong-Light and HeiseiMin-W3): readable only with pdf.js's character maps.
  write('cjk.pdf', readFileSync('tests/fixtures/cjk.pdf'))
  // A JPEG 2000 picture (blue on the left, yellow on the right), which pdf.js draws with its own decoder.
  write('jpx.pdf', readFileSync('tests/fixtures/jpx.pdf'))
  write('memo.doc', Buffer.from('old Word file'))
  for (const name of ['invoice.xlsx', 'sales.xlsx', 'charts.xlsx', 'letterhead.xlsx', 'deck.pptx', 'locked-2010.xlsx', 'locked-2007.docx']) write(name, readFileSync(join('tests/fixtures/office', name)))
  write('accounts.xls', Buffer.from('old Excel file'))
  write('contract-v1.pdf', await contractPdf(1))
  write('paper-form.pdf', await paperForm())
  write('editable.pdf', await editablePage())
  write('contract-v1-resaved.pdf', await PDFDocument.load(await contractPdf(1)).then((d) => d.save({ useObjectStreams: false })))
  write('contract-v2.pdf', await contractPdf(2))
  write('form.pdf', await formPdf())
  write('personal.pdf', await personalPdf())
  write('Aadhaar 2345 6789 0124 asha.pdf', await personalPdf())
  write('personal-scan.jpg', await personalScan())
  write('shaded-scan.jpg', await shadedScan())
  write('codes.pdf', await codesPdf())
  write('dense-scan.jpg', await denseScan())
  write('mixed-sizes.pdf', await mixedSizesPdf())
  write('scan.pdf', await scanPdf(3))
  write('scan-small.pdf', await smallScanPdf())
  write('twelve.pdf', await manyPagesPdf(12))
  write('photo.jpg', await photoJpeg(1200, 900, 3, 90))
  write('photo.webp', await picture(1200, 900, false).encode('webp', 85))
  write('sticker.png', await picture(600, 600, true).encode('png'))
  write('photo.bmp', bmp(240, 180))
  write('dot.gif', GIF)
  write('locked.pdf', lockedPdf('aes256'))
  write('restricted.pdf', lockedPdf('restricted'))
  write('notes.txt', Buffer.from('Not a PDF or an image.'))
  write('damaged.pdf', Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >>\nthis is not a real PDF\n'))
}

/** A scanned letter: one page that is only a picture of printed text, with no text a PDF reader can select. */
/**
 * Photos of the kinds JPEG decoders disagree on: one whose camera marked it as turned (EXIF orientation 6), which a
 * PDF shows as stored, unturned; a CMYK one, as print files have; a JPEG 2000 one; and one of fine detail.
 */
async function jpegKindsPdf() {
  const d = await PDFDocument.create()
  const sideways = await d.embedJpg(readFileSync('tests/fixtures/sideways-exif.jpg'))
  d.addPage([600, 400]).drawImage(sideways, { x: 0, y: 0, width: 600, height: 400 })
  const [cmyk] = await d.copyPages(await PDFDocument.load(readFileSync('tests/fixtures/cmyk.pdf')), [0])
  d.addPage(cmyk)
  const [jpx] = await d.copyPages(await PDFDocument.load(readFileSync('tests/fixtures/jpx.pdf')), [0])
  d.addPage(jpx)
  // Fine detail: a checkerboard of 2-pixel squares on a 2400-pixel photo. pdf.js may read photos this large at a quarter
  // of their size for page cards, where it would come out an even grey; the large preview must keep the detail.
  const c = createCanvas(2400, 2400)
  const x = c.getContext('2d')
  const px = x.createImageData(2400, 2400)
  for (let y = 0; y < 2400; y++)
    for (let i = 0; i < 2400; i++) {
      const v = ((i >> 1) + (y >> 1)) % 2 ? 255 : 0
      px.data.set([v, v, v, 255], (y * 2400 + i) * 4)
    }
  x.putImageData(px, 0, 0)
  d.addPage([600, 600]).drawImage(await d.embedJpg(await c.encode('jpeg', 98)), { x: 0, y: 0, width: 600, height: 600 })
  return d.save()
}

/** A form only Adobe's own reader can show: elsewhere, a single page that says so. */
async function xfaPdf() {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  d.addPage([595, 842]).drawText('Please wait...', { x: 60, y: 760, size: 16, font })
  const c = d.context
  const part = (s: string) => c.register(c.stream(s))
  d.catalog.set(PDFName.of('AcroForm'), c.obj({
    Fields: [],
    XFA: [
      PDFString.of('template'), part('<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="f"/></template>'),
      PDFString.of('datasets'), part('<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"/>'),
    ],
  }))
  return d.save()
}
/** A cover page with the real document attached. */
async function portfolioPdf() {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  d.addPage([595, 842]).drawText('For the best experience, open this PDF portfolio in Acrobat.', { x: 60, y: 760, size: 12, font })
  await d.attach(Buffer.from('the real document'), 'inside.txt', { mimeType: 'text/plain' })
  d.catalog.set(PDFName.of('Collection'), d.context.obj({ Type: 'Collection', View: 'D' }))
  return d.save()
}
/** A plan with a line everyone sees, and a price on a layer the author switched off. */
async function hiddenLayerPdf() {
  const d = await PDFDocument.create()
  const c = d.context
  const page = d.addPage([595, 842])
  const layer = c.register(c.obj({ Type: 'OCG', Name: PDFString.of('Prices') }))
  d.catalog.set(PDFName.of('OCProperties'), c.obj({ OCGs: [layer], D: { OFF: [layer] } }))
  const font = c.register(c.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }))
  page.node.set(PDFName.of('Resources'), c.obj({ Font: { F1: font }, Properties: { L: layer } }))
  const line = (y: number, words: string) => `BT /F1 14 Tf 60 ${y} Td (${words}) Tj ET`
  page.node.set(PDFName.of('Contents'), c.register(c.stream(`${line(760, 'Plan of the ground floor')} ${line(400, 'North wing')} /OC /L BDC ${line(300, 'HIDDEN-PRICE 99000')} EMC`)))
  return d.save()
}

async function reportLike() {
  const d = await PDFDocument.create()
  const font = await d.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= 3; n++) d.addPage([595, 842]).drawText(`Rescued page ${n}`, { x: 60, y: 760, size: 18, font })
  return d.save({ useObjectStreams: false })
}

/** A page photographed on a wooden table, leaning away from the camera, under a lamp; or on a table as white as it is. */
async function pagePhoto(onWood = true, words: [string, string] | null = ['RENT RECEIPT 7781', 'Received with thanks for the month of December.']) {
  const [W, H] = [1500, 2000]
  const flat = createCanvas(1000, 1414)
  const f = flat.getContext('2d')
  f.fillStyle = '#e9e6df'
  f.fillRect(0, 0, 1000, 1414)
  f.fillStyle = '#26262a'
  f.font = 'bold 54px sans-serif'
  f.fillText(words?.[0] ?? '', 100, 170)
  f.font = '34px sans-serif'
  for (let i = 0; i < 20; i++) f.fillText(words?.[1] ?? '', 100, 290 + i * 52)
  const c = createCanvas(W, H)
  const x = c.getContext('2d')
  for (let y = 0; y < H; y += 8) {
    x.fillStyle = onWood ? `rgb(${112 + ((y * 7) % 23)} ${78 + ((y * 5) % 17)} ${50 + ((y * 3) % 13)})` : '#e6e4dd'
    x.fillRect(0, y, W, 8)
  }
  // As a phone's camera sees it (a 26 mm lens), leaning 35 degrees away: each line of the page is nearer than the one before.
  const lens = 0.61 * Math.hypot(W, H)
  const lean = (35 * Math.PI) / 180
  const place = (v: number) => {
    const up = v * 1414 - 707
    const far = 1490 - up * Math.sin(lean)
    return { y: 930 + (lens * up * Math.cos(lean)) / far, half: (lens * 500) / far }
  }
  for (let v = 0; words && v < 1413; v += 0.5) {
    const { y, half } = place(v / 1414)
    x.drawImage(flat, 0, v, 1000, 1, 750 - half, y, half * 2, 1.4)
  }
  const lamp = x.createRadialGradient(400, 500, 100, 750, 1000, 1500)
  lamp.addColorStop(0, 'rgb(0 0 0 / 0)')
  lamp.addColorStop(1, 'rgb(0 0 0 / .4)')
  x.fillStyle = lamp
  x.fillRect(0, 0, W, H)
  return c.encode('jpeg', 90)
}

/** An open book on the same table, seen from above, with the shadow of its fold. The camera is held upright, as phones are. */
async function bookPhoto() {
  const c = createCanvas(1500, 2000)
  const x = c.getContext('2d')
  for (let y = 0; y < 2000; y += 8) {
    x.fillStyle = `rgb(${112 + ((y * 7) % 23)} ${78 + ((y * 5) % 17)} ${50 + ((y * 3) % 13)})`
    x.fillRect(0, y, 1500, 8)
  }
  x.fillStyle = '#e9e6df'
  x.fillRect(70, 520, 1360, 960)
  const fold = x.createLinearGradient(730, 0, 770, 0)
  fold.addColorStop(0, 'rgb(0 0 0 / 0)')
  fold.addColorStop(0.5, 'rgb(0 0 0 / .7)')
  fold.addColorStop(1, 'rgb(0 0 0 / 0)')
  x.fillStyle = fold
  x.fillRect(730, 520, 40, 960)
  x.fillStyle = '#26262a'
  for (const [left, title] of [[130, 'CHAPTER 41'], [810, 'CHAPTER 42']] as const) {
    x.font = 'bold 54px sans-serif'
    x.fillText(title, left, 640)
    x.font = '30px sans-serif'
    for (let i = 0; i < 16; i++) x.fillText('The rains came late that year', left, 730 + i * 44)
  }
  return c.encode('jpeg', 90)
}

/** One side of a made-up identity card on the same table, seen from above and a little turned. */
async function cardPhoto(side: 'front' | 'back') {
  const c = createCanvas(1500, 2000)
  const x = c.getContext('2d')
  for (let y = 0; y < 2000; y += 8) {
    x.fillStyle = `rgb(${112 + ((y * 7) % 23)} ${78 + ((y * 5) % 17)} ${50 + ((y * 3) % 13)})`
    x.fillRect(0, y, 1500, 8)
  }
  x.translate(750, 1000)
  x.rotate((3 * Math.PI) / 180)
  x.translate(-640, -404)
  x.fillStyle = '#dfe6ea'
  x.fillRect(0, 0, 1280, 807) // 85.6 by 54 mm
  x.fillStyle = '#23272e'
  x.font = 'bold 60px sans-serif'
  x.fillText(side === 'front' ? 'SPECIMEN CARD' : 'IF FOUND, POST TO', 60, 110)
  if (side === 'front') {
    x.fillStyle = '#b06a4a'
    x.fillRect(60, 200, 300, 380)
    x.fillStyle = '#23272e'
  }
  x.font = '52px sans-serif'
  const lines = side === 'front' ? ['Asha Example', '01/01/1990', '2345 6789 0124'] : ['12 Test Street', 'Sample Town', '560001']
  lines.forEach((l, i) => x.fillText(l, side === 'front' ? 430 : 60, 270 + i * 130))
  return c.encode('jpeg', 92)
}

/** A poor scan: grey paper with a shadow, three degrees crooked, with the scanner's dark edge down the left. */
async function crookedScan() {
  const c = createCanvas(1275, 1650) // US Letter at 150 dots to the inch
  const x = c.getContext('2d')
  const shade = x.createLinearGradient(0, 0, 1275, 0)
  shade.addColorStop(0, '#a8a69e')
  shade.addColorStop(1, '#d8d6ce')
  x.fillStyle = shade
  x.fillRect(0, 0, 1275, 1650)
  x.save()
  x.translate(637, 825)
  x.rotate((3 * Math.PI) / 180)
  x.translate(-637, -825)
  x.fillStyle = '#2a2a2a'
  x.font = 'bold 46px sans-serif'
  x.fillText('MINUTES OF THE MEETING', 160, 230)
  x.font = '27px sans-serif'
  for (let i = 0; i < 24; i++) x.fillText('The committee met at noon and agreed on the budget for spring.', 160, 330 + i * 46)
  x.restore()
  x.fillStyle = '#0c0c0c'
  x.fillRect(0, 0, 34, 1650)
  return c.encode('jpeg', 88)
}
async function crookedScanPdf() {
  const d = await PDFDocument.create()
  d.addPage([612, 792]).drawImage(await d.embedJpg(await crookedScan()), { x: 0, y: 0, width: 612, height: 792 })
  return d.save()
}

async function scannedLetterPdf() {
  const c = createCanvas(1700, 2200) // US Letter at 200 dots to the inch
  const x = c.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, 1700, 2200)
  x.fillStyle = '#111'
  x.font = 'bold 64px sans-serif'
  x.fillText('INVOICE 48213', 160, 300)
  x.font = '44px sans-serif'
  const lines = ['Customer: Jane Doe', 'Account number 99887766', 'Total due 1,250.00 by 31 January', 'Thank you for your business.']
  lines.forEach((line, i) => x.fillText(line, 160, 460 + i * 90))
  const d = await PDFDocument.create()
  const p = d.addPage([612, 792])
  p.drawImage(await d.embedJpg(await c.encode('jpeg', 90)), { x: 0, y: 0, width: 612, height: 792 })
  return d.save()
}
