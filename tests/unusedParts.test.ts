// The build leaves out parts of libraries that Cornerfold doesn't use (src/lib/unusedParts.ts). These check that it
// still doesn't.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as unused from '../src/lib/unusedParts'

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.js$/.test(f.name) ? [join(dir, f.name)] : []))
const imports = (dir: string, name: string) => files(dir).filter((f) => new RegExp(`(from |require\\()['"]${name}['"]`).test(readFileSync(f, 'utf8'))).map((f) => f.slice(dir.length + 1)).sort()

describe('library parts left out of the build', () => {
  it('are called by nothing in Cornerfold', () => {
    const src = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('unusedParts.ts'))
    const calls = /\.(embedSvg|drawSvg|getXFA\w*|setXFA\w*|getSignatures?\w*|convertToPDFA\w*|attachFacturX\w*)\(|\bcolorString\(|embedStyleMap\(/
    expect(src.filter((f) => calls.test(readFileSync(join('src', f), 'utf8')))).toEqual([])
  })

  // An update that starts using one of them somewhere else has to be looked at before it goes out.
  it('are still used by the libraries only where they were', () => {
    const pdf = 'node_modules/@cantoo/pdf-lib/es'
    expect(imports(pdf, 'culori')).toEqual(['api/colors.js'])
    expect(imports(pdf, 'node-html-better-parser')).toEqual(['api/PDFDocument.js', 'api/form/xfa.js', 'api/svg.js'])
    expect(imports(pdf, 'html-entities')).toEqual(['api/form/PDFForm.js', 'api/pdfa/facturx.js', 'api/pdfa/xmp.js'])
  })

  it('say so when called', () => {
    for (const f of [unused.parse, unused.encode, unused.decode, unused.converter()]) expect(f).toThrow(/left out of this build/)
  })
})
