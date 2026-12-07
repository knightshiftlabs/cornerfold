import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Tests run the real app code under Node (engine, compression, parsing) and a simulated
// browser (interface). See tests/README.md.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^\.\/registerSW$/, replacement: fileURLToPath(new URL('./tests/stubs/pwaRegister.ts', import.meta.url)) },
      { find: /^react\/jsx-runtime$/, replacement: 'preact/jsx-runtime' },
      { find: /^react\/jsx-dev-runtime$/, replacement: 'preact/jsx-dev-runtime' },
      { find: /^react-dom\/client$/, replacement: 'preact/compat/client' },
      { find: /^react-dom$/, replacement: 'preact/compat' },
      { find: /^react$/, replacement: 'preact/compat' },
      // Under Node these packages resolve to their CommonJS builds (lucide-react's "exports" map lists the
      // CommonJS build first for Node; the others have no map), which load real React instead of Preact.
      // Point them at their modern builds instead.
      { find: /^lucide-react$/, replacement: fileURLToPath(new URL('./node_modules/lucide-react/dist/esm/lucide-react.mjs', import.meta.url)) },
      { find: /^@dnd-kit\/(core|sortable|utilities|accessibility)$/, replacement: '@dnd-kit/$1/dist/$1.esm.js' },
    ],
  },
  define: { __APP_VERSION__: JSON.stringify('test'), __OCR_DIR__: JSON.stringify('/ocr/test'), __PDFJS_DIR__: JSON.stringify('/pdfjs/test') },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: ['tests/fuzz/**', 'tests/e2e/**', 'node_modules/**'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: 'forks', // each file gets a clean process, since the worker sets globals
    // Libraries that import React must be bundled through the Preact alias, not loaded as-is.
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts'],
      reporter: ['text-summary'],
      // The share of src/lib the tests run, at the time this was set, rounded down (75.4, 71.9, 75.4, 77.2). Raise it as it grows.
      thresholds: { statements: 75, branches: 71, functions: 75, lines: 77 },
    },
    server: { deps: { inline: ['zustand', /@dnd-kit/, 'lucide-react'] } },
  },
})
