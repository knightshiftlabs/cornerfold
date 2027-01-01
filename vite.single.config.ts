// The one-file build: npm run build:single makes dist-single/cornerfold.html, the whole app (OCR in 28 languages
// included) in one page that works opened straight from disk, with no server and no network. This config builds the
// app's code and styles into single pieces with every worker and asset inlined; scripts/build-single.mjs then puts
// them, and the engine data, into the page. The website's own build is vite.config.ts and is not touched.
import { defineConfig } from 'vite'
import { LIGHTER } from './vite.config'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'), __OCR_DIR__: JSON.stringify(''), __PDFJS_DIR__: JSON.stringify(''), __TYPE_DIR__: JSON.stringify('') },
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [tailwindcss()],
  publicDir: false,
  base: './',
  resolve: {
    alias: [
      ...Object.entries(LIGHTER).map(([find, replacement]) => ({ find, replacement })),
      { find: 'react-dom/client', replacement: 'preact/compat/client' },
      { find: 'react/jsx-runtime', replacement: 'preact/jsx-runtime' },
      { find: 'react/jsx-dev-runtime', replacement: 'preact/jsx-dev-runtime' },
      { find: 'react-dom', replacement: 'preact/compat' },
      { find: /^react$/, replacement: 'preact/compat' },
      // As in vite.config.ts: the build of pdf.js for browsers that are not brand new.
      { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
      // The one swap: where workers and engine data come from (see src/lib/platform.single.ts).
      { find: /^(\.\.?\/)+(lib\/)?platform$/, replacement: here('src/lib/platform.single.ts') },
    ],
  },
  // Classic workers: a module worker cannot start from a blob in a page opened from disk.
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
  build: {
    outDir: 'dist-single',
    emptyOutDir: true,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 100_000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
