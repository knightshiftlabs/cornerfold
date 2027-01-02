// Signs a finished PDF with a certificate. Nothing in the file is touched: the signature is added behind it, as PDFs
// allow, so signatures that are there already stay good. What is signed is every byte of the file but the signature's own.
// Runs in the export engine, which has the PDF library; the key never leaves it.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib'
import { calledOf, type Who } from './der'
import { turnedBox } from './formMake'
import { NoUse, WrongPassword, openKeyFile, type KeyFile } from './keyFile'
import { loadPdf } from './loadPdf'
import { fontFor } from './lookFont'
import { deviceLook, devicePicture, needsDevice } from './scriptText'
import { makeSeal } from './seal'
import { seenSize, toPageSpace, turnOf } from './stampText'

/** Where the signature shows: a box on a page as it is seen, in shares of it. */
export interface SignPlace {
  page: number
  x: number
  y: number
  w: number
  h: number
}
export interface SignAsk {
  keyFile: Uint8Array
  password: string
  reason?: string
  location?: string
  /** Nowhere if left out: the signature is in the file all the same. */
  place?: SignPlace
  /** An empty place for a signature that the file has, by its full name. It shows there. */
  field?: string
  /** A picture of a signature to show beside the words. */
  picture?: { bytes: Uint8Array; mime: string }
  /** When, and how to write that for people. */
  now: number
  when: string
}
export interface KeyInfo {
  status: 'ok'
  who: Who
  by: Who
  from: number
  until: number
  /** Nobody vouches for it but itself. */
  own: boolean
}
export type KeyOutcome = KeyInfo | { status: 'password' } | { status: 'no-key' | 'kind' | 'not-one' }
export type SignOutcome = { status: 'ok'; bytes: Uint8Array; who: Who } | Exclude<KeyOutcome, KeyInfo> | { status: 'late'; until: number } | { status: 'early'; from: number } | { status: 'closed' } | { status: 'broken' }

const N = PDFName.of

const failed = (e: unknown): Exclude<KeyOutcome, KeyInfo> => {
  if (e instanceof WrongPassword) return { status: 'password' }
  if (e instanceof NoUse) return { status: e.why }
  throw e
}
/** Says whose a key file is. */
export async function describeKey(keyFile: Uint8Array, password: string): Promise<KeyOutcome> {
  try {
    const { mine } = await openKeyFile(keyFile, password)
    return { status: 'ok', who: mine.who, by: mine.by, from: mine.from.getTime(), until: mine.until.getTime(), own: mine.issuer.every((b, i) => b === mine.subject[i]) && mine.issuer.length === mine.subject.length }
  } catch (e) {
    return failed(e)
  }
}

interface FieldAt {
  name: string
  ref: PDFRef
  dict: PDFDict
  widget: PDFDict
  widgetRef: PDFRef
}
/** The places for a signature that are still empty, and how many are signed. */
export function signatureFields(doc: PDFDocument): { empty: FieldAt[]; signed: number } {
  const out = { empty: [] as FieldAt[], signed: 0 }
  const form = doc.catalog.lookup(N('AcroForm'))
  const seen = new Set<PDFRef>()
  const walk = (o: PDFObject, prefix: string, type: PDFObject | undefined, depth: number) => {
    if (!(o instanceof PDFRef) || seen.has(o) || depth > 30 || seen.size > 20_000) return
    seen.add(o)
    const dict = doc.context.lookup(o)
    if (!(dict instanceof PDFDict)) return
    const own = dict.lookup(N('T'))
    const name = own && 'decodeText' in own ? [prefix, (own as PDFHexString).decodeText()].filter(Boolean).join('.') : prefix
    const kind = dict.lookup(N('FT')) ?? type
    const kids = dict.lookup(N('Kids'))
    if (kind === N('Sig')) {
      const first = kids instanceof PDFArray && kids.size() ? kids.get(0) : o
      const widget = doc.context.lookup(first)
      if (dict.has(N('V'))) out.signed++
      else if (widget instanceof PDFDict && first instanceof PDFRef) out.empty.push({ name, ref: o, dict, widget, widgetRef: first })
      return
    }
    if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(k, name, kind, depth + 1)
  }
  const fields = form instanceof PDFDict ? form.lookup(N('Fields')) : undefined
  if (fields instanceof PDFArray) for (const f of fields.asArray()) walk(f, '', undefined, 0)
  return out
}

const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const serialised = (o: PDFObject) => {
  const b = new Uint8Array(o.sizeInBytes())
  o.copyBytesInto(b, 0)
  return b
}

/** Where the file says its list of objects is, and of which kind that is; null when it isn't there. */
function listAt(bytes: Uint8Array): { at: number; stream: boolean } | null {
  const tail = new TextDecoder('latin1').decode(bytes.subarray(-4096))
  const m = [...tail.matchAll(/startxref\s+(\d+)/g)].at(-1)
  if (!m) return null
  const at = Number(m[1])
  const there = new TextDecoder('latin1').decode(bytes.subarray(at, at + 40)).trimStart()
  return there.startsWith('xref') ? { at, stream: false } : /^\d+\s+\d+\s+obj/.test(there) ? { at, stream: true } : null
}

const DIGITS = 10
const HOLD = `/ByteRange [${['0', ...Array.from({ length: 3 }, () => '9'.repeat(DIGITS))].join(' ')}]`

/** Adds objects behind a file, the way PDFs are changed without touching what is there. Gives where each begins, too. */
function appended(doc: PDFDocument, bytes: Uint8Array, list: { at: number; stream: boolean }, parts: { ref: PDFRef; body: Uint8Array }[]) {
  const { context } = doc
  const out: Uint8Array[] = [bytes, latin('\n')]
  let at = bytes.length + 1
  const places = new Map<number, number>()
  const put = (b: Uint8Array) => {
    out.push(b)
    at += b.length
  }
  for (const { ref, body } of parts) {
    places.set(ref.objectNumber, at)
    put(latin(`${ref.objectNumber} 0 obj\n`))
    put(body)
    put(latin('\nendobj\n'))
  }
  const { Root, Info, ID } = context.trailerInfo
  const first = context.lookup(ID)
  const id = first instanceof PDFArray && first.size() ? first.get(0).toString() : undefined
  const fresh = `<${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}>`
  const shared = `/Root ${Root}${Info ? ` /Info ${Info}` : ''} /ID [${id ?? fresh} ${fresh}] /Prev ${list.at}`
  const start = at
  const own = context.largestObjectNumber + 1
  const entries = [...places].sort((a, b) => a[0] - b[0])
  // Runs of numbers that follow one another.
  const runs = (all: [number, number][]) =>
    all.reduce<[number, number][][]>((rs, e) => {
      const last = rs.at(-1)
      if (last && last.at(-1)![0] === e[0] - 1) last.push(e)
      else rs.push([e])
      return rs
    }, [])
  if (list.stream) {
    const all: [number, number][] = [...entries, [own, start]]
    const rows = new Uint8Array(all.length * 7)
    const view = new DataView(rows.buffer)
    all.forEach(([, place], i) => {
      rows[i * 7] = 1
      view.setUint32(i * 7 + 1, place)
    })
    const index = runs(all).flatMap((r) => [r[0][0], r.length])
    put(latin(`${own} 0 obj\n<< /Type /XRef /Size ${own + 1} ${shared} /W [1 4 2] /Index [${index.join(' ')}] /Length ${rows.length} >>\nstream\n`))
    put(rows)
    put(latin('\nendstream\nendobj\n'))
  } else {
    const table = runs(entries).map((r) => `${r[0][0]} ${r.length}\n${r.map(([, place]) => `${String(place).padStart(10, '0')} 00000 n \n`).join('')}`)
    put(latin(`xref\n${table.join('')}trailer\n<< /Size ${own} ${shared} >>\n`))
  }
  put(latin(`startxref\n${start}\n%%EOF\n`))
  const whole = new Uint8Array(at)
  let n = 0
  for (const b of out) whole.set(b, n), (n += b.length)
  return { whole, places }
}

/** What shows on the page: the picture, and whose signature it is, from when and why. */
async function look(doc: PDFDocument, [w, h]: [number, number], ask: SignAsk, who: Who) {
  const { context } = doc
  const fonts = context.obj({}) as PDFDict
  const images = context.obj({}) as PDFDict
  const made: PDFRef[] = []
  let draw = ''
  const pad = Math.min(4, h * 0.08)
  let [left, top, across, down] = [pad, h - pad, w - 2 * pad, h - 2 * pad]
  const beside = w >= h * 1.6
  if (ask.picture) {
    const image = ask.picture.mime === 'image/png' ? await doc.embedPng(ask.picture.bytes) : await doc.embedJpg(ask.picture.bytes)
    const [pw, ph] = beside ? [across * 0.42, down] : [across, down * 0.5]
    const scale = Math.min(pw / image.width, ph / image.height)
    const [iw, ih] = [image.width * scale, image.height * scale]
    images.set(N('P'), image.ref)
    draw += `q ${[iw, 0, 0, ih, left + (pw - iw) / 2, beside ? pad + (ph - ih) / 2 : top - ph + (ph - ih) / 2].map((n) => n.toFixed(2)).join(' ')} cm /P Do Q `
    if (beside) left += pw + pad, (across -= pw + pad)
    else top -= ph + pad, (down -= ph + pad)
  }
  const lines = [
    { text: 'Digitally signed by', size: 0.8 },
    { text: calledOf(who), size: 1.25, bold: true },
    { text: ask.when, size: 0.8 },
    ...(ask.reason ? [{ text: `Reason: ${ask.reason}`, size: 0.8 }] : []),
    ...(ask.location ? [{ text: `Place: ${ask.location}`, size: 0.8 }] : []),
  ]
  const color = '#111318'
  const set = await Promise.all(
    lines.map(async (l, i) => {
      const style = { family: 'sans' as const, bold: l.bold, color }
      const font = await fontFor(doc, style)
      if (needsDevice(l.text, font)) {
        const d = devicePicture(doc, l.text, deviceLook(style, 20))
        return { ...l, wide: d.p.width / 20, put: (x: number, y: number, size: number) => (images.set(N(`T${i}`), d.image.ref), `q ${[(d.p.width / 20) * size, 0, 0, ((d.p.ascent + d.p.descent) / 20) * size, x, y - (d.p.descent / 20) * size].map((n) => n.toFixed(2)).join(' ')} cm /T${i} Do Q `) }
      }
      return { ...l, wide: font.widthOfTextAtSize(l.text, 1), put: (x: number, y: number, size: number) => (fonts.set(N(`F${i}`), font.ref), `BT /F${i} ${size.toFixed(2)} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td ${font.encodeText(l.text)} Tj ET `) }
    }),
  )
  // As large as fits both ways, and no larger than is usual for small print.
  const unit = Math.min(11, down / lines.reduce((n, l) => n + l.size * 1.3, 0), ...set.map((l) => across / (l.wide * l.size)))
  let y = top - (down - unit * lines.reduce((n, l) => n + l.size * 1.3, 0)) / 2
  draw += '0.067 0.075 0.094 rg '
  for (const l of set) {
    y -= unit * l.size * 1.3
    draw += l.put(left, y + unit * l.size * 0.3, unit * l.size)
  }
  return { draw, resources: context.obj({ Font: fonts, XObject: images }) as PDFDict, made }
}

/** As a PDF writes a moment: with the offset of this device's clock. */
function moment(now: number) {
  const d = new Date(now)
  const two = (n: number) => String(Math.abs(n)).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  return `D:${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}${off < 0 ? '-' : '+'}${two(Math.trunc(off / 60))}'${two(off % 60)}'`
}

export async function signPdf(bytes: Uint8Array, ask: SignAsk): Promise<SignOutcome> {
  let file: KeyFile
  try {
    file = await openKeyFile(ask.keyFile, ask.password)
  } catch (e) {
    return failed(e)
  }
  if (file.mine.until.getTime() < ask.now) return { status: 'late', until: file.mine.until.getTime() }
  if (file.mine.from.getTime() > ask.now) return { status: 'early', from: file.mine.from.getTime() }
  const list = listAt(bytes)
  if (!list) return { status: 'broken' }
  const doc = await loadPdf(bytes)
  const { context, catalog } = doc
  // A first signature can say that the document is closed from then on.
  const rights = (catalog.lookup(N('Perms')) as PDFDict | undefined)?.lookup?.(N('DocMDP'))
  const refers = rights instanceof PDFDict ? rights.lookup(N('Reference')) : undefined
  const closed = refers instanceof PDFArray && refers.asArray().some((r) => ((context.lookup(r) as PDFDict | undefined)?.lookup?.(N('TransformParams')) as PDFDict | undefined)?.lookup?.(N('P'))?.toString() === '1')
  if (closed) return { status: 'closed' }

  const had = context.largestObjectNumber
  const pages = doc.getPages()
  const { empty, signed } = signatureFields(doc)
  const field = ask.field === undefined ? undefined : empty.find((f) => f.name === ask.field)
  if (ask.field !== undefined && !field) return { status: 'broken' }
  const changed = new Set<PDFRef>()
  const signature = context.nextRef()

  const show = async (size: [number, number], matrix: number[]) => {
    const made = await look(doc, size, ask, file.mine.who)
    await doc.flush()
    return context.register(context.stream(latin(made.draw), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, ...size], Matrix: matrix, Resources: made.resources } as never))
  }
  if (field) {
    field.dict.set(N('V'), signature)
    changed.add(field.ref)
    const rect = field.widget.lookup(N('Rect'))
    const r = rect instanceof PDFArray ? rect.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : []
    const [w, h] = [Math.abs((r[2] ?? 0) - (r[0] ?? 0)), Math.abs((r[3] ?? 0) - (r[1] ?? 0))]
    const turn = turnOf(Number((field.widget.lookup(N('MK')) as PDFDict | undefined)?.lookup?.(N('R'))?.toString() ?? 0))
    if (w > 4 && h > 4) {
      const size: [number, number] = turn % 180 ? [h, w] : [w, h]
      field.widget.set(N('AP'), context.obj({ N: await show(size, turnedBox({ x: 0, y: 0 }, size, turn).matrix) }))
      changed.add(field.widgetRef)
    }
  } else {
    const page = pages[Math.min(pages.length - 1, Math.max(0, ask.place?.page ?? 0))]
    let [rect, looks]: [number[], PDFRef | null] = [[0, 0, 0, 0], null]
    if (ask.place) {
      const turn = turnOf(page.getRotation().angle)
      const box = page.getCropBox()
      const [w, h] = seenSize(box, turn)
      const { x, y, w: pw, h: ph } = ask.place
      const size: [number, number] = [Math.max(20, pw * w), Math.max(12, ph * h)]
      const turned = turnedBox(toPageSpace(box, turn, x * w, h - y * h - size[1]), size, turn)
      rect = turned.rect
      looks = await show(size, turned.matrix)
    }
    const names = new Set([...empty.map((f) => f.name)])
    let name = `Signature ${signed + 1}`
    for (let n = signed + 2; names.has(name); n++) name = `Signature ${n}`
    const widget = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFHexString.fromText(name), F: 132, Rect: rect, P: page.ref, V: signature, ...(looks ? { AP: { N: looks } } : {}) } as never))
    const notes = page.node.lookup(N('Annots'))
    page.node.set(N('Annots'), context.obj([...(notes instanceof PDFArray ? notes.asArray() : []), widget]))
    changed.add(page.ref)
    const held = catalog.get(N('AcroForm'))
    let form = context.lookup(held)
    if (!(form instanceof PDFDict)) catalog.set(N('AcroForm'), (form = context.obj({})))
    const fields = (form as PDFDict).lookup(N('Fields'))
    ;(form as PDFDict).set(N('Fields'), context.obj([...(fields instanceof PDFArray ? fields.asArray() : []), widget]))
  }
  const held = catalog.get(N('AcroForm'))
  ;(context.lookup(held) as PDFDict).set(N('SigFlags'), PDFNumber.of(3))
  changed.add(held instanceof PDFRef ? held : (context.trailerInfo.Root as PDFRef))
  await doc.flush()

  // Room for the signature: the certificates, and some for the rest.
  const room = (file.all.reduce((n, c) => n + c.der.length, 0) + 4096) * 2
  const say = (key: string, text: string | undefined) => (text ? ` /${key} ${PDFHexString.fromText(text)}` : '')
  const body = latin(`<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached${say('Name', calledOf(file.mine.who))}${say('Reason', ask.reason)}${say('Location', ask.location)} /M (${moment(ask.now)}) ${HOLD} /Contents <${'0'.repeat(room)}> >>`)
  const parts = [...changed].map((ref) => ({ ref, body: serialised(context.lookup(ref)!) }))
  for (const [ref, o] of context.enumerateIndirectObjects()) if (ref.objectNumber > had && ref !== signature) parts.push({ ref, body: serialised(o) })
  parts.push({ ref: signature, body })
  const { whole, places } = appended(doc, bytes, list, parts)

  // What is signed: all of the file but the signature, from its first bracket to its last.
  const text = new TextDecoder('latin1').decode(whole.subarray(places.get(signature.objectNumber)!, places.get(signature.objectNumber)! + body.length + 40))
  const from = places.get(signature.objectNumber)! + text.indexOf(' /Contents <') + ' /Contents '.length
  const to = from + room + 2
  const range = `/ByteRange [0 ${from} ${to} ${whole.length - to}]`
  whole.set(latin(range.slice(0, -1).padEnd(HOLD.length - 1) + ']'), places.get(signature.objectNumber)! + text.indexOf(HOLD))
  const over = new Uint8Array(whole.length - (to - from))
  over.set(whole.subarray(0, from))
  over.set(whole.subarray(to), from)
  const seal = await makeSeal(new Uint8Array(await crypto.subtle.digest(file.way.hash, over)), file)
  if (seal.length * 2 > room) return { status: 'broken' }
  whole.set(latin(Array.from(seal, (b) => b.toString(16).padStart(2, '0')).join('')), from + 1)
  return { status: 'ok', bytes: whole, who: file.mine.who }
}
