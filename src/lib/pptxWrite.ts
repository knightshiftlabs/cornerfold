// Writes pages (pageModel.ts) as a PowerPoint presentation: a slide for each page, with every paragraph in a text box where
// it stood, real tables, and pictures. Slides are placed things, not flowing text, so unlike Word it can look like the page.
import { XML, esc, pack, relsXml, type Rel } from './ooxml'
import type { Image } from './docxWrite'
import type { Box } from './pageWalk'
import type { Cell, LineLook, PageModel, Para, Picture, Run, Table } from './pageModel'

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const EMPTY = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
/** What PowerPoint allows for a slide's sides, in points: 1 to 56 inches. */
const LEAST = 72
const MOST = 4032
const emu = (pt: number) => Math.round(pt * 12700)
const hex = (c: string | undefined) => (c && /^#([0-9a-f]{6})$/i.exec(c)?.[1].toUpperCase()) || undefined
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(n)))

export interface PptxInput {
  pages: PageModel[]
  images: Record<string, Image>
  title?: string
}

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Plain"><a:themeElements><a:clrScheme name="Plain"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>${['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'].map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`).join('')}<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Plain">${['major', 'minor'].map((k) => `<a:${k}Font><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:${k}Font>`).join('')}</a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${'<a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`

/** The size most pages have; the others are fitted on to it, since a presentation has one size for all its slides. */
function slideSize(pages: readonly PageModel[]): [number, number] {
  const count = new Map<string, number>()
  for (const p of pages) count.set(`${Math.round(p.width)}x${Math.round(p.height)}`, (count.get(`${Math.round(p.width)}x${Math.round(p.height)}`) ?? 0) + 1)
  const [usual] = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))
  const { width, height } = pages.find((p) => `${Math.round(p.width)}x${Math.round(p.height)}` === usual)!
  const by = Math.min(1, MOST / width, MOST / height)
  return [Math.max(LEAST, width * by), Math.max(LEAST, height * by)]
}

/** Words set far apart on one line, such as the labels under a chart, each in a place of their own: `left` is where tabs count from. */
function apart(p: Para, left: number): Para[] {
  if (!p.tabs?.length) return [p]
  const tabs = p.tabs.map((t) => ({ ...t, at: t.at + left - p.x }))
  if (Math.abs(p.to - p.from) >= 1 || p.list || p.rtl) return [{ ...p, tabs }]
  const pieces: Run[][] = [[]]
  for (const r of p.runs)
    r.text.split('\t').forEach((text, i) => {
      if (i) pieces.push([])
      if (text) pieces.at(-1)!.push({ ...r, text })
    })
  if (pieces.length > tabs.length + 1) return [{ ...p, tabs }]
  return pieces.flatMap((runs, i) => {
    if (!runs.length) return []
    const tab = tabs[i - 1]
    const w = runs.reduce((n, r) => n + r.text.length * r.size * 0.5, 0)
    const x = tab ? p.x + tab.at - (tab.right ? w : 0) : p.x
    return [{ ...p, runs, x, w, first: 0, align: tab?.right ? ('right' as const) : ('left' as const), tabs: undefined, ...(i ? { under: undefined, shade: undefined } : {}) }]
  })
}

export function writePptx({ pages, images, title }: PptxInput): Uint8Array {
  const parts: Record<string, string | Uint8Array> = {}
  const media = new Map<string, string>()
  const mediaOf = (key: string) => {
    let name = media.get(key)
    if (!name) {
      media.set(key, (name = `image${media.size + 1}.${images[key].type}`))
      parts[`ppt/media/${name}`] = images[key].bytes
    }
    return name
  }
  const [width, height] = slideSize(pages)

  const slide = (page: PageModel, at: number) => {
    const rels: Rel[] = [{ id: 'rLayout', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }]
    const known = new Map<string, string>()
    const relId = (type: string, target: string, outside = false) => {
      const key = `${type} ${target}`
      if (!known.has(key)) {
        known.set(key, `r${known.size + 1}`)
        rels.push({ id: known.get(key)!, type, target, outside })
      }
      return known.get(key)!
    }
    const by = Math.min(width / page.width, height / page.height)
    const [dx, dy] = [(width - page.width * by) / 2, (height - page.height * by) / 2]
    let id = 1
    const place = (b: Box, tag = 'a') => `<${tag}:xfrm><a:off x="${emu(dx + b.x * by)}" y="${emu(dy + b.y * by)}"/><a:ext cx="${Math.max(1, emu(b.w * by))}" cy="${Math.max(1, emu(b.h * by))}"/></${tag}:xfrm>`
    const solid = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`

    const run = (r: Run) => {
      const face = r.font ? `<a:latin typeface="${esc(r.font)}"/><a:cs typeface="${esc(r.font)}"/>` : ''
      const color = hex(r.color)
      const props = `lang="en-US" sz="${clamp(r.size * by * 100, 100, 400_000)}"${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''}${r.lined === 'under' ? ' u="sng"' : ''}${r.lined === 'through' ? ' strike="sngStrike"' : ''}${r.shift ? ` baseline="${r.shift === 'up' ? 30_000 : -25_000}"` : ''}`
      const link = r.link ? `<a:hlinkClick r:id="${relId('hyperlink', r.link, true)}"/>` : ''
      return `<a:r><a:rPr ${props}>${color ? solid(color) : ''}${face}${link}</a:rPr><a:t>${esc(r.text)}</a:t></a:r>`
    }
    const para = (p: Para, exact: boolean) => {
      const align = { left: 'l', center: 'ctr', right: 'r', both: 'just' }[p.align]
      const hang = p.list?.hang ?? 0
      const left = hang || Math.max(0, -p.first)
      const first = p.list ? -hang : p.first
      const size = Math.max(...p.runs.map((r) => r.size), 1)
      const bullet = !p.list ? '<a:buNone/>' : p.list.ordered ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabic${p.list.close === ')' ? 'ParenR' : 'Period'}" startAt="${clamp(p.list.n, 1, 32_767)}"/>` : '<a:buFont typeface="Arial"/><a:buChar char="•"/>'
      const lines = exact ? `<a:lnSpc><a:spcPts val="${clamp(Math.max(p.lead, size) * by * 100, 100, 158_400)}"/></a:lnSpc>` : ''
      const tabs = p.tabs?.length ? `<a:tabLst>${p.tabs.map((t) => `<a:tab pos="${emu(t.at * by)}" algn="${t.right ? 'r' : 'l'}"/>`).join('')}</a:tabLst>` : ''
      return `<a:p><a:pPr marL="${clamp(emu(left * by), 0, 51_206_400)}" indent="${clamp(emu(first * by), -51_206_400, 51_206_400)}" algn="${align}"${p.rtl ? ' rtl="1"' : ''}>${lines}<a:spcBef><a:spcPts val="0"/></a:spcBef>${bullet}${tabs}</a:pPr>${p.runs.map(run).join('')}</a:p>`
    }
    const rect = (b: Box & { color: string }) => {
      const c = hex(b.color)
      return c ? `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place(b)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid(c)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>` : ''
    }
    let titled = false
    const box = (p: Para, right: number) => {
      const size = Math.max(...p.runs.map((r) => r.size), 1)
      const single = Math.abs(p.to - p.from) < 1
      const lead = single ? size * 1.2 : Math.max(p.lead, size)
      // PowerPoint puts four fifths of a line above its foot.
      const y = p.from - lead * 0.8
      const h = p.to - p.from + lead
      // Its letters may be a little wider than the page's, so a line by itself never wraps and has room to spare, and the rest get some.
      const spare = single ? p.w * 0.08 + size : 0
      const x = p.align === 'left' || p.align === 'both' ? p.x - (p.list || single ? 0 : Math.max(0, p.first)) : p.x - spare / (p.align === 'center' ? 2 : 1)
      const w = p.align === 'left' && !single ? Math.max(p.w, Math.min(right - x, p.w * 1.03 + 2)) : p.w + spare + (p.align === 'both' ? 0.5 : 0)
      const head = p.heading && !titled ? ((titled = true), '<p:ph type="title"/>') : ''
      const under = p.under ? rect({ x: p.x, y: p.under.y - p.under.thick / 2, w: Math.max(p.w, right - p.x), h: Math.max(0.25, p.under.thick), color: p.under.color ?? '#000000' }) : ''
      return `${p.shade ? rect(p.shade) : ''}${under}<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="${head ? 'Title' : 'Text'} ${id}"/><p:cNvSpPr${head ? '' : ' txBox="1"'}/><p:nvPr>${head}</p:nvPr></p:nvSpPr><p:spPr>${place({ x, y, w, h })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${single && !p.list ? 'none' : 'square'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${para(single && !p.list ? { ...p, first: 0, lead } : { ...p, lead }, true)}</p:txBody></p:sp>`
    }
    const picture = (p: Picture) => (images[p.key] ? `<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Picture ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relId('image', `../media/${mediaOf(p.key)}`)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${place(p)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` : '')

    const table = (t: Table) => {
      const line = (side: string, l: LineLook | null | undefined) => (l ? `<a:${side} w="${clamp(emu(Math.max(0.25, l.thick) * by), 1, 20_116_800)}">${solid(hex(l.color) ?? '000000')}</a:${side}>` : `<a:${side} w="0"><a:noFill/></a:${side}>`)
      const look = t.line ?? { thick: 0.5 }
      const pad = Math.max(1, Math.min(t.pad ?? 4, 12))
      const cell = (c: Cell, r: number) => {
        const across = t.ruled ? (t.lines === 'rows' ? null : look) : null
        const above = !t.ruled ? null : t.edges ? t.edges[r] : look
        const below = !t.ruled ? null : t.edges ? t.edges[r + c.down] : look
        const fill = hex(c.fill)
        const props = `<a:tcPr marL="${emu(pad * by)}" marR="${emu(pad * by)}" marT="${emu(1.5 * by)}" marB="${emu(1.5 * by)}" anchor="ctr">${line('lnL', across)}${line('lnR', across)}${line('lnT', above)}${line('lnB', below)}${fill ? solid(fill) : '<a:noFill/>'}</a:tcPr>`
        const body = c.paras.length ? c.paras.map((p) => para({ ...p, first: 0, indent: 0 }, false)).join('') : '<a:p><a:endParaRPr lang="en-US" sz="600"/></a:p>'
        return `<a:tc${c.span > 1 ? ` gridSpan="${c.span}"` : ''}${c.down > 1 ? ` rowSpan="${c.down}"` : ''}><a:txBody><a:bodyPr/><a:lstStyle/>${body}</a:txBody>${props}</a:tc>`
      }
      // A place taken up by a wider or taller cell still has to be there, and say by which way it is covered.
      const covered = (r: number, c: number) => {
        let [wide, tall] = [false, false]
        for (let i = 0; i <= r; i++)
          for (let k = 0; k <= c; k++) {
            const by1 = t.rows[i].cells[k]
            if (!by1 || i + by1.down <= r || k + by1.span <= c) continue
            wide ||= k < c
            tall ||= i < r
          }
        return `<a:tc${wide ? ' hMerge="1"' : ''}${tall ? ' vMerge="1"' : ''}><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></a:txBody><a:tcPr/></a:tc>`
      }
      return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${place(t, 'p')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid>${t.cols.map((w) => `<a:gridCol w="${Math.max(1, emu(w * by))}"/>`).join('')}</a:tblGrid>${t.rows.map((r, i) => `<a:tr h="${Math.max(1, emu(r.h * by))}">${t.cols.map((_, k) => (r.cells[k] ? cell(r.cells[k]!, i) : covered(i, k))).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
    }

    const blocks = page.bands.flatMap((b) => b.columns.flatMap((c) => c.blocks.flatMap((x) => (x.kind === 'para' ? apart(x, c.x) : [x]).map((y) => ({ x: y, right: c.x + c.w })))))
    // Pictures first, so that words written over one stay on top of it.
    const shapes = [
      ...(page.backs ?? []).map(rect),
      ...blocks.map(({ x }) => (x.kind === 'picture' ? picture(x) : '')),
      ...blocks.map(({ x, right }) => (x.kind === 'para' ? box(x, right) : x.kind === 'table' ? table(x) : '')),
    ].join('')
    parts[`ppt/slides/slide${at}.xml`] = `${XML}<p:sld ${NS}><p:cSld><p:spTree>${EMPTY}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
    parts[`ppt/slides/_rels/slide${at}.xml.rels`] = relsXml(rels)
  }
  pages.forEach((p, i) => slide(p, i + 1))

  const size = [emu(width), emu(height)]
  const heading = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(size[0] * 0.06)}" y="${Math.round(size[1] * 0.05)}"/><a:ext cx="${Math.round(size[0] * 0.88)}" cy="${Math.round(size[1] * 0.12)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr anchor="t"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>`
  const levels = Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="0" indent="0" algn="l"><a:buNone/><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${i + 1}pPr>`).join('')
  parts['ppt/slideMasters/slideMaster1.xml'] = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY}${heading}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rLayout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${levels}</p:titleStyle><p:bodyStyle>${levels}</p:bodyStyle><p:otherStyle>${levels}</p:otherStyle></p:txStyles></p:sldMaster>`
  parts['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = relsXml([{ id: 'rLayout', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }, { id: 'rTheme', type: 'theme', target: '../theme/theme1.xml' }])
  parts['ppt/slideLayouts/slideLayout1.xml'] = `${XML}<p:sldLayout ${NS} type="titleOnly" preserve="1"><p:cSld name="Page"><p:spTree>${EMPTY}${heading}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
  parts['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = relsXml([{ id: 'rMaster', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }])
  parts['ppt/theme/theme1.xml'] = THEME
  parts['ppt/presentation.xml'] = `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rMaster"/></p:sldMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rS${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${size[0]}" cy="${size[1]}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
  parts['ppt/_rels/presentation.xml.rels'] = relsXml([{ id: 'rMaster', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' }, ...pages.map((_, i) => ({ id: `rS${i + 1}`, type: 'slide', target: `slides/slide${i + 1}.xml` })), { id: 'rTheme', type: 'theme', target: 'theme/theme1.xml' }])
  parts['docProps/core.xml'] = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title ?? '')}</dc:title></cp:coreProperties>`
  const root = relsXml([{ id: 'rDoc', type: 'officeDocument', target: 'ppt/presentation.xml' }, { id: 'rCore', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }])
  const P = 'application/vnd.openxmlformats-officedocument.presentationml'
  const types = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${[['ppt/presentation.xml', `${P}.presentation.main+xml`], ['ppt/slideMasters/slideMaster1.xml', `${P}.slideMaster+xml`], ['ppt/slideLayouts/slideLayout1.xml', `${P}.slideLayout+xml`], ['ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'], ['docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'], ...pages.map((_, i) => [`ppt/slides/slide${i + 1}.xml`, `${P}.slide+xml`])].map(([n, t]) => `<Override PartName="/${n}" ContentType="${t}"/>`).join('')}</Types>`
  return pack({ '[Content_Types].xml': types, '_rels/.rels': root, ...parts })
}
