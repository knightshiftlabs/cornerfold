// A certificate and its private key, as they are kept in a file under a password (.p12 or .pfx, PKCS #12). Opened on the
// device and forgotten with the tab. Also makes one, for people who have none: it proves nothing about who they are, only
// that a document is as they left it.
import { curveOf, readCertificate, signedBy, type Certificate } from './certificate'
import { NULL, NotDer, bytesIn, countOf, der, joined, octets, oid, oidOf, part, readDer, same, seq, setOf, timeIn, whole, words, type Der } from './der'
import { openRc2, openTripleDes } from './oldCiphers'

export class WrongPassword extends Error {}
/** There is a file, but not what is needed in it: no private key, or one of a kind the browser can't sign with. */
export class NoUse extends Error {
  constructor(public why: 'no-key' | 'kind' | 'not-one') {
    super(why)
  }
}
export interface KeyFile {
  key: CryptoKey
  /** How it signs, and what the document is summed up with. */
  way: { rsa: true; hash: 'SHA-256' } | { rsa: false; curve: number; hash: 'SHA-256' | 'SHA-384' | 'SHA-512' }
  /** The signer's own certificate. */
  mine: Certificate
  all: Certificate[]
}

const DATA = '1.2.840.113549.1.7.1'
const LOCKED = '1.2.840.113549.1.7.6'
const PBES2 = '1.2.840.113549.1.5.13'
const PBKDF2 = '1.2.840.113549.1.5.12'
const HMAC: Record<string, string> = { '1.2.840.113549.2.7': 'SHA-1', '1.2.840.113549.2.9': 'SHA-256', '1.2.840.113549.2.10': 'SHA-384', '1.2.840.113549.2.11': 'SHA-512' }
const AES: Record<string, number> = { '2.16.840.1.101.3.4.1.2': 16, '2.16.840.1.101.3.4.1.22': 24, '2.16.840.1.101.3.4.1.42': 32 }
const TRIPLE_DES = '1.2.840.113549.3.7'
/** The ways of the 1990s: a cipher, and how long its key is. */
const OLD: Record<string, ['des' | 'rc2', number]> = { '1.2.840.113549.1.12.1.3': ['des', 24], '1.2.840.113549.1.12.1.4': ['des', 16], '1.2.840.113549.1.12.1.5': ['rc2', 16], '1.2.840.113549.1.12.1.6': ['rc2', 5] }
const SUMS: Record<string, [name: string, block: number]> = { '1.3.14.3.2.26': ['SHA-1', 64], '2.16.840.1.101.3.4.2.1': ['SHA-256', 64], '2.16.840.1.101.3.4.2.2': ['SHA-384', 128], '2.16.840.1.101.3.4.2.3': ['SHA-512', 128] }
/** More rounds than any program uses; a file that asks for more only wants to keep the device busy. */
const MOST_ROUNDS = 10_000_000
const MOST_OLD_ROUNDS = 300_000

const sum = async (name: string, b: Uint8Array) => new Uint8Array(await crypto.subtle.digest(name, joined([b])))

/** The password the old way: two bytes a letter and two zeros to end it. */
const wideWords = (s: string) => Uint8Array.from([...Array.from(s, (_, i) => s.charCodeAt(i)), 0].flatMap((c) => [c >> 8, c & 255]))

/** A key, a starting block or a seal drawn from a password (RFC 7292, appendix B). `use` is 1, 2 or 3 for these. */
async function oldKey(name: string, block: number, use: number, password: Uint8Array, salt: Uint8Array, rounds: number, size: number): Promise<Uint8Array> {
  if (rounds < 1 || rounds > MOST_OLD_ROUNDS) throw new NoUse('kind')
  const filled = (b: Uint8Array) => Uint8Array.from({ length: block * Math.ceil(b.length / block) }, (_, i) => b[i % b.length])
  const input = joined([filled(salt), filled(password)])
  const out: Uint8Array[] = []
  for (let n = 0; n < size; ) {
    let a = await sum(name, joined([new Uint8Array(block).fill(use), input]))
    for (let i = 1; i < rounds; i++) a = new Uint8Array(await crypto.subtle.digest(name, a))
    out.push(a)
    n += a.length
    if (n >= size) break
    const b = Uint8Array.from({ length: block }, (_, i) => a[i % a.length])
    for (let at = 0; at < input.length; at += block) {
      let carry = 1
      for (let i = block - 1; i >= 0; i--) {
        carry += input[at + i] + b[i]
        input[at + i] = carry & 255
        carry >>= 8
      }
    }
  }
  return joined(out).subarray(0, size)
}

/** Unlocks something that says itself how it is locked. Null when the password is not the one. */
async function unlock(how: Der, data: Uint8Array, password: string): Promise<Uint8Array | null> {
  const way = oidOf(part(how, 0))
  const old = OLD[way]
  if (old) {
    const [salt, rounds] = [octets(part(how, 1, 0)), countOf(part(how, 1, 1))]
    for (const p of password ? [wideWords(password)] : [wideWords(''), new Uint8Array(0)]) {
      const key = await oldKey('SHA-1', 64, 1, p, salt, rounds, old[1])
      const iv = await oldKey('SHA-1', 64, 2, p, salt, rounds, 8)
      const out = old[0] === 'des' ? openTripleDes(data, key, iv) : openRc2(data, key, old[1] * 8, iv)
      if (out) return out
    }
    return null
  }
  if (way !== PBES2 || oidOf(part(how, 1, 0, 0)) !== PBKDF2) throw new NoUse('kind')
  const said = part(how, 1, 0, 1)
  const cipher = part(how, 1, 1)
  const size = AES[oidOf(part(cipher, 0))] ?? (oidOf(part(cipher, 0)) === TRIPLE_DES ? 24 : 0)
  const rounds = countOf(part(said, 1))
  const by = said.kids!.slice(2).find((k) => k.tag === 0x30)
  const hash = by ? HMAC[oidOf(part(by, 0))] : 'SHA-1'
  if (!size || !hash || rounds < 1 || rounds > MOST_ROUNDS) throw new NoUse('kind')
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const key = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash, salt: joined([octets(part(said, 0))]), iterations: rounds }, base, size * 8))
  const iv = joined([octets(part(cipher, 1))])
  if (AES[oidOf(part(cipher, 0))] === undefined) return openTripleDes(data, key, iv)
  const k = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['decrypt'])
  return crypto.subtle.decrypt({ name: 'AES-CBC', iv }, k, joined([data])).then(
    (b) => new Uint8Array(b),
    () => null,
  )
}

/** Whether the seal over the whole file is right with this password; undefined when there is none, or one of a newer kind. */
async function sealed(mac: Der | undefined, over: Uint8Array, password: string): Promise<boolean | undefined> {
  if (!mac) return undefined
  const how = SUMS[oidOf(part(mac, 0, 0, 0))]
  if (!how) return undefined
  const [name, block] = how
  const want = octets(part(mac, 0, 1))
  const rounds = mac.kids![2] ? countOf(mac.kids![2]) : 1
  for (const p of password ? [wideWords(password)] : [wideWords(''), new Uint8Array(0)]) {
    const key = await oldKey(name, block, 3, p, octets(part(mac, 1)), rounds, want.length)
    const k = await crypto.subtle.importKey('raw', joined([key]), { name: 'HMAC', hash: name }, false, ['sign'])
    if (same(new Uint8Array(await crypto.subtle.sign('HMAC', k, joined([over]))), want)) return true
  }
  return false
}

export async function openKeyFile(bytes: Uint8Array, password: string): Promise<KeyFile> {
  const keys: Uint8Array[] = []
  const all: Certificate[] = []
  try {
    const file = readDer(bytes)
    const content = part(file, 1)
    if (oidOf(part(content, 0)) !== DATA) throw new NoUse('kind')
    const inside = octets(part(content, 1, 0))
    if ((await sealed(file.kids![2], inside, password)) === false) throw new WrongPassword()
    const bags = async (list: Der, depth: number): Promise<void> => {
      if (depth > 5) throw new NotDer()
      for (const bag of list.kids ?? []) {
        const kind = oidOf(part(bag, 0)).replace('1.2.840.113549.1.12.10.1.', '')
        const value = part(bag, 1, 0)
        if (kind === '1') keys.push(value.whole)
        else if (kind === '2') {
          const key = await unlock(part(value, 0), octets(part(value, 1)), password)
          if (!key) throw new WrongPassword()
          keys.push(key)
        } else if (kind === '3' && oidOf(part(value, 0)) === '1.2.840.113549.1.9.22.1') all.push(readCertificate(octets(part(value, 1, 0))))
        else if (kind === '6') await bags(value, depth + 1)
      }
    }
    for (const safe of readDer(inside).kids ?? []) {
      const kind = oidOf(part(safe, 0))
      if (kind === DATA) await bags(readDer(octets(part(safe, 1, 0))), 0)
      else if (kind === LOCKED) {
        const held = part(safe, 1, 0, 1)
        const open = await unlock(part(held, 1), octets(part(held, 2)), password)
        if (!open) throw new WrongPassword()
        await bags(readDer(open), 0)
      }
    }
  } catch (e) {
    if (e instanceof WrongPassword || e instanceof NoUse) throw e
    throw new NoUse('not-one')
  }
  if (!keys.length || !all.length) throw new NoUse('no-key')
  let odd = false
  for (const pkcs8 of keys) {
    try {
      const curve = curveOf(part(readDer(pkcs8), 1))
      const way: KeyFile['way'] = curve ? { rsa: false, curve: curve[1], hash: curve[1] === 32 ? 'SHA-256' : curve[1] === 48 ? 'SHA-384' : 'SHA-512' } : { rsa: true, hash: 'SHA-256' }
      const key = await crypto.subtle.importKey('pkcs8', joined([pkcs8]), curve ? { name: 'ECDSA', namedCurve: curve[0] } : { name: 'RSASSA-PKCS1-v1_5', hash: way.hash }, false, ['sign'])
      // Its certificate is the one that says yes to what it signs.
      const test = crypto.getRandomValues(new Uint8Array(32))
      const made = await signWith({ key, way }, test)
      for (const mine of all) if (await signedBy(mine, readDer(made.kind), way.hash, made.bytes, test)) return { key, way, mine, all }
    } catch {
      odd = true
    }
  }
  throw new NoUse(odd ? 'kind' : 'no-key')
}

/** Signs some bytes, and says how. */
export async function signWith({ key, way }: Pick<KeyFile, 'key' | 'way'>, data: Uint8Array): Promise<{ kind: Uint8Array; bytes: Uint8Array }> {
  const raw = new Uint8Array(await crypto.subtle.sign(way.rsa ? 'RSASSA-PKCS1-v1_5' : { name: 'ECDSA', hash: way.hash }, key, joined([data])))
  if (way.rsa) return { kind: seq(oid('1.2.840.113549.1.1.11'), NULL), bytes: raw }
  const last = { 'SHA-256': 2, 'SHA-384': 3, 'SHA-512': 4 }[way.hash]
  return { kind: seq(oid(`1.2.840.10045.4.3.${last}`)), bytes: seq(whole(raw.subarray(0, way.curve)), whole(raw.subarray(way.curve))) }
}

const YEARS = 5
/** Makes a certificate in someone's own name, signed by nobody but itself, and locks it with its key in a file. */
export async function makeKeyFile(name: string, email: string, password: string, now = new Date()): Promise<Uint8Array> {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 3072, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const [pkcs8, spki] = [new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)), new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))]
  const attribute = (id: string, value: Uint8Array) => setOf(seq(oid(id), value))
  const who = seq(attribute('2.5.4.3', words(name)), ...(email ? [attribute('1.2.840.113549.1.9.1', der(22, new TextEncoder().encode(email)))] : []))
  const until = new Date(now)
  until.setUTCFullYear(until.getUTCFullYear() + YEARS)
  const extension = (id: string, value: Uint8Array, vital = false) => seq(oid(id), ...(vital ? [Uint8Array.of(1, 1, 255)] : []), bytesIn(value))
  const number = crypto.getRandomValues(new Uint8Array(16))
  number[0] = (number[0] & 127) | 1
  const kind = seq(oid('1.2.840.113549.1.1.11'), NULL)
  const keyId = (await sum('SHA-1', part(readDer(spki), 1).body.subarray(1))) as Uint8Array
  const body = seq(
    der(0xa0, whole(2)),
    whole(number),
    kind,
    who,
    seq(timeIn(new Date(now.getTime() - 5 * 60_000)), timeIn(until)),
    who,
    spki,
    // For signing documents and nothing else: not for vouching for others.
    der(0xa3, seq(extension('2.5.29.19', seq(), true), extension('2.5.29.15', Uint8Array.of(3, 2, 6, 0xc0), true), extension('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.36'), oid('1.2.840.113583.1.1.5'))), extension('2.5.29.14', bytesIn(keyId)))),
  )
  const mine = { key: pair.privateKey, way: { rsa: true, hash: 'SHA-256' } as const }
  const signature = await signWith(mine, body)
  const certificate = seq(body, kind, der(3, Uint8Array.of(0), signature.bytes))

  const rounds = 600_000
  const lock = async (data: Uint8Array) => {
    const [salt, iv] = [crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(16))]
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-CBC', length: 256 }, false, ['encrypt'])
    const how = seq(oid(PBES2), seq(seq(oid(PBKDF2), seq(bytesIn(salt), whole(rounds), seq(oid('1.2.840.113549.2.9'), NULL))), seq(oid('2.16.840.1.101.3.4.1.42'), bytesIn(iv))))
    return { how, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, joined([data]))) }
  }
  // Both carry the same mark, by which programs know that they belong together, and the name to show for them.
  const marks = setOf(seq(oid('1.2.840.113549.1.9.21'), setOf(bytesIn(keyId))), seq(oid('1.2.840.113549.1.9.20'), setOf(der(30, wideWords(name).subarray(0, -2)))))
  const bag = (n: number, value: Uint8Array) => seq(oid(`1.2.840.113549.1.12.10.1.${n}`), der(0xa0, value), marks)
  const key = await lock(pkcs8)
  const certs = await lock(seq(bag(3, seq(oid('1.2.840.113549.1.9.22.1'), der(0xa0, bytesIn(certificate))))))
  const inside = seq(
    seq(oid(LOCKED), der(0xa0, seq(whole(0), seq(oid(DATA), certs.how, der(0x80, certs.data))))),
    seq(oid(DATA), der(0xa0, bytesIn(seq(bag(2, seq(key.how, bytesIn(key.data))))))),
  )
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const seal = await crypto.subtle.importKey('raw', joined([await oldKey('SHA-256', 64, 3, wideWords(password), salt, 10_000, 32)]), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', seal, inside))
  return seq(whole(3), seq(oid(DATA), der(0xa0, bytesIn(inside))), seq(seq(seq(oid('2.16.840.1.101.3.4.2.1'), NULL), bytesIn(mac)), bytesIn(salt), whole(10_000)))
}
