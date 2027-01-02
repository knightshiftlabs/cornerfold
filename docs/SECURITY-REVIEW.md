# Security review

What was looked at, what was found, and what is not covered. Written on 24 December 2026, for the release after 1.31.0,
and added to on 25 December 2026, when a copy of the app was attacked again before 1.32.1, on 28 December 2026, after 1.35.0, on 31 December 2026, for the tools added after 1.37.0, and on
1 January 2027, when those tools were attacked again.

**Who did it.** The same AI that writes Cornerfold (Claude), working with KnightShift Labs. It is a self-review, not an
independent audit: it can find mistakes, but it shares its author's blind spots. No outside person has audited
Cornerfold. Reports from anyone who looks are welcome (see [SECURITY.md](../SECURITY.md)).

## What Cornerfold has to protect

1. The files people open never leave the device.
2. What is redacted is gone from every file that comes out.
3. A file made to attack the page that opens it can do nothing but fail to open.
4. The site, and the copies people download, are what the public source builds.

## Found and fixed in this review

| What | Effect | Fixed by |
|---|---|---|
| Text typed in Cornerfold and then covered by a redaction box was drawn over the finished picture, not under it | In 1.8.0 to 1.31.0, that text could be selected and copied out of the exported file. Text that was in the PDF to begin with was never affected | The page is now put together first, added text and form answers included, and then turned into the picture the boxes are burned into |
| Two unit tests had been written to expect that behaviour | They would have failed a correct fix | Corrected, and three browser tests now read the exported file |
| Exported files kept the original's name, whatever was in it | A redacted "Aadhaar 2345 6789 0124.pdf" still gave the number away | Once a page is redacted, personal numbers are left out of the names of exported files |
| Find and redact didn't look in form answers, typed notes, or text added in Cornerfold | It could say "No matches" about a word that was plainly on the page | They are searched, and covered whole |
| The job that publishes releases also ran every package used to build them, with the right to push to the repository and to sign | One bad package could have published or signed something | Split in two: the job that runs packages can only read, and the one that tags, signs and publishes runs none |
| Cancel in the middle of a page in Read text in scans was never answered by the text reader | Cornerfold stayed busy until it was reloaded, losing the open files. Nothing leaked | Stopping now ends the wait itself, and the abandoned work can no longer change anything |
| Weekly mutation testing named one part of the redaction code by line numbers that later edits would have moved | It would have quietly tested the wrong lines | A test fails when a range no longer starts at its function |

## Found and fixed in the second round (25 December 2026)

A copy of the app was set up away from the live site and attacked with files made for the purpose: 28 ways for one page to
hold on to another, 20 PDFs and 23 Word files built to hang or crash the page, ten kinds of tampered saved settings, and
4,500 files broken at random.

| What | Effect | Fixed by |
|---|---|---|
| A page that stayed could bring what a redacted, deleted or split-off page held into the export: through a list of drawings they share, a chain of actions, a reply to a note, an article, private data of the program that made the file, or accessibility tags | In 1.32.0, 23 of the 28 ways left the original in the file, unseen but there; earlier versions, 1.0.0 included, copied pages the same way. It broke promise 2 above for files made in those ways | Pages that are left out are emptied while the others are copied, so whatever points at one finds nothing there. Then each page keeps only what it uses (`src/lib/leftOut.ts`) |
| Two pages that each show a part of one picture or drawing | Redacting one left its part in the other, off the edge or under a clip | Such pages are found and exported as pictures of what they show (`src/lib/otherViews.ts`). If it can't be told, the page counts as one |
| A file of 5 KB can say it has 33 million pages | The tab froze | A limit of 10,000 pages open at once, with a message |
| Lists in a PDF that name each other without end (destinations, attached files, page labels, form fields) | An export went on until it was cancelled, or failed | Each part of a file is read once |
| A word of millions of letters, a picture that claims 60,000 × 60,000 pixels, or 200,000 page breaks in a Word file | Reading went on until it was cancelled | Lines are broken in a few steps whatever the length; the limits on pictures and pages count here too |
| Form fields named like something built into JavaScript | Program code was written into the field | Only answers that were given are looked up |
| A half-destroyed part kept in a repaired file | The file could be shown but not exported | The repair reads its own result back |
| Two browser tests for a PDF reader that stops answering didn't stop it | They passed without testing anything, and failed when the work was quick. The recovery itself turned out to work | The tests now show that the reader is stuck before they go on |

What was tried and did nothing: script in names and settings, web addresses and local files named in Word files, styles and
footnotes that refer to themselves, tables 20,000 deep, pages of impossible sizes, and settings of any kind of nonsense.

## Found and fixed in the third round (28 December 2026)

This time a copy of the site was attacked through its network, its offline copy and its updates, as well as with files. Every
engine was also given 1,500 files broken at random from each of three new starting points, with no failure.

| What | Effect | Fixed by |
|---|---|---|
| A network that answers with a page of its own and calls it a success (a Wi-Fi sign-in, an error page) while the offline copy is being made | The wrong page was kept in place of a script, and Cornerfold was blank on that device from then on, on any network | Each file must match its fingerprint, or the copy isn't installed and the next visit tries again (`vite.config.ts`). Copies that already went wrong are replaced |
| The same, for the text reader and the iPhone photo decoder, which are kept on first use | They stayed broken on that device | A page is never kept as one of these, nor used if an earlier version kept it |
| Servers that disagree about which version is out | A page with nothing open reloaded 49 times in 12 seconds | At most one reload unasked in five minutes (`src/lib/updates.ts`) |
| A new version taking over a page that is open, in Chrome 161 (in beta then) | The page reloaded too early and stayed blank in 14 to 32 updates of 100, until reloaded by hand | It waits until the new version is fully in charge: 500 updates, none blank |
| Scripts, programs to start, files on other computers and `javascript:` links in a PDF that is added | Copied into the export. They did nothing in Cornerfold, but the next program to open the file might act on them | Taken out of everything that is saved (`src/lib/disarm.ts`) |

What was tried and got nowhere: with code of the attacker's already running in the page, sending data to another server by 18
routes (requests, sockets, beacons, pictures, scripts, styles, fonts, video, frames, forms, workers and more), where the
other server saw nothing; showing the site inside another one; starting scripts from text; a browser that refuses all
storage; 300 files at once, a third of them rubbish; iPhone photos that claim to be 4 billion pixels wide; script, outside pictures
and outside entities in Excel and PowerPoint files; and a version file that is a web page, a list, 5 MB long, or 200,000
brackets deep.

## Found and fixed in the fourth round (1 January 2027)

The tools added in 1.38.0 (edit text, make a form, save for archiving, PDF to PowerPoint, locked Office files and saved web
pages) were attacked in a copy of the app, with files written to be slow, huge or endless, and with more than 20,000 files and pages broken
at random. None of what was found let anything out of the device or out of a redacted page.

| What | Effect | Fixed by |
|---|---|---|
| A table under a double line, in "Find the blanks" | The search for a column's heading went round for ever: the tab hung, and open work was lost. This needed no attacker, only such a table | The search only ever goes up the page |
| A web page of 40 KB whose cells each reach across twelve columns and down a thousand rows | Millions of empty cells were made, enough to bring the tab down | Cells that reach past sixty columns make it a page and not a table, and what reaches down is one empty cell |
| A web page of half a megabyte that leaves thousands of elements open, which the rules of HTML open again in every paragraph | Hundreds of millions of elements | They are counted as they are made, not afterwards |
| Long runs of spaces in a saved page | Minutes of work on the thread that draws the page | Read in one pass, and in the engine, where Cancel and the time limit reach it |
| A locked Office file that says it has more lists of its own parts than it has parts | 128 times its size in memory | No more are read than the file has room for |
| A page with tens of thousands of boxes, lines or blanks | Many seconds of a frozen page in Make a form | Limits on each, and names are worked out only for the fields that are used |
| A hundred changes to a page full of photos | Undo kept a hundred copies of it | The oldest steps go once their copies come to 200 MB |

Every kind of attack that found something is now a test that runs on every change (`tests/fuzz/tools.test.ts`,
`tests/e2e/hostile.spec.ts`), and a longer run with new random files follows every week.

## How each promise is kept, and checked

**Files stay on the device.** No code sends file contents anywhere. The browser is told to block any connection except to
cornerfold.org's own files (`public/_headers`), and every browser test fails if a request goes elsewhere or carries a
body. A daily check compares the live site with a fresh build, byte for byte, headers included.

**Redaction.** A page with a box becomes a picture before any export sees it, in one place that every export passes
through (`src/lib/engine.ts`). The browser tests take a redacted page out through every export there is and search the
results: the text a reader sees, every object in the file, used or not, and the raw bytes. Every week the redaction code
is changed in more than 500 small ways, and the tests must notice at least 85% of them.

**Hostile files.** Names, document details, form fields and Word text are only ever shown as text. New in this release,
the app's pages also tell the browser to refuse any text that is about to become HTML or a script
(`src/lib/trusted.ts`), so a slip in the code would be stopped too. Word files are unpacked under a size limit, pictures
over a pixel limit are refused, and jobs that hang are stopped. PDFs and Word files broken at random go through the same
code the app uses, on every change and in larger numbers every week. New in this release, so do the parts that read
text and pictures themselves: finding numbers and QR codes, cleaning scans, flattening photos, the scanner, pages per
sheet and Markdown. Text built to make a search crawl was tried on the number finder: 120,000 letters of each of 20 repeating
patterns, each done in under 4 seconds.

**What people download.** Packages are pinned by fingerprint and come only from npm's registry; CI checks npm's own
signature on each, and none may run a script while installing there. (Cloudflare installs them itself when it builds the
site, and does let them; the daily comparison with a fresh build would show a difference in what it made.) Actions are pinned to exact commits and are GitHub's own.
Releases carry checksums, a list of every package, and GitHub's signed statement of which commit and workflow built
them. The one-file copies check each part against a fingerprint before using it, and the lite copy checks every
language it downloads and refuses one that doesn't match.

**The browser's other powers.** Microphone, location, screen capture, reading the clipboard, USB and about 25 others that
Cornerfold doesn't use are switched off for the site. The camera was too, until Scan with camera (after 1.32.0): it is
now allowed to cornerfold.org's own pages and no frame inside them, and the browser asks the person. The code asks for it
in one place (`src/lib/camera.ts`), never with sound, and browser tests check that it is asked for only once the scanner
is opened, and that every track is stopped when the scanner closes, when the tab is hidden, and once pages are added.

## New tools (31 December 2026)

What was tried against the tools added after 1.37.0, away from the live site:

- **Edit text.** 209 random edits to lines of 30 PDFs from different programs: no other line moved or changed, and every page
  said what it should afterwards. The old words are searched for in every part of the file. When the steps on a page aren't
  exactly the ones that were read, nothing is changed. What a redaction box covers is not offered for editing.
- **Save for archiving and PDF to PowerPoint** start from a finished export, so what was redacted is gone before they begin.
  The test that looks for redacted words on every way out covers both.
- **Locked Office files.** 240 damaged and altered ones gave up soon and without an error. The rounds of hashing a file may ask for are
  limited. The password goes to the export worker and is not kept.
- **Saved web pages.** The site's policy refuses HTML made from text, and that was not loosened: pages are read by a parser of
  their own (parse5), which can't run or load anything. Pages with scripts, trackers, frames and redirects in them made no
  request in any browser test. Size, depth and number of parts are limited.

## New tools (1 January 2027)

- **Digital signature.** The key file and its password go to the export engine, which has no way to the network, and are
  forgotten when the panel is closed. The key itself becomes one the browser keeps and won't hand out. 6,000 key files and signed PDFs changed
  at random were opened, signed and checked: each got an answer, in time. What a key file can ask for (depth, number of
  parts, rounds of hashing) is limited. Old ciphers can only open files, never lock one. OpenSSL, pdfsig, qpdf and pyHanko
  found the signatures made here good.
- **Check signatures.** Against the known ways to fake a signed PDF: a signature has to cover the whole file but for its
  own digits, with nothing else in the gap; anything added behind it is said; and the reason, place and time shown are
  those that were signed, not ones put in their place later. None of those 6,000 changes to what was signed passed as
  good. It can't know whether a certificate was withdrawn, and says so; a certificate that nobody vouches for is marked.
- **Ask for signatures.** Names of people become names of form fields. They are shown as text, never as code. A name
  that looks like another person's can't be told apart by Cornerfold: a hand signature says who signed no more than ink does.

## Looked at and left as it is

- **Cross-origin isolation** (`Cross-Origin-Embedder-Policy`). It would give the page more, not less: shared memory and
  finer clocks, which attacks on the processor use. Nothing here needs them, and nothing is loaded from other sites.
- **`style-src-attr 'unsafe-inline'`.** The interface positions things with inline styles. A style can't run code, and the
  same policy stops one from loading anything from another site.
- **`'wasm-unsafe-eval'`.** Needed to run the text reader and the locking engine. It allows WebAssembly, not JavaScript
  from text.
- **Trusted Types in the one-file copies.** They start their workers from code inside the page, which that rule doesn't
  fit. Their own policy already allows no connection at all (the lite copy: only to cornerfold.org's language files).
- **Sending security violations to a server.** It would tell cornerfold.org something about what people do. Violations
  show in the browser's console only.

## Not covered

- A picture placed on a kept page through a pattern, a mask or a stamp's own look, when a redacted page shows more of the
  same picture. Clipping to a shape that isn't a box counts as the box around it.
- A page that stays and whose own content is damaged in the middle, or packed in a rare way the PDF library can't undo.
  What it uses can't be told, so it keeps every drawing on a list it shares with a page that was left out.
- WebRTC. A page's security policy can't switch it off in every browser. Using it to send something out would first take code
  of the attacker's running in the page, which is what the rest of the policy is there to stop.
- Buttons that send a form's answers to an address (`SubmitForm`). They are kept, since a form needs them, and a reader asks first.
- An independent audit, and formal penetration testing.
- The browser itself, extensions, and the device. An extension allowed to read pages can read an open file.
- Cloudflare and GitHub. Someone with control of either account could change the site; the daily check would notice, but
  only after the fact.
- PDF readers' own bugs. Cornerfold passes on parts of files it doesn't understand, such as unusual fonts, as they were.
- Personal numbers and names that Hide personal numbers doesn't recognise. It helps with looking; it doesn't replace it.
- Memory. Files are held in the tab until it is closed, including undo history, and browsers may write memory to disk.
- Accessibility tags, PDF/A and digital signatures, which are about correctness rather than safety; see the README's
  known limits.

## Run the checks

```
npm test                   # unit tests
npm run test:fuzz          # broken files and hostile text
npm run test:e2e           # browser tests, under the site's real policy
npm run mutate             # changes to the redaction code
npm run build && npm run check:live   # the live site against this source
```

- **Word to PDF**, rewritten. It runs in the export engine, which has no way to the network; a picture, a page or a
  document that the file says is kept elsewhere is never asked for, and fields that would fetch or run something are
  only the words they last showed. The old reader and the two libraries it needed are gone; the new one refuses document types and
  anything nested deeper than a real file. Files made to have no end (a note inside itself, 200,000 page breaks, a word of
  five million letters, a table of 20,000 tables) end with a message or a PDF, and files broken at random go through the same code on every change.
- **Fonts for Office files** are the site's own files, asked for by names from a fixed list, never by a name in a document.
