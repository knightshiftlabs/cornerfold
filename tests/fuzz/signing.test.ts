// Attacks on digital signatures: key files and signed PDFs, changed at random. A file may be refused, but never without
// an answer, nor after minutes. And whatever is changed in what was signed, no signature over it may be called good.
import { beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PDFDocument } from '@cantoo/pdf-lib'
import { checkSignatures } from '../../src/lib/checkSign'
import { describeKey, signPdf } from '../../src/lib/signPdf'
import { installBrowserImageApis } from '../helpers/canvas'
import { classifyUnhandled } from '../helpers/fuzzErrors'
import { bytes, latin, rounds, spoil } from '../helpers/rounds'

const KEYS: [string, string][] = [['modern', 'secret123'], ['legacy', 'secret123'], ['windows', 'secret123'], ['rc2', 'secret123'], ['open', ''], ['words', 'pässwörd ₹'], ['p256', 'secret123']]
const keys = KEYS.map(([name, password]) => ({ file: latin(new Uint8Array(readFileSync(`tests/fixtures/keys/${name}.p12`))), password }))
/** Pieces of the notation key files and signatures are written in: tags, lengths that lie, names of ciphers. */
const PIECES = ['\x30\x80', '\x00\x00', '\x30\x84\x7f\xff\xff\xff', '\x04\x82\xff\xff', '\x24\x80', '\xa0\x80', '\x02\x04\x7f\xff\xff\xff', '\x02\x01\x00', '\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x05\x0d', '\x06\x0a\x2a\x86\x48\x86\xf7\x0d\x01\x0c\x01\x03', '\x31\x00', '\x05\x00', '\x30'.repeat(200)]
const PDF_PIECES = ['/ByteRange [0 0 0 0]', '/ByteRange [0 1 2 3]', '/Contents <00>', '/V 1 0 R', '/Kids [1 0 R]', '/FT /Sig', '/Parent 5 0 R', 'endobj', '<<', '>>', '[', ']', '/Fields []', 'startxref\n0\n%%EOF', '/Perms << /DocMDP 9 0 R >>', '/Encrypt 4 0 R']

let signed: { text: string; from: number; to: number }[] = []
let plain: string[] = []
const ours: string[] = []
beforeAll(async () => {
  installBrowserImageApis()
  process.on('unhandledRejection', (reason) => {
    if (classifyUnhandled(reason) !== 'parser') ours.push(String((reason as Error)?.stack ?? reason).split('\n').slice(0, 3).join(' | '))
  })
  const files: Uint8Array[] = ['pkcs7', 'pss'].map((n) => new Uint8Array(readFileSync(`tests/fixtures/signed/${n}.pdf`)))
  for (const streams of [false, true]) {
    const doc = await PDFDocument.create()
    doc.addPage([300, 400]).drawText('To be signed', { x: 40, y: 300 })
    const before = await doc.save({ useObjectStreams: streams })
    plain.push(latin(before))
    const r = await signPdf(before, { keyFile: bytes(keys[0].file), password: keys[0].password, reason: 'I agree', now: Date.now(), when: 'now', place: { page: 0, x: 0.1, y: 0.1, w: 0.5, h: 0.1 } })
    if (r.status !== 'ok') throw new Error(r.status)
    files.push(r.bytes)
  }
  signed = files.map((f) => {
    const text = latin(f)
    const [, b, c] = /\/ByteRange\s*\[\s*0 (\d+) (\d+)/.exec(text)!.map(Number)
    return { text, from: b, to: c }
  })
})

it('a spoilt key file is refused or opened, with an answer either way', async () => {
  const seen: Record<string, number> = {}
  await rounds(0.5, async (t, keep) => {
    const { file, password } = t.pick(keys)
    const bad = bytes(spoil(file, t, PIECES))
    keep(bad, 'p12')
    const { status } = await describeKey(bad, password)
    seen[status] = (seen[status] ?? 0) + 1
  })
  console.log('key files:', JSON.stringify(seen))
})

it('no change to what was signed is called good, and none to a file brings the check down', async () => {
  let [refused, changed, still] = [0, 0, 0]
  await rounds(1, async (t, keep) => {
    const { text, from, to } = t.pick(signed)
    // One byte of what was signed, or changes of every kind anywhere.
    let bad = text
    if (t.r() < 0.5) {
      let at = t.int(0, text.length - 1)
      if (at >= from && at < to) at = t.r() < 0.5 ? t.int(0, from - 1) : t.int(to, text.length - 1)
      bad = text.slice(0, at) + String.fromCharCode(text.charCodeAt(at) ^ (1 << t.int(0, 7))) + text.slice(at + 1)
    } else bad = spoil(text, t, PDF_PIECES)
    keep(bytes(bad), 'pdf')
    const checks = await checkSignatures(bytes(bad)).catch(() => null)
    if (!checks) return void refused++
    for (const c of checks) {
      if (c.verdict !== 'good') return void changed++
      // Good can only be what covers the very bytes that were signed.
      const same = bad.slice(0, from) === text.slice(0, from) && bad.slice(to, c.signed) === text.slice(to)
      expect(same, 'a signature over something else is called good').toBe(true)
      if (c.all) expect(c.signed).toBe(bad.length)
      still++
    }
  })
  console.log(`signed files: ${refused} can’t be read any more, ${changed} seen as changed, ${still} where only what nobody signed was changed`)
  expect(changed).toBeGreaterThan(0)
})

it('a spoilt PDF is signed properly or not at all', async () => {
  const seen: Record<string, number> = {}
  await rounds(0.3, async (t, keep) => {
    const bad = bytes(spoil(t.pick([...plain, ...signed.map((s) => s.text)]), t, PDF_PIECES))
    keep(bad, 'pdf')
    const r = await signPdf(bad, { keyFile: bytes(keys[6].file), password: keys[6].password, now: Date.now(), when: 'now', ...(t.r() < 0.5 ? { place: { page: 0, x: 0.1, y: 0.5, w: 0.5, h: 0.1 } } : {}) }).catch((e: unknown) => ({ status: `thrown: ${String(e).slice(0, 60)}` as const, bytes: undefined }))
    const kind = r.status.startsWith('thrown') ? 'couldn’t be read' : r.status
    seen[kind] = (seen[kind] ?? 0) + 1
    if (r.status !== 'ok') return
    expect(Buffer.from(r.bytes!.subarray(0, bad.length)).equals(Buffer.from(bad)), 'the file itself was touched').toBe(true)
    expect((await checkSignatures(r.bytes!)).some((c) => c.verdict === 'good' && c.all), 'our own signature is not good').toBe(true)
  })
  console.log('signing spoilt files:', JSON.stringify(seen))
})

it('nothing of ours failed behind the scenes', () => expect(ours).toEqual([]))
