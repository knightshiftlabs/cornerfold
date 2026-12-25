// Reads one page of a PDF into plain parts: words with their look, lines, boxes and pictures (see pageModel.ts for what
// is made of them). Works on a pdf.js page, in a browser or not.
import type { PDFPageProxy } from 'pdfjs-dist'
import type { Mark } from './actualText'
import { isJoined } from './joined'
import { say } from './said'
import { lookAt, type PageParts, type Word } from './pageModel'
import { walkPage, type Box, type Walked } from './pageWalk'

export interface Tag {
  role?: string
  type?: string
  id?: string
  alt?: string
  children?: Tag[]
}
export interface ReadPage extends PageParts {
  walked: Walked
  /** How far the page was turned to read it, when nearly all of it is written sideways. */
  rotation: number
  /** Words written up or down the page, or at a slant, in the order they were drawn: not among `words`. */
  turned: string[]
  /** What a tagged file says its parts are. */
  tree?: Tag | null
  /** Where the signs of a formula stand: big brackets, roots and the like, which come from fonts of their own. */
  signs: Box[]
  /** Signs whose font doesn't say which letters they are, so they had to be left out. */
  unread: number
  /** Every word is one laid unseen over a picture, as in a scan that has been read. */
  hidden: boolean
}

const ENDING = /(?:Bold|Italic|Oblique|Regular|Roman|Medium|Light|Semi[Bb]old|Demi|Black|Heavy|Book|It|PS|MT|[-,_])$/
/** The family a PDF's font name stands for, as Word knows it: without the letters that mark a partial font, or its weight. */
export function familyOf(name: string): string {
  let plain = name.slice(0, 120).replace(/^[A-Z]{6}\+/, '')
  // One ending at a time: as one expression, a name made of thousands of them would take for ever to give up on.
  for (let end = ENDING.exec(plain); end && end.index > 0; end = ENDING.exec(plain)) plain = plain.slice(0, end.index)
  const known: [RegExp, string][] = [
    [/^(Helvetica|Arial|Liberation ?Sans|Nimbus ?Sans)/i, 'Arial'],
    [/^(Times|Liberation ?Serif|Nimbus ?Roman)/i, 'Times New Roman'],
    [/^(Courier|Liberation ?Mono|Nimbus ?Mono)/i, 'Courier New'],
    [/^Carlito/i, 'Calibri'],
    [/^Caladea/i, 'Cambria'],
    [/^(CMR|CMBX|CMTI|CMSL|SFRM|LMRoman|CMCSC)/, 'Cambria'],
    [/^(CMTT|SFTT|LMMono)/, 'Courier New'],
    [/^(CMSS|SFSS|LMSans)/, 'Arial'],
  ]
  const hit = known.find(([re]) => re.test(plain))
  if (hit) return hit[1]
  // "TrebuchetMS" and "SegoeUI" are written apart in Word.
  return plain.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim() || 'Calibri'
}

/** How far to turn a page, clockwise, so that most of its words are level: 0 unless nearly all are written one other way. */
function turnOf(items: readonly { str?: string; transform: number[] }[], v: readonly number[]): number {
  const ways = [0, 0, 0, 0]
  let all = 0
  for (const i of items) {
    if (!i.str?.trim()) continue
    const [a, b] = i.transform
    const quarter = (Math.atan2(a * v[1] + b * v[3], a * v[0] + b * v[2]) * 2) / Math.PI
    all += i.str.trim().length
    if (Math.abs(quarter - Math.round(quarter)) < 0.04) ways[(Math.round(quarter) + 4) % 4] += i.str.trim().length
  }
  const most = ways.indexOf(Math.max(...ways))
  return most && ways[most] > all * 0.7 ? (4 - most) * 90 : 0
}

// eslint-disable-next-line no-control-regex
const UNREAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/g

/** `marks` gives what the file says its writing says, and is asked only when a page has a script that needs it. */
export async function readParts(page: PDFPageProxy, OPS: Record<string, number>, marks?: () => Promise<Mark[] | null>): Promise<ReadPage> {
  const steps = await page.getOperatorList()
  const content = await page.getTextContent({ includeMarkedContent: true })
  let items = content.items as unknown as { type?: string; id?: string; str?: string; dir?: string; transform: number[]; width: number; fontName: string }[]
  if (marks && isJoined(items)) {
    const known = await marks()
    items = (known && say(items, known)) || items
  }
  const rotation = (page.rotate + turnOf(items, page.getViewport({ scale: 1 }).transform)) % 360
  const vp = page.getViewport({ scale: 1, rotation })
  const font = (id: string) => {
    try {
      return page.commonObjs.has(id) ? (page.commonObjs.get(id) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean; fontMatrix?: number[]; vertical?: boolean } | null) : null
    } catch {
      return null
    }
  }
  const walked = walkPage(steps, OPS, vp.transform, (id) => font(id)?.fontMatrix?.[0] ?? 0.001)
  const roles = new Map<string, string>()
  const tree = (await page.getStructTree().catch(() => null)) as Tag | null
  const mark = (t: Tag, role: string | undefined) => {
    if (t.type === 'content') return void (t.id && role && roles.set(t.id, role))
    for (const c of t.children ?? []) mark(c, /^(H[1-6]|P|LI|TD|TH|Caption|Title)$/.test(t.role ?? '') ? t.role : role)
  }
  if (tree) mark(tree, undefined)
  const links = ((await page.getAnnotations({ intent: 'display' }).catch(() => [])) as { subtype?: string; url?: string; rect?: number[] }[])
    .filter((a) => a.subtype === 'Link' && a.url && /^(https?|mailto|tel):/i.test(a.url) && a.rect)
    .map((a) => {
      const [x1, y1] = vp.convertToViewportPoint(a.rect![0], a.rect![1])
      const [x2, y2] = vp.convertToViewportPoint(a.rect![2], a.rect![3])
      return { url: a.url!, l: Math.min(x1, x2), r: Math.max(x1, x2), t: Math.min(y1, y2), b: Math.max(y1, y2) }
    })

  const look = lookAt(walked.spots)
  const [seen, unseen]: Word[][] = [[], []]
  const signs: Box[] = []
  const blanks: Box[] = []
  const turned: string[] = []
  let aside = false
  let unread = 0
  const open: (string | undefined)[] = []
  const looks = new Map<string, { font: string; bold: boolean; italic: boolean; sign: boolean }>()
  for (const i of items) {
    if (i.type?.startsWith('beginMarkedContent')) open.push(i.id ?? undefined)
    else if (i.type === 'endMarkedContent') open.pop()
    if (!i.str?.trim()) continue
    const [a, b, c, d, e, f] = i.transform
    const v = vp.transform
    const [dx, dy] = [a * v[0] + b * v[2], a * v[1] + b * v[3]]
    if (Math.abs(dy) > Math.abs(dx) * 0.05 || dx < 0) {
      if (aside) turned[turned.length - 1] += ` ${i.str.trim()}`
      else turned.push(i.str.trim())
      aside = true
      continue
    }
    aside = false
    const [x, y] = [e * v[0] + f * v[2] + v[4], e * v[1] + f * v[3] + v[5]]
    if (!looks.has(i.fontName)) {
      const known = font(i.fontName)
      const name = known?.name ?? ''
      looks.set(i.fontName, { font: familyOf(name), bold: !!known?.bold || !!known?.black || /bold|black|heavy|CMBX/i.test(name), italic: !!known?.italic || /italic|oblique|CMTI|CMMI/i.test(name), sign: /CMEX|MSBM|_Size\d|Size\dSym|esint/i.test(name) })
    }
    const spot = look(x, y, i.width)
    const middle = x + i.width / 2
    const size = Math.hypot(c, d)
    const link = links.find((l) => middle > l.l && middle < l.r && y - size * 0.3 > l.t && y - size * 0.3 < l.b)?.url
    const { sign, ...style } = looks.get(i.fontName)!
    if (sign) signs.push({ x, y: y - size * 1.2, w: Math.max(4, i.width), h: size * 2.4 })
    const color = spot && spot.color !== '#000000' ? spot.color : undefined
    // Some fonts give no letters for their signs, only numbers that no text uses.
    const str = i.str.replace(UNREAD, '')
    if (!str.trim()) {
      if (!sign) blanks.push({ x, y: y - size * 0.7, w: i.width, h: size * 0.76 })
      continue
    }
    // Letters drawn narrower or wider than they are; and Courier, which stands in for fonts of all widths.
    const n = [...str].length
    const stretch = Math.round((style.font === 'Courier New' && n > 1 ? i.width / (n * size * 0.6) : Math.abs(dx) / size) * 100)
    ;(spot?.hidden ? unseen : seen).push({ str, x, y, width: i.width, size, ...style, color, link, rtl: i.dir === 'rtl' || undefined, role: roles.get(open.filter(Boolean).at(-1) ?? ''), id: open.filter(Boolean).at(-1), ...(Math.abs(stretch - 100) > 4 && stretch > 30 && stretch < 300 ? { stretch } : {}) })
  }
  const marked = new Set<Box>()
  // Unseen words stand for the picture under them (a scan that was read, or writing the device drew).
  const inside = (w: Word, p: Box) => w.x + w.width / 2 > p.x && w.x + w.width / 2 < p.x + p.w && w.y - w.size * 0.3 > p.y && w.y - w.size * 0.3 < p.y + p.h
  const words = [...seen, ...unseen.filter((w) => !seen.some((s) => Math.abs(s.y - w.y) < 2 && s.x < w.x + w.width && s.x + s.width > w.x))]
  // Web pages draw the round marks of a list instead of writing them.
  const drawn = walked.shapes.filter((s) => s.w > 1.2 && s.w < 8 && s.h > 1.2 && s.h < 8 && Math.abs(s.w - s.h) < 1.5)
  const dots = [...drawn, ...blanks]
  if (dots.length < 2000)
    for (const d of dots) {
      const first = words.filter((w) => w.str !== '•' && w.x > d.x + d.w && w.x - d.x - d.w < 26 && Math.abs(w.y - w.size * 0.32 - (d.y + d.h / 2)) < w.size * 0.3).sort((a, b) => a.x - b.x)[0]
      if (first && !words.some((w) => w.y === first.y && w.x < d.x && w.x + w.width > d.x - 30)) words.push({ ...first, str: '•', x: d.x, width: d.w, link: undefined }), marked.add(d)
    }
  unread += blanks.filter((b) => !marked.has(b)).length
  const pictures = walked.pictures.filter((p) => p.w > 6 && p.h > 6 && !unseen.some((w) => inside(w, p))).map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h, key: String(p.at) }))
  return { width: vp.width, height: vp.height, words, rules: walked.rules, fills: walked.fills, pictures, walked: { ...walked, shapes: walked.shapes.filter((s) => !marked.has(s)) }, signs, rotation, turned, tree, unread, hidden: !seen.length && unseen.length > 0 }
}
