import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync, readdirSync } from 'node:fs'
import type { Plugin } from 'vite'
import { OCR_LANGUAGES } from './src/lib/ocrLanguages'
import { TOOL_PAGES, toolPageHtml } from './src/lib/toolPages'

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
const COPIED: Record<string, string> = { ...OCR_FILES, ...PDFJS_FILES }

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

/** One page per tool (src/lib/toolPages.ts), at tool/<name>.html; public/_redirects serves each at its short address. */
function toolPages(): Plugin {
  return {
    name: 'cornerfold-tool-pages',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (!index || index.type !== 'asset') return
      for (const page of TOOL_PAGES) this.emitFile({ type: 'asset', fileName: `tool${page.path}.html`, source: toolPageHtml(String(index.source), page) })
    },
  }
}

export default defineConfig({
  // Shown in the app footer. npm sets this when the build runs through `npm run`.
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'), __OCR_DIR__: JSON.stringify(`/${OCR_DIR}`), __PDFJS_DIR__: JSON.stringify(`/${PDFJS_DIR}`) },
  // JSX is turned into Preact calls by Vite itself (no React plugin needed): the automatic runtime, imported from
  // react/jsx-runtime, which the alias below points at Preact.
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [
    tailwindcss(),
    ocrFiles(),
    toolPages(),
    VitePWA({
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
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        clientsClaim: true,
        // The locking engine (.wasm) is cached too, so Protect with password works offline like everything else.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,txt,wasm,bcmap,pfb,ttf,icc}'],
        // The link-preview image is for chat apps and social sites, not for the app itself.
        globIgnores: ['og.png', 'ocr/**'],
        // Text recognition's engine and data: kept the first time they are used, then served from that copy, so OCR
        // works offline after one use. A new engine has a new folder; the old one's files age out of the cache.
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/ocr/'),
            handler: 'CacheFirst',
            options: { cacheName: 'ocr', expiration: { maxEntries: 60, purgeOnQuotaError: true } },
          },
        ],
        // pdf.js worker is ~1 MB; cache it so the app works fully offline.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Only the start page and the tools' own pages (src/lib/toolPages.ts) are the app; any other address is a real 404.
        navigateFallbackAllowlist: [/^\/$/, ...TOOL_PAGES.map((p) => new RegExp(`^${p.path}\\/?$`))],
        navigateFallbackDenylist: [/^\/privacy/, /^\/about/, /^\/changes/, /^\/terms/, /^\/verify/, /^\/built/, /^\/licenses/, /^\/\.well-known/],
      },
    }),
  ],
  // Preact's compatibility layer stands in for React: same API, about 35 KB less to download.
  resolve: {
    alias: {
      react: 'preact/compat',
      'react-dom/client': 'preact/compat/client',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/jsx-runtime',
      'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
    },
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
