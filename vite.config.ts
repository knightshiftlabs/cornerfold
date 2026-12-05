import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Shown in the app footer. npm sets this when the build runs through `npm run`.
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev') },
  // JSX is turned into Preact calls by Vite itself (no React plugin needed): the automatic runtime, imported from
  // react/jsx-runtime, which the alias below points at Preact.
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [
    tailwindcss(),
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
        globIgnores: ['og.png'],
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
