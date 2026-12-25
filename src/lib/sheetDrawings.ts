// Pictures, charts and shapes that lie on a sheet: where they are pinned to its cells, and how to draw them there.
import { drawChart } from './chart'
import { EMU, drawTree, type Scene } from './drawing'
import type { Box, Pen, Pictures } from './paint'
import { oldPictures } from './vml'
import { rangeRef, type Book, type Sheet } from './sheetRead'
import { kid, kids, num, type Node } from './xml'

/** Something drawn on a sheet, pinned to cells: from [row, column], so many points in, to another. */
export interface Placed {
  from: [number, number]
  fromBy: [number, number]
  to: [number, number]
  toBy: [number, number]
  /** Its size, when it keeps one whatever the cells do; and its place, when it isn't pinned to a cell. */
  size?: [number, number]
  at?: [number, number]
  draw(pen: Pen, box: Box, pictures: Pictures): Promise<void>
}

const pt = (s: string | undefined) => num(s) / EMU
const node = (name: string, attrs: Record<string, string>, ...inside: Node[]): Node => ({ name, attrs, kids: inside, text: '' })
/** What a shape's text is like on a sheet when it doesn't say. */
const PLAIN = node('lstStyle', {}, ...Array.from({ length: 9 }, (_, i) => node(`lvl${i + 1}pPr`, {}, node('defRPr', { sz: '1100' }))))

export function drawingsOf(sheet: Sheet, book: Book): Placed[] {
  const part = book.file.linked(sheet.part, kid(sheet.xml, 'drawing')?.attrs['r:id'])
  const out = oldOnes(sheet, book)
  const xml = book.file.xml(part)
  if (!part || !xml) return out
  for (const a of xml.kids.slice(0, 10_000)) {
    if (!/Anchor$/.test(a.name)) continue
    const what = a.kids.find((k) => /^(sp|pic|graphicFrame|grpSp|cxnSp)$/.test(k.name))
    if (!what) continue
    const cell = (n: Node | undefined): [[number, number], [number, number]] => [
      [num(kid(n, 'row')?.text) + 1, num(kid(n, 'col')?.text) + 1],
      [pt(kid(n, 'colOff')?.text), pt(kid(n, 'rowOff')?.text)],
    ]
    const [from, fromBy] = cell(kid(a, 'from'))
    const [to, toBy] = kid(a, 'to') ? cell(kid(a, 'to')) : [from, fromBy]
    const [ext, pos] = [kid(a, 'ext')?.attrs, kid(a, 'pos')?.attrs]
    out.push({
      from, fromBy, to, toBy,
      ...(ext ? { size: [pt(ext.cx), pt(ext.cy)] as [number, number] } : {}),
      ...(pos ? { at: [pt(pos.x), pt(pos.y)] as [number, number] } : {}),
      async draw(pen, box, pictures) {
        const scene: Scene = {
          file: book.file, part, theme: book.theme, pen, type: pen.type, pictures, text: [PLAIN], region: book.region,
          field: (_, said) => said,
          chart: drawChart,
          cells: (ref) => cellsOf(book, ref),
          missed: () => void pen.type.notes.pictures++,
        }
        await drawTree(node('spTree', {}, moved(what, box)), scene)
      },
    })
  }
  return out
}

/** What other programs made, whose pictures are still pinned the old way: in dots on a screen, 96 to the inch. */
function oldOnes(sheet: Sheet, book: Book): Placed[] {
  return oldPictures(book.file, book.file.linked(sheet.part, kid(sheet.xml, 'legacyDrawing')?.attrs['r:id'])).flatMap((p): Placed[] => {
    if (!p.anchor) return []
    const [c1, x1, r1, y1, c2, x2, r2, y2] = p.anchor
    return [{
      from: [r1 + 1, c1 + 1], fromBy: [x1 * 0.75, y1 * 0.75], to: [r2 + 1, c2 + 1], toBy: [x2 * 0.75, y2 * 0.75],
      async draw(pen, box, pictures) {
        const image = await pictures.get(p.part, book.file.bytes(p.part))
        if (image) pen.picture({ image }, box)
      },
    }]
  })
}

/** The same shape where its cells put it, which is what counts; its own note of its place may be out of date. */
function moved(n: Node, b: Box): Node {
  const e = (v: number) => String(Math.round(v * EMU))
  const place = (x: Node | undefined): Node => {
    // A shape turned on its side is pinned by the box it was before it was turned.
    const quarter = Math.abs((((num(x?.attrs.rot) / 60_000) % 180) + 180) % 180 - 90) < 45
    const [w, h] = quarter ? [b.h, b.w] : [b.w, b.h]
    return node('xfrm', x?.attrs ?? {}, node('off', { x: e(b.x + (b.w - w) / 2), y: e(b.y + (b.h - h) / 2) }), node('ext', { cx: e(w), cy: e(h) }), ...kids(x).filter((k) => k.name.startsWith('ch')))
  }
  if (n.name === 'graphicFrame') return { ...n, kids: [...n.kids.filter((k) => k.name !== 'xfrm'), place(kid(n, 'xfrm'))] }
  const name = n.name === 'grpSp' ? 'grpSpPr' : 'spPr'
  return { ...n, kids: n.kids.map((k) => (k.name === name ? { ...k, kids: [place(kid(k, 'xfrm')), ...k.kids.filter((x) => x.name !== 'xfrm')] } : k)) }
}

/** What the cells a chart names hold: "Sheet1!$B$2:$B$9", or several of these in brackets. */
export function cellsOf(book: Book, ref: string): (string | number | null)[] {
  const out: (string | number | null)[] = []
  for (const m of ref.matchAll(/(?:'((?:[^']|'')+)'|([^'!(),]+))!([$A-Z\d:]+)/gi)) {
    const name = m[1]?.replace(/''/g, "'") ?? m[2]
    const sheet = book.sheets.find((s) => s.name === name) ?? book.unseen.get(name)?.()
    if (!sheet) continue
    const r = rangeRef(m[3])
    for (let y = r.r1; y <= Math.min(r.r2, sheet.last[0]) && out.length < 20_000; y++) {
      const row = sheet.rows.get(y)
      for (let x = r.c1; x <= Math.min(r.c2, Math.max(r.c1, sheet.last[1])); x++) {
        const v = row?.cells.find((c) => c.c === x)?.value ?? null
        out.push(typeof v === 'boolean' ? Number(v) : v)
      }
    }
  }
  return out
}
