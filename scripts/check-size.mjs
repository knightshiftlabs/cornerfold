// Run by CI after the build: the JavaScript a visitor downloads before the page can be used (the scripts index.html
// loads, and everything those import up front) must stay under 100 KB compressed. pdf.js and the tools load later,
// when they are needed, and do not count. A size, unlike a speed, comes out the same on every run, so this can fail
// a pull request without being flaky.
//   node scripts/check-size.mjs [dist]
import { readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'

export const BUDGET = 100 * 1024

/** The scripts that load before the page is usable, each with its compressed size, and their total. */
export function startingJs(dist) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8')
  const queue = [...html.matchAll(/<script\b[^>]*\bsrc="\/([^"]+\.m?js)"/g), ...html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="\/([^"]+)"/g)].map((m) => m[1])
  const seen = new Set()
  const files = []
  while (queue.length) {
    const path = queue.shift()
    if (seen.has(path)) continue
    seen.add(path)
    const code = readFileSync(join(dist, path))
    files.push({ path, gzip: gzipSync(code, { level: 9 }).length })
    // Static imports only (`import x from"./a.js"`, `import"./a.js"`); `import("./a.js")` loads later and is skipped.
    for (const m of code.toString('utf8').matchAll(/(?:\bfrom|\bimport)\s*"(\.{1,2}\/[^"]+\.m?js)"/g)) queue.push(posix.join(dirname(path), m[1]))
  }
  return { files, total: files.reduce((sum, f) => sum + f.gzip, 0) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files, total } = startingJs(process.argv[2] ?? 'dist')
  for (const f of files) console.log(`${(f.gzip / 1024).toFixed(1).padStart(7)} KB  ${f.path}`)
  console.log(`${(total / 1024).toFixed(1).padStart(7)} KB  in all (budget ${BUDGET / 1024} KB)`)
  if (total > BUDGET) {
    console.error(`::error::The page now downloads ${(total / 1024).toFixed(1)} KB of compressed JavaScript before it can be used, over the ${BUDGET / 1024} KB budget. Load the new code when it is needed (import()), not up front.`)
    process.exit(1)
  }
}
