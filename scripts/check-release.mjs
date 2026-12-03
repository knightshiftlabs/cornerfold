// Run first by the Release workflow, on the tag that was pushed: stops the release when the tag, the version in
// package.json and the changelog disagree. The 1.13.0 release once stopped half-way and left a version on the
// public What's new page with no date; this catches that kind of mismatch before anything is published.
//   node scripts/check-release.mjs v1.14.0
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What is wrong with releasing this tag, as a list of plain sentences. Empty means it is fine to go on. */
export function problems({ tag, pkgVersion, changelog }) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return [`The tag "${tag}" is not a version like v1.2.3.`]
  const version = tag.slice(1)
  const found = []
  if (pkgVersion !== version) found.push(`The tag is ${tag}, but package.json says version ${pkgVersion}. Release with \`npm version\`, which keeps them together.`)
  const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\] - (\\d{4}-\\d{2}-\\d{2})[ \\t]*$`, 'm')
  if (!heading.test(changelog)) found.push(`CHANGELOG.md has no dated entry "## [${version}] - YYYY-MM-DD". An entry still marked TBD means the release date was never stamped.`)
  return found
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.argv[2]
  if (!tag) throw new Error('usage: node scripts/check-release.mjs <tag>')
  const found = problems({
    tag,
    pkgVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
  })
  if (found.length) {
    for (const f of found) console.error(`::error::${f}`)
    process.exit(1)
  }
  console.log(`${tag} matches package.json and the changelog.`)
}
