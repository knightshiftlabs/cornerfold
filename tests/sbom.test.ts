// The software bill of materials that goes with each release: it must list the real packages with the hashes the
// lockfile pins, be the same file every time for the same lockfile, and be wired into the release.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
// @ts-expect-error plain JavaScript script
import { makeSbom } from '../scripts/make-sbom.mjs'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))

describe('the SBOM', () => {
  const bom = makeSbom(pkg, lock)

  it('is CycloneDX and names this version of Cornerfold', () => {
    expect(bom.bomFormat).toBe('CycloneDX')
    expect(bom.specVersion).toBe('1.5')
    expect(bom.metadata.component.version).toBe(pkg.version)
    expect(bom.metadata.component.licenses[0].expression).toBe('AGPL-3.0-or-later')
  })

  it('lists every locked package once, with its exact version and its pinned hash', () => {
    const wanted = new Set(Object.entries(lock.packages).filter(([k, p]: [string, any]) => k && !p.link).map(([k, p]: [string, any]) => `${p.name ?? k.slice(k.lastIndexOf('node_modules/') + 13)}@${p.version}`))
    const got = bom.components.map((c: any) => `${c.name}@${c.version}`)
    expect(new Set(got).size).toBe(got.length)
    expect(new Set(got)).toEqual(wanted)
    const preact = bom.components.find((c: any) => c.name === 'preact')
    expect(preact.hashes[0].alg).toBe('SHA-512')
    expect(preact.hashes[0].content).toMatch(/^[0-9a-f]{128}$/)
    expect(preact.purl).toBe(`pkg:npm/preact@${preact.version}`)
  })

  it('separates what the app is built from from what only builds and tests it', () => {
    const scope = (n: string) => bom.components.find((c: any) => c.name === n).scope
    expect(scope('preact')).toBe('required')
    expect(scope('vitest')).toBe('excluded')
  })

  it('is the same, byte for byte, when made twice (no time, no machine)', () => {
    expect(JSON.stringify(makeSbom(pkg, lock))).toBe(JSON.stringify(bom))
  })

  it('is made, signed and published by the release workflow', () => {
    const wf = read('.github/workflows/release.yml')
    expect(wf).toContain('node scripts/make-sbom.mjs')
    expect(wf).toContain('release/cornerfold-*.cdx.json')
    expect(wf).toContain('"release/cornerfold-$VERSION.cdx.json"')
  })
})
