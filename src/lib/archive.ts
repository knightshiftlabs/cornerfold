// Makes a PDF for archiving: PDF/A-2b (ISO 19005-2), which promises the file will look the same in many years, on any
// machine. So everything it needs must be inside it: fonts above all, and what its colours mean. What can be put right
// in place is; the pages where that can't be done safely are named, to be put in as pictures with their words over them
// (archiveRun.ts). Runs in the export engine.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import { tokens } from './actualText'
import { contentText } from './leftOut'
import { esc } from './ooxml'

export type Face = `${'sans' | 'serif' | 'mono'}${'' | 'B' | 'I' | 'BI'}`
/** The stand-ins for fonts every program used to be sure to have: as wide, letter by letter, as Helvetica, Times and Courier. */
export const FACE_FILES: Record<Face, string> = {
  sans: 'LiberationSans-Regular.ttf', sansB: 'LiberationSans-Bold.ttf', sansI: 'LiberationSans-Italic.ttf', sansBI: 'LiberationSans-BoldItalic.ttf',
  serif: 'FoxitSerif.pfb', serifB: 'FoxitSerifBold.pfb', serifI: 'FoxitSerifItalic.pfb', serifBI: 'FoxitSerifBoldItalic.pfb',
  mono: 'FoxitFixed.pfb', monoB: 'FoxitFixedBold.pfb', monoI: 'FoxitFixedItalic.pfb', monoBI: 'FoxitFixedBoldItalic.pfb',
} // prettier-ignore

/** Why a page can't be kept as it is. */
export type Reason = 'font' | 'colour' | 'other'
export type Archived = { status: 'ok'; bytes: Uint8Array } | { status: 'fonts'; faces: Face[] } | { status: 'pictures'; pages: { index: number; why: Reason }[] } | { status: 'size' }

const N = PDFName.of
const MOST_CONTENT = 32 * 1024 * 1024
const OPERATORS = new Set("b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K k l m M MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' \"".split(' '))

/** Code by code what each letter is called, in the encoding Windows gave PDFs. */
const WINDOWS: Record<number, string> = (() => {
  const names = 'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde'.split(' ')
  const high = 'Euro - quotesinglbase florin quotedblbase ellipsis dagger daggerdbl circumflex perthousand Scaron guilsinglleft OE - Zcaron - - quoteleft quoteright quotedblleft quotedblright bullet endash emdash tilde trademark scaron guilsinglright oe - zcaron Ydieresis space exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot hyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis'.split(' ')
  const out: Record<number, string> = {}
  names.forEach((n, i) => (out[32 + i] = n))
  high.forEach((n, i) => n !== '-' && (out[128 + i] = n))
  return out
})()
/** Where the encoding a font has when it names none (Adobe's own) differs, for the signs still met in it. */
const STANDARD: Record<number, string> = { ...Object.fromEntries(Object.entries(WINDOWS).filter(([c]) => Number(c) < 127)), 39: 'quoteright', 96: 'quoteleft', 161: 'exclamdown', 162: 'cent', 163: 'sterling', 165: 'yen', 167: 'section', 169: 'quotesingle', 170: 'quotedblleft', 171: 'guillemotleft', 172: 'guilsinglleft', 173: 'guilsinglright', 174: 'fi', 175: 'fl', 177: 'endash', 178: 'dagger', 179: 'daggerdbl', 180: 'periodcentered', 182: 'paragraph', 183: 'bullet', 184: 'quotesinglbase', 185: 'quotedblbase', 186: 'quotedblright', 187: 'guillemotright', 188: 'ellipsis', 189: 'perthousand', 191: 'questiondown', 208: 'emdash' }
/** The few letters the stand-ins lack, or have at another width. */
const LACKS = { sans: new Set(['Ydieresis', 'macron', 'plusminus', 'mu', 'divide']), other: new Set(['Euro', 'Ydieresis', 'twosuperior', 'threesuperior', 'onesuperior']) }

const familyOf = (name: string): Face | null => {
  const plain = name.replace(/^[A-Z]{6}\+/, '').replace(/[ _-]/g, '')
  const kind = /^(Helvetica|Arial)(?!Narrow|Neue|Black|Rounded|Unicode|Condensed)/i.test(plain) ? 'sans' : /^Times(NewRoman|Roman|$|[,B-I])/i.test(plain) ? 'serif' : /^Courier/i.test(plain) ? 'mono' : null
  return kind && (`${kind}${/bold/i.test(plain) ? 'B' : ''}${/italic|oblique/i.test(plain) ? 'I' : ''}` as Face)
}
const STANDARD_NAMES: Record<Face, string> = { sans: 'Helvetica', sansB: 'Helvetica-Bold', sansI: 'Helvetica-Oblique', sansBI: 'Helvetica-BoldOblique', serif: 'Times-Roman', serifB: 'Times-Bold', serifI: 'Times-Italic', serifBI: 'Times-BoldItalic', mono: 'Courier', monoB: 'Courier-Bold', monoI: 'Courier-Oblique', monoBI: 'Courier-BoldOblique' }

class Cannot extends Error {
  constructor(readonly why: Reason) {
    super()
  }
}
interface StandIn {
  face: Face
  /** The codes used, and what each stands for. */
  codes: Map<number, string>
}

/** The colours of screens, as a profile: what red, green and blue are, and how brightness goes up (IEC 61966-2-1). */
export function srgbProfile(): Uint8Array {
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0))
  const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
  const fixed = (n: number) => u32(Math.round(n * 65536) >>> 0)
  const xyz = (x: number, y: number, z: number) => [...text('XYZ '), ...u32(0), ...fixed(x), ...fixed(y), ...fixed(z)]
  const curve = Array.from({ length: 1024 }, (_, i) => {
    const v = i / 1023
    const n = Math.round((v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * 65535)
    return [n >> 8, n & 255]
  }).flat()
  const name = 'sRGB IEC61966-2.1'
  const tags: [string, number[]][] = [
    ['desc', [...text('desc'), ...u32(0), ...u32(name.length + 1), ...text(name), 0, ...u32(0), ...u32(0), 0, 0, 0, ...new Array(67).fill(0)]],
    ['cprt', [...text('text'), ...u32(0), ...text('No copyright, use freely'), 0]],
    ['wtpt', xyz(0.9642, 1, 0.8249)],
    ['rXYZ', xyz(0.43607, 0.22249, 0.01392)],
    ['gXYZ', xyz(0.38515, 0.71687, 0.09708)],
    ['bXYZ', xyz(0.14307, 0.06061, 0.7141)],
    ['TRC', [...text('curv'), ...u32(0), ...u32(1024), ...curve]],
  ]
  const list: [string, number, number][] = []
  const body: number[] = []
  const start = 128 + 4 + 9 * 12
  for (const [tag, bytes] of tags) {
    const at = start + body.length
    for (const t of tag === 'TRC' ? ['rTRC', 'gTRC', 'bTRC'] : [tag]) list.push([t, at, bytes.length])
    body.push(...bytes)
    while (body.length % 4) body.push(0)
  }
  const size = start + body.length
  const head = [...u32(size), ...u32(0), ...u32(0x02100000), ...text('mntrRGB XYZ '), 7, 0xce, 0, 2, 0, 9, 0, 6, 0, 49, 0, 0, ...text('acsp'), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...fixed(0.9642), ...fixed(1), ...fixed(0.8249)]
  while (head.length < 128) head.push(0)
  return Uint8Array.from([...head, ...u32(list.length), ...list.flatMap(([t, at, n]) => [...text(t), ...u32(at), ...u32(n)]), ...body])
}

/** Makes `doc` a PDF/A-2b, or says which pages have to become pictures first, or which stand-in fonts are needed. */
export async function toArchive(doc: PDFDocument, fonts: Partial<Record<Face, Uint8Array>>, id: string): Promise<Archived> {
  const { context } = doc
  const at = (o: PDFObject | undefined) => (o instanceof PDFRef ? context.lookup(o) : o)
  const name = (o: PDFObject | undefined) => ((o = at(o)), o instanceof PDFName ? o.decodeText() : '')
  const number = (o: PDFObject | undefined) => ((o = at(o)), o instanceof PDFNumber ? o.asNumber() : undefined)
  const list = (o: PDFObject | undefined) => ((o = at(o)), o instanceof PDFArray ? o.asArray() : [])
  const dict = (o: PDFObject | undefined) => ((o = at(o)), o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined)
  const drop = (d: PDFDict, ...keys: string[]) => keys.forEach((k) => d.delete(N(k)))

  const standIns = new Map<PDFDict, StandIn>()
  /** Parts gone through already, so that one shared by a thousand pages is read once; with what was wrong with it. */
  const seen = new Map<PDFObject, Reason | null>()
  const once = (o: PDFObject, check: () => void) => {
    const known = seen.get(o)
    if (known) throw new Cannot(known)
    if (known === null) return
    seen.set(o, null)
    try {
      check()
    } catch (e) {
      seen.set(o, e instanceof Cannot ? e.why : 'other')
      throw e
    }
  }

  const colour = (o: PDFObject | undefined, deep = 0): void => {
    const c = at(o)
    if (deep > 6) throw new Cannot('colour')
    if (c instanceof PDFName) {
      if (/^(DeviceCMYK|CMYK)$/.test(c.decodeText())) throw new Cannot('colour')
      return
    }
    const parts = list(c)
    const kind = name(parts[0])
    if (kind === 'Indexed' || kind === 'I' || kind === 'Pattern') colour(parts[1], deep + 1)
    else if (kind === 'Separation' || kind === 'DeviceN') colour(parts[2], deep + 1)
    else if (kind === 'ICCBased') {
      const p = at(parts[1])
      if (!(p instanceof PDFStream)) throw new Cannot('colour')
      drop(p.dict, 'Alternate') // only looked at by programs that can't read the profile
      const bytes = plain(p)
      const [major, count] = [bytes[8], { 'GRAY': 1, 'RGB ': 3, 'CMYK': 4, 'Lab ': 3 }[String.fromCharCode(...bytes.subarray(16, 20))]]
      if (!major || major > 4 || String.fromCharCode(...bytes.subarray(36, 40)) !== 'acsp' || count !== number(p.dict.get(N('N'))) || count === 4) throw new Cannot('colour')
    } else if (kind) colour(parts[0], deep + 1)
  }
  const plain = (s: PDFStream): Uint8Array => {
    try {
      return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents()
    } catch {
      throw new Cannot('other')
    }
  }
  /** How the bytes of a stream are packed: only ways that any program can still undo, and nothing kept outside the file. */
  const packing = (s: PDFStream) => {
    drop(s.dict, 'DL')
    if (s.dict.has(N('F')) || s.dict.has(N('FFilter'))) throw new Cannot('other')
    const filters = [at(s.dict.get(N('Filter')))].flatMap((f) => (f instanceof PDFArray ? f.asArray() : f ? [f] : [])).map(name)
    if (filters.some((f) => !['FlateDecode', 'DCTDecode', 'CCITTFaxDecode', 'ASCIIHexDecode', 'ASCII85Decode', 'RunLengthDecode', 'JBIG2Decode'].includes(f))) throw new Cannot('other')
    return filters
  }

  const font = (f: PDFDict, used: ReadonlySet<number>) => {
    const kind = name(f.get(N('Subtype')))
    if (kind === 'Type3') {
      const look = dict(f.get(N('Resources'))) ?? (context.obj({}) as PDFDict)
      for (const [, proc] of dict(f.get(N('CharProcs')))?.entries() ?? []) once(at(proc)!, () => content(proc, look, 1))
      return
    }
    const inner = kind === 'Type0' ? dict(list(f.get(N('DescendantFonts')))[0]) : f
    const about = dict(inner?.get(N('FontDescriptor')))
    const file = about && ['FontFile', 'FontFile2', 'FontFile3'].map((k) => at(about.get(N(k)))).find((x) => x instanceof PDFStream)
    if (!inner) throw new Cannot('font')
    if (file && about) {
      packing(file as PDFStream)
      drop(about, 'CIDSet', 'CharSet') // lists of what is in the font: not needed, and wrong more often than not
      if (kind === 'Type0') {
        const how = at(f.get(N('Encoding')))
        if (!(how instanceof PDFStream) && !/^Identity-[HV]$/.test(name(how))) throw new Cannot('font')
        if (name(inner.get(N('Subtype'))) === 'CIDFontType2' && !inner.has(N('CIDToGIDMap'))) inner.set(N('CIDToGIDMap'), N('Identity'))
        return
      }
      if (!list(f.get(N('Widths'))).length) throw new Cannot('font')
      if (kind === 'TrueType') {
        const how = at(f.get(N('Encoding')))
        const symbols = ((number(about.get(N('Flags'))) ?? 0) & 4) > 0
        if (symbols ? !!how : !/^(WinAnsi|MacRoman)Encoding$/.test(name(how instanceof PDFDict ? how.get(N('BaseEncoding')) : how))) throw new Cannot('font')
      }
      return
    }
    // Not in the file: one of the fonts there is a stand-in for, used only for letters the stand-in has.
    const face = kind === 'Type1' || kind === 'TrueType' ? familyOf(name(f.get(N('BaseFont')))) : null
    if (!face) throw new Cannot('font')
    const how = at(f.get(N('Encoding')))
    const base = name(how instanceof PDFDict ? how.get(N('BaseEncoding')) : how)
    if (base === 'MacRomanEncoding' && [...used].some((c) => c > 126)) throw new Cannot('font')
    const names: Record<number, string> = { ...(base || kind === 'TrueType' ? WINDOWS : STANDARD) }
    let code = 0
    for (const d of how instanceof PDFDict ? list(how.get(N('Differences'))) : []) {
      const n = number(d)
      if (n !== undefined) code = n
      else names[code++] = name(d)
    }
    const known = new Set(Object.values(WINDOWS))
    const lacks = face.startsWith('sans') ? LACKS.sans : LACKS.other
    const stand = standIns.get(f) ?? { face, codes: new Map<number, string>() }
    for (const c of used) {
      if (!names[c] || !known.has(names[c]) || lacks.has(names[c])) throw new Cannot('font')
      stand.codes.set(c, names[c])
    }
    standIns.set(f, stand)
  }

  const image = (s: PDFStream) => {
    const filters = packing(s)
    drop(s.dict, 'Interpolate', 'Alternates', 'OPI', 'Metadata')
    const mask = at(s.dict.get(N('ImageMask')))?.toString() === 'true'
    if (!mask) colour(s.dict.get(N('ColorSpace')))
    if (!mask && !s.dict.has(N('ColorSpace')) && !filters.includes('DCTDecode')) throw new Cannot('colour')
    for (const k of ['SMask', 'Mask']) {
      const m = at(s.dict.get(N(k)))
      if (m instanceof PDFStream) once(m, () => image(m))
    }
  }
  const states = (g: PDFDict, deep: number) => {
    drop(g, 'TR', 'TR2', 'HT', 'HTP', 'HTO')
    if (list(g.get(N('BM'))).length > 1) g.set(N('BM'), list(g.get(N('BM')))[0])
    const soft = dict(g.get(N('SMask')))
    if (soft) {
      drop(soft, 'TR')
      const form = at(soft.get(N('G')))
      if (form instanceof PDFStream) once(form, () => drawing(form, deep + 1))
    }
    const set = list(g.get(N('Font')))
    if (set.length) throw new Cannot('font') // which letters it writes can't be told apart here
  }
  const drawing = (s: PDFStream, deep: number, around?: PDFDict) => {
    const kind = name(s.dict.get(N('Subtype')))
    if (kind === 'Image') return image(s)
    if (kind === 'PS' || s.dict.has(N('Subtype2')) || s.dict.has(N('PS'))) throw new Cannot('other')
    drop(s.dict, 'OPI', 'Ref', 'Metadata')
    packing(s)
    const group = dict(s.dict.get(N('Group')))
    if (group) colour(group.get(N('CS')))
    content(context.getObjectRef(s) ?? s, dict(s.dict.get(N('Resources'))) ?? around ?? (context.obj({}) as PDFDict), deep)
  }

  /** Goes through what is drawn, step by step, and through everything it uses. */
  function content(what: PDFObject | undefined, look: PDFDict, deep: number) {
    if (deep > 12) throw new Cannot('other')
    const text = contentText(doc, what, MOST_CONTENT)
    if (text === null) throw new Cannot('other')
    const from = (kind: string, key: string) => at(dict(look.get(N(kind)))?.get(N(key)))
    const letters = new Map<PDFDict, Set<number>>()
    let now = null as Set<number> | null
    const saved: (Set<number> | null)[] = []
    let args: { kind: string; text: string }[] = []
    let inPicture = false
    for (const t of tokens(text)) {
      if (t.kind !== 'word' || /^[+-]?[\d.]/.test(t.text) || /^(true|false|null)$/.test(t.text)) {
        args.push({ kind: t.kind, text: t.kind === 'dict' ? '' : t.text })
        continue
      }
      const op = t.text
      const last = args.at(-1)?.text ?? ''
      if (!OPERATORS.has(op)) throw new Cannot('other')
      if (op === 'BI') inPicture = true
      else if (op === 'ID' && inPicture) {
        inPicture = false
        const keys = args.map((a) => a.text)
        const value = (...k: string[]) => keys.flatMap((x, i) => (k.includes(x) ? [keys[i + 1]] : []))[0] ?? ''
        if (keys.some((k) => /^(LZW|LZWDecode|JPXDecode|CMYK|DeviceCMYK|Crypt)$/.test(k)) || value('I', 'Interpolate') === 'true') throw new Cannot('other')
        const space = value('CS', 'ColorSpace')
        if (space && from('ColorSpace', space)) colour(from('ColorSpace', space))
      } else if (op === 'q') {
        if (saved.push(now) > 28) throw new Cannot('other')
      } else if (op === 'Q') now = saved.pop() ?? now
      else if (op === 'k' || op === 'K') throw new Cannot('colour')
      else if (op === 'cs' || op === 'CS') colour(/^(Device|Pattern)/.test(last) ? N(last) : from('ColorSpace', last))
      else if (op === 'gs') {
        const g = from('ExtGState', last)
        if (g instanceof PDFDict) once(g, () => states(g, deep))
      } else if (op === 'sh' || ((op === 'scn' || op === 'SCN') && args.at(-1)?.kind === 'name')) {
        const p = from(op === 'sh' ? 'Shading' : 'Pattern', last)
        if (!p) throw new Cannot('other')
        once(p, () => {
          const shade = op === 'sh' ? dict(p) : dict(dict(p)!.get(N('Shading')))
          if (shade) colour(shade.get(N('ColorSpace')))
          else if (p instanceof PDFStream) drawing(p, deep + 1, look)
          const g = op === 'sh' ? undefined : dict(dict(p)!.get(N('ExtGState')))
          if (g) states(g, deep)
        })
      } else if (op === 'Do') {
        const x = from('XObject', last)
        if (!(x instanceof PDFStream)) throw new Cannot('other')
        once(x, () => drawing(x, deep + 1, look))
      } else if (op === 'Tf') {
        const f = from('Font', args.at(-2)?.text ?? '')
        if (!(f instanceof PDFDict)) throw new Cannot('font')
        if (!letters.has(f)) letters.set(f, new Set())
        now = letters.get(f)!
      } else if (/^(Tj|TJ|'|")$/.test(op)) {
        if (!now) throw new Cannot('font')
        for (const a of args) if (a.kind === 'string') for (const b of a.text[0] === '(' ? PDFString.of(a.text.slice(1, -1)).asBytes() : PDFHexString.of(a.text.slice(1, -1)).asBytes()) now.add(b)
      }
      args = []
    }
    for (const [f, used] of letters) font(f, used)
  }

  /** Links stay, and what else shows on the page; what acts, plays or opens goes. */
  const notes = (page: PDFPage) => {
    const kept: PDFObject[] = []
    for (const o of list(page.node.get(N('Annots')))) {
      const a = dict(o)
      if (!a) continue
      const kind = name(a.get(N('Subtype')))
      const flags = number(a.get(N('F'))) ?? 0
      // Hidden, or not to be printed: it doesn't belong to what the page looks like.
      if (/^(Popup|Movie|Sound|Screen|3D|RichMedia|FileAttachment|TrapNet|Watermark|Widget)$/.test(kind) || flags & 2) continue
      drop(a, 'AA', 'Popup')
      const act = dict(a.get(N('A')))
      if (act && !/^(GoTo|GoToR|URI|Named)$/.test(name(act.get(N('S'))))) drop(a, 'A')
      if (act) drop(act, 'Next')
      // Printed; and a note's sign stays as large and as upright as it was made to.
      a.set(N('F'), PDFNumber.of(4 | (flags & 24)))
      const looks = dict(a.get(N('AP')))
      if (kind !== 'Link') {
        let normal = at(looks?.get(N('N')))
        if (normal instanceof PDFDict) normal = at(normal.get(N(name(a.get(N('AS'))))))
        if (!(normal instanceof PDFStream)) continue
        const form = normal
        once(form, () => drawing(form, 1))
        a.set(N('AP'), context.obj({ N: context.getObjectRef(form)! }))
      } else drop(a, 'AP')
      if (list(a.get(N('C'))).length === 4 || list(a.get(N('IC'))).length === 4) drop(a, 'C', 'IC')
      kept.push(o)
    }
    if (kept.length) page.node.set(N('Annots'), context.obj(kept))
    else page.node.delete(N('Annots'))
  }

  const pictures: { index: number; why: Reason }[] = []
  for (const [index, page] of doc.getPages().entries()) {
    const { width, height } = page.getMediaBox()
    if (Math.min(width, height) < 3 || Math.max(width, height) > 14_400) return { status: 'size' }
    drop(page.node, 'AA', 'PresSteps', 'Metadata', 'PieceInfo', 'Thumb')
    try {
      const group = dict(page.node.get(N('Group')))
      if (group) colour(group.get(N('CS')))
      content(page.node.get(N('Contents')), page.node.Resources() ?? (context.obj({}) as PDFDict), 0)
      notes(page)
    } catch (e) {
      pictures.push({ index, why: e instanceof Cannot ? e.why : 'other' })
    }
  }
  if (pictures.length) return { status: 'pictures', pages: pictures }

  const faces = [...new Set([...standIns.values()].map((s) => s.face))]
  const absent = faces.filter((f) => !fonts[f])
  if (absent.length) return { status: 'fonts', faces: absent }
  const programs = new Map<Face, PDFRef>()
  for (const face of faces) {
    const bytes = fonts[face]!
    const sans = face.startsWith('sans')
    const file = context.register(context.flateStream(bytes, sans ? { Length1: bytes.length } : { Subtype: 'Type1C' }))
    const [bold, slant] = [face.includes('B'), face.includes('I')]
    const about = { Type: 'FontDescriptor', FontName: `CFARCH+${STANDARD_NAMES[face]}`, Flags: 32 + (sans ? 0 : face.startsWith('mono') ? 1 : 2) + (slant ? 64 : 0), FontBBox: [-420, -310, 1130, 1040], ItalicAngle: slant ? -12 : 0, Ascent: 905, Descent: -212, CapHeight: 700, StemV: bold ? 140 : 80, [sans ? 'FontFile2' : 'FontFile3']: file }
    programs.set(face, context.register(context.obj(about)))
  }
  for (const [f, { face, codes }] of standIns) {
    const sans = face.startsWith('sans')
    const letters = doc.embedStandardFont(STANDARD_NAMES[face] as never)
    // Only asked how wide its letters are, never put in the file.
    ;(doc as unknown as { fonts: unknown[] }).fonts = (doc as unknown as { fonts: unknown[] }).fonts.filter((x) => x !== letters)
    const used = [...codes].sort((a, b) => a[0] - b[0])
    const [first, last] = [used[0]?.[0] ?? 32, used.at(-1)?.[0] ?? 32]
    const chars = new Map(Object.entries(WINDOWS).map(([c, n]) => [n, new TextDecoder('windows-1252').decode(Uint8Array.of(Number(c)))]))
    chars.set('space', ' ')
    chars.set('hyphen', '-')
    const widths = Array.from({ length: last - first + 1 }, (_, i) => (codes.has(first + i) ? Math.round(letters.widthOfTextAtSize(chars.get(codes.get(first + i)!)!, 1000)) : 0))
    const differ = used.filter(([c, n]) => WINDOWS[c] !== n || c === 160 || c === 173).flatMap(([c, n]) => [c, n])
    drop(f, 'ToUnicode', 'Name')
    f.set(N('Subtype'), N(sans ? 'TrueType' : 'Type1'))
    f.set(N('BaseFont'), N(`CFARCH+${STANDARD_NAMES[face]}`))
    f.set(N('FirstChar'), PDFNumber.of(first))
    f.set(N('LastChar'), PDFNumber.of(last))
    f.set(N('Widths'), context.obj(widths))
    f.set(N('FontDescriptor'), programs.get(face)!)
    f.set(N('Encoding'), differ.length ? context.obj({ Type: 'Encoding', BaseEncoding: 'WinAnsiEncoding', Differences: differ }) : N('WinAnsiEncoding'))
  }

  // The file as a whole.
  const { catalog } = doc
  drop(catalog, 'AA', 'OpenAction', 'AcroForm', 'Requirements', 'Perms', 'NeedsRendering', 'Collection', 'Extensions', 'Legal', 'AF')
  const names = dict(catalog.get(N('Names')))
  if (names) for (const k of names.keys()) if (k !== N('Dests')) names.delete(k)
  const layers = dict(catalog.get(N('OCProperties')))
  if (layers) {
    const setups = [dict(layers.get(N('D'))), ...list(layers.get(N('Configs'))).map(dict)].filter((d): d is PDFDict => !!d)
    setups.forEach((d, i) => {
      drop(d, 'AS', 'Order', 'RBGroups')
      d.set(N('Name'), PDFString.of(i ? `Layers ${i + 1}` : 'Layers'))
    })
  }
  const profile = context.register(context.flateStream(srgbProfile(), { N: 3 }))
  catalog.set(N('OutputIntents'), context.obj([{ Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'), Info: PDFString.of('sRGB IEC61966-2.1'), DestOutputProfile: profile }]))
  const about = ([['dc:title', doc.getTitle(), 'Alt'], ['dc:creator', doc.getAuthor(), 'Seq'], ['dc:description', doc.getSubject(), 'Alt']] as const).flatMap(([tag, text, kind]) => (text ? [`<${tag}><rdf:${kind}><rdf:li${kind === 'Alt' ? ' xml:lang="x-default"' : ''}>${esc(text)}</rdf:li></rdf:${kind}></${tag}>`] : []))
  const keywords = doc.getKeywords()
  const xmp = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>${about.join('')}${keywords ? `<pdf:Keywords>${esc(keywords)}</pdf:Keywords>` : ''}</rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>`
  // Not packed, so that a program that knows nothing of PDFs can still find it.
  catalog.set(N('Metadata'), context.register(context.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' })))
  const mark = PDFHexString.of(id)
  context.trailerInfo.ID = context.obj([mark, mark])
  return { status: 'ok', bytes: await doc.save() }
}
