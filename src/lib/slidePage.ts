// PowerPoint (.pptx) to PDF: each slide a page of its own size, with what its layout and master put on it, and its text
// real text. Hidden slides are left out, as PowerPoint leaves them out; animations end where they end.
import { PDFDocument } from '@cantoo/pdf-lib'
import { drawChart } from './chart'
import { drawControls, drawTree, EMU, type Levels, ofTheme, readFill, type Scene } from './drawing'
import { colourIn, readTheme, type Theme } from './officeColour'
import type { Region } from './numberFormat'
import { BadOfficeError, type Package } from './package'
import { throwIfTooMany } from './pageLimit'
import { Pen, Pictures, boxPath, type Box } from './paint'
import { NOTHING_TO_PRINT, type OfficeNotes } from './sheetPage'
import { Type } from './textSet'
import { flag, kid, kids, num, type Node } from './xml'

/** A layout or master, read once for all the slides made from it. */
interface Ground {
  part: string
  xml: Node
  /** Its placeholders: the boxes a slide's own fall back on. */
  holders: Node[]
}

export async function layOutSlides(file: Package, region: Region): Promise<{ bytes: Uint8Array; notes: OfficeNotes }> {
  const root = file.first('', 'officeDocument') ?? 'ppt/presentation.xml'
  const xml = file.xml(root)
  if (xml?.name !== 'presentation') throw new BadOfficeError()
  const doc = await PDFDocument.create({ updateMetadata: false })
  const type = new Type(doc)
  const pictures = new Pictures(doc, type)
  const size = kid(xml, 'sldSz')?.attrs
  const page: [number, number] = [size?.cx, size?.cy].map((v, i) => Math.min(14_400, Math.max(36, num(v) / EMU || [720, 540][i]))) as [number, number]
  const tables = file.xml(file.first(root, 'tableStyles'))
  const grounds = new Map<string, Ground | undefined>()
  const ground = (part: string | undefined): Ground | undefined => {
    if (!part) return undefined
    if (!grounds.has(part)) {
      const x = file.xml(part)
      grounds.set(part, x && { part, xml: x, holders: [...holders(kid(x, 'cSld', 'spTree'))] })
    }
    return grounds.get(part)
  }
  const themes = new Map<string, Theme>()
  let hidden = 0
  let missed = 0
  const first = num(xml.attrs.firstSlideNum, 1)
  const slides = kids(kid(xml, 'sldIdLst'), 'sldId')
  for (const [i, id] of slides.entries()) {
    const part = file.linked(root, id.attrs['r:id'])
    const slide = file.xml(part)
    if (!part || !slide) continue
    if (!flag(slide.attrs.show, true)) {
      hidden++
      continue
    }
    throwIfTooMany(doc.getPageCount() + 1)
    const layout = ground(file.first(part, 'slideLayout'))
    const master = ground(layout && file.first(layout.part, 'slideMaster'))
    const at = master && file.first(master.part, 'theme')
    if (at && !themes.has(at)) themes.set(at, { ...readTheme(file.xml(at)), part: at })
    const theme = (at && themes.get(at)) || readTheme(undefined)
    const base = kid(master?.xml, 'clrMap')?.attrs
    // A dark layout turns the colours round for the slides made from it, too.
    const mapped = (...from: (Node | undefined)[]): Theme => {
      const own = from.map((n) => kid(n, 'clrMapOvr', 'overrideClrMapping')?.attrs).find(Boolean) ?? base
      return own ? { ...theme, map: { ...theme.map, ...own } } : theme
    }
    const pen = new Pen(doc, doc.addPage(page), type)
    const scene = (of: string, look: Theme): Scene => ({ file, part: of, theme: look, pen, type, pictures, tables, text: [kid(xml, 'defaultTextStyle'), kid(master?.xml, 'txStyles', 'otherStyle')], field: (what, said) => (what === 'slidenum' ? String(first + i) : said), chart: drawChart, region, missed: () => void missed++ })
    const mine = mapped(slide, layout?.xml)
    const under = mapped(layout?.xml)
    await background([[slide, part, mine], [layout?.xml, layout?.part, under], [master?.xml, master?.part, mapped(undefined)]], scene, { x: 0, y: 0, w: page[0], h: page[1] })
    // What the master and the layout draw themselves; their placeholders only show where a slide fills them.
    const plain = (n: Node) => (holderOf(n) ? null : { boxes: [], text: [], body: [] })
    const ownsMaster = flag(slide.attrs.showMasterSp, true)
    if (ownsMaster && flag(layout?.xml.attrs.showMasterSp, true) && master) await drawTree(kid(master.xml, 'cSld', 'spTree'), scene(master.part, mapped(undefined)), plain)
    if (ownsMaster && layout) await drawTree(kid(layout.xml, 'cSld', 'spTree'), scene(layout.part, under), plain)
    await drawTree(kid(slide, 'cSld', 'spTree'), scene(part, mine), (n) => inherit(n, layout, master))
    await drawControls(kid(slide, 'cSld', 'controls'), scene(part, mine))
    pen.finish()
  }
  if (!doc.getPageCount()) throw new Error(NOTHING_TO_PRINT)
  return { bytes: await doc.save(), notes: { replaced: type.notes.replaced, pictures: type.notes.pictures + missed, hidden, unsaved: 0, rules: 0 } }
}

/** The first background anyone gives: the slide, its layout, its master. */
async function background(from: [Node | undefined, string | undefined, Theme][], scene: (part: string, theme: Theme) => Scene, box: Box) {
  for (const [n, part, theme] of from) {
    const bg = kid(n, 'cSld', 'bg')
    if (!bg || !part) continue
    const s = scene(part, theme)
    const ref = kid(bg, 'bgRef')
    const own = kid(bg, 'bgPr')?.kids.find((k) => /Fill$/.test(k.name))
    const at = num(ref?.attrs.idx)
    const themed = at > 1000 ? theme.styles.backs[at - 1001] : theme.styles.fills[at - 1]
    const fill = ref ? ((await readFill(themed, ofTheme(s), colourIn(ref, theme))) ?? colourIn(ref, theme)) : await readFill(own, s)
    if (fill) s.pen.fill(boxPath(box), fill, box)
    return
  }
}

function* holders(tree: Node | undefined): Generator<Node> {
  for (const n of kids(tree)) {
    if (holderOf(n)) yield n
    if (n.name === 'grpSp') yield* holders(n)
  }
}
/** What kind of placeholder a shape is, if it is one. */
function holderOf(n: Node): Record<string, string> | undefined {
  return kid(n.kids.find((k) => /^nv\w+Pr$/.test(k.name)), 'nvPr', 'ph')?.attrs
}
/** The kinds that stand in for one another: a slide's subtitle takes after its master's body text. */
const KIND: Record<string, string> = { ctrTitle: 'title', title: 'title', dt: 'dt', ftr: 'ftr', sldNum: 'sldNum', hdr: 'hdr' }
const kindOf = (ph: Record<string, string>) => KIND[ph.type ?? 'obj'] ?? 'body'

function inherit(n: Node, layout: Ground | undefined, master: Ground | undefined): { boxes: (Node | undefined)[]; text: Levels; body: (Node | undefined)[] } | null {
  const ph = holderOf(n)
  if (!ph) return { boxes: [], text: [], body: [] }
  const kind = kindOf(ph)
  const inLayout = (layout?.holders ?? []).map((h) => [h, holderOf(h)!] as const)
  // By number first; the title and the like have none, and are known by their kind.
  const over = (ph.idx !== undefined ? inLayout.find(([, p]) => p.idx === ph.idx && (kind === kindOf(p) || ph.type === undefined || p.type === undefined)) : undefined) ?? inLayout.find(([, p]) => p.type === ph.type && ph.type !== undefined) ?? (kind !== 'body' ? inLayout.find(([, p]) => kindOf(p) === kind) : undefined)
  const under = (master?.holders ?? []).find((h) => kindOf(holderOf(h)!) === (over ? kindOf(over[1]) : kind))
  const from = [over?.[0], under]
  // A placeholder nobody filled in shows only on the screen of whoever is writing.
  const body = kid(n, 'txBody')
  if (n.name === 'sp' && !kids(body, 'p').some((p) => p.kids.some((k) => k.name === 'r' || k.name === 'fld')) && !kid(n, 'spPr')?.kids.some((k) => /Fill$|^ln$/.test(k.name))) return null
  const styles = kid(master?.xml, 'txStyles')
  return {
    boxes: from.map((f) => kid(f, 'spPr')),
    text: [...from.map((f) => kid(f, 'txBody', 'lstStyle')), kid(styles, kind === 'title' ? 'titleStyle' : kind === 'body' ? 'bodyStyle' : 'otherStyle')],
    body: from.map((f) => kid(f, 'txBody', 'bodyPr')),
  }
}
