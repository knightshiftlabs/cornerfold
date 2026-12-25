// Writes pages (pageModel.ts) as a Word document: real headings, lists, tables, columns, headers and footers, not boxes of
// text placed on a page, so that it can be edited like any other.
import { XML, esc, pack, relsXml, type Rel } from './ooxml'
import type { Band, Block, Cell, LineLook, PageModel, Para, Picture, Run, Table } from './pageModel'

export interface Image {
  bytes: Uint8Array
  type: 'png' | 'jpeg'
}
/** What every page repeats at its top or foot: taken out of the pages, and given once. */
export interface Edge {
  para: Para
  /** How far it stands from the edge of the paper. */
  gap: number
}
export interface DocxInput {
  pages: PageModel[]
  images: Record<string, Image>
  header?: Edge
  footer?: Edge
  /** The first page has neither. */
  firstPlain?: boolean
  title?: string
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"'
/** Points as twentieths of one, and as the unit of drawings. */
const tw = (pt: number) => Math.round(pt * 20)
const emu = (pt: number) => Math.round(pt * 12700)
/** In each font, for its size: how tall one line is (what Word calls single spacing), and how far it reaches above the writing's foot. */
const FONTS: Record<string, [number, number]> = { Calibri: [1.2207, 0.952], Cambria: [1.1724, 0.95], Arial: [1.1499, 0.905], 'Times New Roman': [1.1499, 0.891], 'Courier New': [1.1328, 0.833], Verdana: [1.2153, 1.005], Georgia: [1.1362, 0.917], Tahoma: [1.2071, 1], 'Segoe UI': [1.3301, 1.079] }
/** How a paragraph's lines stand: `line` is their height as Word counts it; a line reaches `above` its foot and `below` it. */
function lineOf(p: Para) {
  const size = Math.max(...p.runs.map((r) => r.size), 1)
  const [natural, ascent] = FONTS[p.runs[0]?.font ?? ''] ?? [1.17, 0.92]
  const line = Math.max(0.7, Math.min(3, p.lead / (size * natural)))
  // Word puts what a line has to spare under it, and takes what it lacks off its top.
  const above = size * (ascent + Math.min(0, line - 1) * natural)
  return { line, above, below: size * natural * line - above }
}
const hex = (c: string) => /^#([0-9a-f]{6})$/i.exec(c)?.[1].toUpperCase()

/** Stands for the page's number in a header or footer. */
export const PAGE_MARK = '\u0001P\u0001'

export function writeDocx({ pages, images, header, footer, firstPlain, title }: DocxInput): Uint8Array {
  const parts: Record<string, string | Uint8Array> = {}
  const rels: Rel[] = [
    { id: 'rStyles', type: 'styles', target: 'styles.xml' },
    { id: 'rNumbers', type: 'numbering', target: 'numbering.xml' },
    { id: 'rSettings', type: 'settings', target: 'settings.xml' },
  ]
  const links = new Map<string, string>()
  const linkId = (url: string) => {
    if (!links.has(url)) {
      links.set(url, `rL${links.size + 1}`)
      rels.push({ id: links.get(url)!, type: 'hyperlink', target: url, outside: true })
    }
    return links.get(url)!
  }
  const pictures = new Map<string, string>()
  const pictureId = (key: string) => {
    if (!pictures.has(key)) {
      const id = `rP${pictures.size + 1}`
      const name = `media/image${pictures.size + 1}.${images[key].type}`
      pictures.set(key, id)
      parts[`word/${name}`] = images[key].bytes
      rels.push({ id, type: 'image', target: name })
    }
    return pictures.get(key)!
  }

  // ---- Words ----
  const look = (r: Run) => {
    const color = r.color && hex(r.color)
    const font = r.font ? `<w:rFonts w:ascii="${esc(r.font)}" w:hAnsi="${esc(r.font)}" w:cs="${esc(r.font)}"/>` : ''
    return `<w:rPr>${font}${r.bold ? '<w:b/><w:bCs/>' : ''}${r.italic ? '<w:i/><w:iCs/>' : ''}${r.lined === 'through' ? '<w:strike/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${r.stretch ? `<w:w w:val="${r.stretch}"/>` : ''}<w:sz w:val="${Math.round(r.size * 2)}"/><w:szCs w:val="${Math.round(r.size * 2)}"/>${r.link || r.lined === 'under' ? '<w:u w:val="single"/>' : ''}${r.shift ? `<w:vertAlign w:val="${r.shift === 'up' ? 'superscript' : 'subscript'}"/>` : ''}</w:rPr>`
  }
  const words = (r: Run) => {
    const props = look(r)
    const one = (t: string) => (t === '\t' ? `<w:r>${props}<w:tab/></w:r>` : t === PAGE_MARK ? `<w:r>${props}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${props}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r>${props}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${props}<w:t>1</w:t></w:r><w:r>${props}<w:fldChar w:fldCharType="end"/></w:r>` : t ? `<w:r>${props}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>` : '')
    // eslint-disable-next-line no-control-regex
    const xml = r.text.split(/(\t|\u0001P\u0001)/).map(one).join('')
    return r.link ? `<w:hyperlink r:id="${linkId(r.link)}">${xml}</w:hyperlink>` : xml
  }

  // ---- Lists ----
  /** One list for each run of numbers that goes on; Word counts them. */
  const lists: { close: string; level: number; start: number }[] = []
  const counting = new Map<string, { id: number; n: number }>()
  const listId = ({ ordered, n, level, close }: NonNullable<Para['list']>) => {
    if (!ordered) return 1
    const key = `${level}${close}`
    const going = counting.get(key)
    // A list further in starts afresh under each item of the one around it.
    for (const k of [...counting.keys()]) if (Number(k[0]) > level) counting.delete(k)
    if (going && n === going.n + 1) return (counting.get(key)!.n = n), going.id
    lists.push({ close, level, start: n })
    counting.set(key, { id: lists.length + 1, n })
    return lists.length + 1
  }

  // ---- Paragraphs ----
  interface Spacing {
    before?: number
    after?: number
    breakBefore?: boolean
    sect?: string
    /** Pictures that float, held by this paragraph. */
    floats?: string
    /** Where its column starts and ends. */
    x?: number
    right?: number
  }
  /** What is drawn round a paragraph: a line under it, or shading that reaches past its words on every side. */
  const frameOf = (p: Para, x: number) => {
    const m = lineOf(p)
    const most = (n: number) => Math.max(0, Math.min(31, Math.round(n)))
    if (p.shade) return { top: most(p.shade.from - m.above - p.shade.y), bottom: most(p.shade.y + p.shade.h - p.shade.to - m.below), side: most(x + p.indent - p.shade.x) }
    if (p.under) return { top: 0, bottom: most(p.under.y - p.under.thick / 2 - p.to - m.below), side: 0 }
    return { top: 0, bottom: 0, side: 0 }
  }
  const para = (p: Para, { before = 0, after = 0, breakBefore, sect = '', floats = '', x = 0, right }: Spacing = {}) => {
    const { line } = lineOf(p)
    const frame = frameOf(p, x)
    const shade = p.shade && hex(p.shade.color)
    const inset = shade && p.shade && right ? Math.max(0, right - (p.shade.x + p.shade.w - frame.side)) : 0
    const edge = (side: string, space: number, sz: number, color: string) => `<w:${side} w:val="single" w:sz="${sz}" w:space="${space}" w:color="${color}"/>`
    const border = shade ? `<w:pBdr>${edge('top', frame.top, 2, shade)}${edge('left', frame.side, 2, shade)}${edge('bottom', frame.bottom, 2, shade)}${edge('right', frame.side, 2, shade)}</w:pBdr>` : p.under ? `<w:pBdr>${edge('bottom', frame.bottom, Math.max(2, Math.min(48, Math.round(p.under.thick * 8))), (p.under.color && hex(p.under.color)) || 'auto')}</w:pBdr>` : ''
    const left = p.list ? p.indent + p.list.hang : p.indent
    const first = p.list ? -p.list.hang : p.first
    const ind = left > 0.5 || first || inset > 0.5 ? `<w:ind w:left="${tw(left)}"${inset > 0.5 ? ` w:right="${tw(inset)}"` : ''}${first > 0 ? ` w:firstLine="${tw(first)}"` : first < 0 ? ` w:hanging="${tw(-first)}"` : ''}/>` : ''
    const jc = p.rtl ? { right: 'left', left: 'right', center: 'center', both: 'both' }[p.align] : p.align // Word turns left and right round for these
    return `<w:p><w:pPr>${p.heading ? `<w:pStyle w:val="Heading${p.heading}"/>` : ''}${breakBefore ? '<w:pageBreakBefore/>' : ''}${p.list ? `<w:numPr><w:ilvl w:val="${p.list.level}"/><w:numId w:val="${listId(p.list)}"/></w:numPr>` : ''}${border}${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}${p.tabs?.length ? `<w:tabs>${p.tabs.map((t) => `<w:tab w:val="${t.right ? 'right' : 'left'}" w:pos="${tw(t.at)}"/>`).join('')}</w:tabs>` : ''}${p.rtl ? '<w:bidi/>' : ''}<w:spacing w:before="${tw(before)}" w:after="${tw(after)}" w:line="${Math.round(line * 240)}" w:lineRule="auto"/>${ind}${jc !== 'left' ? `<w:jc w:val="${jc}"/>` : ''}${p.runs[0] ? look({ ...p.runs[0], link: undefined, shift: undefined, lined: undefined }) : ''}${sect}</w:pPr>${floats}${p.runs.map(words).join('')}</w:p>`
  }
  /** A paragraph with nothing in it, as low as can be: it holds a break, or keeps two tables apart. */
  const thin = ({ before = 0, breakBefore, sect = '', floats = '' }: Spacing = {}) => `<w:p><w:pPr>${breakBefore ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="${tw(before)}" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr>${sect}</w:pPr>${floats}</w:p>`

  // ---- Pictures ----
  let drawn = 0
  const graphic = (p: Picture) => `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${drawn}" name="Picture ${drawn}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${pictureId(p.key)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(p.w)}" cy="${emu(p.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`
  const inline = (p: Picture, left: number, right: number, { before = 0, breakBefore, sect = '' }: Spacing) => {
    drawn++
    const center = Math.abs((p.x + p.w / 2) - (left + right) / 2) < 6 && p.x - left > 8
    return `<w:p><w:pPr>${breakBefore ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="${tw(before)}" w:after="0" w:line="240" w:lineRule="auto"/>${center ? '<w:jc w:val="center"/>' : p.x - left > 1 ? `<w:ind w:left="${tw(p.x - left)}"/>` : ''}${sect}</w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(p.w)}" cy="${emu(p.h)}"/><wp:docPr id="${drawn}" name="Picture ${drawn}"/>${graphic(p)}</wp:inline></w:drawing></w:r></w:p>`
  }
  const floating = (p: Picture, behind: boolean) => {
    drawn++
    return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="${emu(6)}" distR="${emu(6)}" simplePos="0" relativeHeight="${drawn}" behindDoc="${behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(p.x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(p.y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(p.w)}" cy="${emu(p.h)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${behind ? '<wp:wrapNone/>' : '<wp:wrapSquare wrapText="bothSides"/>'}<wp:docPr id="${drawn}" name="Picture ${drawn}"/><wp:cNvGraphicFramePr/>${graphic(p)}</wp:anchor></w:drawing></w:r>`
  }

  /** A coloured box or a line behind the page's words. */
  const behind = (b: { x: number; y: number; w: number; h: number; color: string }) => {
    drawn++
    return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${drawn}" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(b.x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(b.y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(b.w)}" cy="${emu(b.h)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${drawn}" name="Background ${drawn}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(b.w)}" cy="${emu(b.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${hex(b.color) ?? 'FFFFFF'}"/></a:solidFill><a:ln><a:noFill/></a:ln></wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent></w:r>`
  }

  // ---- Tables ----
  const table = (t: Table, left: number) => {
    const wide = t.cols.reduce((a, b) => a + b, 0)
    const sizes = t.rows.flatMap((r) => r.cells.flatMap((c) => c?.paras.map((p) => p.runs[0]?.size ?? 10) ?? [])).sort((a, b) => a - b)
    const usual = Math.min(sizes[sizes.length >> 1] ?? 10, 11)
    const PAD = t.pad ?? (t.ruled ? 4 : 0)
    const drawn = (l: LineLook | null | undefined) => (l ? `w:val="single" w:sz="${Math.max(2, Math.min(24, Math.round(l.thick * 8)))}" w:space="0" w:color="${(l.color && hex(l.color)) || 'auto'}"` : 'w:val="nil"')
    const line = t.ruled && !t.edges ? drawn(t.line ?? { thick: 0.5 }) : 'w:val="nil"'
    const borders = (row: number, down: number) => (t.edges ? `<w:tcBorders><w:top ${drawn(t.edges[row])}/><w:bottom ${drawn(t.edges[row + down])}/></w:tcBorders>` : '')
    const cell = (c: Cell, col: number, y: number, h: number, row: number) => {
      const w = t.cols.slice(col, col + c.span).reduce((a, b) => a + b, 0)
      // Room for what is in it: a figure as wide as its cell must not break in two because the next font is a little wider.
      const need = Math.max(0, ...c.paras.filter((p) => p.from === p.to).map((p) => p.w * 1.03 + 1 + p.indent))
      const free = w - need - PAD
      const [ml, mr] = free >= PAD ? [PAD, PAD] : c.paras[0]?.align === 'right' ? [Math.max(0, free), Math.max(0, Math.min(PAD, w - need))] : [Math.max(0, Math.min(PAD, w - need)), Math.max(0, free)]
      const margins = free < PAD ? `<w:tcMar><w:left w:w="${tw(ml)}" w:type="dxa"/><w:right w:w="${tw(mr)}" w:type="dxa"/></w:tcMar>` : ''
      const lines = c.paras.map(lineOf)
      const [top, bottom] = c.paras.length ? [c.paras[0].from - lines[0].above - y, y + h - c.paras.at(-1)!.to - lines.at(-1)!.below] : [0, 0]
      const mid = c.paras.length && top > 3 && Math.abs(top - bottom) < Math.max(4, h * 0.14)
      let at = y
      const body = c.paras.map((p, i) => {
        // What stands at the top of its cell keeps its distance from the line above it, as far as there is room.
        const before = Math.max(0, i ? p.from - lines[i].above - at : mid ? 0 : Math.min(top, top + bottom))
        at = p.to + lines[i].below
        return para({ ...p, indent: p.align === 'left' && p.indent > PAD + 6 && !p.list ? p.indent - PAD : p.list ? Math.max(0, p.indent - PAD) : 0, first: 0, tabs: p.tabs?.map((t) => ({ ...t, at: t.right ? w - ml - mr : Math.max(1, t.at - ml) })) }, { before })
      })
      return `<w:tc><w:tcPr><w:tcW w:w="${tw(w)}" w:type="dxa"/>${c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : ''}${c.down > 1 ? '<w:vMerge w:val="restart"/>' : ''}${borders(row, c.down)}${c.fill && hex(c.fill) ? `<w:shd w:val="clear" w:color="auto" w:fill="${hex(c.fill)}"/>` : ''}${margins}${mid ? '<w:vAlign w:val="center"/>' : ''}</w:tcPr>${body.join('') || `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:rPr><w:sz w:val="${Math.round(usual * 2)}"/></w:rPr></w:pPr></w:p>`}</w:tc>`
    }
    let y = t.y
    const rows = t.rows.map((r) => {
      const at = y
      y += r.h
      const out: string[] = []
      for (let c = 0; c < t.cols.length; c++) {
        const mine = r.cells[c]
        if (mine) {
          const h = t.rows.slice(t.rows.indexOf(r), t.rows.indexOf(r) + mine.down).reduce((a, x) => a + x.h, 0)
          out.push(cell(mine, c, at, h, t.rows.indexOf(r)))
          c += mine.span - 1
          continue
        }
        // Under a cell that takes up several rows: Word wants it said again on each.
        const above = t.rows.slice(0, t.rows.indexOf(r)).findLast((x) => x.cells[c])?.cells[c]
        const span = above?.span ?? 1
        out.push(`<w:tc><w:tcPr><w:tcW w:w="${tw(t.cols.slice(c, c + span).reduce((a, b) => a + b, 0))}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}<w:vMerge/>${borders(t.rows.indexOf(r), 1)}</w:tcPr><w:p/></w:tc>`)
        c += span - 1
      }
      return `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${tw(Math.max(1, r.h))}" w:hRule="atLeast"/></w:trPr>${out.join('')}</w:tr>`
    })
    return `<w:tbl><w:tblPr><w:tblW w:w="${tw(wide)}" w:type="dxa"/><w:tblInd w:w="${tw(t.x - left)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} ${line}/>`).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${tw(PAD)}" w:type="dxa"/><w:right w:w="${tw(PAD)}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${t.cols.map((c) => `<w:gridCol w:w="${tw(c)}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`
  }

  // ---- Pages ----
  /** Where a block starts, with what is drawn round it. */
  const topOf = (b: Block, x: number, last?: Block | null) => (b.kind === 'para' ? b.from - lineOf(b).above - (goesOn(last, b) ? 0 : frameOf(b, x).top) : b.y)
  /** Paragraphs in one shaded box, which is drawn round them all. */
  const goesOn = (a: Block | null | undefined, b: Block | null | undefined) => a?.kind === 'para' && b?.kind === 'para' && !!a.shade && a.shade === b.shade
  interface Part {
    width: number
    height: number
    band: Band
    newPage: boolean
    top: number
    backs: NonNullable<PageModel['backs']>
  }
  const all: Part[] = pages.flatMap((p) => (p.bands.length ? p.bands : [{ columns: [{ x: 72, w: p.width - 144, blocks: [] }] }]).map((band, i) => ({ width: p.width, height: p.height, band, newPage: i === 0, backs: i === 0 ? (p.backs ?? []) : [], top: Math.min(...band.columns.flatMap((c) => c.blocks.map((b) => topOf(b, c.x))), Infinity) })))
  /** Stretches laid out alike are one section. */
  const alike = (a: Part, b: Part) => a.width === b.width && a.height === b.height && a.band.columns.length === 1 && b.band.columns.length === 1 && b.newPage
  const sections: Part[][] = []
  for (const p of all) {
    const last = sections[sections.length - 1]
    if (last && alike(last[last.length - 1], p)) last.push(p)
    else sections.push([p])
  }
  const headed = { header: header && Math.max(8, header.gap), footer: footer && Math.max(8, footer.gap) }
  let started = false
  /** How far down its page everything before has reached. */
  let reached = 0
  const body = sections.map((parts, k) => {
    const { width, height } = parts[0]
    const cols = parts[0].band.columns
    const onPage = parts.filter((p) => Number.isFinite(p.top))
    const left = Math.max(4, Math.min(...parts.map((p) => p.band.columns[0].x)))
    const right = Math.min(width - 4, Math.max(...parts.map((p) => p.band.columns.at(-1)!.x + p.band.columns.at(-1)!.w)) + (cols.length > 1 ? 0 : 2))
    const starts = parts[0].newPage
    const top = Math.max(8, Math.min(72, ...onPage.map((p) => p.top)))
    const lowest = Math.max(...parts.flatMap((p) => p.band.columns.flatMap((c) => c.blocks.map((b) => b.y + b.h))), 0)
    const bottom = Math.max(headed.footer ? headed.footer + 14 : 14, Math.min(54, height - lowest - 12))
    const xml: string[] = []
    parts.forEach((part) => {
      const from = part.newPage ? top : reached
      const ends = part.band.columns.map((col, c) => {
        // Where a picture stands beside writing, or under it, it floats; the rest follow one another.
        const inFlow: Block[] = []
        let floats = c === 0 ? part.backs.map(behind).join('') : ''
        for (const b of col.blocks) {
          const beside = b.kind === 'picture' ? col.blocks.filter((o) => o !== b && o.kind !== 'picture' && Math.min(o.y + o.h, b.y + b.h) - Math.max(o.y, b.y) > Math.min(o.h, b.h) * 0.4) : []
          if (b.kind === 'picture' && images[b.key] && beside.length) floats += floating(b, beside.some((o) => o.x < b.x + b.w - 4 && o.x + o.w > b.x + 4))
          else if (b.kind !== 'picture' || images[b.key]) inFlow.push(b)
        }
        let below = from
        let last: Block | null = null
        let breakBefore = part.newPage && started && parts.indexOf(part) > 0
        started = true
        if (floats || (breakBefore && !inFlow.length) || (c > 0 && inFlow[0]?.kind === 'table')) {
          xml.push(thin({ breakBefore, floats }))
          breakBefore = false
          below += 1
        }
        for (const b of inFlow) {
          const gap = Math.max(0, topOf(b, col.x, last) - below)
          if (b.kind === 'table') {
            if (breakBefore || last?.kind === 'table' || gap > 1.5 || !last) {
              xml.push(thin({ breakBefore, before: Math.max(0, gap - 1) }))
              below += Math.max(1, gap)
            }
            xml.push(table(b, col.x))
            below += b.h
          } else if (b.kind === 'picture') {
            xml.push(inline(b, col.x, col.x + col.w, { before: gap, breakBefore }))
            below += gap + b.h + 1
          } else {
            const [m, frame] = [lineOf(b), frameOf(b, col.x)]
            xml.push(para(b, { before: gap, breakBefore, x: col.x, right: col.x + col.w }))
            below += gap + (goesOn(last, b) ? 0 : frame.top) + m.above + b.to - b.from + m.below + (goesOn(b, inFlow[inFlow.indexOf(b) + 1]) ? 0 : frame.bottom) + (b.under?.thick ?? 0)
          }
          breakBefore = false
          last = b
        }
        if (c < part.band.columns.length - 1) xml.push('<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:br w:type="column"/></w:r></w:p>')
        return below
      })
      reached = Math.max(from, ...ends)
    })
    // What stands between this and columns further down the page goes above the break, so that they all start at one height.
    // After columns it goes below: above the break it would only make the last of them longer.
    const next = sections[k + 1]?.[0]
    const lead = cols.length === 1 && next && !next.newPage && Number.isFinite(next.top) ? Math.max(0, next.top - reached - 2) : 0
    reached += (lead ? lead + 1 : 0) + 1
    const refs = k === 0 ? `${header ? '<w:headerReference w:type="default" r:id="rHeader"/>' : ''}${footer ? '<w:footerReference w:type="default" r:id="rFooter"/>' : ''}` : ''
    // A little more width than the text needs, taken from the gaps: the same words can come out a hair wider in Word.
    const spare = cols.slice(1).map((c, i) => Math.min(4, Math.max(0, c.x - (cols[i].x + cols[i].w)) / 3))
    const gaps = cols.slice(1).map((c, i) => Math.max(0, c.x - (cols[i].x + cols[i].w)) - spare[i])
    const colsXml = cols.length > 1 ? `<w:cols w:num="${cols.length}" w:equalWidth="0">${cols.map((c, i) => `<w:col w:w="${tw(c.w + (spare[i] ?? 0))}"${i < gaps.length ? ` w:space="${tw(gaps[i])}"` : ''}/>`).join('')}</w:cols>` : '<w:cols w:space="720"/>'
    const sect = `<w:sectPr>${refs}<w:type w:val="${starts ? 'nextPage' : 'continuous'}"/><w:pgSz w:w="${tw(width)}" w:h="${tw(height)}"${width > height ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(top)}" w:right="${tw(width - right)}" w:bottom="${tw(bottom)}" w:left="${tw(left)}" w:header="${tw(headed.header ?? 24)}" w:footer="${tw(headed.footer ?? 24)}" w:gutter="0"/>${colsXml}${firstPlain && k === 0 ? '<w:titlePg/>' : ''}</w:sectPr>`
    return k === sections.length - 1 ? xml.join('') + (xml.at(-1)?.startsWith('<w:tbl>') ? thin() : '') + sect : xml.join('') + (lead ? thin({ before: lead }) : '') + thin({ sect }) // the last one can lose its spacing
  })

  parts['word/document.xml'] = `${XML}<w:document ${NS}><w:body>${body.join('')}</w:body></w:document>`
  const edge = (tag: 'hdr' | 'ftr', e: Edge) => `${XML}<w:${tag} ${NS}>${para({ ...e.para, heading: undefined, list: undefined })}</w:${tag}>`
  const edgeRels: Rel[] = []
  if (header) (parts['word/header1.xml'] = edge('hdr', header)), edgeRels.push({ id: 'rHeader', type: 'header', target: 'header1.xml' })
  if (footer) (parts['word/footer1.xml'] = edge('ftr', footer)), edgeRels.push({ id: 'rFooter', type: 'footer', target: 'footer1.xml' })
  // Links in a header or footer are looked up beside it, not beside the document.
  const outside = rels.filter((r) => r.outside)
  for (const r of edgeRels) if (outside.length) parts[`word/_rels/${r.target}.rels`] = relsXml(outside)
  parts['word/_rels/document.xml.rels'] = relsXml([...rels, ...edgeRels])
  parts['word/styles.xml'] = `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[1, 2, 3, 4, 5, 6].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`).join('')}</w:styles>`
  const marks = ['•', '◦', '▪']
  const level = (i: number, fmt: string, text: string) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`
  const nine = Array.from({ length: 9 }, (_, i) => i)
  parts['word/numbering.xml'] = `${XML}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${nine.map((i) => level(i, 'bullet', marks[i % 3])).join('')}</w:abstractNum>${['.', ')'].map((c, k) => `<w:abstractNum w:abstractNumId="${k + 1}"><w:multiLevelType w:val="hybridMultilevel"/>${nine.map((i) => level(i, 'decimal', `%${i + 1}${c}`)).join('')}</w:abstractNum>`).join('')}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${lists.map((l, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="${l.close === ')' ? 2 : 1}"/><w:lvlOverride w:ilvl="${l.level}"><w:startOverride w:val="${l.start}"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`
  parts['word/settings.xml'] = `${XML}<w:settings ${NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`
  parts['docProps/core.xml'] = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">${title ? `<dc:title>${esc(title)}</dc:title>` : ''}</cp:coreProperties>`
  const type = (part: string, name: string) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${name}+xml"/>`
  return pack({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${type('document', 'document.main')}${type('styles', 'styles')}${type('numbering', 'numbering')}${type('settings', 'settings')}${header ? type('header1', 'header') : ''}${footer ? type('footer1', 'footer') : ''}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': relsXml([{ id: 'r1', type: 'officeDocument', target: 'word/document.xml' }, { id: 'r2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]),
    ...parts,
  })
}
