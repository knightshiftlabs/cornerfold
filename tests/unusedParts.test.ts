// The build leaves out parts of libraries that Cornerfold doesn't use (src/lib/unusedParts.ts). These check that it
// still doesn't, and that the small stand-in for JSZip does what mammoth asks of it.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import * as unused from '../src/lib/unusedParts'
import * as asJSZip from '../src/lib/zip'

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
    expect(imports('node_modules/mammoth/lib', 'xmlbuilder')).toEqual(['xml/writer.js'])
    expect(imports('node_modules/mammoth/lib', 'jszip')).toEqual(['zipfile.js'])
  })

  it('say so when called', () => {
    for (const f of [unused.parse, unused.encode, unused.decode, unused.create, unused.converter()]) expect(f).toThrow(/left out of this build/)
  })
})

const { Zip } = asJSZip
describe('the stand-in for JSZip', () => {
  it('has all that mammoth calls, where mammoth looks for it', () => {
    const asked = readFileSync('node_modules/mammoth/lib/zipfile.js', 'utf8').matchAll(/JSZip\.(\w+)/g)
    expect([...new Set([...asked].map((m) => m[1]))]).toEqual(['loadAsync'])
    expect(asJSZip.loadAsync).toBeTypeOf('function')
  })

  it('reads and writes parts as JSZip does', async () => {
    const theirs = new JSZip()
    theirs.file('word/document.xml', '<é/>').file('word/media/1.png', new Uint8Array([1, 2, 255])).folder('empty')
    const ours = await Zip.loadAsync(await theirs.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
    expect(await ours.file('word/document.xml')!.async('string')).toBe('<é/>')
    expect([...(await ours.file('word/media/1.png')!.async('uint8array'))]).toEqual([1, 2, 255])
    for (const name of ['nothing', 'word/', 'constructor', '__proto__']) expect(ours.file(name)).toBeNull()
    ours.file('word/document.xml', '<ü/>')
    const back = await JSZip.loadAsync(await ours.generateAsync())
    expect(await back.file('word/document.xml')!.async('string')).toBe('<ü/>')
    expect([...(await back.file('word/media/1.png')!.async('uint8array'))]).toEqual([1, 2, 255])
    await expect(Zip.loadAsync(new Uint8Array(40))).rejects.toThrow()
  })
})
