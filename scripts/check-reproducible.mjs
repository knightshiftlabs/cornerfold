// Builds this source a second time in another folder, at a different depth, and checks that every built file is
// the same byte for byte. Cloudflare builds the live site in its own folder, and the daily live check compares what
// it serves with what GitHub builds, so the build must not depend on where it runs. Run after `npm run build`.
import { execSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const files = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]))
const here = process.cwd()
const other = join(mkdtempSync(join(tmpdir(), 'cornerfold-')), 'a', 'b', 'c', 'deeper')
try {
  cpSync(here, other, { recursive: true, filter: (src) => !['.git', 'dist', 'test-results', 'coverage'].includes(relative(here, src)) })
  try {
    execSync('npm run build', { cwd: other, stdio: 'pipe' })
  } catch (e) {
    console.error(`The second build failed:\n${e.stdout}\n${e.stderr}`)
    process.exit(1)
  }
  const list = (d) => files(d).map((f) => relative(d, f)).sort()
  const mine = list(join(here, 'dist'))
  const theirs = list(join(other, 'dist'))
  const differ = [...new Set([...mine, ...theirs])].filter((f) => !mine.includes(f) || !theirs.includes(f) || !readFileSync(join(here, 'dist', f)).equals(readFileSync(join(other, 'dist', f))))
  if (differ.length) {
    console.error(`Not reproducible: built again in ${other}, ${differ.length} files differ, for example ${differ.slice(0, 4).join(', ')}`)
    process.exit(1)
  }
  console.log(`Reproducible: all ${mine.length} files are the same when built in another folder.`)
} finally {
  rmSync(join(other, '..', '..', '..', '..'), { recursive: true, force: true })
}
