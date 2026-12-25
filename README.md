# Cornerfold

PDF tools that never see your files. Merge, split, compress, reorder and rotate PDFs and images entirely in the browser: nothing uploaded, no tracking, no account.

Live at https://cornerfold.org

**Licence:** [AGPL-3.0-or-later](LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md) for contributions and commercial licensing.

**Pillars:** private (files never leave the device), a UI people enjoy, no ads.

## About this project

Cornerfold is AI-coded. Most of the code, tests and documentation were written by Claude (Anthropic's AI model) working with KnightShift Labs, who set the requirements, review the changes, run the checks and make the releases. It has an automated test suite and checks on the live site (see below), but it has not had an independent security audit (what its own reviews checked, and what they don't cover, is in `docs/SECURITY-REVIEW.md`) and it comes with no warranty (see the licence). Read the code and run the checks yourself before relying on it for anything important. Where this repository says a guarantee is "enforced", it means a named automated test or header does so, not that the code is proven correct.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build locally
```

## Deploy (Cloudflare Pages)

Connect the repo, set build command `npm test && npm run build` (so failing code is never deployed) and output directory `dist`. `public/_headers` ships the security headers, including the CSP. After deploying, open DevTools, go to Network, add files and export: you should see zero requests carrying file data. Leave Cloudflare Web Analytics switched off.

Firebase Hosting works too; move the headers from `_headers` into `firebase.json`.

## How it works

The whole v1 is one idea: every tool is "arrange a list of pages, then write it out". Merge, split, reorder, rotate, delete, extract and images-to-PDF are all the same workspace, so there is no tool picker and no page reloads.

Every tool has a page of its own (cornerfold.org/merge, /ocr, /compare and so on). The list lives in `src/lib/toolPages.ts`: the start page shows it as an index of every tool, and the build writes one HTML page per tool from it, with that tool's title, description and address for search engines (`public/_redirects` serves each at its short address). Choosing a tool, or arriving at its page, asks for files and then opens that tool with them (`src/lib/routes.ts`). With files open, a rail beside the pages lists every tool on wider screens (`src/components/ToolRail.tsx`); narrower screens get the Tools menu, which can be searched. Both read one list (`src/components/toolGroups.tsx`). Tool panels live in `src/components/tools/` and are downloaded the first time one is opened. Page numbers and watermarks are drawn in the worker (`src/lib/stamp.ts`), placed by where they appear on screen, so turned pages are handled; the wording and geometry are in `src/lib/stampText.ts`, which has no PDF library in it, so the panels stay small. The worker also trims pages or fits them to a paper size (`src/lib/layout.ts`, again with no PDF library, worked out as each page is seen). Compare two PDFs reads each page's text with pdf.js, lines pages up by their words and compares changed pages word by word (`src/lib/compare.ts`, `src/lib/compareRun.ts`). Saving the pictures stored in pages uses pdf.js, which decodes every kind a PDF can hold (`pagePictures` in `src/lib/pdf.ts`, `src/lib/pictures.ts`).

Fill and sign (`src/components/tools/FillSign.tsx`) adds marks to pages (`src/lib/marks.ts`): text, highlights, outlines, freehand lines, signatures, ticks and crosses, placed as fractions of the page as it appears before any turn added in Cornerfold. Marks are stored on the page itself, so reordering, rotating, duplicating, undo and every export carry them without extra code. The worker draws them (`src/lib/markDraw.ts`) and fills form answers on a fresh copy of each file. It must redraw the fields' appearances after filling (`form.updateFieldAppearances()`): pdf-lib otherwise only does that when a document is saved, and a filled copy whose pages are copied elsewhere is never saved, so it would keep its old look. Signatures live only in the store, in memory.

Find and redact and Hide personal numbers (`src/components/tools/FindRedact.tsx`) place redaction boxes. `src/lib/pageFind.ts` reads a page's text, form answers, notes and text added in Cornerfold; `src/lib/personal.ts` picks out Aadhaar, PAN, phone, card, account and other numbers by their shape, check digits and the words beside them; `src/lib/qrFind.ts` finds QR codes in the page's picture without reading them. A number that only might be personal is listed as unsure instead of being left out. Boxes are fitted to the page's own ink (`src/lib/findText.ts`), because the place of a word inside a line can only be estimated from its text.

`src/lib/store.ts` holds the page list. Every edit goes through `commit()`, so everything is undoable (100 steps).

`src/lib/ingest.ts` reads dropped, picked or pasted files. An upright JPEG is embedded without being re-encoded, after `src/lib/jpeg.ts` strips the hidden details a photo carries (camera, date, GPS location, previews, comments); PNGs go in as they are, and the PDF writer keeps only their pixels. Rotated phone photos are redrawn upright using their EXIF orientation, which drops those details too. Protected PDFs are opened with the password the person types: `src/lib/passwords.ts` asks for it, one file at a time, and `src/lib/unlock.ts` decrypts a copy inside the worker into a file with no password and no restrictions. The password is never stored. Adding a password goes the other way: `src/lib/protect.ts` locks the exported file with AES-256 using qpdf (the C++ library behind many PDF tools, compiled to WebAssembly and shipped as `@neslinesli93/qpdf-wasm`, pinned to one exact version). The engine runs in its own worker (`src/lib/protect.worker.ts`) and is downloaded only when someone protects a file. It needs `'wasm-unsafe-eval'` in the page's security policy, which allows WebAssembly and nothing else: scripts still cannot use `eval`.

`src/lib/compress.ts` keeps its memory in check: decoded pictures are cached only up to a budget (48 million pixels by default, less on devices that report little memory), anything over the budget is freed the moment it has been used, compressed pictures are cached up to a byte budget, and jobs take turns. Output is byte-for-byte the same whatever the budget; only speed changes. `src/lib/ingest.ts` reads at most three files at a time. When fields of merged forms share a name, `src/lib/worker.ts` numbers the later ones (`name`, `name_2`) so copies of a form stay independent.

`src/lib/pdf.ts` renders thumbnails with pdf.js only when a card scrolls near view, three at a time, cached per session. pdf.js is lazy-loaded and prefetched on idle, so first paint is about 75 KB of gzipped JS.

Word files go through `src/lib/wordRead.ts`, which uses mammoth to read the .docx into plain blocks (headings, styled text, lists, tables, pictures, page breaks) plus the page size, margins, body size and font from the file itself. The export worker lays those blocks out with pdf-lib's standard fonts (`src/lib/wordLayout.ts`), so the converter the page downloads doesn't carry a second copy of pdf-lib; it is loaded only when a Word file is added. The result is added like any PDF.

**PDF to Word and Excel.** `src/lib/office.ts` first makes an ordinary export with everything done to the pages (redactions included), and reads only that, so what was redacted is gone before anything is read; a page with a redaction goes into Word as a picture and is left out of Excel. `pageWalk.ts` follows the page's drawing steps for its lines, boxes, pictures and colours, `pageParts.ts` adds the words, and `pageModel.ts` works out what they make: lines, paragraphs, lists, columns, and tables (with lines on every side, with lines only between rows, shaded in stripes, or with nothing drawn at all). `officeDoc.ts` looks at all pages together, for heading sizes, headers and footers. `docxWrite.ts` and `xlsxWrite.ts` write the files directly, with no library; `cellValue.ts` decides what is a number or a date, and leaves anything doubtful as text. Charts, other drawings and formulas become pictures (`pageRegions.ts`). Markdown from files without tags uses the same page model. None of this is loaded until it is used.

**One-file copy.** Each release also carries `cornerfold-X.Y.Z.html` (about 95 MB, checksum in `SHA256SUMS.txt`): the whole app, with the OCR engine, all 28 languages and the locking engine inside it, for opening from disk with no network. `npm run build:single` makes it (`scripts/build-single.mjs`; it swaps `src/lib/platform.ts` for `platform.single.ts`) and `npm run test:single` checks it with every network request blocked. Beside it is `cornerfold-X.Y.Z-lite.html` (about 21 MB): the same app with only English and Hindi built in for reading text in scans. Any other language, and automatic detection's model and engine, are downloaded from one folder of cornerfold.org (`/ocr/<versions>/`) the first time they are used, and used only if they match the SHA-256 fingerprint written into the file; its policy allows requests to that folder and nowhere else, and it never sends anything of yours. A lite copy keeps working only while the site still serves that folder, which changes when Tesseract is upgraded; the full copy has no such limit. `tests/single/lite.spec.ts` checks it.

Read text in scans (`src/lib/ocr.ts`) runs Tesseract.js in its own worker. Its engine, the data for its 28 languages (`src/lib/ocrLanguages.ts`) and the script detector used by automatic detection are copied from the exact npm versions into `/ocr/<versions>/` at build time (`vite.config.ts`), served from the site itself, left out of the offline copy every visitor gets, and kept by the service worker the first time each is used. With automatic detection, each page's script is detected first, and pages too short to tell are tried against the languages you ticked. The export worker first builds a PDF of just the pages with no text (as an export would, without marks or added turns); each is drawn at 300 dpi, read, and its word boxes turned into points on the PDF page with pdf.js's own conversion, which takes care of a page's built-in turn and offset. The export worker then writes the words as invisible text (`src/lib/ocrLayer.ts`, rendering mode 3, each word squeezed to its box), and the pages are pointed at that copy, keeping their marks and turns; it can be undone.

pdf.js's character maps (Chinese, Japanese and Korean text in the standard encodings) are copied from the installed pdfjs-dist into `/pdfjs/<version>/cmaps/` at build time and are part of the offline copy; its standard fonts sit beside them and are kept the first time a document needs one.

Every export rebuilds what a file carries besides its pages (`src/lib/structure.ts`): links are pointed at the pages that are in the new file (and removed when theirs isn't), bookmarks and page labels are rebuilt for the pages kept, attached files are carried over (not when a page is redacted), form fields with parts on pages left out are trimmed, and finally every object nothing points to is dropped, so a page copied on its own can't bring hidden copies of the pages it linked to.

`src/lib/worker.ts` builds output PDFs with `@cantoo/pdf-lib` (a maintained fork of pdf-lib) in a Web Worker, so the UI never freezes on big files. Each source's pages are copied in a single call so shared fonts and images are embedded once. Source bytes cross into the worker once per file. Outputs contain no author, creator or producer metadata, and carry none over from the files that went in. The one exception is details the person chooses to add with Document details: a title, author, subject and keywords (`src/lib/details.ts`; written by `src/lib/detailsWrite.ts`, and only the ones filled in).

## Privacy guarantees, and what enforces each one

Files never leave the device: the app contains no code that uploads documents or sends their contents anywhere. As a second safeguard, the CSP restricts connections to the site's own origin and blocks the common ways a page talks to third-party servers; it narrows what misbehaving code could do, but it isn't a guarantee against every possible technique. No third parties: fonts and the pdf.js worker are bundled and self-hosted, and the CSP allows only `'self'` (plus `'wasm-unsafe-eval'`, which lets the browser compile the locking engine's WebAssembly). No cookies or analytics, so no consent banner is needed. It works offline: the service worker precaches the app after the first visit. Metadata is stripped: `updateMetadata: false` on output documents.

The remaining personal data is the host's IP logs. Disclose them in the privacy policy and keep the host's DPA on file.

## Testing

`npm test` runs the full automated suite (about 3 minutes, most of it the real-world PDFs in `tests/fixtures/real/`); `npm run test:fuzz` fuzzes the PDF engines with randomly corrupted files (400 per run by default, more with `FUZZ_ITERATIONS`): the export engine, compression, file
detection, size parsing, editing and undo, and the interface in a simulated browser. See
`tests/README.md` for what each file covers and the rules for adding tests.

`npm run check:live` (after `npm run build`) checks the live site against this source: every file served byte for byte as built, nothing loaded from another site, and the headers in `public/_headers`. GitHub runs it daily and after every push (`.github/workflows/live-check.yml`). Builds are reproducible, which is what makes that comparison possible; keep them that way.

`npm run test:e2e` runs the site in a real Chrome, on a desktop and as a touch phone, under its real security headers. Every one of those tests fails if a request leaves the site. On GitHub the same tests also run in Firefox and in WebKit (Safari's engine), as a report that does not block a release; run them yourself with `CROSS_BROWSER=1`. Two things the test tools cannot do there are checked by hand: pasting a real image in Firefox, and following Firefox's dark mode.

`npm run bench` times opening, exporting, splitting and compressing files of real sizes (up to 500 pages, and 60 full-page photos) in Chrome, with the browser's memory. Results and how they were measured: `docs/PERFORMANCE.md`. CI also fails a change that takes the JavaScript loaded before the page is usable over 100 KB compressed.

**On GitHub:** every pull request, and every push to `dev` and `main`, runs the tests and the build on a clean Linux machine (`.github/workflows/ci.yml`). A red cross next to a commit means something broke. Cloudflare also runs the tests before every build (`npm test && npm run build`), so a commit with failing tests is not deployed. Security reports: see `SECURITY.md`.

**Dependencies:** Dependabot opens a weekly pull request into `dev` for the pinned GitHub Actions and for npm packages (minor and patch updates grouped; `.github/dependabot.yml`). Read each, let CI run, then merge or close it. Security updates still go straight to `main`.

**Release criteria:** no release unless `npm test` passes and the production build succeeds. This is
enforced: `npm version patch`, `minor` or `major` runs both first and stops, with no version bump and
no tag, if either fails. Every bug fix gets a regression test. Every run also opens, edits and checks
22 real-world PDFs from qpdf's test suite (`tests/realFiles.test.ts`, see `tests/fixtures/real/README.md`).

## Versioning and releases

Cornerfold follows [Semantic Versioning](https://semver.org). For an app people use rather than code people import, that means: a **major** version (2.0.0) for changes that alter how people work with it or remove something they relied on; a **minor** version (1.1.0) for new tools or features; a **patch** version (1.0.1) for fixes.

`CHANGELOG.md` is the single source of truth. Every build turns it into the public page at `/changes.html`, so never edit that page directly.

While working, add each user-facing change under `## [Unreleased]`, in plain language a user would understand. Work happens on `dev` (or a branch merged into it); `main` is what cornerfold.org serves. To release, on `dev`:

1. In `CHANGELOG.md`, rename `## [Unreleased]` to the new version with **TBD** as its date, e.g. `## [1.1.0] - TBD`, and add a fresh empty `## [Unreleased]` above it. **Don't type a date.** The release command writes it (step 3), because a hand-typed date in the public release history is easy to get wrong.
2. Commit that: `git add .` then `git commit -m "Changelog for 1.1.0"`.
3. Bump the version: `npm version 1.1.0 -m "Release %s"`. This runs the tests and the production build first (if anything fails, nothing is released), bumps the version, then **stamps today's date in India time** (`scripts/stamp-date.mjs`) into the changelog entry, and into the "Last updated" line of the privacy policy and terms **only if that page's text changed since the last release**, and finally commits. It stops if the clock is earlier than the previous release's date. To release under a different date, set it for that one command: in PowerShell, `$env:RELEASE_DATE="2026-11-15"; npm version 1.1.0 -m "Release %s"`. (It also makes a local tag; there is no need to push it.)
4. Push `dev` (`git push origin dev`), open a pull request from `dev` into `main`, and merge it with **Create a merge commit**. That is the release: the Release workflow sees a version on `main` with no tag yet, checks that `package.json` and the changelog agree on it and the date is stamped (`scripts/check-release.mjs`), and that CI passed on the merge commit (`scripts/await-ci.mjs` waits for CI to finish, up to 45 minutes). Only then does it tag the merge commit, build, and publish the Release. If any check fails, nothing is tagged or published: fix it on `dev` and release again. Pushing a `v*` tag by hand still works, as a fallback.

`public/changes.html` and `public/licenses.txt` are generated on every build (and when the dev server starts), so they are not committed to Git. Every build regenerates `public/licenses.txt` (the open-source notices) from the installed packages, so adding a dependency updates it automatically.

`public/.well-known/security.txt` has an `Expires` date (currently 31 October 2027). Renew it before then, or security researchers will treat it as stale. A test (`tests/static.test.ts`) turns CI red 45 days before it expires, as the reminder.

Any change to the privacy policy or terms gets its own changelog line. The "Last updated" date on that page is set automatically at release, so don't edit it by hand.

## Shortcuts

`R` / `Shift R` rotate, `Delete` remove, `⌘/Ctrl A` select all, `Shift`-click select a range, `Esc` clear, `⌘/Ctrl Z` undo, `⌘/Ctrl Shift Z` redo, `⌘/Ctrl O` add files, `⌘/Ctrl S` export. In the large preview: `←` / `→` previous and next page, `+` / `−` zoom, `0` fit to the screen, `Esc` close. Paste images straight in.

## Roadmap

See `CHANGELOG.md` for everything that has shipped.

Being looked at: Excel and PowerPoint files to PDF, HEIC photos in every browser, making fillable forms, and editing the text that is already on a page.

Later, if they can be done well on the device: PDF/A, PDF to PowerPoint, saved web pages to PDF, and balancing the last column of Word sections.

Not planned: anything that needs a server to process files, such as AI summaries or translation. It would break the core promise that files never leave the device.

## Known limits

Requires a modern browser (Chrome/Edge 119+, Safari 17.4+, Firefox 121+). Up to 10,000 pages can be open at once; from a few thousand it gets slow. Protected PDFs open with their password into an unprotected copy; Protect with password uses AES-256 and its restrictions (no printing, copying or editing) are requests that some programs ignore, so the password is the real lock, and a lost password cannot be recovered. Unless a second, permissions password is set, nobody can change those restrictions afterwards, not even the person who set them; those protected in a way that needs a certificate can't be opened. Compression leaves CMYK (print) and some rarer image types untouched. iPhone HEIC photos only open in browsers that can decode them, mainly Safari. Images become pages at 96 dpi, at their own size unless a page size for photos is chosen; the page cards show the photos themselves, not the paper. Watermarks, page numbers, and text, answers and typed signatures in Fill and sign, take any script; what the PDF's built-in fonts can't write (anything beyond Latin letters) is drawn with the device's own fonts as a picture, with the words over it as invisible, searchable text, so it looks like the device's fonts rather than Helvetica. Signatures are pictures of a signature, not certificate-based digital signatures. Form fields worked out by the form's own scripts, and signature fields meant for digital signatures, are not supported. Flatten a photo assumes a phone's main camera and flat paper: a wide-angle lens or a heavy crop can put the shape slightly off (choose A4 or Letter to fix it), and curled pages stay curled. Repair can only save what is still in the file. Pages per sheet drops links, bookmarks and fields. PDF to Word, Excel and Markdown work out headings, paragraphs and tables from how a page looks (or from its accessibility tags, for headings), so check the result against the PDF: Word sets text in its own fonts, so lines can break elsewhere; words written at a slant are left out of Word and Excel; formulas come over as pictures when they stand on a line of their own and as loose letters otherwise; and Hindi and other Indian scripts can lose vowel signs, because many PDFs don't say which letters their joined shapes stand for (Read text in scans, with the pages saved as images first, does better). A date that could be read two ways stays text in Excel. An export is a newly built PDF. Accessibility tags are carried over only when every page came from a tagged file, and not once a page is redacted or form answers are locked in; the result has not been checked against PDF/UA. A PDF/A label is not carried over. XFA forms (Adobe's older dynamic forms) can't be shown, and a PDF portfolio opens as its cover page; Cornerfold says so when you add one. Extract text works only on text that is really in the PDF; for a scan, run Read text in scans first. Compare two PDFs compares text word by word; pages with no text (scans) are only compared by how they look, so it can say a scanned page changed but not which words. Trimming hides the edges of a page; what is cut off stays in the file, so it is not a way to remove anything (Redact is). Pictures taken out of a PDF are saved as PNG, at the size they are stored, so a photo can come out larger than it was inside the PDF; pages with a redaction box are skipped. Finding blank pages, the large preview and saving as images draw each page in the browser, so they take a while on very long documents. Word files (.docx) become pages with real text, laid out by Cornerfold rather than by Word, so they won't match Word exactly: lines and pages break in different places, comments and tracked changes are left out, headers and footers come across as plain text with page numbers, and text boxes come out as framed blocks in the text near where they were attached rather than at their exact place on the page. Each section keeps its page size, margins and columns (the last column of a section is not balanced against the others), and list numbers follow the document's own numbering. Text uses Helvetica or Times, and text in other scripts is drawn with the device's fonts and stays searchable. Pictures in PNG or JPEG are kept; other formats are left out, and you are told. The older .doc format can't be read. Read text in scans (OCR) reads 28 languages (European, Indian, Russian and Ukrainian, Chinese, Japanese, Korean, Arabic, Hebrew), up to three at once, or detects each page's script; it works best on clean, straight scans and reads handwriting poorly (measured in `docs/ACCURACY.md`), and right-to-left text may not search perfectly. Its engine (about 1.5 MB) and each language (0.5 to 3 MB) are downloaded from the site the first time they are used, then kept for offline use; automatic detection adds about 6 MB.
