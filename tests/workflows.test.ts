// What the project's automation on GitHub is allowed to do. A change here is a change to who could publish a release.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'

const DIR = '.github/workflows'
const files = readdirSync(DIR).map((name) => ({ name, text: readFileSync(`${DIR}/${name}`, 'utf8') }))
const release = files.find((f) => f.name === 'release.yml')!.text
/** One job's own lines, by its name. */
const job = (text: string, name: string) => new RegExp(`\\n  ${name}:\\n((?:(?:    .*|\\s*)\\n)+)`).exec(`${text}\n`)![1]
const code = (text: string) => text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')

describe('GitHub workflows', () => {
  it('use every action at an exact commit, and only GitHub’s own actions', () => {
    for (const { name, text } of files)
      for (const [, action, at] of text.matchAll(/uses:\s*([\w./-]+)@(\S+)/g)) {
        expect(at, `${name}: ${action}`).toMatch(/^[0-9a-f]{40}$/)
        expect(action, name).toMatch(/^(actions|github)\//)
      }
  })
  it('never let an installed package run a script of its own while installing', () => {
    for (const { name, text } of files) for (const line of code(text).split('\n')) if (/npm (ci|install)\b/.test(line)) expect(line, name).toContain('--ignore-scripts')
  })
  it('never run with secrets on code from a pull request, or put text from outside into a command', () => {
    for (const { name, text } of files) {
      expect(code(text), name).not.toMatch(/pull_request_target|workflow_run/)
      // Naming a group of runs after a branch is fine: it never reaches a command line.
      expect(code(text).replace(/^ +group: .*$/m, ''), name).not.toMatch(/\$\{\{\s*github\.(event|head_ref|actor)/)
      expect(code(text), name).not.toMatch(/secrets\./)
    }
  })
  it('leave the repository’s key behind in no job but the one that pushes a tag', () => {
    for (const { name, text } of files) {
      const checkouts = text.split(/uses: actions\/checkout@/).slice(1).map((s) => /persist-credentials: (\w+)/.exec(s.split('- ')[0])?.[1])
      expect(checkouts.filter((c) => c !== 'false'), name).toEqual(name === 'release.yml' ? ['true'] : [])
    }
  })
  it('may write only where they must: findings in CodeQL’s job, and releases in the publishing job', () => {
    const writes = files.flatMap(({ name, text }) => [...code(text).matchAll(/^ *([\w-]+): write\b/gm)].map((m) => `${name} ${m[1]}`))
    expect(writes.sort()).toEqual(['codeql.yml security-events', 'release.yml attestations', 'release.yml contents', 'release.yml id-token'])
    for (const right of ['contents: write', 'id-token: write', 'attestations: write']) expect(job(release, 'publish')).toContain(right)
    expect(release).toMatch(/^permissions: \{\}/m)
  })
  it('publish without running any package, or any code from the repository', () => {
    expect(code(job(release, 'publish'))).not.toMatch(/\b(npm|npx|node|bash|sh) |setup-node|scripts\//)
    expect(job(release, 'build')).toContain('npm ci --ignore-scripts')
  })
})

describe('the list of packages (package-lock.json)', () => {
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { resolved?: string; integrity?: string; inBundle?: boolean; hasInstallScript?: boolean; optional?: boolean }> }
  it('takes every one from npm’s own registry, with a fingerprint', () => {
    for (const [name, p] of Object.entries(packages)) {
      if (!name || p.inBundle) continue // one packed inside another comes under that one's fingerprint
      expect(p.resolved, name).toMatch(/^https:\/\/registry\.npmjs\.org\//)
      expect(p.integrity, name).toMatch(/^sha512-/)
    }
  })
  it('has only two that would run a script when installed, both known: a thank-you message, and one for Macs', () => {
    expect(Object.entries(packages).filter(([, p]) => p.hasInstallScript).map(([n]) => n).sort()).toEqual(['node_modules/fsevents', 'node_modules/tesseract.js'])
  })
})
