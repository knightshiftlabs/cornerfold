// A form as offices make them, to be printed and filled in by hand, with things on it that only look like blanks.
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib'

export async function paperForm() {
  const doc = await PDFDocument.create()
  const f = await doc.embedFont(StandardFonts.Helvetica)
  const b = await doc.embedFont(StandardFonts.HelveticaBold)
  const p = doc.addPage([600, 800])
  const say = (s: string, x: number, y: number, size = 11, font = f) => p.drawText(s, { x, y: 800 - y, size, font })
  const line = (x1: number, y1: number, x2: number, y2: number) => p.drawLine({ start: { x: x1, y: 800 - y1 }, end: { x: x2, y: 800 - y2 }, thickness: 0.7, color: rgb(0, 0, 0) })
  const box = (x: number, y: number, w: number, h: number) => p.drawRectangle({ x, y: 800 - y - h, width: w, height: h, borderWidth: 0.7, borderColor: rgb(0, 0, 0) })
  say('Membership application', 40, 50, 18, b)
  line(40, 58, 560, 58) // divides the page: nothing to fill in
  say('Full name', 40, 100)
  line(110, 102, 400, 102)
  say('Phone: ____________________   Email: ______________________', 40, 140)
  say('PAN', 40, 180)
  for (let i = 0; i < 10; i++) box(80 + i * 16, 168, 16, 16)
  box(40, 210, 11, 11)
  say('I agree to the rules', 58, 220)
  box(240, 210, 11, 11)
  say('Send me news', 258, 220)
  box(40, 250, 520, 70)
  say('Address', 45, 261, 8)
  // A table: headings, one row filled in, two left blank.
  for (const y of [350, 370, 392, 414, 436]) line(40, y, 560, y)
  for (const x of [40, 300, 430, 560]) line(x, 350, x, 436)
  say('Family member', 45, 364, 10, b)
  say('Age', 305, 364, 10, b)
  say('Relation', 435, 364, 10, b)
  say('Asha', 45, 385, 10)
  say('34', 305, 385, 10)
  say('Self', 435, 385, 10)
  say('Read this carefully', 40, 480)
  line(40, 482, 136, 482) // an underline
  say('Contents .................................................. 4', 40, 510)
  line(380, 640, 540, 640)
  say('Signature of applicant', 400, 652, 9)
  line(40, 640, 160, 640)
  say('Date', 85, 652, 9)
  return doc.save()
}
