// Checks the signatures a PDF has: whether what was signed is still what the file says, and with whose certificate.
// Whether that certificate is to be trusted, and whether it was withdrawn since, only its makers could say, on the
// network, where Cornerfold doesn't go; it says so. Runs in the export engine, which has the PDF library.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFObjectParser, PDFRef, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib'
import { fingerprint, madeItself, vouched } from './certificate'
import { calledOf, type Who } from './der'
import { loadPdf } from './loadPdf'
import { readSeal } from './seal'

export interface SignCheck {
  /** `good`: what was signed is unchanged. `changed`: it isn't, or the signature is none. `unknown`: signed in a way that can't be checked here. */
  verdict: 'good' | 'changed' | 'unknown'
  who?: Who
  by?: Who
  from?: number
  until?: number
  /** Nobody vouches for the certificate but itself. */
  own?: boolean
  /** The names of those who vouch for it, one after another, as far as they came with the file and did sign for it. */
  chain?: string[]
  /** What to compare with the signer: SHA-256 of the certificate. */
  print?: string
  time?: number
  /** A time stamp from a service, and no one's signature. */
  stamp?: boolean
  reason?: string
  location?: string
  /** How much of the file was signed. Less than all of it when something was added behind it since. */
  signed: number
  all: boolean
}

const N = PDFName.of
const MOST = 200

/** "D:20270101173000+05'30'" */
function momentOf(s: string): number | undefined {
  const m = /^D?:?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:([+-])(\d\d)'?(\d\d)?|Z)?/.exec(s)
  if (!m) return undefined
  const [y, mo, d, h, mi, se] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? (i === 2 || i === 3 ? 1 : 0)))
  const off = m[7] ? (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9] ?? 0)) : 0
  return Date.UTC(y, mo - 1, d, h, mi, se) - off * 60_000
}
const wordsIn = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText().slice(0, 500) : undefined)
const hexDigit = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)

/** The signatures of a file, each where a form field holds it, in the order they stand there. */
function signaturesIn(doc: PDFDocument): PDFDict[] {
  const out: PDFDict[] = []
  const seen = new Set<PDFRef>()
  const walk = (o: PDFObject, type: PDFObject | undefined, depth: number) => {
    if (o instanceof PDFRef) {
      if (seen.has(o) || seen.size > 20_000) return
      seen.add(o)
    }
    const dict = doc.context.lookup(o)
    if (!(dict instanceof PDFDict) || depth > 30 || out.length >= MOST) return
    const kind = dict.lookup(N('FT')) ?? type
    const value = dict.lookup(N('V'))
    if (kind === N('Sig') && value instanceof PDFDict) out.push(value)
    const kids = dict.lookup(N('Kids'))
    if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(k, kind, depth + 1)
  }
  const form = doc.catalog.lookup(N('AcroForm'))
  const fields = form instanceof PDFDict ? form.lookup(N('Fields')) : undefined
  if (fields instanceof PDFArray) for (const f of fields.asArray()) walk(f, undefined, 0)
  return [...new Set(out)]
}

/**
 * A signature's entry as it stands in what was signed, around the gap that holds the signature. When something was added
 * to the file since, the entry the file now has may be another one, with a reason in it that nobody signed for.
 */
function entryAt(doc: PDFDocument, bytes: Uint8Array, gap: number): PDFDict | undefined {
  if (doc.context.trailerInfo.Encrypt) return undefined
  const from = Math.max(0, gap - 65_536)
  const before = new TextDecoder('latin1').decode(bytes.subarray(from, gap))
  const last = [...before.matchAll(/\d\s+\d+\s+obj\b/g)].at(-1)
  if (!last) return undefined
  try {
    const entry = PDFObjectParser.forBytes(bytes.subarray(from + last.index + last[0].length), doc.context).parseObject()
    return entry instanceof PDFDict ? entry : undefined
  } catch {
    return undefined
  }
}

export async function checkSignatures(bytes: Uint8Array): Promise<SignCheck[]> {
  const doc = await loadPdf(bytes)
  const out: SignCheck[] = []
  for (const value of signaturesIn(doc)) {
    const range = value.lookup(N('ByteRange'))
    const r = range instanceof PDFArray ? range.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN)) : []
    const contents = value.lookup(N('Contents'))
    const [a, b, c, d] = r
    const end = c + d
    // All of the file from its first byte, but for one gap, and in the gap nothing but the signature itself: otherwise
    // something could hide there.
    const sound = r.length === 4 && r.every((n) => Number.isSafeInteger(n) && n >= 0) && a === 0 && b < c && end <= bytes.length && bytes[b] === 60 && bytes[c - 1] === 62 && bytes.subarray(b + 1, c - 1).every((v) => hexDigit(v) || v <= 32)
    const all = end === bytes.length
    const entry = !sound ? undefined : all ? value : entryAt(doc, bytes, b)
    const about = { reason: wordsIn(entry?.lookup(N('Reason'))), location: wordsIn(entry?.lookup(N('Location'))), time: momentOf(wordsIn(entry?.lookup(N('M'))) ?? '') }
    const base = { ...about, signed: end || 0, all }
    if (!sound || !(contents instanceof PDFHexString || contents instanceof PDFString)) {
      out.push({ verdict: 'changed', ...base, all: false })
      continue
    }
    const held = contents.asBytes()
    const gap = PDFHexString.of(new TextDecoder('latin1').decode(bytes.subarray(b + 1, c - 1)).replace(/\s/g, '')).asBytes()
    const over = new Uint8Array(b + d)
    over.set(bytes.subarray(0, b))
    over.set(bytes.subarray(c, end), b)
    const sum = async (hash: string) => new Uint8Array(await crypto.subtle.digest(hash, over))
    if (held.length !== gap.length || held.some((v, i) => v !== gap[i])) {
      out.push({ verdict: 'changed', ...base })
      continue
    }
    try {
      const seal = await readSeal(held, sum)
      const c = seal.signer
      out.push({
        ...base,
        verdict: seal.signed === false || seal.matches === false ? 'changed' : seal.signed && seal.matches ? 'good' : 'unknown',
        who: c.who,
        by: c.by,
        from: c.from.getTime(),
        until: c.until.getTime(),
        own: madeItself(c),
        chain: (await vouched(seal.chain)).map((v) => calledOf(v.who)),
        print: Array.from(await fingerprint(c), (v) => v.toString(16).padStart(2, '0')).join(''),
        time: seal.time?.getTime() ?? about.time,
        ...(seal.stamp ? { stamp: true } : {}),
      })
    } catch {
      out.push({ verdict: 'unknown', ...base })
    }
  }
  return out
}
