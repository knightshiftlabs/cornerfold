// CI's check that every package carries npm's own signature: it must accept what npm signed, and nothing else.
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error a plain script
import { NPM_KEYS, packagesIn, problemWith } from '../scripts/check-signatures.mjs'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const now = [{ keyid: 'new', expires: null, key }]
const old = [{ keyid: 'new', expires: '2025-01-29T00:00:00.000Z', key }]
const pack = { name: 'thing', version: '1.2.3', integrity: 'sha512-abc' }
const signed = (text: string) => [{ keyid: 'new', sig: sign('sha256', Buffer.from(text), privateKey).toString('base64') }]
const good = signed('thing@1.2.3:sha512-abc')

describe('npm’s signature on a package', () => {
  it('is accepted when it is over this name, version and fingerprint', () => {
    expect(problemWith(pack, good, undefined, now)).toBeNull()
  })
  it('is refused when anything about the package is different', () => {
    for (const other of [{ name: 'thlng' }, { version: '1.2.4' }, { integrity: 'sha512-abd' }]) expect(problemWith({ ...pack, ...other }, good, undefined, now)).toMatch(/doesn't match/)
    const [{ sig }] = good
    expect(problemWith(pack, [{ keyid: 'new', sig: sig.slice(0, 20) + (sig[20] === 'A' ? 'B' : 'A') + sig.slice(21) }], undefined, now)).toMatch(/doesn't match/)
    expect(problemWith(pack, [...good, ...signed('something else')], undefined, now)).toMatch(/doesn't match/)
  })
  it('is refused when it is missing, or made with a key that isn’t npm’s', () => {
    expect(problemWith(pack, [], undefined, now)).toMatch(/no signature/)
    expect(problemWith(pack, undefined, undefined, now)).toMatch(/no signature/)
    expect(problemWith({ ...pack, integrity: undefined }, good, undefined, now)).toMatch(/no fingerprint/)
    expect(problemWith(pack, good)).toMatch(/key that isn't known here \(new\)/)
  })
  it('made with a key out of use counts only for what was published while it was in use', () => {
    expect(problemWith(pack, good, '2024-06-01T00:00:00.000Z', old)).toBeNull()
    expect(problemWith(pack, good, '2025-06-01T00:00:00.000Z', old)).toMatch(/out of use/)
    expect(problemWith(pack, good, undefined, old)).toMatch(/out of use/)
  })
  it('a real one, by npm itself, is accepted', () => {
    // lru-cache 11.5.4, as the registry gives it.
    const real = { name: 'lru-cache', version: '11.5.4', integrity: 'sha512-B8nJCTi8JuSaDBg0tBdnImV6j5O2CXaqKfdj24ZTCFbyivN8KZ2Z+RL3aHjwJAfLutD9cNnObG4SIgW4gMufiw==' }
    const sig = 'MEUCIE4tsW6q+KqmKoOlPpfMPiIGtatiatONv7eq3IjIQETVAiEAgwmG4NRkJIpRl3qdbhRiWKG22Wqd8npGytPT5C9SUqc='
    expect(problemWith(real, [{ keyid: NPM_KEYS[1].keyid, sig }])).toBeNull()
    expect(problemWith({ ...real, version: '11.5.5' }, [{ keyid: NPM_KEYS[1].keyid, sig }])).toMatch(/doesn't match/)
  })
})

it('looks at every package in the lock file but those that come inside another', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const all = packagesIn(lock)
  expect(all.length).toBeGreaterThan(300)
  expect(all.every((p: { name: string; version: string }) => p.name && p.version && !p.name.includes('node_modules'))).toBe(true)
  expect(packagesIn({ packages: { '': {}, 'node_modules/a': { version: '1' }, 'node_modules/a/node_modules/@b/c': { version: '2' }, 'node_modules/b': { link: true }, 'node_modules/a/node_modules/d': { version: '3', inBundle: true }, 'node_modules/e': { name: 'f', version: '4' } } }).map((p: { name: string; version: string }) => `${p.name}@${p.version}`)).toEqual(['a@1', '@b/c@2', 'f@4'])
})
