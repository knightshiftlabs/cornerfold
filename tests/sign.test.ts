// Digital signatures: key files of every kind opened, documents signed with them, and signatures checked, ours and others'.
import { beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument, PDFName, degrees } from '@cantoo/pdf-lib'
import { checkSignatures } from '../src/lib/checkSign'
import { calledOf, readDer } from '../src/lib/der'
import { addFields } from '../src/lib/formMake'
import { NoUse, WrongPassword, makeKeyFile, openKeyFile } from '../src/lib/keyFile'
import { makeSeal, readSeal } from '../src/lib/seal'
import { describeKey, signPdf, signatureFields, type SignAsk } from '../src/lib/signPdf'
import { installBrowserImageApis } from './helpers/canvas'
import { textPdf } from './helpers/fixtures'

const key = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/keys/${name}.p12`))
const PASSWORD = 'secret123'
const KINDS: [file: string, password: string][] = [['modern', PASSWORD], ['legacy', PASSWORD], ['windows', PASSWORD], ['rc2', PASSWORD], ['sha512', PASSWORD], ['open', ''], ['words', 'pässwörd ₹'], ['p256', PASSWORD], ['p384', PASSWORD]]
const hasOpenssl = (() => {
  try {
    return /OpenSSL 3/.test(execFileSync('openssl', ['version']).toString())
  } catch {
    return false
  }
})()
const ask = (more: Partial<SignAsk> = {}): SignAsk => ({ keyFile: key('modern'), password: PASSWORD, now: Date.now(), when: '1 January 2027 at 17:30 GMT+5:30', ...more })
async function signed(bytes: Uint8Array, more: Partial<SignAsk> = {}) {
  const r = await signPdf(bytes, ask(more))
  if (r.status !== 'ok') throw new Error(r.status)
  return r.bytes
}
const pages = async (streams: boolean, turn = 0) => {
  const doc = await PDFDocument.create()
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([400, 600])
    page.drawText(`Page ${i + 1}`, { x: 50, y: 500 })
    page.setRotation(degrees(turn))
  }
  return doc.save({ useObjectStreams: streams })
}
beforeAll(() => installBrowserImageApis())

describe('key files', () => {
  it.each(KINDS)('%s.p12 opens with its password and no other, and what it signs is good', async (name, password) => {
    const file = await openKeyFile(key(name), password)
    expect(calledOf(file.mine.who)).toMatch(/^Asha Rao/)
    expect(calledOf(file.mine.by)).toBe('Test Root CA')
    expect(file.mine.who).toMatchObject({ org: 'Cornerfold Tests', country: 'IN', email: 'asha@example.org' })
    await expect(openKeyFile(key(name), `${password}x`)).rejects.toBeInstanceOf(WrongPassword)
    const text = new TextEncoder().encode('the document')
    const sum = async (hash: string) => new Uint8Array(createHash(hash.replace('-', '').toLowerCase()).update(text).digest())
    const seal = await makeSeal(await sum(file.way.hash), file)
    expect(await readSeal(seal, sum)).toMatchObject({ signed: true, matches: true })
    expect(await readSeal(seal, async (h) => (await sum(h)).map((b) => b ^ 1))).toMatchObject({ signed: true, matches: false })
    if (!hasOpenssl) return
    // What another program makes of it.
    const dir = mkdtempSync(join(tmpdir(), 'seal-'))
    writeFileSync(join(dir, 'seal.der'), seal)
    writeFileSync(join(dir, 'text'), text)
    execFileSync('openssl', ['cms', '-verify', '-binary', '-inform', 'DER', '-in', join(dir, 'seal.der'), '-content', join(dir, 'text'), '-noverify', '-out', join(dir, 'out')], { stdio: 'pipe' })
  })

  it('says why a file is of no use', async () => {
    const why = (b: Uint8Array, p = PASSWORD) => describeKey(b, p).then((r) => r.status)
    expect(await why(key('nokey'))).toBe('no-key')
    for (const b of [new Uint8Array(0), new Uint8Array([0x30]), new TextEncoder().encode('not a key'), key('modern').slice(0, 900), await textPdf(1)]) expect(await why(b)).toBe('not-one')
    expect(await why(key('modern'), '')).toBe('password')
    expect(await describeKey(key('modern'), PASSWORD)).toMatchObject({ status: 'ok', own: false, who: { name: 'Asha Rao (rsa)' }, by: { name: 'Test Root CA' } })
  })

  it('a certificate someone makes here opens again with its password, is theirs, and lasts five years', async () => {
    const now = new Date('2027-01-01T12:00:00Z')
    const file = await makeKeyFile('आशा Rao', 'asha@example.org', 'long enough ₹', now)
    const r = await describeKey(file, 'long enough ₹')
    expect(r).toMatchObject({ status: 'ok', own: true, who: { name: 'आशा Rao', email: 'asha@example.org' }, until: Date.UTC(2032, 0, 1, 12) })
    expect((await describeKey(file, 'long enough')).status).toBe('password')
    const [check] = await checkSignatures(await signed(await textPdf(1), { keyFile: file, password: 'long enough ₹', now: now.getTime() }))
    expect(check).toMatchObject({ verdict: 'good', all: true, own: true, chain: [] })
    if (!hasOpenssl) return
    const at = join(mkdtempSync(join(tmpdir(), 'key-')), 'k.p12')
    writeFileSync(at, file)
    const said = execFileSync('sh', ['-c', `openssl pkcs12 -in "${at}" -passin "pass:long enough ₹" -nokeys | openssl x509 -noout -text`], { stdio: ['pipe', 'pipe', 'pipe'] }).toString()
    expect(said).toMatch(/Public-Key: \(3072 bit\)/)
    expect(said).toMatch(/Digital Signature, Non Repudiation/)
  })

  it('refuses what only keeps the device busy: nesting without end, sizes that aren’t there, rounds by the billion', () => {
    for (const bytes of [new Uint8Array(4000).fill(0x30), Uint8Array.of(0x30, 0x84, 255, 255, 255, 255), Uint8Array.of(0x30, 0x80, 0x30, 0x80, 0x30, 0x80), new Uint8Array(200_000).map((_, i) => (i < 4 ? [0x30, 0x83, 3, 13][i] : i % 2 ? 0 : 5))]) expect(() => readDer(bytes)).toThrow()
  })
})

describe('signing a PDF', () => {
  it.each([['with packed objects', true, 0], ['written out in full', false, 0], ['turned', true, 90]] as const)('a file %s: nothing of it is touched, and the signature is good and says whose it is', async (_, streams, turn) => {
    const before = await pages(streams, turn)
    const after = await signed(before, { reason: 'I agree', location: 'Noida', place: { page: 1, x: 0.5, y: 0.8, w: 0.4, h: 0.1 } })
    expect(Buffer.from(after.subarray(0, before.length)).equals(Buffer.from(before))).toBe(true)
    expect(await checkSignatures(after)).toEqual([expect.objectContaining({ verdict: 'good', all: true, own: false, reason: 'I agree', location: 'Noida', chain: ['Test Root CA'], who: expect.objectContaining({ name: 'Asha Rao (rsa)' }) })])
    const doc = await PDFDocument.load(after)
    const { inkAt } = await import('./e2e/pdf')
    // It shows where it was put, upright as the page is seen.
    expect(doc.getPage(1).node.Annots()!.size()).toBe(1)
    const points = Array.from({ length: 60 }, (_, i) => [0.5 + (0.4 * (i % 20)) / 20, 0.805 + 0.03 * Math.floor(i / 20)] as [number, number])
    expect((await inkAt(after, points, 2)).some(Boolean)).toBe(true)
    expect((await inkAt(after, points.map(([x, y]) => [x - 0.45, y] as [number, number]), 2)).some(Boolean)).toBe(false)
  })

  it('a second person signs after the first, and both are good; the first is told apart as not the last', async () => {
    const one = await signed(await pages(true))
    const two = await signed(one, { keyFile: key('p384') })
    expect((await checkSignatures(two)).map((c) => [c.verdict, c.all, c.who?.name])).toEqual([['good', false, 'Asha Rao (rsa)'], ['good', true, 'Asha Rao (p384)']])
    // What the first one signed can be taken out again, byte for byte.
    const [first] = await checkSignatures(two)
    expect(Buffer.from(two.subarray(0, first.signed)).equals(Buffer.from(one))).toBe(true)
  })

  it('goes into the place a form has for it, and only an empty one', async () => {
    const doc = await PDFDocument.load(await pages(true))
    await addFields(doc, [{ page: doc.getPage(1), turned: 0, mark: { id: 'a', kind: 'field', type: 'sign', name: 'Signature of tenant', x: 0.1, y: 0.5, w: 0.4, h: 0.1 } as never }])
    const before = await doc.save()
    expect(signatureFields(await PDFDocument.load(before)).empty.map((f) => f.name)).toEqual(['Signature of tenant'])
    const after = await signed(before, { field: 'Signature of tenant' })
    expect(signatureFields(await PDFDocument.load(after))).toMatchObject({ empty: [], signed: 1 })
    expect((await checkSignatures(after))[0]).toMatchObject({ verdict: 'good', all: true })
    expect((await signPdf(after, ask({ field: 'Signature of tenant' }))).status).toBe('broken')
  })

  it('a name or a reason in any script, and a picture of a signature', async () => {
    const { createCanvas } = await import('@napi-rs/canvas')
    const canvas = createCanvas(120, 40)
    canvas.getContext('2d').fillRect(0, 0, 120, 40)
    const after = await signed(await pages(true), { reason: 'मैं सहमत हूँ', place: { page: 0, x: 0.1, y: 0.5, w: 0.6, h: 0.12 }, picture: { bytes: new Uint8Array(canvas.toBuffer('image/png')), mime: 'image/png' } })
    expect((await checkSignatures(after))[0]).toMatchObject({ verdict: 'good', reason: 'मैं सहमत हूँ' })
    const { inkAt } = await import('./e2e/pdf')
    expect(await inkAt(after, [[0.2, 0.56]])).toEqual([true])
  })

  it('doesn’t sign with a certificate that ran out or isn’t valid yet, nor a file it can’t follow', async () => {
    const doc = await pages(true)
    expect((await signPdf(doc, ask({ now: Date.UTC(2150, 0) }))).status).toBe('late')
    expect((await signPdf(doc, ask({ now: Date.UTC(2020, 0) }))).status).toBe('early')
    expect((await signPdf(doc, ask({ password: 'no' }))).status).toBe('password')
    const text = Buffer.from(await pages(false)).toString('latin1')
    expect((await signPdf(new Uint8Array(Buffer.from(text.replace(/startxref\s+\d+/, 'startxref\n12'), 'latin1')), ask())).status).toBe('broken')
  })

  it('stays out of a document that its first signer closed', async () => {
    const doc = await PDFDocument.load(await pages(true))
    const { context, catalog } = doc
    catalog.set(PDFName.of('Perms'), context.obj({ DocMDP: { Type: 'Sig', Reference: [{ Type: 'SigRef', TransformMethod: 'DocMDP', TransformParams: { P: 1 } }] } }))
    expect((await signPdf(await doc.save(), ask())).status).toBe('closed')
  })
})

describe('checking signatures', () => {
  const file = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/signed/${name}.pdf`))

  it.each(['pkcs7', 'pss'])('reads those another program made (%s)', async (name) => {
    expect(await checkSignatures(file(name))).toEqual([expect.objectContaining({ verdict: 'good', all: true, chain: ['Test Root CA'], time: expect.any(Number) })])
  })

  it('sees any change to what was signed, and anything added since', async () => {
    const good = file('pkcs7')
    for (const at of [20, 700, 1500, good.length - 30]) {
      const bad = good.slice()
      bad[at] ^= 1
      const r = await checkSignatures(bad).catch(() => null) // one that can't be opened any more is no good either
      expect(r?.some((c) => c.verdict === 'good') ?? false, `byte ${at}`).toBe(false)
    }
    const more = new Uint8Array([...good, ...new TextEncoder().encode('\n% more\n')])
    expect((await checkSignatures(more))[0]).toMatchObject({ verdict: 'good', all: false, signed: good.length })
  })

  it('isn’t taken in by a gap with more in it than the signature, or by ranges that leave something out', async () => {
    const good = Buffer.from(file('pkcs7')).toString('latin1')
    const [range, a, b, c] = /\/ByteRange\s*\[\s*0 (\d+) (\d+) (\d+)\s*\]/.exec(good)!
    const put = (x: number, y: number, z: number) => new Uint8Array(Buffer.from(good.replace(range, `/ByteRange [0 ${x} ${y} ${z}]`.padEnd(range.length).slice(0, range.length)), 'latin1'))
    for (const [x, y, z] of [[+a - 40, +b, +c], [+a, +b + 40, +c - 40], [+a, +b, +c - 60]]) expect((await checkSignatures(put(x, y, z)))[0].verdict === 'good' && (await checkSignatures(put(x, y, z)))[0].all).toBe(false)
  })

  it('says the reason that was signed, not one put in its place since', async () => {
    const good = await signed(await pages(false), { reason: 'I have read it', location: 'Pune' })
    expect((await checkSignatures(good))[0]).toMatchObject({ verdict: 'good', all: true, reason: 'I have read it', location: 'Pune' })
    const text = Buffer.from(good).toString('latin1')
    // The same entry, added again behind the signed part, with another reason and another day.
    const [entry, number] = /(\d+) 0 obj\s*<<(?:(?!endobj)[^])*?\/ByteRange(?:(?!endobj)[^])*?endobj/.exec(text)!
    const prev = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)![1]
    const trailer = text.slice(text.lastIndexOf('trailer'))
    const [root, size] = [/\/Root (\d+ \d+ R)/.exec(trailer)![1], /\/Size (\d+)/.exec(trailer)![1]]
    const other = entry.replace(/\/Reason\s*(?:\([^)]*\)|<[0-9A-Fa-f]*>)/, '/Reason (I owe you a million)').replace(/\/M\s*(?:\([^)]*\)|<[0-9A-Fa-f]*>)/, '/M (D:20200101000000Z)')
    expect(other).not.toBe(entry)
    const at = good.length + 1
    const more = `\n${other}\nxref\n${number} 1\n${String(at).padStart(10, '0')} 00000 n \ntrailer\n<< /Size ${size} /Root ${root} /Prev ${prev} >>\nstartxref\n${at + other.length + 1}\n%%EOF\n`
    const [check] = await checkSignatures(new Uint8Array(Buffer.from(text + more, 'latin1')))
    expect(check).toMatchObject({ verdict: 'good', all: false, signed: good.length, reason: 'I have read it', location: 'Pune' })
    expect(new Date(check.time!).getUTCFullYear()).toBeGreaterThan(2020)
  })

  it('a certificate that only names its maker isn’t shown as vouched for', async () => {
    // Asha's certificate beside one that bears the maker's name but didn't sign it.
    const mine = await openKeyFile(key('modern'), PASSWORD)
    const fake = await openKeyFile(await makeKeyFile('Someone else', '', 'long enough'), 'long enough')
    const named = { ...fake.mine, subject: mine.mine.issuer }
    const { chainFrom, vouched } = await import('../src/lib/certificate')
    expect(await vouched(chainFrom(mine.mine, [mine.mine, named]))).toEqual([])
    expect((await vouched(chainFrom(mine.mine, mine.all))).map((c) => calledOf(c.who))).toEqual(['Test Root CA'])
  })

  it('finds none where there is none', async () => {
    expect(await checkSignatures(await textPdf(2))).toEqual([])
  })
})
