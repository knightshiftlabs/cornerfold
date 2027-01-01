// Word, Excel and PowerPoint files locked with a password: opened with it, and with nothing else.
// locked-2010.xlsx was locked by msoffcrypto-tool ("agile", password "पास word1"), locked-2007.docx by LibreOffice
// ("standard", password "secret123").
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { unzipSync } from 'fflate'
import { HASHES, unlockOffice } from '../src/lib/officeLock'

const file = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/office/${name}`))

describe('locked Office files', () => {
  it('hashes as the standard says, at every length around a block', () => {
    for (const h of Object.values(HASHES))
      for (const n of [0, 1, 3, 20, 55, 56, 63, 64, 65, 111, 112, 113, 127, 128, 129, 300, 5000]) {
        const b = new Uint8Array(randomBytes(n))
        expect(Buffer.from(h.run(b)).toString('hex'), `${h.name} of ${n}`).toBe(createHash(h.name.replace('-', '')).update(b).digest('hex'))
      }
  })

  it('opens one from Office 2010 and later, to the last byte', async () => {
    const r = await unlockOffice(file('locked-2010.xlsx'), 'पास word1')
    expect(r.status).toBe('ok')
    expect(Buffer.from((r as { bytes: Uint8Array }).bytes).equals(Buffer.from(file('invoice.xlsx')))).toBe(true)
  })

  it('opens one locked the way of Office 2007', async () => {
    const r = await unlockOffice(file('locked-2007.docx'), 'secret123')
    expect(r.status).toBe('ok')
    expect(Object.keys(unzipSync((r as { bytes: Uint8Array }).bytes))).toContain('word/document.xml')
  })

  it('says when the password is wrong', async () => {
    for (const [name, near] of [['locked-2010.xlsx', 'पास word2'], ['locked-2007.docx', 'secret1234']]) for (const word of [near, '']) expect(await unlockOffice(file(name), word), name).toEqual({ status: 'wrong-password' })
  })

  it('gives up on a damaged or hostile one, soon and without an error', async () => {
    const t = performance.now()
    for (const name of ['locked-2010.xlsx', 'locked-2007.docx']) {
      const good = file(name)
      for (let n = 0; n < 120; n++) {
        const bad = good.slice(0, n % 3 ? good.length : 1 + ((n * 7919) % good.length))
        // Mostly in the parts that say where everything is.
        for (let k = 0; k < 1 + (n % 6); k++) bad[Math.floor(Math.random() * Math.min(bad.length, n % 2 ? 1600 : bad.length))] = Math.floor(Math.random() * 256)
        // Few rounds, so that this tests the reading and not the hashing.
        const quick = Buffer.from(bad).toString('latin1').replace('spinCount="100000"', 'spinCount="000001"')
        expect(['ok', 'wrong-password', 'unsupported']).toContain((await unlockOffice(new Uint8Array(Buffer.from(quick, 'latin1')), 'x')).status)
      }
    }
    expect(performance.now() - t).toBeLessThan(40_000)
    const endless = Buffer.from(file('locked-2010.xlsx')).toString('latin1').replace('spinCount="100000"', 'spinCount="999999999"'.slice(0, 18))
    expect(endless).toContain('spinCount="9999999')
    expect(await unlockOffice(new Uint8Array(Buffer.from(endless, 'latin1')), 'x')).toEqual({ status: 'unsupported' })
  })

  it('never sets aside more memory than the file is large, whatever it says of itself', async () => {
    // Every sector is given as a list of where the others are, which are lists in turn: 128 times the file, if it were believed.
    const size = 512
    const sectors = 20_000
    const b = new Uint8Array((sectors + 1) * size)
    b.set(file('locked-2010.xlsx').subarray(0, size))
    const v = new DataView(b.buffer)
    for (let i = 0; i < 109; i++) v.setUint32(76 + i * 4, i, true)
    v.setUint32(68, 1, true)
    for (let n = 0; n < sectors; n++) for (let i = 0; i < 128; i++) v.setUint32((n + 1) * size + i * 4, i === 127 ? (n + 1) % sectors : (n * 127 + i) % sectors, true)
    const made: number[] = []
    const real = globalThis.Uint32Array
    globalThis.Uint32Array = new Proxy(real, { construct: (t, [n, ...more]) => (typeof n === 'number' && made.push(n * 4), Reflect.construct(t, [n, ...more])) })
    try {
      expect(await unlockOffice(b, 'x')).toEqual({ status: 'unsupported' })
    } finally {
      globalThis.Uint32Array = real
    }
    expect(Math.max(0, ...made)).toBeLessThan(b.length)
  })
})
