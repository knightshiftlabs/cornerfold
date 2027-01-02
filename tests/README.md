# Cornerfold tests

Run everything: `npm test` (about 20 seconds). While working: `npm run test:watch`. Fuzzing is separate: `npm run test:fuzz`.

| File | What it protects |
|---|---|
| `format.test.ts` | The custom size box and file-size labels |
| `bytes.test.ts` | Bytes handed to Blob, ImageData and crypto: the same array normally, a copy only out of shared memory |
| `ingest.test.ts` | Adding files through the app’s real import code: valid PDFs and images, signed, password-protected, restricted, damaged, fake, empty, HEIC and unsupported files, phone-photo rotation |
| `actions.test.ts` | The buttons: what gets exported, empty inputs, double-clicks, readable error messages |
| `detection.test.ts` | What happens when a file is added: passwords, restrictions, signatures, damaged or fake files |
| `compress.test.ts` | Compression quality, size targets, and the files it must leave alone |
| `realFiles.test.ts` | 22 real-world PDFs from qpdf's test suite (cross-reference streams, hybrid and looping indexes, incremental updates, linearized files, inherited page settings, broken streams, Acrobat forms, signatures, every kind of encryption; see `fixtures/real/README.md`), each opened as the app opens it and then merged, turned, reordered, split, compressed and numbered: every result keeps every page and word, draws, and has no metadata |
| `loadPdf.test.ts` | Objects a PDF's own later updates deleted stay deleted, in classic indexes and in index streams (with the PNG predictor they usually use), while objects written again afterwards are kept |
| `warm.test.ts` | When the PDF engines start: at the first press, touch, key or file dragged over the page, or a few seconds after loading, and only once |
| `restartable.test.ts` | An engine that stops answering: replaced and asked again, given up on after a second try, and ended at once by Cancel |
| `sizeBudget.test.ts` | The CI check that the JavaScript downloaded before the page is usable stays under 100 KB compressed, counting up-front imports but not ones loaded later |
| `builtPage.test.ts` | The How it’s built page states only facts that are still true: installed versions, the exact security policy and headers, 256-bit AES, test and fuzzing numbers, the real-world file count, the JavaScript budget, the performance table (same as `docs/PERFORMANCE.md`), and links to files that exist |
| `worker.test.ts` | The export engine exactly as the app runs it: merge, split (into pages, ranges, or parts under a size), compress, blank pages, photos on paper, page numbers and watermarks read back as they appear on screen (including turned pages), forms (including merging copies of the same form), retrying a failed compression |
| `memory.test.ts` | How much compression keeps in memory: the budget for decoded pictures, freeing, jobs taking turns, identical output whatever the budget, smaller budgets for small devices |
| `engine.test.ts` | The messages between the page and the PDF engine, including when the browser can't send one, Cancel, and a job that never finishes |
| `cancel.test.ts`, `protectCancel.test.ts` | Stopping work: the time limit by file size, Cancel reaching every kind of work (export engine, locking), and finished work not being stopped later |
| `ingestLimits.test.ts` | Adding many files at once: only a few are read together, and pages keep the order the files were given |
| `store.test.ts` | Editing, undo and redo, selection, freeing memory |
| `safeZip.test.ts` | Office files built as zip bombs: refused by their stated size, and never given more room than they state when they lie about it |
| `scanClean.test.ts` | Cleaning scans, on made-up pages: tilt found to a fifth of a degree, paper whitened with colours and headings kept, dark edges cleared, photos left untouched |
| `layers.test.ts` | Layers a PDF's author hid stay hidden in every export, and layers of pages left out aren't named in it |
| `tags.test.ts` | Accessibility tags on a real tagged file: the export reads the same to a screen reader, follows a new page order, names nothing from a page left out, and gives up safely on a broken tree |
| `camera.test.ts` | The scanner's camera, on a stand-in: never the microphone, what each refusal means, the light, full-size pictures and when to do without them, and that it is switched off |
| `scanSteady.test.ts` | When the scanner takes a picture by itself: held still, close enough, once per page, and not again for a hovering phone or a passing hand |
| `scanPage.test.ts` | Turning a scan into a page: whitening, looks, turns, a card's real size, and telling one page from another |
| `flattenPhoto.test.ts` | Finding a sheet of paper in a photo, its true shape, and pulling it flat; saying it can't tell rather than guessing |
| `repair.test.ts` | Damaged PDFs put together again: no index, no start, junk in front, parts cut off, and every possible cut of a file |
| `sheets.test.ts` | Pages per sheet and booklets: the arithmetic, and the finished file with turned pages and filled-in forms |
| `markdown.test.ts` | Markdown from tags, and from how a page looks |
| `pageWalk.test.ts` | Reading a page's drawing steps: lines, boxes, pictures, colours, clipping and see-through colours |
| `pageModel.test.ts` | Pages put together again: lines, paragraphs, lists, columns, shading, and tables of every kind; 150 made-up pages where no word may be lost or said twice |
| `pageParts.test.ts` | Real PDFs read into parts: fonts, colours, links, pages written sideways, and which drawings become pictures |
| `said.test.ts` | Hindi, Bengali and Tamil as Chrome and LibreOffice write them: read as typed, words boxed whole, searched both ways, and left as they were when the file's own account doesn't fit |
| `cellValue.test.ts` | What is a number or a date in Excel, how it is shown, and what must stay text |
| `officeFiles.test.ts` | The Word and Excel files opened again: proper XML in every part, headings, lists, tables, columns, headers and footers, tables that go on over pages, never a formula |
| `office.test.ts` | What Cornerfold says about the file it made |
| `pptx-write.test.ts` | Slides: every part named and linked, hostile words kept as words, merged cells, and pages of odd sizes |
| `office-lock.test.ts` | Office files locked with a password, by two programs in two ways: opened to the last byte, wrong passwords, damaged and hostile ones, and the hashes against Node's own |
| `web-read.test.ts` | Saved web pages: the .mhtml container, letters in any encoding, what is taken from a page and what never is, and pages made to break it |
| `sign.test.ts` | Digital signatures: key files of nine kinds opened, documents signed with them and the signatures checked, with OpenSSL's opinion where it is installed; those of another program checked; changes, gaps and later additions seen |
| `people.test.ts` | Ask for signatures: whose place is whose, what becomes of the places once each person has signed, turned pages, and what a screen reader is told |
| `text-edit.test.ts` | Edit text: every way a PDF shows text, spacing kept letter for letter, other lines and other pages untouched, old words gone from the file, and nothing changed when in doubt. Lines moved, coloured, resized, made bold or italic or given another font, out of any frame or turn the page has, with their tags, layers and spoken words, and nothing left behind |
| `form.test.ts` | Make a form: the blanks of a printed form found and named, and fields that other programs can fill in |
| `archive.test.ts` | Save for archiving: standard fonts put in the file with every letter where it was, what is taken out, and which pages must become pictures |
| `xml.test.ts` | The reader of the XML in Excel and PowerPoint files: what it takes, what it refuses, and that links never lead outside the file |
| `numberFormat.test.ts` | Numbers, dates and money written as Excel writes them: 776 formats and values with Excel's own answers (`fixtures/excel-formats.json`, from Apache POI's test workbooks), and Indian grouping |
| `sheetPage.test.ts`, `sheetLook.test.ts` | Excel to PDF, by what is on the page: text, places and colours; page setup, print areas, repeated rows, headers, merged cells, links; conditional formats and table styles |
| `slidePage.test.ts` | PowerPoint to PDF: shapes, placeholders, lists, groups, tables, pictures, backgrounds, links, and every one of the ready-made shapes |
| `chart.test.ts` | Charts: columns as tall as their numbers, pies, lines with gaps, titles, and where they stand on sheets |
| `metafile.test.ts` | The old Windows drawings (EMF, WMF), played from instructions written one by one |
| `officeParts.test.ts` | Colours as Office tints them, letters and line breaks, the old symbol fonts, and what the person is told |
| `realOffice.test.ts` | Whole workbooks and presentations (`fixtures/office`, made by the script beside them) |
| `officeHostile.test.ts` | Excel and PowerPoint files built to have no end, to claim more than can be held, or to reach outside themselves |
| `heif.test.ts`, `heic.test.ts` | iPhone photos: known by their first bytes, their colours turned into a screen's, one at a time, and the decoder put away when it is done |
| `frames.test.ts` | Drawing goes on in a tab that gets no frames, runs each step once, and can be called off |
| `markup.test.ts` | Highlights, outlines and freehand lines, and headers and footers: the geometry and what reaches the PDF |
| `openWith.test.ts` | Files opened from the computer's own file menus |
| `bombs.test.ts` | Deliberately malicious files: images that claim to be enormous, data that unpacks far beyond what it declares, fake page counts, absurd nesting, loops in form fields |
| `endless.test.ts`, `wordHostile.test.ts`, `webHostile.test.ts`, `pageLimit.test.ts` | PDFs, Word files and web pages built to have no end, that claim more than can be held, or that reach outside themselves |
| `leftOut.test.ts` | Pages left out of an export: 28 ways another page can hold on to one, through five kinds of export, and what the pages that stay must keep |
| `leftOutParts.test.ts` | What the parts of a page that stays may bring along: stamps, drawn letters, masks, patterns, private data, content cut short |
| `otherViews.test.ts` | Pages that show part of a picture or drawing a redacted page shows: by their edges, placing, clipping, or within other drawings; 800 random placements compared with a count of points |
| `disarm.test.ts` | Scripts, programs and dangerous addresses in a PDF are gone from what is saved; ordinary links and form sums stay |
| `unusedParts.test.ts` | The library parts the build leaves out are still unused, and the small stand-in for JSZip does what it should |
| `fieldNames.test.ts` | Form fields named like something built into JavaScript |
| `jpeg.test.ts` | Removing a photo's hidden details (camera, date, GPS, previews, comments, trailing data) without touching the picture: baseline, progressive and CMYK files |
| `photoPrivacy.test.ts` | The same promise end to end: a photo or PNG added through the real import code and exported by the real engine carries none of it |
| `report.test.ts` | The "Report a problem" email draft: only the version and the browser, safely encoded |
| `stampDate.test.ts` | Release dates: India's date, the changelog entry, which policy pages get dated, and the safety stops, including a real run in a scratch repository |
| `unlock.test.ts` | Opening protected PDFs: every kind of encryption, wrong passwords, restricted files, and that the unprotected copy is a real ordinary PDF |
| `passwords.test.ts` | The questions about locked files: one at a time, and nothing kept afterwards |
| `unlockFlow.test.ts` | A locked file end to end: added, answered for, then exported, split and compressed, with unprotected results |
| `ranges.test.ts` | Page numbers as people type them (“1-3, 7, 10-”), and the messages for mistakes |
| `blank.test.ts` | Telling an empty page from one with something on it: cream paper, scanner dust and edge shadows, a single line |
| `pageOps.test.ts` | Selecting, duplicating, reversing and inserting pages, each one undoable |
| `pageTools.test.ts` | The page tools: what they ask the engine for, what they tell the person, and failures |
| `paper.test.ts` | Where a photo goes on A4 or Letter: margins, orientation, never stretched |
| `stamp.test.ts` | Page number wording, which characters the built-in font can write, and placing text on turned pages |
| `scriptText.test.ts` | Text in any script (Hindi, Chinese, Arabic…): drawn with the device's fonts and still searchable, in watermarks, page numbers, placed text and form answers, including after locking |
| `word.test.ts` | Word to PDF, by what is on the page: which words where, in what size, font and colour; styles, lists and their numbers, tabs, tables of every kind and over pages, columns, notes, headers and footers, page numbers, links, pictures and boxes with text round them, and what the person is told |
| `numerals.test.ts` | Numbers as letters, Roman, ordinals and the rest |
| `text.test.ts` | Turning what is read off a page into plain text with sensible line breaks |
| `exporters.test.ts` | Saving as images, text or Markdown, and exporting with page numbers or a watermark |
| `ui.test.tsx` | The interface in a simulated browser: clicks, shortcuts, the compress panel, the privacy badge, the password dialog, the Tools menu and its panels, the large preview, the toolbar on phones |

Test documents are generated on the fly in `helpers/fixtures.ts`. The few that need special
tools to make (encrypted, signed, damaged, CMYK) are small files in `fixtures/`.

## The rules

1. **No release unless every test passes and the production build succeeds.** `npm version patch`,
   `minor` or `major` runs both first (the `preversion` script) and stops, with no version bump and no
   tag, if either fails.
2. **Every bug fix comes with a test** that fails without the fix. Name it after the bug and mark
   it `(regression)`, so nobody deletes it as redundant.
3. **A test must be able to fail.** When adding one, briefly break the code it covers and check
   the test notices.

## Running from a clean install

```
npm ci
npm test
```

No browser, Python or other tools are needed: PDF and image work runs on a Node canvas library
that installs with the other packages.

## Browser tests

`npm run test:e2e` builds the site and runs it in a real Chrome, on a desktop and as a touch phone
(about 5 minutes; each test has a trace for replaying it if it fails). The files are in `tests/e2e/`:

| File | What it checks |
| --- | --- |
| `clean-scans.spec.ts` | Clean up scans in the browser: a crooked grey scan comes out straight and white and can be undone; pages with text or a redaction are left alone |
| `special-files.spec.ts` | What Cornerfold says about XFA forms, portfolios and PDF/A files, tags after export and compression, and hidden layers on a redacted page |
| `flatten-repair.spec.ts` | A photo at an angle flattened and read, corners placed by hand and keyboard, damaged files opened and exported, and Markdown |
| `excel-powerpoint.spec.ts` | Excel and PowerPoint files added in the real app: pages, text, charts and scripts in the export, what is said about older files, and their own pages |
| `heic.spec.ts` | iPhone photos in every browser, upright and in their colours; damaged ones; and what is said when the decoder can't be fetched |
| `office.spec.ts` | PDF to Word, Excel and PowerPoint: headings, tables, real amounts and dates, redacted pages found nowhere in any of the files, scans, Cancel, their own pages, and tables in Markdown |
| `archive.spec.ts` | Eleven kinds of file saved for archiving; in CI, veraPDF then checks each against the PDF/A-2b standard |
| `edit-text.spec.ts` | Edit text: a line changed, undone and changed for good, a letter the font lacks, lines that can't be changed, and scans; a line dragged, nudged with the keys and given another look; a paragraph and several lines chosen, moved, coloured and removed together |
| `ask-sign.spec.ts` | Ask for signatures all the way round: two people are given places, sign one after the other, and each finds only their own; and the file handed to another app, with a stand-in for the share sheet |
| `certify.spec.ts` | Digital signature and Check signatures: a certificate made and used, a wrong password, a signed file checked and a changed one found out |
| `form.spec.ts` | Make a form, then fill in and sign the form that was made; fields placed by hand and by keyboard; answers in Hindi |
| `web-page.spec.ts` | Saved web pages full of scripts, trackers and hidden words: read, with nothing run or fetched |
| `hindi.spec.ts` | Hindi in PDFs from Chrome and LibreOffice: read as typed, saved as Word, and a name found, covered and gone from the export |
| `background.spec.ts` | Jobs finish while the tab is hidden |
| `scan.spec.ts` | Scan with camera, with photos held in front of a stand-in camera (`camera.ts`): two pages taken by themselves and read, a card's two sides on one page with its number then found, fixing and deleting, no camera, the button, Back, the camera going off, an open book named and read, a page taken again in its place, and zoom and focus |
| `scan-camera.spec.ts` | The same with Chrome's own pretend camera, so the browser's real permission and the site's real headers are tested too |
| `personal.spec.ts` | Hide personal numbers: every kind listed and gone from the export, QR codes put on the page five ways, reading stopped half way, the last four digits left showing, scans read first, text typed in Cornerfold, and the file's name |
| `redact-typed.spec.ts` | Text typed on a page, form answers, and text typed on a photo are gone for good once covered by a redaction |
| `smoke.spec.ts` | The security headers really arrive, and every page of the site loads under them |
| `files.spec.ts` | Adding files: the picker, every image type, drag and drop, paste, files that can't be used |
| `edit.spec.ts` | Moving pages with a mouse and with the keyboard alone, rotating, deleting, selecting, undo and redo |
| `export.spec.ts` | Exports, splitting, compression (the size shown is the size delivered), fitting under a limit, metadata removed |
| `unlock.spec.ts` | Locked and restricted PDFs, wrong passwords, and that the password is left nowhere in the browser |
| `tools.spec.ts` | Each tool in the Tools menu through its real panel, with every file it makes checked |
| `sign.spec.ts` | Fill and sign: every kind of form field, locked answers, text placed by clicking or by keyboard, drawn and typed signatures, ticks and crosses, refused characters, undo, and that a signature is stored nowhere. Placement is checked by drawing the exported page |
| `zoom.spec.ts`, `zoom-phone.spec.ts` | The page made larger in the editors: with the buttons, with Ctrl and the wheel around the pointer, and with two fingers; what is placed then lands where it was clicked |
| `bad-network.spec.ts` | A network that answers with a page of its own: nothing wrong is kept offline, and the next visit mends it; every file in the offline copy has a fingerprint |
| `offline.spec.ts` | After one visit, the app reopens, adds a file and exports with the network switched off |
| `phone.spec.ts` | Screens from 320 pixels wide: nothing wider than the screen, labels on one line, every tool reachable |

Two things make these tests worth more than clicking around:

- **The real security policy.** `tests/e2e/server.mjs` serves the build with the headers from
  `public/_headers`, as Cloudflare does. Vite's own preview server sends none, which is how 1.3.0
  shipped a tool that the live site's policy blocked.
- **A guard on every test** (`tests/e2e/fixtures.ts`): a test fails if any request leaves the site,
  anything breaks the security policy, or the page logs an error. The privacy promise is checked on
  every action of every test, not in one test of its own.

Rules: no automatic retries, because a test that passes the second time is a bug to fix. Tests that are slow
by nature say so and wait as long as it takes. Before trusting a new test, break the code it guards and
watch it fail.

If Playwright can't download its own Chrome on your machine, point it at another Chromium:
`CHROMIUM_PATH=/path/to/chrome npm run test:e2e`.

## Fuzzing

`npm run test:fuzz` feeds randomly corrupted PDFs, 400 per run by default (flipped bytes, inserted tokens,
deleted or duplicated chunks, truncation, extreme numbers) through the same engines the app uses:
the one that reads files and draws thumbnails, and the one that exports: merging, compressing, adding
page numbers and a watermark (on turned pages), splitting by size, and making a blank page. Rejecting a
broken file is fine. A hang, a crash, or a broken PDF produced from an accepted file is not, and the
offending input is saved to `tests/fuzz/failures/` so it can be replayed.

`tests/fuzz/word.test.ts` and `tests/fuzz/office.test.ts` do the same to Word, Excel and PowerPoint files, half as many of each, and to
the old Windows drawings inside them.

`tests/fuzz/local.test.ts` does the same to Cornerfold's own readers of text and pictures: random text and
pictures, with numbers and QR codes planted in them that must be found, and rules that must hold whatever
comes in (boxes stay on the page, every page is printed once, nothing a Markdown viewer would run).

`tests/fuzz/signing.test.ts` changes key files and signed PDFs: each has to get an answer in time, a document that is
signed in spite of it has to keep every byte it had, and no signature over anything but what was signed may be called good.

`tests/fuzz/tools.test.ts` does the same to edit text, make a form, save for archiving, locked Office files, saved web pages
and PowerPoint. A changed line must say what it was told to with every other line where it was, or nothing may change; the
words of a web page must come out in order, without the hidden ones; what is made must open.

- `FUZZ_ITERATIONS` (default 400) and `FUZZ_SEED` (default random) control a run; a printed seed
  reproduces a run exactly.
- `FUZZ_TRACE=1` saves every input before it is tried, so if a run dies the last one is on disk.
- **Known limitation:** in Node, pdf.js cannot run in a separate thread, so a file that sends it into
  an endless loop makes the whole run stall instead of failing cleanly. If a run stops printing,
  look at `tests/fuzz/failures/last-case.pdf` (with `FUZZ_TRACE=1`). The browser tests do not have
  this limitation, because there pdf.js does run in its own worker.

## What is not tested automatically

Be honest about these. The browser tests run in Chrome only; these still need other browsers, real
devices or a person:

- Safari, Firefox, real Android phones and iPhones, low-memory phones
- Downloads from the app installed on an iPhone home screen
- Offline mode, installing as an app, and the service worker
- Recovering when a new version is deployed while the app is open
- The live site's headers (the tests check `public/_headers` as served by the test server, not what Cloudflare actually sends)
- Redrawing sideways phone photos upright, and HEIC and AVIF photos
- Accessibility with screen readers, visual design, dark mode
- Very large files close to a device’s memory limit

The manual checklist in the torture-test pack covers these. Run it before any release that touches
file handling.

## Benchmarks

`npm run bench:accuracy` measures how many words OCR gets right on pages whose words are known. Results: `docs/ACCURACY.md`.

`tests/bench/` (run with `npm run bench`, not part of `npm test`) times the main jobs in real Chrome on generated files of real sizes, and records the browser's memory. Its limits are loose (about five times normal), so it only fails when something becomes many times slower. Results: `docs/PERFORMANCE.md`.
