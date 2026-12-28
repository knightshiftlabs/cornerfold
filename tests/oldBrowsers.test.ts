// The README says which browsers work. pdf.js has two builds, and only the "legacy" one runs in them: the ordinary build
// calls things the newest browsers have just got (Map.getOrInsertComputed, Math.sumPrecise). From 1.27.0 to 1.35.0 the
// ordinary one was used, and in any older browser no page could be shown. CI only has the newest browsers, so this looks
// at which build is asked for, everywhere it is.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))

it('every part of pdf.js comes from its build for older browsers', () => {
  // Plain imports of "pdfjs-dist" are pointed at that build, for the website and for the one-file copy...
  for (const config of ['vite.config.ts', 'vite.single.config.ts']) expect(readFileSync(config, 'utf8'), config).toContain("{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }")
  // ...and nothing asks for a file of the other one: the website's worker, and the one-file copy's.
  const asked = files('src').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/['"](pdfjs-dist\/[^'"]+)['"]/g)].map((m) => m[1]))
  expect(asked).toHaveLength(2)
  for (const path of asked) expect(path).toMatch(/^pdfjs-dist\/legacy\//)
})
