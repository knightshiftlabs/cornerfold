// Builds the one-file copy a second time, in another folder at a different depth, and checks it is the same file
// byte for byte. The provenance attached to a release says "this file came from this commit"; that only means
// something if anyone can build the commit and get the same file. Run after `npm run build:single`.
import { execSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const here = process.cwd()
const other = join(mkdtempSync(join(tmpdir(), 'cornerfold-single-')), 'a', 'b', 'c', 'deeper')
try {
  cpSync(here, other, { recursive: true, filter: (src) => !['.git', 'dist', 'dist-single', 'test-results', 'coverage'].includes(relative(here, src)) })
  try {
    execSync('npm run build:single', { cwd: other, stdio: 'pipe' })
  } catch (e) {
    console.error(`The second one-file build failed:\n${e.stdout}\n${e.stderr}`)
    process.exit(1)
  }
  for (const name of ['cornerfold.html', 'cornerfold-lite.html']) {
    const mine = readFileSync(join(here, 'dist-single', name))
    const theirs = readFileSync(join(other, 'dist-single', name))
    if (!mine.equals(theirs)) {
      console.error(`Not reproducible: ${name} built in ${other} differs from the one built here.`)
      process.exit(1)
    }
  }
  console.log('Both one-file copies are identical when built in another folder.')
} finally {
  rmSync(join(other, '..', '..', '..'), { recursive: true, force: true })
}
