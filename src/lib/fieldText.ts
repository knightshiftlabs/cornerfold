// Form answers in any script. A form's own font is usually Helvetica, which writes Latin letters only, so an
// answer in Hindi, Chinese or Arabic gets its look drawn here instead: the device's own fonts render it as a
// picture, which becomes what the field shows. The answer itself is stored as text in the field, as usual.
import {
  PDFHexString, PDFName, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState,
  PDFTextField, type PDFDocument, type PDFDropdown, type PDFOptionList,
} from '@cantoo/pdf-lib'
import { devicePicture, measure, searchFont, wordSpots, type Look } from './scriptText'
import { wordOperators } from './ocrLayer'
import type { PlacedWord } from './placeWords'

/** The size the form asks for (0 means "fit"), from its default appearance string such as "/Helv 10 Tf 0 g". */
function askedSize(field: PDFTextField | PDFDropdown | PDFOptionList) {
  const da = field.acroField.getDefaultAppearance() ?? ''
  const m = /([\d.]+)\s+Tf/.exec(da)
  return m ? Number(m[1]) : 0
}

/** Sets a text field's answer, or a list's whose choice is made already, and draws what it shows with the device's fonts. */
export async function setDeviceText(doc: PDFDocument, field: PDFTextField | PDFDropdown | PDFOptionList, value: string) {
  const typed = field instanceof PDFTextField
  if (typed) field.acroField.setValue(PDFHexString.fromText(value))
  const align = typed ? field.getAlignment() : 0
  const lines = typed && field.isMultiline() ? value.split('\n') : [value.replace(/\n/g, ' ')]
  const asked = askedSize(field)
  for (const widget of field.acroField.getWidgets()) {
    const { width: w, height: h } = widget.getRectangle()
    if (w <= 0 || h <= 0) continue
    const pad = 2
    // As big as asked, or as fits: the lines' height inside the box, and the longest line across it.
    let size = asked || Math.min(12, (h - pad * 2) / (lines.length * 1.2))
    const widest = Math.max(...lines.map((l) => measure(l, { size: 1 })), 0.01)
    size = Math.max(4, Math.min(size, (w - pad * 2) / widest))
    const look: Look = { size }
    const ops = [pushGraphicsState()]
    const xobjects: Record<string, unknown> = {}
    const words: PlacedWord[] = []
    for (const [i, line] of lines.entries()) {
      if (!line.trim()) continue
      const { image, p } = devicePicture(doc, line, look)
      const name = `Im${i}`
      xobjects[name] = image.ref
      const baseline = lines.length === 1 ? (h - size) / 2 + size * 0.22 : h - pad - (i + 1) * size * 1.2 + size * 0.25
      const left = align === 1 ? (w - p.width) / 2 : align === 2 ? w - pad - p.width : pad
      ops.push(pushGraphicsState(), concatTransformationMatrix(p.width, 0, 0, p.ascent + p.descent, left, baseline - p.descent), drawObject(name), popGraphicsState())
      // The words over the picture as invisible text too, so they stay searchable if the answers are locked into the page.
      for (const w of wordSpots(line, look)) words.push({ text: w.text, x: left + w.offset, y: baseline - size * 0.2, angle: 0, width: w.width, height: size })
    }
    ops.push(...wordOperators(PDFName.of('GlyphLessFont'), words), popGraphicsState())
    const stream = doc.context.formXObject(ops, {
      BBox: doc.context.obj([0, 0, w, h]),
      Resources: doc.context.obj({ XObject: xobjects as never, Font: { GlyphLessFont: searchFont(doc) } as never }),
    })
    widget.setNormalAppearance(doc.context.register(stream))
  }
  // The field now shows what it holds: neither the PDF library nor a viewer should redraw it (in Helvetica, which
  // can't write it).
  const form = doc.getForm()
  form.markFieldAsClean(field.ref)
  form.acroForm.dict.delete(PDFName.of('NeedAppearances'))
}
