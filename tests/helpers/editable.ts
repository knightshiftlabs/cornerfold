// A page to edit: one font is cut down to the letters it uses, as nearly every program does, and one isn't.
import { PDFDocument, PDFName, StandardFonts, type PDFDict } from '@cantoo/pdf-lib'

export async function editablePage() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([420, 300])
  const [whole, cut] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)]
  await doc.flush()
  ;(doc.context.lookup(cut.ref) as PDFDict).set(PDFName.of('BaseFont'), PDFName.of('ABCDEF+Helvetica-Bold'))
  page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: whole.ref, F2: cut.ref } }))
  const content = `BT /F2 18 Tf 40 250 Td (Invoice for Asha) Tj ET
BT /F1 12 Tf 40 210 Td (Due on 14 March 2026) Tj 0 -20 Td (Please pay the full amount) Tj 200 0 Td (Rs 4,500) Tj ET
BT /F1 12 Tf 0.9 0.4 -0.4 0.9 300 40 Tm (Draft) Tj ET`
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(content)))
  return doc.save()
}
