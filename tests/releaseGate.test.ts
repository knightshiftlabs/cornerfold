import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript script
import { verdict } from '../scripts/await-ci.mjs'
// @ts-expect-error plain JavaScript script
import { problems } from '../scripts/check-release.mjs'

const CHANGELOG = `# Changelog

## [Unreleased]

## [1.15.0] - TBD

## [1.14.0] - 2026-11-26

- A thing.
`

describe('the release gate: tag, package.json and changelog', () => {
  it('lets a matching, dated release through', () => {
    expect(problems({ tag: 'v1.14.0', pkgVersion: '1.14.0', changelog: CHANGELOG })).toEqual([])
  })

  it('stops a tag whose version differs from package.json', () => {
    const found = problems({ tag: 'v1.14.1', pkgVersion: '1.14.0', changelog: CHANGELOG })
    expect(found.join(' ')).toMatch(/package\.json says version 1\.14\.0/)
  })

  it('stops a version whose changelog date was never stamped', () => {
    const found = problems({ tag: 'v1.15.0', pkgVersion: '1.15.0', changelog: CHANGELOG })
    expect(found.join(' ')).toMatch(/TBD/)
  })

  it('stops a version with no changelog entry at all', () => {
    expect(problems({ tag: 'v2.0.0', pkgVersion: '2.0.0', changelog: CHANGELOG })).toHaveLength(1)
  })

  it('does not mistake 1.1.1 for 1.1.10 (the entry must be exactly this version)', () => {
    const changelog = '## [1.1.10] - 2026-11-20\n'
    expect(problems({ tag: 'v1.1.1', pkgVersion: '1.1.1', changelog })).toHaveLength(1)
  })

  it('stops tags that are not plain versions', () => {
    for (const tag of ['v1.2', 'release-1', 'v1.2.3-beta', '1.2.3']) {
      expect(problems({ tag, pkgVersion: '1.2.3', changelog: CHANGELOG }), tag).toHaveLength(1)
    }
  })
})

describe('waiting for CI before a release', () => {
  const run = (status: string, conclusion: string | null, createdAt: string) => ({ status, conclusion, createdAt })

  it('waits while there is no run yet, or the newest is still going', () => {
    expect(verdict([])).toBe('wait')
    expect(verdict([run('in_progress', null, '2026-12-02T10:00:00Z')])).toBe('wait')
    expect(verdict([run('queued', null, '2026-12-02T10:00:00Z')])).toBe('wait')
  })

  it('passes only when the newest run succeeded', () => {
    expect(verdict([run('completed', 'success', '2026-12-02T10:00:00Z')])).toBe('pass')
  })

  it('fails on a failed, cancelled or timed-out run', () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped']) {
      expect(verdict([run('completed', conclusion, '2026-12-02T10:00:00Z')]), conclusion).toBe('fail')
    }
  })

  it('lets a later passing re-run replace an earlier failure, and a later failure replace an earlier pass', () => {
    const early = run('completed', 'failure', '2026-12-02T10:00:00Z')
    const late = run('completed', 'success', '2026-12-02T10:30:00Z')
    expect(verdict([early, late])).toBe('pass')
    expect(verdict([late, early])).toBe('pass')
    expect(verdict([run('completed', 'success', '2026-12-02T10:00:00Z'), run('completed', 'failure', '2026-12-02T11:00:00Z')])).toBe('fail')
  })

  it('waits, not passes, when an older run passed but a newer one is still running', () => {
    expect(verdict([run('completed', 'success', '2026-12-02T10:00:00Z'), run('in_progress', null, '2026-12-02T10:05:00Z')])).toBe('wait')
  })
})
