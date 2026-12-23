// Layers (optional content): parts of a page the author can switch on and off, such as notes on a drawing. Which ones
// are hidden is written in the document, not on its pages, so copying pages alone would show every hidden layer. Each
// layer is marked in the source before its pages are copied; the mark travels with it, and the new file's list of
// layers is made from the marks.
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib'

const N = PDFName.of
const MARK = N('CornerfoldLayer')
const refsIn = (o: unknown) => (o instanceof PDFArray ? o.asArray().filter((r): r is PDFRef => r instanceof PDFRef) : [])

/** Marks each layer of a file with how it starts out, hidden or shown, and the times that change it (when printed). */
export function markLayers(doc: PDFDocument) {
  const ctx = doc.context
  const props = ctx.lookup(doc.catalog.get(N('OCProperties')))
  if (!(props instanceof PDFDict)) return
  const config = ctx.lookup(props.get(N('D')))
  const list = (key: string) => (config instanceof PDFDict ? refsIn(ctx.lookup(config.get(N(key)))) : [])
  const all = refsIn(ctx.lookup(props.get(N('OCGs'))))
  const startsOff = config instanceof PDFDict && ctx.lookup(config.get(N('BaseState')))?.toString() === '/OFF'
  const hidden = new Set((startsOff ? all : []).map(String))
  for (const r of list('ON')) hidden.delete(String(r))
  for (const r of list('OFF')) hidden.add(String(r))
  const rules = config instanceof PDFDict ? ctx.lookup(config.get(N('AS'))) : undefined
  for (const ref of new Map([...all, ...list('ON'), ...list('OFF')].map((r) => [String(r), r])).values()) {
    const layer = ctx.lookup(ref)
    if (!(layer instanceof PDFDict)) continue
    const auto: string[][] = []
    if (rules instanceof PDFArray)
      for (const o of rules.asArray()) {
        const rule = ctx.lookup(o)
        if (!(rule instanceof PDFDict) || !refsIn(ctx.lookup(rule.get(N('OCGs')))).some((r) => String(r) === String(ref))) continue
        const kinds = ctx.lookup(rule.get(N('Category')))
        const event = ctx.lookup(rule.get(N('Event')))
        if (event instanceof PDFName && kinds instanceof PDFArray) auto.push([event.decodeText(), ...kinds.asArray().flatMap((k) => (k instanceof PDFName ? [k.decodeText()] : []))])
      }
    layer.set(MARK, ctx.obj({ Hidden: PDFBool[hidden.has(String(ref)) ? 'True' : 'False'], Auto: auto.map((a) => a.map((t) => N(t))) }))
  }
}

/** Writes the new file's list of layers from the marks on the layers its pages brought along, and removes the marks. */
export function carryLayers(out: PDFDocument) {
  const ctx = out.context
  const layers: PDFRef[] = []
  const hidden: PDFRef[] = []
  const auto = new Map<string, { rule: PDFName[]; on: PDFRef[] }>()
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict)) continue
    const mark = o.get(MARK)
    if (!(mark instanceof PDFDict)) continue
    o.delete(MARK)
    layers.push(ref)
    if (mark.get(N('Hidden')) === PDFBool.True) hidden.push(ref)
    for (const rule of (mark.get(N('Auto')) as PDFArray).asArray() as PDFArray[]) {
      const names = rule.asArray() as PDFName[]
      const key = names.join(' ')
      if (!auto.has(key)) auto.set(key, { rule: names, on: [] })
      auto.get(key)!.on.push(ref)
    }
  }
  if (!layers.length) return
  const name = (r: PDFRef) => {
    const n = ctx.lookup(r, PDFDict).get(N('Name'))
    return n instanceof PDFString || n instanceof PDFHexString ? n.decodeText() : ''
  }
  const order = [...layers].sort((a, b) => name(a).localeCompare(name(b)))
  const config = ctx.obj({ Order: order, OFF: hidden })
  if (auto.size) config.set(N('AS'), ctx.obj([...auto.values()].map(({ rule: [Event, ...Category], on }) => ({ Event, Category, OCGs: on }))))
  out.catalog.set(N('OCProperties'), ctx.obj({ OCGs: layers, D: config }))
}
