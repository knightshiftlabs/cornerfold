// Builds public/licenses.txt: the license of every third-party package that
// ships to users (runtime dependencies and everything they depend on).
// Their licenses require these notices to travel with the code.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const app = readJson(join(root, 'package.json'))

/** Node-style resolution: look in ./node_modules, then each parent's. */
function resolve(name, fromDir) {
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

const found = new Map()
function walk(name, fromDir) {
  const dir = resolve(name, fromDir)
  if (!dir) return
  const pkg = readJson(join(dir, 'package.json'))
  const key = `${pkg.name}@${pkg.version}`
  if (found.has(key)) return
  found.set(key, { pkg, dir })
  for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, dir)
}
for (const dep of Object.keys(app.dependencies ?? {})) walk(dep, root)

function licenseId(pkg) {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license?.type) return pkg.license.type
  const legacy = (pkg.licenses ?? []).map((l) => l.type).join(' OR ')
  return legacy || 'UNKNOWN'
}
const homepage = (pkg) => {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  return pkg.homepage ?? repo?.replace(/^git\+/, '').replace(/\.git$/, '') ?? ''
}

const rule = '='.repeat(72)
const parts = [
  `Cornerfold ${app.version}: third-party software notices`,
  '',
  'Cornerfold includes the open-source software listed below. Each package is',
  'used under its own license, reproduced in full after its name.',
  `Packages: ${found.size}. Generated at build time from the installed packages.`,
]
const unknown = []
for (const [key, { pkg, dir }] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f))
  const id = licenseId(pkg)
  if (id === 'UNKNOWN' && !files.length) unknown.push(key)
  parts.push('', rule, `${key}`, `License: ${id}`, homepage(pkg) && `Source: ${homepage(pkg)}`, rule)
  for (const f of files) parts.push('', readFileSync(join(dir, f), 'utf8').trim())
  // The engine inside this package is QPDF, which is Apache-2.0 and needs its own notice as well.
  // pdf.js ships decoders built from other projects (OpenJPEG, PDFium's JBIG2, qcms) and a CMYK colour profile, each
  // with its own licence in the folder Cornerfold serves them from.
  if (pkg.name === 'pdfjs-dist')
    for (const sub of ['wasm', 'iccs'])
      for (const f of readdirSync(join(dir, sub)).filter((f) => /^licen[cs]e/i.test(f) && !/QUICKJS/i.test(f)).sort())
        parts.push('', `--- ${sub}/${f} ---`, readFileSync(join(dir, sub, f), 'utf8').trim())
  // Its build for older browsers carries parts of core-js, which supply what those browsers lack.
  if (pkg.name === 'pdfjs-dist') parts.push('', '--- core-js (https://github.com/zloirock/core-js), inside the build used here ---', readFileSync(join(root, 'scripts', 'notices', 'core-js-mit.txt'), 'utf8').trim())
  if (pkg.name === '@neslinesli93/qpdf-wasm') parts.push('', readFileSync(join(root, 'scripts', 'notices', 'qpdf-apache-2.0.txt'), 'utf8').trim())
  if (pkg.name === 'libheif-js') parts.push('', 'It holds libheif (https://github.com/strukturag/libheif) and libde265 (https://github.com/strukturag/libde265), both under this license, compiled to WebAssembly and unchanged.')
  if (!files.length) parts.push('', `(No license file shipped with this package. Declared license: ${id}.)`)
}
// Not packages, but kept here or copied into the code: vendor/caladea/README.md and scripts/shape-data.py say how.
const apache = readFileSync(join(root, 'scripts', 'notices', 'qpdf-apache-2.0.txt'), 'utf8').split('\n').slice(3).join('\n').trim()
parts.push('', rule, 'Caladea 1.002 (vendor/caladea)', 'License: Apache-2.0', 'Source: https://packages.debian.org/source/stable/fonts-crosextra-caladea', rule, '', 'Copyright 2012 Huerta Tipográfica. Changed: packed for the web, without instructions for small screens.', '', apache)
parts.push('', rule, 'Outlines of Office’s ready-made shapes (src/lib/shapeData.ts)', 'License: Apache-2.0', 'Source: https://github.com/apache/poi (presetShapeDefinitions.xml, from ECMA-376)', rule, '', 'Copyright The Apache Software Foundation. Changed: rewritten as short lines, with nothing but the outlines kept.', '', apache)
writeFileSync(join(root, 'public', 'licenses.txt'), parts.filter((x) => x !== '').join('\n').replace(/\n(={72})\n/g, '\n\n$1\n') + '\n')
console.log(`licenses.txt generated (${found.size} packages)`)
if (unknown.length) {
  // License notices travel with the code. A package with no license information can't be shipped.
  console.error(`Error: no license information found for ${unknown.join(', ')}. Resolve it, or remove the dependency.`)
  process.exit(1)
}
