// Checks that every package in package-lock.json carries npm's own signature, so a copy changed on its way here, or in a
// mirror, is noticed. npm signs the name, version and fingerprint of everything it publishes; npm ci then installs only
// what matches that fingerprint.
//
// npm's own command for this (npm audit signatures) first fetches the list of npm's public keys, and when that fetch comes
// back empty, as it did on GitHub's machines on 25 December 2026, it fails and blames whichever package it is at. The keys
// are public and change once in years, so they are kept here: https://registry.npmjs.org/-/npm/v1/keys lists them.
import { createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const NPM_KEYS = [
  { keyid: 'SHA256:jl3bwswu80PjjokCgh0o2w5c2U4LhQAE57gj9cz1kzA', expires: '2025-01-29T00:00:00.000Z', key: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1Olb3zMAFFxXKHiIkQO5cJ3Yhl5i6UPp+IhuteBJbuHcA5UogKo0EWtlWwW6KSaKoTNEYL7JlCQiVnkhBktUgg==' },
  { keyid: 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U', expires: null, key: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==' },
]

/** What is wrong with a package's signatures, or null. `published` is needed only for one signed with a key now out of use. */
export function problemWith({ name, version, integrity }, signatures, published, keys = NPM_KEYS) {
  if (!integrity) return 'has no fingerprint in package-lock.json'
  if (!signatures?.length) return 'has no signature'
  for (const { keyid, sig } of signatures) {
    const known = keys.find((k) => k.keyid === keyid)
    if (!known) return `is signed with a key that isn't known here (${keyid}); if npm has a new one, add it to scripts/check-signatures.mjs`
    if (known.expires && !(published && Date.parse(published) < Date.parse(known.expires))) return 'is signed with a key that was out of use when it was published'
    const key = createPublicKey({ key: Buffer.from(known.key, 'base64'), format: 'der', type: 'spki' })
    if (!verify('sha256', Buffer.from(`${name}@${version}:${integrity}`), key, Buffer.from(sig, 'base64'))) return "has a signature that doesn't match"
  }
  return null
}

/** Every package the lock file would install, once each. One that comes inside another is covered by that one's signature. */
export function packagesIn(lock) {
  const found = new Map()
  for (const [path, p] of Object.entries(lock.packages)) {
    if (!path || p.link || p.inBundle) continue
    const name = p.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    found.set(`${name}@${p.version}`, { name, version: p.version, integrity: p.integrity, resolved: p.resolved })
  }
  return [...found.values()]
}

const REGISTRY = 'https://registry.npmjs.org/'
async function ask(path) {
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(REGISTRY + path)
      if (r.ok) return await r.json()
      if (r.status === 404) throw Object.assign(new Error(`${path}: not on npm`), { final: true })
      throw new Error(`${path}: ${r.status}`)
    } catch (e) {
      if (e.final || tries === 5) throw e
      await new Promise((done) => setTimeout(done, 1000 * 2 ** tries))
    }
  }
}

async function main() {
  const packages = packagesIn(JSON.parse(readFileSync('package-lock.json', 'utf8')))
  const problems = []
  let next = 0
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      while (next < packages.length) {
        const p = packages[next++]
        const id = `${p.name}@${p.version}`
        if (!p.resolved?.startsWith(REGISTRY)) {
          problems.push(`${id} doesn't come from npm (${p.resolved})`)
          continue
        }
        try {
          const path = encodeURIComponent(p.name)
          const { dist } = await ask(`${path}/${encodeURIComponent(p.version)}`)
          const old = dist.signatures?.some((s) => NPM_KEYS.find((k) => k.keyid === s.keyid)?.expires)
          const problem = problemWith(p, dist.signatures, old ? (await ask(path)).time?.[p.version] : undefined)
          if (problem) problems.push(`${id} ${problem}`)
        } catch (e) {
          problems.push(`${id} couldn't be checked: ${e.message}`)
        }
      }
    }),
  )
  for (const p of problems) console.error(p)
  if (problems.length) process.exit(1)
  console.log(`${packages.length} packages, each with npm's own signature.`)
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
