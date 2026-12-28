# Performance

Measured numbers, not estimates. Each section says how it was measured and on what, so anyone can run it again.

## Opening the page

[Lighthouse](https://developer.chrome.com/docs/lighthouse) 12.8 on the production build, served locally with Brotli
compression (as the live site is, at a lighter setting), Chrome 158, 28 December 2026, two runs each:

| Phone (Lighthouse's mobile preset, CPU slowed 4×) | 1.28.0 | 1.35.0 | After 1.35.0 |
|---|---|---|---|
| Performance | 97, 97 | 96, 96 | 96, 96 |
| Largest Contentful Paint | 2.2–2.3 s | 2.3 s | 2.3 s |
| Total Blocking Time | 0–10 ms | 90 ms | 70 ms |

Accessibility, Best Practices and SEO are 100 in every run. On a desktop, without compression, Performance is 99. Served
without compression the phone score is 82 to 84: nearly all of the time is downloading. Lighthouse scores are not checked in
CI, because they vary from run to run.

**Starting JavaScript:** 77.9 KB compressed (the page's scripts and what they import straight away; pdf.js and the
tools load when they are first needed). CI fails a change that takes it over **100 KB** (`scripts/check-size.mjs`).
A size comes out the same on every run, so that check cannot be flaky.

**What is downloaded later:**

| | 1.35.0 | After 1.35.0 |
|---|---|---|
| The offline copy, compressed | 4.19 MB in 279 files | 3.18 MB in 249 files |
| The offline copy, as stored | 9.2 MB | 7.3 MB |
| Read text in scans, its first script (not compressed) | 580 KB | 24 KB |
| The engine that writes PDFs (not compressed) | 657 KB | 545 KB |
| The Word reader (not compressed) | 324 KB | 187 KB |

The text reader had pulled in a whole second copy of the PDF writer for one small function. The rest was parts of
libraries that nothing here uses (`src/lib/unusedParts.ts`), a zip library where another was already there (`src/lib/zip.ts`),
and rarely needed files in the offline copy.

## Working with files

`npm run bench` (`tests/bench/`) times the main jobs in real Chrome, through the app as a person uses it, on generated
files: text pages like a report (40 lines each), full-page photos like a phone scan (2400×3400 JPEG each, plus one
smaller page), and ten files added at once.

Measured on a 2-core Intel Xeon at 2.1 GHz with 8 GB of memory, Linux, Chrome 158, 28 December 2026, after 1.35.0. The
range is over three runs, taken in turns with 1.35.0; the compress column has one run for the last version of that code:

| Files | Size | Pages | Open | Export | Split | Compress | Most memory |
|---|---|---|---|---|---|---|---|
| 5 pages of text | 0.01 MB | 5 | 0.8 s | 0.1–0.2 s | 0.1 s | 0.1 s | 477–503 MB |
| 100 pages of text | 0.2 MB | 100 | 1.0 s | 0.4–0.5 s | 0.3–0.4 s | 0.2 s | 605–630 MB |
| 500 pages of text | 1 MB | 500 | 1.8–3.5 s | 0.6–0.9 s | 1.0–1.1 s | 0.8 s | 895–907 MB |
| 20 full-page photos | 14 MB | 21 | 0.8–1.3 s | 0.6–0.9 s | 0.3–0.5 s | 2.5 s | 1,134–1,152 MB |
| 60 full-page photos | 43 MB | 61 | 1.8–1.9 s | 1.2–1.3 s | 0.5 s | 6.2 s | 1,398–1,454 MB |
| 10 files of 20 pages | 0.4 MB | 200 | 1.1–1.6 s | 0.5–0.7 s | 0.4–0.5 s | 0.6 s | 688–711 MB |

Everything but splitting is within the spread between runs of 1.35.0 measured beside it. **Splitting 500 pages** took 0.6–0.7 s
in 1.28.0, 1.3–1.5 s in 1.35.0 and 1.0–1.1 s now. What is left of the difference is the care, since 1.32.1, that no part
keeps anything of the pages it doesn't have.

What each column means:

- **Open:** from choosing the files to every page being in the list and the first thumbnail drawn. Other thumbnails
  are drawn as they scroll into view. It is timed on a first visit, while the offline copy is still being downloaded; with
  that done, 500 pages take 0.8 s.
- **Export:** clicking Export until the merged PDF has downloaded.
- **Split:** clicking "Split into separate PDFs" until the ZIP has downloaded.
- **Compress:** opening Compress until the Balanced level shows its real size. The window compresses the file for
  real to show it, so downloading afterwards is immediate.
- **Most memory:** the highest total memory of every Chrome process during the run (the browser itself, the page, its
  workers and the graphics process), read from the operating system. Chrome with an empty page takes about 300 MB of
  that. What several processes share is counted once. Until 28 December 2026 it was counted once for each of them, so the
  memory figures further down this page are several hundred MB too high; compare them only with one another.

**On something slower.** The same run with the page's processor slowed 4 times and 4 GB of memory reported, as a cheap
phone might (`DEVICE_MEMORY=4 CPU_SLOWDOWN=4 npm run bench`), 28 December 2026. The slowing covers the page, not its
workers, so this is a hint and not a phone:

| Files | Open | Export | Split | Compress | Most memory |
|---|---|---|---|---|---|
| 500 pages of text | 6.3 s | 1.4 s | 2.2 s | 2.7 s | 806 MB |
| 20 full-page photos | 2.4 s | 0.7 s | 0.5 s | 4.0 s | 1,153 MB |
| 60 full-page photos | 4.6 s | 1.6 s | 0.8 s | 9.8 s | 1,358 MB |

**Not measured yet:** fitting a file under a size limit (it compresses several times to find the right level, and is
the slowest job: over a minute for two photo pages on a slow machine), phones, Firefox and Safari.

## Photo pages: pdf.js 4.10 and 6.5

The same 20-photo file as above, in Chrome 158 on a 2-core machine, 17 December 2026, measured on the release before
the upgrade and after it, on the same machine:

| | pdf.js 4.10 | pdf.js 6.5 |
|---|---|---|
| Every page card drawn (21 pages, all in view) | 11.3–12.0 s | 3.7–3.9 s |
| Processor time in pdf.js's worker, for that | 13.6 s | 1.7 s |
| Compress, Balanced: 20 photos | 4.0 s | 3.0 s |
| Compress, Balanced: 60 photos | 11.3 s | 7.8 s |
| Most memory, 20 / 60 photos | 1,503 / 1,760 MB | 1,823 / 2,054 MB |

pdf.js 4.10 decoded every JPEG in JavaScript in Chrome; 6.5 uses the browser's built-in decoder. Text pages are
unchanged (within a few tenths of a second, run to run). The cost is memory while photos are drawn.

## Photo pages: cards read photos at a reduced size

After 1.27.0, page cards read photos at a reduced size (pdf.js's `canvasMaxAreaInBytes`, one million pixels), in
their own copy of the file; a second copy in a second pdf.js worker keeps every photo at its full size for the large
preview, saved pictures, redaction, picture extraction and OCR. (pdf.js applies that limit to its whole worker, so
the two copies need a worker each; a test checks the full copy really is full.) Same machine, 18 December 2026:

| | 1.27.0 | Reduced cards |
|---|---|---|
| Every card drawn, 20 photos (21 pages) | 4.1–4.3 s | 2.1–2.7 s |
| Most memory, 20 / 60 photos | 1,818 / 2,058 MB | 1,445–1,454 / 1,698–1,758 MB |
| Most memory, 500 pages of text | 1,258 MB | 1,277–1,280 MB |

## Reading text in scans

Ten pages of dense scanned text (45 lines each, 200 dots to the inch, `Detect automatically`), from clicking
`Read text` to the result, in Chrome 158 on a 2-core machine, 17 December 2026:

| | Time |
|---|---|
| One page at a time (1.26.1) | 56 s |
| One page per core (2 here) | 32 s |

Each page is drawn at 300 dots to the inch and read by Tesseract, which keeps one processor core fully busy. Pages
are now read one per core, up to four at once. Each extra reader holds about 150 MB, so a device that reports 4 GB
of memory or less uses at most two, and one with 2 GB or less reads one page at a time. Not measured yet: phones,
and machines with more cores.

**In CI:** the `benchmarks` job runs this on every change and attaches `results.json`. It is a report, not a gate:
its limits (15 s for every step, 45 s for the 60-photo file) are about five times the numbers above, so it fails only
when something becomes many times slower, not because a shared CI machine had a slow minute.
