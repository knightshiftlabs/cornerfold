import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

/**
 * Text recognition (OCR) runs Tesseract in its own worker, with its engine and English data served from this site
 * under /ocr/, never from another one. They come from the exact npm versions in package-lock.json, copied as they
 * are. About 4.5 MB in all, so they are not part of the offline copy every visitor gets: the service worker keeps
 * them the first time someone uses OCR (see runtimeCaching below).
 */
const version = (pkg: string) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, 'utf8')).version as string
/** The folder carries the versions, so a new engine is a new address and a kept copy of an old one is never used. */
const OCR_DIR = `ocr/${version('tesseract.js')}-${version('tesseract.js-core')}-${version('@tesseract.js-data/eng')}`
const OCR_FILES: Record<string, string> = {
  [`${OCR_DIR}/worker.min.js`]: 'node_modules/tesseract.js/dist/worker.min.js',
  [`${OCR_DIR}/tesseract-core-lstm.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  [`${OCR_DIR}/tesseract-core-simd-lstm.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  [`${OCR_DIR}/tesseract-core-relaxedsimd-lstm.wasm.js`]: 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  [`${OCR_DIR}/eng.traineddata.gz`]: 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
}
function ocrFiles(): Plugin {
  return {
    name: 'cornerfold-ocr-files',
    apply: 'build',
    generateBundle() {
      for (const [fileName, from] of Object.entries(OCR_FILES)) this.emitFile({ type: 'asset', fileName, source: readFileSync(from) })
    },
    // In development, the same files at the same addresses.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const from = OCR_FILES[(req.url ?? '').split('?')[0].replace(/^\//, '')]
        if (!from) return next()
        res.setHeader('Content-Type', from.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(readFileSync(from))
      })
    },
  }
}

export default defineConfig({
  // Shown in the app footer. npm sets this when the build runs through `npm run`.
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'), __OCR_DIR__: JSON.stringify(`/${OCR_DIR}`) },
  // JSX is turned into Preact calls by Vite itself (no React plugin needed): the automatic runtime, imported from
  // react/jsx-runtime, which the alias below points at Preact.
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [
    tailwindcss(),
    ocrFiles(),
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
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,txt,wasm}'],
        // The link-preview image is for chat apps and social sites, not for the app itself.
        globIgnores: ['og.png', 'ocr/**'],
        // Text recognition's engine and data: kept the first time they are used, then served from that copy, so OCR
        // works offline after one use. A new engine has a new folder; the old one's files age out of the cache.
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/ocr/'),
            handler: 'CacheFirst',
            options: { cacheName: 'ocr', expiration: { maxEntries: 10, purgeOnQuotaError: true } },
          },
        ],
        // pdf.js worker is ~1 MB; cache it so the app works fully offline.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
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
    rolldownOptions: {
      // lucide-react marks its files "use client" for React Server Components; it means nothing in a browser bundle.
      onLog(level, log, handler) {
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('"use client"')) return
        handler(level, log)
      },
    },
  },
})
