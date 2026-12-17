// Makes dist-single/cornerfold.html: the whole app, OCR in 28 languages included, in one file that works opened from
// disk (double-click it), offline, with no server. Run: npm run build:single
//
// 1. Vite builds the code and styles into single pieces (vite.single.config.ts).
// 2. This script puts them into one page, with a policy that allows nothing but the page itself, then adds the data the
//    app reads at run time (pdf.js's character maps and fonts, Tesseract's engine and language data) as
//    <script type="application/octet-stream"> elements, which the page decodes only when a tool needs them.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { OCR_LANGUAGES } from '../src/lib/ocrLanguages.ts'

const root = new URL('../', import.meta.url)
const at = (p) => new URL(p, root)
const text = (p) => readFileSync(at(p), 'utf8')

execFileSync('npx', ['vite', 'build', '--config', 'vite.single.config.ts'], { cwd: root, stdio: 'inherit' })

const built = readdirSync(at('dist-single/assets'))
const js = built.filter((f) => f.endsWith('.js'))
const css = built.filter((f) => f.endsWith('.css'))
if (js.length !== 1 || css.length !== 1) throw new Error(`Expected one script and one stylesheet, got ${js.join(', ')} and ${css.join(', ')}`)
const stray = built.filter((f) => !f.endsWith('.js') && !f.endsWith('.css'))
if (stray.length) throw new Error(`Files left outside the page: ${stray.join(', ')}`)

/** Code that sits inside a <script> element must not contain its closing tag. */
const safeScript = (code) => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')

const files = [] // [name, bytes, 'gzip' if stored compressed]
const add = (name, path, compress = false) => {
  const bytes = readFileSync(at(path))
  files.push(compress ? [name, gzipSync(bytes, { level: 9 }), 'gzip'] : [name, bytes, ''])
}

const version = (pkg) => JSON.parse(text(`node_modules/${pkg}/package.json`)).version
void version
// Tesseract 7.0.0 loads a language given as {code, data} correctly, but then names it by its data when it starts
// the engine (`t.data` where it means `t.code`). Fixed here, and only if the line is exactly as expected, so a
// newer Tesseract that has already fixed it is never silently changed.
{
  const bug = '"string"==typeof t?t:t.data})).join("+")'
  const worker = text('node_modules/tesseract.js/dist/worker.min.js')
  if (worker.split(bug).length !== 2) throw new Error('Tesseract’s worker no longer has the language-name bug in the expected form; check whether the patch is still needed.')
  files.push(['ocr/worker.min.js', Buffer.from(worker.replace(bug, () => '"string"==typeof t?t:t.code})).join("+")')), ''])
}
for (const core of ['tesseract-core', 'tesseract-core-simd', 'tesseract-core-relaxedsimd', 'tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'])
  add(`ocr/${core}.wasm.js`, `node_modules/tesseract.js-core/${core}.wasm.js`, true)
add('ocr/osd.traineddata.gz', 'node_modules/@tesseract.js-data/osd/4.0.0/osd.traineddata.gz')
for (const l of OCR_LANGUAGES) add(`ocr/${l.code}.traineddata.gz`, `node_modules/@tesseract.js-data/${l.code}/4.0.0_best_int/${l.code}.traineddata.gz`)
for (const dir of ['cmaps', 'standard_fonts'])
  for (const f of readdirSync(at(`node_modules/pdfjs-dist/${dir}`))) if (!f.startsWith('LICENSE')) add(`pdfjs/${dir}/${f}`, `node_modules/pdfjs-dist/${dir}/${f}`)
// pdf.js's decoders for JPEG 2000 and JBIG2 pictures.
for (const f of ['openjpeg.wasm', 'jbig2.wasm']) add(`pdfjs/wasm/${f}`, `node_modules/pdfjs-dist/wasm/${f}`)

const { version: appVersion } = JSON.parse(text('package.json'))
const icon = `data:image/svg+xml;base64,${readFileSync(at('public/icon.svg')).toString('base64')}`

// Nothing may load from anywhere but this page: scripts are the page's own, workers start from blobs made from them,
// and no request to any address is allowed at all.
const policy = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; style-src-attr 'unsafe-inline'; img-src blob: data:; font-src data:; connect-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'"

// The site's fonts, which look.css names by address, go into the stylesheet itself.
const lookCss = text('public/look.css').replace(/url\(\s*['"]?(\/fonts\/[^'")\s]+)['"]?\s*\)/g, (_, path) => `url(data:font/woff2;base64,${readFileSync(at(`public${path}`)).toString('base64')})`)
if (/url\(\s*['"]?\//.test(lookCss)) throw new Error('look.css still names a file outside the page')

let html = text('index.html')
html = html
  .replace('<meta charset="UTF-8" />', () => `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
  .replace(/\s*<link rel="canonical"[^>]*>/, '')
  .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="${icon}" type="image/svg+xml" />`)
  .replace(/<link rel="stylesheet" href="\/look.css" \/>/, () => `<style>${lookCss}</style>`)
  .replace(/<script src="\/theme.js"><\/script>/, () => `<script>${safeScript(text('public/theme.js'))}</script>`)
  .replace(/<script type="module" src="\/src\/main.tsx"><\/script>/, '')
if (/(src|href)="\/(src|theme|look)/.test(html)) throw new Error('index.html still points at files outside the page')
// The app's styles and code.
html = html.replace('</head>', () => `<style>${text(`dist-single/assets/${css[0]}`)}</style>\n  </head>`)
// Each block carries the SHA-256 of the bytes it holds, so a copy of the file damaged on the way (a cut-off download, a
// bad USB stick) is reported as damaged when a block is used, not as a blank page or an engine that will not start.
const data = files
  .map(([name, bytes, enc]) => `<script type="application/octet-stream" id="cf:${name}" data-sha256="${createHash('sha256').update(bytes).digest('hex')}"${enc ? ` data-encoding="${enc}"` : ''}>${bytes.toString('base64')}</script>`)
  .join('\n')
html = html.replace('</body>', () => `<script type="module">${safeScript(text(`dist-single/assets/${js[0]}`))}</script>\n${data}\n  </body>`)

const out = at('dist-single/cornerfold.html')
writeFileSync(out, html)
const sha = createHash('sha256').update(html).digest('hex')
writeFileSync(at('dist-single/cornerfold.html.sha256'), `${sha}  cornerfold.html\n`)
console.log(`cornerfold.html (version ${appVersion}): ${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB, ${files.length} embedded files, sha256 ${sha}`)
