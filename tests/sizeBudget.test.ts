// The CI check on how much JavaScript the page downloads before it can be used.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain JavaScript script
import { BUDGET, startingJs } from '../scripts/check-size.mjs'

function site(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'size-'))
  mkdirSync(join(dir, 'assets'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}

describe('the starting JavaScript budget', () => {
  it('counts the page’s scripts and what they import up front, but not what loads later', () => {
    const dir = site({
      'index.html': '<script src="/theme.js"></script><script type="module" crossorigin src="/assets/index-a.js"></script>',
      'theme.js': 'document.documentElement.dataset.theme="dark"',
      'assets/index-a.js': 'import{x}from"./shared-b.js";import"./side-c.js";const pdf=()=>import("./pdf-d.js");x()',
      'assets/shared-b.js': 'export const x=()=>1',
      'assets/side-c.js': 'console.log(1)',
      'assets/pdf-d.js': 'x'.repeat(500_000),
    })
    const { files, total } = startingJs(dir)
    expect(files.map((f: { path: string }) => f.path).sort()).toEqual(['assets/index-a.js', 'assets/shared-b.js', 'assets/side-c.js', 'theme.js'])
    expect(total).toBeLessThan(1024)
  })

  it('notices when something big is imported up front', () => {
    let big = ''
    for (let i = 0; big.length < 400_000; i++) big += `const v${i}=${Math.sin(i)};`
    const dir = site({
      'index.html': '<script type="module" src="/assets/index-a.js"></script>',
      'assets/index-a.js': 'import"./big-b.js"',
      'assets/big-b.js': big,
    })
    expect(startingJs(dir).total).toBeGreaterThan(BUDGET)
  })
})
