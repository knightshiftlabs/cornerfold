// A place for a signature that has been signed by hand asks no more: its field goes, and the line it drew stays on the
// page. Once all that one person was asked to sign is signed, what they filled in is fixed on the page too, so that the
// next one to get the file can't change it by mistake. The places of people who have yet to sign are left as they are.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFOperator, PDFRef, PDFString, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib'
import { lookOf, numbers } from './annotLook'
import { peopleIn, standsIn, whose } from './people'
import { seenSize, toPageSpace, turnOf } from './stampText'
import { asArtifact, type Drawn } from './tags'

const N = PDFName.of

interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Widget {
  page: PDFPage
  ref: PDFRef
  dict: PDFDict
  kind: string
  label: string
  /** Whether it has been filled in or, for a signature, signed with a certificate. */
  filled: boolean
  box: Box
}

/** Where a mark stands in the page's own space. */
export function boxOnPage(page: PDFPage, m: Box): Box {
  const box = page.getCropBox()
  const turn = turnOf(page.getRotation().angle)
  const [w, h] = seenSize(box, turn)
  const [a, b] = [toPageSpace(box, turn, m.x * w, h - m.y * h), toPageSpace(box, turn, (m.x + m.w) * w, h - (m.y + m.h) * h)]
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

const words = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '')

function widgetsOf(out: PDFDocument): Widget[] {
  const found: Widget[] = []
  for (const page of out.getPages()) {
    const annots = page.node.lookup(N('Annots'))
    if (!(annots instanceof PDFArray)) continue
    for (const ref of annots.asArray()) {
      const dict = out.context.lookup(ref)
      if (!(ref instanceof PDFRef) || !(dict instanceof PDFDict) || dict.get(N('Subtype')) !== N('Widget')) continue
      const rect = numbers(out, dict.get(N('Rect')), 4)
      // What kind it is, its name and its answer may be said by the field above it.
      const line: PDFDict[] = []
      for (let node: unknown = dict; node instanceof PDFDict && line.length < 32 && !line.includes(node); node = node.lookup(N('Parent'))) line.push(node)
      const own = (key: string) => line.map((d) => d.lookup(N(key))).find((v) => v !== undefined)
      if (!rect) continue
      const value = own('V')
      const label = words(own('TU')) || line.map((d) => words(d.lookup(N('T')))).filter(Boolean).reverse().join('.')
      const filled = value instanceof PDFName ? value !== N('Off') : value instanceof PDFString || value instanceof PDFHexString ? !!words(value).trim() : value !== undefined
      found.push({ page, ref, dict, kind: String(own('FT')), label, filled, box: { x: Math.min(rect[0], rect[2]), y: Math.min(rect[1], rect[3]), w: Math.abs(rect[2] - rect[0]), h: Math.abs(rect[3] - rect[1]) } })
    }
  }
  return found
}

/**
 * Fixes what is signed, as said above. With `lock`, all answers are to be fixed: that is left to the caller (false is
 * returned) unless someone has yet to sign, whose places then stay. What becomes part of a page is added to `drawn`, to
 * be given tags; null when the file gets none.
 */
export async function settle(out: PDFDocument, signed: readonly { page: PDFPage; box: Box }[], lock: boolean, drawn: Drawn[] | null): Promise<boolean> {
  if (!signed.length && !lock) return true
  const all = widgetsOf(out)
  const places = all.filter((w) => w.kind === '/Sig' && !w.filled)
  const people = peopleIn(places.map((w) => w.label))
  const done = new Set(places.filter((w) => signed.some((s) => s.page === w.page && standsIn(s.box, w.box))))
  const waiting = new Set(places.filter((w) => !done.has(w)).map((w) => whose(w.label, people).who))
  const ready = new Set([...done].map((w) => whose(w.label, people).who).filter((who) => who !== undefined && !waiting.has(who)))
  waiting.delete(undefined)
  if (lock && !waiting.size) return false
  for (const w of all) {
    const { who } = whose(w.label, people)
    if (w.kind === '/Sig' ? !done.has(w) : !(w.filled && ready.has(who)) && !(lock && !waiting.has(who))) continue
    const look = lookOf(out, w.dict)
    if (look) {
      const [a, b, c, d, e, f] = look.matrix
      const steps = [pushGraphicsState(), concatTransformationMatrix(a, b, c, d, e, f), drawObject(w.page.node.newXObject('Answer', look.ref)), popGraphicsState()]
      if (!drawn) w.page.pushOperators(...steps)
      else if (w.kind === '/Sig' || !w.filled) await asArtifact(w.page, () => w.page.pushOperators(...steps))
      else {
        const props = out.context.obj({}) as PDFDict
        const button = w.kind === '/Btn'
        w.page.pushOperators(PDFOperator.of('BDC' as never, [N(button ? 'Figure' : 'P'), props] as never), ...steps, PDFOperator.of('EMC' as never))
        drawn.push({ page: w.page, props, type: button ? 'Figure' : 'P', ...(button ? { alt: 'Tick' } : {}) })
      }
    }
    w.page.node.removeAnnot(w.ref)
  }
  return true
}
