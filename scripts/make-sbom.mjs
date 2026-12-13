// A software bill of materials for a release: every package in package-lock.json, in the CycloneDX 1.5 format that
// security tools read. It lists what was installed to build Cornerfold, with each package's exact version, the hash
// the lockfile pins it to, and its licence; packages only used for building and testing are marked "excluded" and
// the rest "required" (they end up in the app). Nothing in it depends on the time or the machine, so the same
// lockfile always gives the same file.
//   node scripts/make-sbom.mjs [out.json]
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** `sha512-<base64>` as the CycloneDX hash entry it means, or null for anything else. */
const hashOf = (integrity) => {
  const m = /^sha(512|256|384)-(.+)$/.exec(integrity ?? '')
  return m ? { alg: `SHA-${m[1]}`, content: Buffer.from(m[2], 'base64').toString('hex') } : null
}

const purl = (name, version) => `pkg:npm/${name.startsWith('@') ? name.replace('@', '%40') : name}@${version}`

export function makeSbom(pkg, lock) {
  const seen = new Set()
  const components = []
  for (const [path, p] of Object.entries(lock.packages)) {
    if (!path || p.link) continue
    const name = p.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    const key = `${name}@${p.version}`
    if (seen.has(key)) continue
    seen.add(key)
    const hash = hashOf(p.integrity)
    components.push({
      type: 'library',
      'bom-ref': purl(name, p.version),
      name,
      version: p.version,
      purl: purl(name, p.version),
      scope: p.dev || p.devOptional ? 'excluded' : 'required',
      ...(hash ? { hashes: [hash] } : {}),
      ...(p.license ? { licenses: [{ expression: String(p.license) }] } : {}),
    })
  }
  components.sort((a, b) => (a['bom-ref'] < b['bom-ref'] ? -1 : a['bom-ref'] > b['bom-ref'] ? 1 : 0))
  const serial = createHash('sha256').update(JSON.stringify(lock.packages)).digest('hex')
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${serial.slice(0, 8)}-${serial.slice(8, 12)}-${serial.slice(12, 16)}-${serial.slice(16, 20)}-${serial.slice(20, 32)}`,
    version: 1,
    metadata: {
      component: { type: 'application', 'bom-ref': purl(pkg.name, pkg.version), name: pkg.name, version: pkg.version, licenses: [{ expression: pkg.license }] },
    },
    components,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
  const bom = makeSbom(pkg, lock)
  const out = process.argv[2] ?? 'sbom.cdx.json'
  writeFileSync(out, JSON.stringify(bom, null, 2) + '\n')
  const shipped = bom.components.filter((c) => c.scope === 'required').length
  console.log(`${out}: ${bom.components.length} packages (${shipped} are runtime dependencies)`)
}
