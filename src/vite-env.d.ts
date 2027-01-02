/// <reference types="vite/client" />

/** App version from package.json, injected at build time. */
declare const __APP_VERSION__: string
/** Where the text recognizer's files are served, with their versions in the name (see vite.config.ts). */
declare const __OCR_DIR__: string
/** Where pdf.js's character maps and standard fonts are served, with its version in the name. */
declare const __PDFJS_DIR__: string
declare const __TYPE_DIR__: string
