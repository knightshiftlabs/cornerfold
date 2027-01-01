// The signature itself, as PDFs carry it (CMS, RFC 5652, in the form PAdES asks for): what the document was summed up to,
// whose certificate signed that, and with which others it came. Makes one, and checks those that others made.
import { SHA, chainFrom, readCertificate, signedBy, type Certificate } from './certificate'
import { NULL, NotDer, bytesIn, der, joined, octets, oid, oidOf, part, readDer, same, seq, setOf, timeOf, whole, type Der } from './der'
import { signWith, type KeyFile } from './keyFile'

const SIGNED = '1.2.840.113549.1.7.2'
const DATA = '1.2.840.113549.1.7.1'
const STAMP = '1.2.840.113549.1.9.16.1.4'
const KIND = '1.2.840.113549.1.9.3'
const SUM = '1.2.840.113549.1.9.4'
const TIME = '1.2.840.113549.1.9.5'
/** Says which certificate signed, so that no other with the same key can be put in its place. */
const WHICH = '1.2.840.113549.1.9.16.2.47'
const HASHES: Record<KeyFile['way']['hash'], string> = { 'SHA-256': '2.16.840.1.101.3.4.2.1', 'SHA-384': '2.16.840.1.101.3.4.2.2', 'SHA-512': '2.16.840.1.101.3.4.2.3' }

const sumOf = async (hash: string, b: Uint8Array) => new Uint8Array(await crypto.subtle.digest(hash, joined([b])))

/** Signs what a document was summed up to (`digest`, by the hash the key goes with). */
export async function makeSeal(digest: Uint8Array, file: KeyFile): Promise<Uint8Array> {
  const hash = seq(oid(HASHES[file.way.hash]), NULL)
  const attribute = (id: string, value: Uint8Array) => seq(oid(id), setOf(value))
  const said = setOf(attribute(KIND, oid(DATA)), attribute(SUM, bytesIn(digest)), attribute(WHICH, seq(seq(seq(bytesIn(await sumOf('SHA-256', file.mine.der)))))))
  const signature = await signWith(file, said)
  const signer = seq(whole(1), seq(file.mine.issuer, file.mine.serial), hash, joined([Uint8Array.of(0xa0), said.subarray(1)]), signature.kind, bytesIn(signature.bytes))
  const certificates = chainFrom(file.mine, file.all).map((c) => c.der)
  return seq(oid(SIGNED), der(0xa0, seq(whole(1), setOf(hash), seq(oid(DATA)), der(0xa0, ...certificates), setOf(signer))))
}

export interface Seal {
  signer: Certificate
  chain: Certificate[]
  /** Whether the certificate signed this; undefined when it was signed in a way that can't be checked here. */
  signed: boolean | undefined
  /** Whether the document is the one that was signed. */
  matches: boolean | undefined
  /** When, as the signer's own device had it; or as a time-stamping service did, if that is what this is. */
  time?: Date
  stamp?: true
}
/** `sum` gives what the document adds up to, by the hash asked for. */
export async function readSeal(bytes: Uint8Array, sum: (hash: string) => Promise<Uint8Array>): Promise<Seal> {
  const all = readDer(bytes)
  if (oidOf(part(all, 0)) !== SIGNED) throw new NotDer()
  const body = part(all, 1, 0)
  const holds = part(body, 2)
  const certificates = (body.kids!.find((k) => k.tag === 0xa0)?.kids ?? []).flatMap((k) => {
    try {
      return k.tag === 0x30 ? [readCertificate(k.whole)] : []
    } catch {
      return []
    }
  })
  const signer = part(body, body.kids!.length - 1, 0)
  const by = part(signer, 1)
  const mine = certificates.find((c) => (by.tag === 0x30 ? same(part(by, 0).whole, c.issuer) && same(part(by, 1).whole, c.serial) : holdsKeyId(c, octets(by))))
  if (!mine) throw new NotDer()
  const hash = SHA[oidOf(part(signer, 2, 0))]
  const said = part(signer, 3).tag === 0xa0 ? part(signer, 3) : undefined
  const at = said ? 4 : 3
  const [kind, signature] = [part(signer, at), octets(part(signer, at + 1))]
  const attribute = (id: string) => said?.kids!.find((a) => oidOf(part(a, 0)) === id)?.kids?.[1]?.kids?.[0]

  const inner = holds.kids?.[1] ? octets(part(holds, 1, 0)) : null
  const out: Seal = { signer: mine, chain: chainFrom(mine, certificates), signed: undefined, matches: undefined }
  const time = attribute(TIME)
  if (time) out.time = timeOf(time)
  if (!hash) return out
  const document = await sum(hash)
  const signedOver = said ? joined([Uint8Array.of(0x31), said.whole.subarray(1)]) : null
  if (!signedOver) {
    // Without anything said along with it, the document itself is what was signed.
    return out
  }
  out.signed = await signedBy(mine, kind, hash, signature, signedOver)
  const told = attribute(SUM)
  if (!told) out.matches = false
  else if (!inner) out.matches = same(octets(told), document)
  else {
    // What was signed is not the document but something about it: its sum the old way, or a time stamp over it.
    const right = same(octets(told), await sumOf(hash, inner))
    if (oidOf(part(holds, 0)) === STAMP) {
      const stamp = readDer(inner)
      const over = SHA[oidOf(part(stamp, 2, 0, 0))]
      out.matches = right && !!over && same(octets(part(stamp, 2, 1)), await sum(over))
      out.time = timeOf(part(stamp, 4))
      out.stamp = true
    } else out.matches = right && same(inner, await sum('SHA-1'))
  }
  return out
}

/** Some signers are pointed to by a number for their key, which the certificate gives among its extras. */
function holdsKeyId(c: Certificate, id: Uint8Array): boolean {
  const extras = part(readDer(c.der), 0).kids!.find((k) => k.tag === 0xa3)?.kids?.[0]?.kids ?? []
  const one: Der | undefined = extras.find((e) => oidOf(part(e, 0)) === '2.5.29.14')
  return !!one && same(octets(readDer(octets(part(one, one.kids!.length - 1)))), id)
}
