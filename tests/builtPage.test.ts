// The How it's built page states facts about Cornerfold: versions, the security policy, test numbers, speeds. Each
// test here fails when one of those facts stops matching the code, so the page cannot quietly go out of date.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
// @ts-expect-error plain JavaScript script
import { BUDGET } from '../scripts/check-size.mjs'

const read = (p: string) => readFileSync(p, 'utf8')
const page = read('public/built.html')
const text = page.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const lock = JSON.parse(read('package-lock.json')).packages as Record<string, { version: string }>
const version = (name: string) => lock[`node_modules/${name}`].version

/** The cells of a table's body, row by row, as plain text. */
const rows = (html: string) =>
  [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].replace(/<[^>]+>/g, '').trim())).filter((r) => r.length)
const markdownRows = (md: string) =>
  md.split('\n').filter((l) => /^\| [^-]/.test(l) && !l.startsWith('| Files')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))

describe('the How it’s built page', () => {
  it('names the versions that are really installed', () => {
    const minor = (v: string) => v.split('.').slice(0, 2).join('.')
    expect(text).toContain(`pdf.js ${minor(version('pdfjs-dist'))}`)
    expect(text).toContain(`pdf-lib ${minor(version('@cantoo/pdf-lib'))}`)
    expect(text).toContain(`Preact ${version('preact').split('.')[0]}`)
    expect(text).toContain(`TypeScript ${minor(version('typescript'))}`)
    expect(text).toContain(`Vite ${version('vite').split('.')[0]}`)
  })

  it('shows the security policy exactly as the site sends it, and names every other header', () => {
    const headers = read('public/_headers')
    const csp = headers.match(/Content-Security-Policy: (.+)/)![1].trim()
    expect(text).toContain(csp)
    for (const name of ['Strict-Transport-Security', 'Referrer-Policy: no-referrer', 'Permissions-Policy', 'X-Content-Type-Options: nosniff', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Origin-Agent-Cluster']) {
      expect(headers, name).toContain(name)
      expect(text, name).toContain(name)
    }
    const rule = read('vite.config.ts').match(/SCRIPT_RULE = "(.+)"/)![1]
    expect(text).toContain(rule)
    expect(headers).toContain('max-age=63072000') // "for two years"
    expect(text).toContain('for two years')
  })

  it('states 256-bit AES because that is what password protection asks qpdf for', () => {
    expect(read('src/lib/protectCore.ts')).toContain("'--bits=256'")
    expect(text).toContain('256-bit AES')
  })

  it('gives test numbers that are still true (as lower bounds), and the real thresholds', () => {
    const unitFiles = readdirSync('tests').filter((f) => /\.test\.tsx?$/.test(f)).length
    expect(text).toContain('more than 55 files')
    expect(unitFiles).toBeGreaterThan(55)
    // A count of test declarations is a floor for the number of tests run (each `it.each` runs several).
    const declared = readdirSync('tests')
      .filter((f) => /\.test\.tsx?$/.test(f))
      .reduce((n, f) => n + (read(`tests/${f}`).match(/\b(it|test)(\.each\([\s\S]*?\))?\(/g)?.length ?? 0), 0)
    expect(text).toContain('more than 750 automated tests')
    expect(declared).toBeGreaterThan(500)
    const e2e = readdirSync('tests/e2e')
      .filter((f) => f.endsWith('.spec.ts'))
      .reduce((n, f) => n + (read(`tests/e2e/${f}`).match(/\btest\(/g)?.length ?? 0), 0)
    expect(text).toContain('more than 200 tests in a real Chrome')
    expect(e2e).toBeGreaterThan(100) // run on desktop and phone: each counts twice where both apply
    expect(read('vitest.config.ts')).toMatch(/thresholds: \{ statements: 75,/)
    expect(text).toContain('At least 75% of the code')
  })

  it('counts the real-world files that are really there, and the fuzzing that really runs', () => {
    const real = readdirSync('tests/fixtures/real').filter((f) => f.endsWith('.pdf')).length
    expect(text).toContain(`${real} PDFs from the test suite of qpdf`)
    expect(read('.github/workflows/ci.yml')).toContain("FUZZ_ITERATIONS: '210'")
    expect(read('.github/workflows/fuzz.yml')).toContain("FUZZ_ITERATIONS: '3000'")
    expect(read('.github/workflows/fuzz.yml')).toMatch(/cron: '\d+ \d+ \* \* \d'/) // weekly
    expect(text).toContain('210 on every change, and 3,000 more every week')
    expect(read('.github/workflows/live-check.yml')).toMatch(/cron: '\d+ \d+ \* \* \*'/) // daily
    expect(text).toContain('Checked against the live site, every day')
  })

  it('checks on every change that a second build in another folder gives the same files', () => {
    expect(read('.github/workflows/ci.yml')).toContain('node scripts/check-reproducible.mjs')
    expect(text).toContain('every change is built a second time in another folder and the two must match')
    expect(text).toContain('gh attestation verify')
    expect(read('.github/workflows/release.yml')).toContain('actions/attest-build-provenance@')
    expect(read('scripts/check-reproducible-single.mjs')).toContain('build:single')
  })

  it('runs the redaction test on every way out it names, and the weekly mutation testing it describes', () => {
    const spec = read('tests/e2e/redact-everywhere.spec.ts')
    for (const way of ['Export', 'Split into separate PDFs', 'Split by ranges', 'Compress', 'Protect with password', 'Page numbers', 'Header and footer', 'Watermark', 'Trim or resize', '/^Save as images/', '/^Save as text/']) expect(spec).toContain(way)
    expect(read('tests/e2e/redacted.ts')).toContain('enumerateIndirectObjects') // every object, used or not
    const left = read('tests/leftOut.test.ts')
    const ways = left.slice(left.indexOf('const WAYS'), left.indexOf('\n}\n', left.indexOf('const WAYS')))
    expect(ways.match(/^  '.*?': \(x\) =>/gm)).toHaveLength(28)
    expect(text).toContain('28 ways of doing so are tried through five kinds of export')
    expect(left.slice(left.indexOf('const EXPORTS'), left.indexOf('] as const', left.indexOf('const EXPORTS'))).match(/^  \['/gm)).toHaveLength(5)
    const stryker = JSON.parse(read('stryker.config.json'))
    expect(stryker.thresholds.break).toBe(85)
    for (const f of ['redact', 'leftOut', 'otherViews']) expect(stryker.mutate).toContain(`src/lib/${f}.ts`)
    // Parts of files are named by line, and lines move. Each must still start where the function it is for does.
    const starts = (stryker.mutate as string[]).filter((m) => m.includes(':')).map((m) => {
      const [, file, line] = /^(.+):(\d+)-\d+$/.exec(m)!
      return /^export (?:async )?function (\w+)/.exec(read(file).split('\n')[Number(line) - 1])?.[1] ?? `${m} starts at no function`
    })
    expect(starts).toEqual(['wordsClear', 'runJob', 'savePictures', 'collectText'])
    expect(read('.github/workflows/fuzz.yml')).toContain('npm run mutate')
    expect(text).toContain('At least 85% of the changes must be caught')
  })

  it('has the offline test it says it has', () => {
    expect(existsSync('tests/e2e/offline.spec.ts')).toBe(true)
    expect(read('tests/e2e/offline.spec.ts')).toContain('setOffline(true)')
  })

  it('states the JavaScript budget CI enforces', () => {
    expect(text).toContain(`under ${BUDGET / 1024} KB compressed`)
    expect(read('.github/workflows/ci.yml')).toContain('node scripts/check-size.mjs')
  })

  it('shows the same performance results as docs/PERFORMANCE.md, which records how they were measured', () => {
    const doc = read('docs/PERFORMANCE.md')
    const onPage = rows(page.match(/<table class="perf">[\s\S]*?<\/table>/)![0])
    const inDoc = markdownRows(doc.slice(doc.indexOf('| Files |')))
    expect(onPage).toHaveLength(6)
    expect(onPage).toEqual(inDoc.slice(0, onPage.length))
    expect(doc).toContain('2-core Intel Xeon at 2.1 GHz with 8 GB of memory')
    expect(text).toContain('2-core computer (Intel Xeon at 2.1 GHz, 8 GB of memory)')
  })

  it('links only to files that exist in this repository', () => {
    const paths = [...page.matchAll(/https:\/\/github\.com\/knightshiftlabs\/cornerfold\/blob\/main\/([^"#]+)/g)].map((m) => m[1])
    expect(paths.length).toBeGreaterThan(8)
    for (const p of paths) expect(existsSync(p), p).toBe(true)
  })

  it('says plainly that Cornerfold is AI-coded, made by one developer, and not independently audited', () => {
    expect(text).toContain('it is AI-coded')
    expect(text).toContain('made by one developer')
    expect(text).toContain('They are not an independent security audit, which Cornerfold has not had')
    expect(text).toContain('Cornerfold comes with no warranty')
  })

  it('every outside link in the page’s own text opens without telling the other site where it came from', () => {
    for (const m of page.slice(0, page.indexOf('<footer>')).matchAll(/<a href="https?:[^"]+"([^>]*)>/g)) expect(m[1]).toContain('rel="noopener noreferrer"')
  })
})
