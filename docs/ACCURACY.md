# Accuracy

Measured numbers, not estimates, with how to run them again and what they don't show.

## Reading text in scans (OCR)

`npm run bench:accuracy` draws a page whose words are known, makes it worse in the ways scans are, and reads it through
the app in real Chrome. A word counts as right only when it comes back exactly, punctuation and capitals included.
25 December 2026, Chrome, Tesseract.js 7 with its English and Hindi data:

| Page | Words right | As it is | After Clean up scans |
|---|---|---|---|
| Clean print, 300 dpi | 167 of 167 | 100% | |
| Clean print, 150 dpi | 167 of 167 | 100% | |
| Clean print, 100 dpi | 166 of 167 | 99.4% | |
| Clean print, 72 dpi | 159 of 167 | 95.2% | |
| Half of it on grey boxes, 200 dpi | 167 of 167 | 100% | |
| Speckled, 200 dpi | 2, then 166 of 167 | 1.2% | 99.4% |
| Grey, shadowed and 3° crooked, 200 dpi | 160, then 167 of 167 | 95.8% | 100% |
| Grey, shadowed and 6° crooked, 200 dpi | 117, then 167 of 167 | 70.1% | 100% |
| A neat handwriting font, 300 dpi | 149 of 167 | 89.2% | |
| Hindi print, 300 dpi | 58 of 60 | 96.7% | |
| Hindi print, 150 dpi | 58 of 60 | 96.7% | |

Up to version 1.32 one darkness was used to tell ink from paper on the whole page, so words on a grey box, a shaded table
row or a tinted card were lost: 82 of 167 (49.1%) on the page of grey boxes. Each spot is now judged against what is
around it. The cost is on speckled pages, which read badly either way until they are cleaned up: 22 words before, buried
in 942 that weren't there, and 2 now.

**What this doesn't show.** These are made-up pages, one of each kind, in one typeface: real scans have creases, stamps,
faint ink and odd fonts, and will score lower. The handwriting row is a font, far more regular than a hand; real
handwriting reads poorly. Tables, columns, the other 26 languages and automatic language detection are not scored here.

## Comparing two PDFs

The same 60 paragraphs (about 6,000 words) laid out by LibreOffice, 24 December 2026:

| New version | Version 1.30 said | Now |
|---|---|---|
| Same words, on A5 paper in another font | 3,371 words taken out, 2,820 put in | No words changed |
| One sentence added and one word replaced throughout a paragraph (4 out, 11 in) | 167 out, 174 in, on 12 pages | 5 out, 13 in, on 4 pages |

Pages with no text, such as scans, are compared by how they look, at a small size: a tiny change can be missed, and two
scans of the same paper can look different. That is not measured here.
