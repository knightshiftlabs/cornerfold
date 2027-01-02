import { createHash } from 'node:crypto'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { OCR_LANGUAGES } from './src/lib/ocrLanguages'
import { TOOL_PAGES, toolPageHtml } from './src/lib/toolPages'
import { TYPE_FILES } from './src/lib/typeNames'

/**
 * Text recognition (OCR) runs Tesseract in its own worker, with its engine and language data served from this site
 * under /ocr/, never from another one. They come from the exact npm versions in package-lock.json, copied as they
 * are. Each person downloads only the engine and the languages they use (1 to 3 MB each), so none of it is part of
 * the offline copy every visitor gets: the service worker keeps each file the first time it is used (see
 * runtimeCaching below). Automatic detection adds Tesseract's script-detection model and the engine build that runs
 * it (the plain builds; the -lstm ones only read).
 */
const version = (pkg: string) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, 'utf8')).version as string
/** The folder carries the versions, so a new engine is a new address and a kept copy of an old one is never used. */
const OCR_DIR = `ocr/${version('tesseract.js')}-${version('tesseract.js-core')}-${version('@tesseract.js-data/eng')}`
const OCR_FILES: Record<string, string> = {
  [`${OCR_DIR}/worker.min.js`]: 'node_modules/tesseract.js/dist/worker.min.js',
  [`${OCR_DIR}/tesseract-core-lstm.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  [`${OCR_DIR}/tesseract-core-simd-lstm.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  [`${OCR_DIR}/tesseract-core-relaxedsimd-lstm.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  [`${OCR_DIR}/tesseract-core.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core.wasm.js',
  [`${OCR_DIR}/tesseract-core-simd.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-simd.wasm.js',
  [`${OCR_DIR}/tesseract-core-relaxedsimd.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm.js',
  [`${OCR_DIR}/osd.traineddata.gz`]: 'node_modules/@tesseract.js-data/osd/4.0.0/osd.traineddata.gz',
  ...Object.fromEntries(OCR_LANGUAGES.map((l) => [`${OCR_DIR}/${l.code}.traineddata.gz`, `node_modules/@tesseract.js-data/${l.code}/4.0.0_best_int/${l.code}.traineddata.gz`])),
}
/**
 * pdf.js's character maps, without which it can't read or draw text in Chinese, Japanese and Korean PDFs that use
 * the standard encodings for those scripts (most of them), and its standard fonts, for PDFs that name a font they
 * don't carry. Copied as they are from the installed pdfjs-dist, under a folder named for its version. Both are part
 * of the offline copy (about 1.5 MB compressed together), so such files open offline like any other, even the first
 * time one is opened without a connection.
 */
const PDFJS_DIR = `pdfjs/${version('pdfjs-dist')}`
const PDFJS_FILES: Record<string, string> = Object.fromEntries(
  ['cmaps', 'standard_fonts', 'wasm', 'iccs'].flatMap((dir) =>
    readdirSync(`node_modules/pdfjs-dist/${dir}`)
      // QuickJS runs scripts inside PDFs, which Cornerfold never does.
      .filter((f) => !f.startsWith('LICENSE') && !f.startsWith('quickjs'))
      .map((f) => [`${PDFJS_DIR}/${dir}/${f}`, `node_modules/pdfjs-dist/${dir}/${f}`]),
  ),
)
/**
 * The open fonts Word, Excel and PowerPoint files are drawn with (src/lib/typeNames.ts), one file to each script and
 * style, as they come. The Latin letters of those that stand in for Word's own fonts are part of the offline copy (about
 * 280 KB); the rest are kept the first time a document needs them.
 */
const TYPE_DIR = `type/${TYPE_FILES.reduce((h, f) => h.update(readFileSync(f.from)), createHash('sha256')).digest('hex').slice(0, 10)}`
const TYPEFACES: Record<string, string> = Object.fromEntries(TYPE_FILES.map(({ file, from }) => [`${TYPE_DIR}/${file}`, from]))
const COPIED: Record<string, string> = { ...OCR_FILES, ...PDFJS_FILES, ...TYPEFACES }

function ocrFiles(): Plugin {
  return {
    name: 'cornerfold-copied-files',
    apply: 'build',
    generateBundle() {
      for (const [fileName, from] of Object.entries(COPIED)) this.emitFile({ type: 'asset', fileName, source: readFileSync(from) })
    },
    // In development, the same files at the same addresses.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const from = COPIED[(req.url ?? '').split('?')[0].replace(/^\//, '')]
        if (!from) return next()
        res.setHeader('Content-Type', from.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(readFileSync(from))
      })
    },
  }
}

const VERSION = process.env.npm_package_version ?? 'dev'

/**
 * The start page and its copies: one page per tool (src/lib/toolPages.ts), at tool/<name>.html, which
 * public/_redirects serves at each tool's short address. And version.json, which a running copy of Cornerfold reads
 * to find out whether it is behind the live site (src/lib/updates.ts).
 *
 * Each build is named by the names of all its files, which carry a fingerprint of their contents, so any change to the
 * code or styles gives a new name. That name goes into the page (a meta tag) and into version.json: a page whose name
 * differs from version.json's is out of date.
 */
// Text never becomes HTML or a script on these pages unless src/lib/trusted.ts allows it. This is on the pages and not
// in public/_headers because the headers also reach the workers, and the service worker and Tesseract's worker load
// their own parts by address, in code that isn't Cornerfold's to change. A browser applies both policies.
const SCRIPT_RULE = "require-trusted-types-for 'script'; trusted-types default"

// What the offline copy may keep. A network can answer with a page of its own (a Wi-Fi sign-in, an error page) and still
// say all is well; kept as a script, that would break Cornerfold on that device for good. So every file kept from the
// start must match its fingerprint, or the copy isn't installed and the next visit tries again; and it is asked for past
// the browser's own cache, which may hold the same bad answer. Of the files kept when first used, none is ever a page.
const fingerprinted = (entries: { url: string; revision: string | null; size: number; integrity?: string }[]) => ({
  manifest: entries.map((e) => {
    const from = join('dist', e.url)
    if (!existsSync(from)) return e // the web app's manifest, which the plugin writes itself
    const bytes = readFileSync(from)
    return { ...e, revision: createHash('sha256').update(bytes).digest('hex').slice(0, 10), integrity: `sha256-${createHash('sha256').update(bytes).digest('base64')}` }
  }),
  warnings: [],
})
const NEVER_A_PAGE = {
  // These run in the service worker, on their own: nothing outside them can be used in them.
  cacheWillUpdate: async ({ response }: { response: Response }) => (response.status === 200 && !/html/i.test(response.headers.get('content-type') || '') ? response : null),
  cachedResponseWillBeUsed: async ({ cachedResponse }: { cachedResponse?: Response }) => (cachedResponse && !/html/i.test(cachedResponse.headers.get('content-type') || '') ? cachedResponse : null),
}

/** Library parts that nothing here uses (see the file). */
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
export const LIGHTER = Object.fromEntries(['node-html-better-parser', 'culori', 'html-entities'].map((name) => [name, here('./src/lib/unusedParts.ts')]))

function startPages(): Plugin {
  return {
    name: 'cornerfold-start-pages',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (!index || index.type !== 'asset') return
      const files = Object.keys(bundle).filter((name) => !name.endsWith('.html')).sort()
      const build = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 16)
      const html = String(index.source)
      if (!html.includes('<meta charset="UTF-8" />')) throw new Error('index.html has no <meta charset="UTF-8" />')
      index.source = html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${SCRIPT_RULE}" />\n    <meta name="cornerfold-build" content="${build}" />`)
      for (const page of TOOL_PAGES) this.emitFile({ type: 'asset', fileName: `tool${page.path}.html`, source: toolPageHtml(String(index.source), page) })
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION, build }) + '\n' })
    },
  }
}

export default defineConfig({
  // Shown in the app footer. npm sets this when the build runs through `npm run`.
  define: { __APP_VERSION__: JSON.stringify(VERSION), __OCR_DIR__: JSON.stringify(`/${OCR_DIR}`), __PDFJS_DIR__: JSON.stringify(`/${PDFJS_DIR}`), __TYPE_DIR__: JSON.stringify(`/${TYPE_DIR}`) },
  // JSX is turned into Preact calls by Vite itself (no React plugin needed): the automatic runtime, imported from
  // react/jsx-runtime, which the alias below points at Preact.
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [
    tailwindcss(),
    ocrFiles(),
    startPages(),
    VitePWA({
      // The icons are in the list of files below, with their fingerprints; listed twice, the whole list would be refused.
      includeManifestIcons: false,
      // A new version waits until the page says it may take over (src/lib/updates.ts), so open files are never lost to a reload.
      registerType: 'prompt',
      // Registered by the app's own code, not by an injected script.
      injectRegister: false,
      manifest: {
        name: 'Cornerfold',
        short_name: 'Cornerfold',
        description: 'PDF tools that never see your files. Merge, split and compress PDFs on your device: nothing uploaded, no tracking, no account.',
        theme_color: '#101826',
        background_color: '#101826',
        display: 'standalone',
        // "Open with Cornerfold" in the computer's own file menus, once installed. The file goes from the disk straight to
        // the app, like one dropped on it (src/lib/openWith.ts). There is deliberately no share target: a phone's share
        // menu sends the file as a web request, which would reach the server if the offline copy were ever missing.
        file_handlers: [
          {
            action: '/',
            accept: {
              'application/pdf': ['.pdf'],
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
              'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
              'image/jpeg': ['.jpg', '.jpeg'],
              'image/png': ['.png'],
              'image/heic': ['.heic'],
            },
          },
        ],
        launch_handler: { client_mode: ['navigate-new', 'auto'] },
        // Held down on a phone's home screen, the app's icon offers this.
        shortcuts: [{ name: 'Scan with camera', short_name: 'Scan', url: '/scan', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] }],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        clientsClaim: true,
        manifestTransforms: [fingerprinted],
        // The locking engine (.wasm) is cached too, so Protect with password works offline like everything else.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,txt,wasm,bcmap,pfb,ttf,icc}', 'type/*/{{tinos,cousine,carlito}-latin,caladea-all}-*.woff'],
        // The link-preview image is for chat apps and social sites, and the big icons are for the device when Cornerfold is
        // installed on it, not for the app itself.
        // Nor are pdf.js's stand-ins for browsers with WebAssembly switched off, or the tables for the UTF-8 and UTF-32 ways
        // of writing Chinese, Japanese and Korean, which PDFs hardly ever use: like the parts below, they are kept once used.
        globIgnores: ['og.png', 'icon-512.png', 'icon-maskable-512.png', 'ocr/**', 'assets/{libheif,heic.worker}-*', 'pdfjs/**/*_nowasm_fallback.js', 'pdfjs/**/*-UTF{8,32}-*.bcmap'],
        // Text recognition's engine and data: kept the first time they are used, then served from that copy, so OCR
        // works offline after one use. A new engine has a new folder; the old one's files age out of the cache.
        runtimeCaching: [
          {
            urlPattern: new RegExp(`^https?://[^/]+/(?:(?:${TOOL_PAGES.map((p) => p.path.slice(1)).join('|')})/?)?(?:\\?.*)?$`),
            handler: 'NetworkFirst',
            options: {
              networkTimeoutSeconds: 3,
              cacheName: 'pages',
              // Never stored (no response carries this header): see above.
              cacheableResponse: { headers: { 'x-cornerfold-never': 'stored' } },
              precacheFallback: { fallbackURL: 'index.html' },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/ocr/'),
            handler: 'CacheFirst',
            options: { cacheName: 'ocr', plugins: [NEVER_A_PAGE], fetchOptions: { cache: 'no-cache' }, expiration: { maxEntries: 60, purgeOnQuotaError: true } },
          },
          // The decoder for iPhone photos, in the same way: Safari never needs it, and nor do most people.
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/(libheif|heic\.worker)-/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'heic', plugins: [NEVER_A_PAGE], fetchOptions: { cache: 'no-cache' }, expiration: { maxEntries: 4, purgeOnQuotaError: true } },
          },
          // The fonts for Office files that aren't in the offline copy: other scripts than Latin, mostly.
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/type/'),
            handler: 'CacheFirst',
            options: { cacheName: 'type', plugins: [NEVER_A_PAGE], fetchOptions: { cache: 'no-cache' }, expiration: { maxEntries: 60, purgeOnQuotaError: true } },
          },
          // The rarely used parts of pdf.js left out above. Everything else of it is in the offline copy, which answers first.
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/pdfjs/'),
            handler: 'CacheFirst',
            options: { cacheName: 'pdfjs-rare', plugins: [NEVER_A_PAGE], fetchOptions: { cache: 'no-cache' }, expiration: { maxEntries: 30, purgeOnQuotaError: true } },
          },
        ],
        // pdf.js worker is ~1 MB; cache it so the app works fully offline.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // The app's pages (the start page and each tool's, src/lib/toolPages.ts) come from the site whenever it answers
        // within 3 seconds, so opening Cornerfold online always gives the latest release; the saved copy is only for
        // offline use or a very slow connection. The page from the site is never stored: the saved start page is the one
        // that matches the saved scripts and styles. Any other address is not the app, and a real 404 when missing.
        navigateFallback: null,
        directoryIndex: 'no-directory-index',
      },
    }),
  ],
  // Preact's compatibility layer stands in for React: same API, about 35 KB less to download.
  resolve: {
    alias: [
      ...Object.entries(LIGHTER).map(([find, replacement]) => ({ find, replacement })),
      { find: 'react/jsx-runtime', replacement: 'preact/jsx-runtime' },
      { find: 'react/jsx-dev-runtime', replacement: 'preact/jsx-dev-runtime' },
      { find: 'react-dom/client', replacement: 'preact/compat/client' },
      { find: 'react-dom', replacement: 'preact/compat' },
      { find: 'react', replacement: 'preact/compat' },
      // pdf.js's build for browsers that are not brand new. Its ordinary build needs what Firefox got in 2025 and Chrome
      // and Safari later still, so in any older browser no page could be shown (1.27.0 to 1.35.0). The worker is the same
      // build, in platform.ts and platform.single.ts; tests/oldBrowsers.test.ts keeps all of it so.
      { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
    ],
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // Inline nothing as data: URLs, so the CSP can forbid them.
    assetsInlineLimit: 0,
    // Modern browsers preload modules natively; skip the polyfill and its fetch().
    modulePreload: { polyfill: false },
  },
})
