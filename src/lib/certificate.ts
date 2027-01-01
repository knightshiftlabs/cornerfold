// Certificates (X.509): whose they are, who gave them out, until when, and whether something was signed with one. Whether
// the one who gave it out is to be trusted can't be known here: that would mean asking on the network.
import { NotDer, joined, oidOf, part, readDer, same, seq, timeOf, whoOf, type Der, type Who } from './der'

export interface Certificate {
  der: Uint8Array
  /** As they stand in it, to point to it by. */
  issuer: Uint8Array
  serial: Uint8Array
  subject: Uint8Array
  who: Who
  by: Who
  from: Date
  until: Date
  /** The public key, in the form the browser takes it. */
  key: Uint8Array
  signature: { kind: Der; bytes: Uint8Array; over: Uint8Array }
}
export const SHA = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' } as Record<string, string>
const CURVES: Record<string, [name: string, bytes: number]> = { '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66] }
/** Signature kinds that name their hash: with RSA, or on a curve. */
const KINDS: Record<string, ['RSA' | 'EC', string]> = {
  '1.2.840.113549.1.1.5': ['RSA', 'SHA-1'],
  '1.2.840.113549.1.1.11': ['RSA', 'SHA-256'],
  '1.2.840.113549.1.1.12': ['RSA', 'SHA-384'],
  '1.2.840.113549.1.1.13': ['RSA', 'SHA-512'],
  '1.2.840.10045.4.1': ['EC', 'SHA-1'],
  '1.2.840.10045.4.3.2': ['EC', 'SHA-256'],
  '1.2.840.10045.4.3.3': ['EC', 'SHA-384'],
  '1.2.840.10045.4.3.4': ['EC', 'SHA-512'],
}
const RSA = '1.2.840.113549.1.1.1'
const PSS = '1.2.840.113549.1.1.10'
const EC = '1.2.840.10045.2.1'

/** The bits of a BIT STRING, which come in whole bytes here. */
const bitsOf = (d: Der) => {
  if (d.tag !== 3 || d.body[0]) throw new NotDer()
  return d.body.subarray(1)
}

export function readCertificate(bytes: Uint8Array): Certificate {
  const all = readDer(bytes)
  const body = part(all, 0)
  // A version comes first, but for the very oldest kind.
  const at = body.kids![0]?.tag === 0xa0 ? 1 : 0
  const [serial, issuer, dates, subject, key] = [0, 2, 3, 4, 5].map((n) => part(body, at + n))
  return {
    der: all.whole,
    issuer: issuer.whole,
    serial: serial.whole,
    subject: subject.whole,
    who: whoOf(subject),
    by: whoOf(issuer),
    from: timeOf(part(dates, 0)),
    until: timeOf(part(dates, 1)),
    key: key.whole,
    signature: { kind: part(all, 1), bytes: bitsOf(part(all, 2)), over: body.whole },
  }
}
export const madeItself = (c: Certificate) => same(c.issuer, c.subject)

/** The curve a key lies on, if it is one the browser knows. */
export const curveOf = (kind: Der) => (oidOf(part(kind, 0)) === EC ? CURVES[oidOf(part(kind, 1))] : undefined)

/** A signature on a curve is two numbers side by side to a browser, and two in a row with their sizes everywhere else. */
export function curvePair(d: Der, size: number): Uint8Array {
  const number = (n: Der) => {
    const b = n.body[0] === 0 ? n.body.subarray(1) : n.body
    if (n.tag !== 2 || b.length > size) throw new NotDer()
    return joined([new Uint8Array(size - b.length), b])
  }
  return joined([number(part(d, 0)), number(part(d, 1))])
}

/**
 * Whether these bytes were signed with the key a certificate is for. `kind` is how, as written beside the signature, and
 * `hash` what they were summed up with, where that says nothing of it. Undefined when it is a way the browser can't check.
 */
export async function signedBy(cert: Certificate, kind: Der, hash: string | undefined, signature: Uint8Array, over: Uint8Array): Promise<boolean | undefined> {
  const key = readDer(cert.key)
  const own = oidOf(part(key, 0, 0))
  const way = oidOf(part(kind, 0))
  const named = KINDS[way]
  const data = joined([over])
  try {
    if (own === EC) {
      const curve = curveOf(part(key, 0))
      const sum = named?.[1] ?? hash
      if (!curve || !sum || (named && named[0] !== 'EC')) return undefined
      const k = await crypto.subtle.importKey('spki', joined([cert.key]), { name: 'ECDSA', namedCurve: curve[0] }, false, ['verify'])
      return await crypto.subtle.verify({ name: 'ECDSA', hash: sum }, k, joined([curvePair(readDer(signature), curve[1])]), data)
    }
    if (own !== RSA && own !== PSS) return undefined
    // A key meant for the newer padding only is written down as such; the browser wants it as any other.
    const spki = own === PSS ? seq(seq(RSA_KIND), part(key, 1).whole) : joined([cert.key])
    if (way === PSS) {
      const [sum, salt] = pssOf(kind)
      if (!sum) return undefined
      const k = await crypto.subtle.importKey('spki', spki, { name: 'RSA-PSS', hash: sum }, false, ['verify'])
      return await crypto.subtle.verify({ name: 'RSA-PSS', saltLength: salt }, k, joined([signature]), data)
    }
    const sum = named ? named[1] : way === RSA ? hash : undefined
    if (!sum || (named && named[0] !== 'RSA')) return undefined
    const k = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: sum }, false, ['verify'])
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, joined([signature]), data)
  } catch (e) {
    if (e instanceof NotDer) throw e
    return undefined
  }
}
/** rsaEncryption, with nothing said about it. */
const RSA_KIND = Uint8Array.of(0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00)
/** The hash and the length of the salt of the newer padding; both hashes in it must be the same one. */
function pssOf(kind: Der): [hash: string | undefined, salt: number] {
  const says = kind.kids?.[1]?.kids ?? []
  const at = (n: number) => says.find((k) => k.tag === 0xa0 + n)?.kids?.[0]
  const hash = at(0) ? SHA[oidOf(part(at(0), 0))] : 'SHA-1'
  const inner = at(1) ? SHA[oidOf(part(at(1), 1, 0))] : 'SHA-1'
  const salt = at(2)?.body.reduce((n, b) => n * 256 + b, 0) ?? 20
  return [hash === inner ? hash : undefined, salt]
}

/** The certificates from a signer's own up to the last one at hand that vouches for the one before. */
export function chainFrom(first: Certificate, all: readonly Certificate[]): Certificate[] {
  const out = [first]
  for (let c = first; !madeItself(c) && out.length < 10; ) {
    const next = all.find((o) => !out.includes(o) && same(o.subject, c.issuer))
    if (!next) break
    out.push((c = next))
  }
  return out
}
/** As many of those that vouch for one another as did sign for the one before: a name alone says nothing. */
export async function vouched(chain: readonly Certificate[]): Promise<Certificate[]> {
  const out: Certificate[] = []
  for (let i = 1; i < chain.length; i++) {
    const { kind, bytes, over } = chain[i - 1].signature
    if (!(await signedBy(chain[i], kind, undefined, bytes, over).catch(() => false))) break
    out.push(chain[i])
  }
  return out
}
export const fingerprint = async (c: Certificate) => new Uint8Array(await crypto.subtle.digest('SHA-256', joined([c.der])))
