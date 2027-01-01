// Turns the places to fill in that were put on pages (Make a form) into real form fields, which any PDF reader can fill.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, StandardFonts, degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from '@cantoo/pdf-lib'
import type { FieldMark } from './marks'
import { seenSize, toPageSpace, turnOf } from './stampText'
import type { MadeField } from './tags'

const N = PDFName.of
const LINE = rgb(0.45, 0.5, 0.6)
const INK = rgb(0.05, 0.1, 0.25)

export interface FieldPlace {
  page: PDFPage
  mark: FieldMark
  /** The page's own turn, before any added in Cornerfold: the place was chosen on the page as it looked then. */
  turned: number
}

/** The place from the top, then from the left: the order the Tab key and a screen reader go through a page. */
function inOrder(places: readonly FieldPlace[]) {
  const pages = [...new Set(places.map((p) => p.page))]
  return pages.flatMap((page) => {
    const left = places.filter((p) => p.page === page).sort((a, b) => a.mark.y - b.mark.y)
    const out: FieldPlace[] = []
    while (left.length) {
      // Fields whose middles are level with the first one's box are on its line.
      const first = left[0].mark
      const line = left.filter(({ mark: m }) => m.y + m.h / 2 >= first.y && m.y + m.h / 2 <= first.y + first.h)
      if (!line.includes(left[0])) line.unshift(left[0])
      out.push(...line.sort((a, b) => a.mark.x - b.mark.x))
      for (const p of line) left.splice(left.indexOf(p), 1)
    }
    return out
  })
}

/** Adds the fields, and says which widgets they became, in the order they are gone through. */
export async function addFields(out: PDFDocument, places: readonly FieldPlace[]): Promise<MadeField[]> {
  const form = out.getForm()
  const taken = new Set(form.getFields().map((f) => f.getName()))
  // A dot in a field's name means a group of fields to a PDF, so it can't stay in the hidden name; what is shown keeps it.
  const unique = (name: string) => {
    const base = name.replace(/[.\s]+/g, ' ').trim() || 'Field'
    let given = base
    for (let n = 2; taken.has(given); n++) given = `${base} ${n}`
    taken.add(given)
    return given
  }
  let font: PDFFont | undefined
  const helvetica = async () => (font ??= await out.embedFont(StandardFonts.Helvetica))
  const groups = new Map<string, { field: ReturnType<typeof form.createRadioGroup>; used: Set<string> }>()
  const made: MadeField[] = []

  for (const { page, mark: m, turned } of inOrder(places)) {
    const box = page.getCropBox()
    const turn = turnOf(turned)
    const [w, h] = seenSize(box, turn)
    const corner = toPageSpace(box, turn, m.x * w, h - (m.y + m.h) * h)
    const [width, height] = [m.w * w, m.h * h]
    const look = { ...corner, width, height, rotate: degrees(turn), textColor: INK, borderColor: m.bare ? undefined : LINE, borderWidth: m.bare ? 0 : 0.75 }
    const before = annotsOf(page).length
    let dict: PDFDict
    if (m.type === 'text' || m.type === 'lines') {
      const field = form.createTextField(unique(m.name))
      if (m.type === 'lines') field.enableMultiline()
      else if (m.comb) {
        field.setMaxLength(m.comb)
        field.enableCombing()
      }
      field.addToPage(page, { ...look, font: await helvetica() })
      field.setFontSize(m.type === 'lines' ? 11 : Math.round(Math.max(6, Math.min(12, height * 0.65)) * 2) / 2)
      if (m.required) field.enableRequired()
      dict = field.acroField.dict
    } else if (m.type === 'list') {
      const field = form.createDropdown(unique(m.name))
      field.addOptions(tidyOptions(m.options))
      field.addToPage(page, { ...look, font: await helvetica() })
      field.setFontSize(Math.round(Math.max(6, Math.min(12, height * 0.65)) * 2) / 2)
      if (m.required) field.enableRequired()
      dict = field.acroField.dict
    } else if (m.type === 'check') {
      const field = form.createCheckBox(unique(m.name))
      field.addToPage(page, look)
      if (m.required) field.enableRequired()
      dict = field.acroField.dict
    } else if (m.type === 'radio') {
      // One question for each name on each page: a duplicated page asks its own.
      const key = `${page.ref.toString()} ${m.name}`
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { field: form.createRadioGroup(unique(m.name)), used: new Set() }))
      const wanted = m.option?.trim() || 'Option'
      let option = wanted
      for (let n = 2; group.used.has(option); n++) option = `${wanted} ${n}`
      group.used.add(option)
      group.field.addOptionToPage(option, page, look)
      if (m.required) group.field.enableRequired()
      dict = group.field.acroField.dict
    } else dict = signatureSpot(out, page, unique(m.name), corner, [width, height], turn, !!m.bare)
    dict.set(N('TU'), PDFHexString.fromText(m.name))
    const added = annotsOf(page).slice(before)
    for (const widget of added) made.push({ page, widget, label: m.type === 'radio' ? `${m.name}: ${m.option ?? ''}` : m.name })
    // Readers go from field to field in the order they were added, which is the order above; pages that already say how
    // to go through them keep that.
    if (!page.node.has(N('Tabs'))) page.node.set(N('Tabs'), N('S'))
  }
  return made
}

export function tidyOptions(options: readonly string[] | undefined) {
  const tidy = [...new Set((options ?? []).map((o) => o.trim()).filter(Boolean))]
  return tidy.length ? tidy : ['Option 1']
}

const annotsOf = (page: PDFPage): PDFRef[] => {
  const a = page.node.lookup(N('Annots'))
  return a instanceof PDFArray ? a.asArray().filter((r): r is PDFRef => r instanceof PDFRef) : []
}

/** Where a box of this size stands on a turned page, by its lower left corner as seen, and how what is in it is turned along. */
export function turnedBox(at: { x: number; y: number }, [w, h]: [number, number], turn: number) {
  const matrix = { 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, h, 0], 180: [-1, 0, 0, -1, w, h], 270: [0, -1, 1, 0, 0, w] }[turn] ?? [1, 0, 0, 1, 0, 0]
  const [dw, dh] = turn % 180 ? [h, w] : [w, h]
  const x = turn === 90 || turn === 180 ? at.x - dw : at.x
  const y = turn === 180 || turn === 270 ? at.y - dh : at.y
  return { rect: [x, y, x + dw, y + dh], matrix }
}

/**
 * A place for a signature. The library has no such field, so it is written here: an empty signature field, which Adobe
 * Reader and others offer to sign digitally, and Cornerfold and paper take a drawn one. It shows a line to sign on.
 */
function signatureSpot(out: PDFDocument, page: PDFPage, name: string, at: { x: number; y: number }, [w, h]: [number, number], turn: number, bare: boolean) {
  const { context } = out
  const draw = bare ? '' : `q 0.45 0.5 0.6 RG 0.75 w 0 1 m ${w.toFixed(2)} 1 l S Q`
  const { rect, matrix } = turnedBox(at, [w, h], turn)
  const look = context.register(context.stream(draw, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Matrix: matrix }))
  const dict = context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFHexString.fromText(name), F: 4, Rect: rect, P: page.ref, MK: turn ? { R: turn } : {}, AP: { N: look } } as never) as unknown as PDFDict
  const ref = context.register(dict)
  page.node.addAnnot(ref)
  out.getForm().acroForm.addField(ref)
  return dict
}
