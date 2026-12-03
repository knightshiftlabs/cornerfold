# Real-world PDFs

Files with the structures that break PDF tools, used by `tests/realFiles.test.ts` and `tests/loadPdf.test.ts`.
Every one comes from the test suite of [qpdf](https://github.com/qpdf/qpdf) (`qpdf/qtest/qpdf/` at commit
`534fa9a3c02378ea4725d9361dde16bf3d3d3d32`), unchanged except that `enc-XI-R6,V5,O=master.pdf` is renamed `enc-R6-owner-only.pdf`.

**Licence:** qpdf, including these files, is under the Apache License 2.0 (`LICENSE-qpdf.txt`, with qpdf's notice in
`NOTICE-qpdf.md`). They are test data only and are not part of the app that is built or published.

| File | What it has |
|---|---|
| `compress-objstm-xref.pdf` | objects packed into object streams, with a cross-reference stream (1 page) |
| `hybrid-xref.pdf` | a hybrid cross-reference (a table and a stream, for old and new readers) (30 pages) |
| `append-xref-loop.pdf` | an update whose cross-reference points back at itself (30 pages) |
| `bad-xref.pdf` | a broken cross-reference table, which a reader has to rebuild (1 page) |
| `incremental-3.pdf` | three incremental updates on top of the original (1 page) |
| `minimal-linearized.pdf` | linearized ("fast web view") (1 page) |
| `inherited-rotate.pdf` | a page that inherits its rotation from the page tree (1 page) |
| `duplicate-page-inherited.pdf` | the same page object used twice, with inherited attributes (2 pages) |
| `minimal-nulls.pdf` | null entries where objects are expected (1 page) |
| `damaged-stream.pdf` | a content stream that does not decompress cleanly (1 page) |
| `nested-form-xobjects-inline-images.pdf` | form XObjects inside form XObjects, with inline images (1 page) |
| `form-xobjects-some-resources1.pdf` | form XObjects that carry only some of their resources (1 page) |
| `fxo-red-rotate.pdf` | form XObjects on pages with every rotation (16 pages) |
| `annotations-rotated-90.pdf` | annotations on a page turned 90 degrees (1 page) |
| `link-annots.pdf` | links between pages (4 pages) |
| `direct-outlines.pdf` | bookmarks stored as direct objects (30 pages) |
| `form-filled-by-acrobat.pdf` | a form filled in with Adobe Acrobat (3 pages) |
| `digitally-signed.pdf` | a digital signature (1 page) |
| `V4-aes.pdf` | 128-bit AES encryption, opens without a password (30 pages) |
| `enc-R6-owner-only.pdf` | 256-bit AES encryption (revision 6), owner password only (30 pages) |
| `encrypted-with-images.pdf` | encrypted, with images (2 pages) |
| `encrypted-40-bit-R3.pdf` | 40-bit RC4 encryption with an open password (1 page) |

`encrypted-40-bit-R3.pdf` opens with the password `623` (from qpdf's own test). The other encrypted files open without one.
