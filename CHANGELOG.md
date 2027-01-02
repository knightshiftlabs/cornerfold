# Changelog

All notable changes to Cornerfold are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
This file is the source for the public page at /changes.html, which is generated on every build.

## [Unreleased]

## [1.40.0] - 2027-01-02

### Added
- Edit text can now move a line, not only change what it says. Drag it, or use the arrow keys; double-click for the whole paragraph, or choose several lines at once. Give lines another size, colour or font, make them bold or italic, or take them out. Underlines, highlights and links go along with their words, and a screen reader still reads a moved line in its paragraph.
- Add text and shapes, a tool of its own: text in any of three fonts and any colour, pictures, boxes, circles, lines, arrows, and notes that other programs show as comments. Everything can be made larger or smaller, more or less solid, copied, put in front or behind, put on other pages, and changed again later. The same tools are in Fill and sign and in Highlight and draw.
- Undo and redo inside the editor, also with Ctrl or Cmd and Z.
- Zoom in the editors: with the buttons, with Ctrl and the wheel, or with two fingers.
- Ask for signatures: say who signs, give each person their places for a signature, initials, name, date, text or a tick, and share or save the file with a message ready to send. Each person opens it in any PDF app, or in Fill and sign, which goes from one of their places to the next and fills in their name and the date. What they signed is then part of the page, and the places of the others stay open.
- Digital signature: sign a PDF with your own certificate (.p12 or .pfx), shown on the page or not, with a reason and a place. Any later change to the file shows. Several people can sign one after another. If you have no certificate, one can be made here.
- Check signatures: whether a signed PDF was changed since, who signed it and when, who vouches for the certificate, and the version that was signed, to save.
- Initials and stamps in Fill and sign, next to signatures. Typed signatures come in four hands, and all of them in any ink.
- After saving a file on a phone, or any device that can, Share hands it straight to another app.

### Changed
- Word to PDF has been rebuilt, and pages now look much as they do in Word. Until now the words, headings, lists, tables and pictures came through, but in one font and in black, with plain tables. Now fonts, sizes, colours, alignment, spacing, borders and shading are kept; so are table styles, column widths and merged cells; pictures, shapes and text boxes stand where they were, with the text round them; and formulas, charts, footnotes, tables of contents, page numbers and links are there. Changes that were being tracked are shown as accepted and comments are left out, and you are told when a file had either.
- Word, Excel and PowerPoint files are set in free fonts whose letters are exactly as wide as those of Calibri, Cambria, Arial, Times New Roman, Georgia and Courier New, so lines break where they did. Any other font gets the nearest of these. The letters used are stored in the PDF, so it looks the same everywhere.
- Lighter to open: Cornerfold loads about 7 KB less before it starts, and the two libraries Word files were read with are gone. The one-file copies are about 6 MB larger, for the fonts.
- A place for a signature that is signed by hand is gone from the exported file, so that it isn't asked for again.
- The tool finder puts the tool that is called what you typed first, so that Enter opens it.
- Letters in the lines of a table that the page sets apart with a wide gap are no longer taken for one line in Edit text.

### Fixed
- Labels under the charts of Excel and PowerPoint files came out slanted when the file left their angle to the program.

## [1.39.0] - 2027-01-01

### Added
- Watermarks can be a picture, such as a logo, and not only words. Put one in any of nine places or repeat it all over the page, turn it six ways, set its size and strength, choose the font and colour, place it behind what is on the page, and pick which pages get it.
- Page numbers in your own words, or as i, ii, iii; in any of three fonts, bold or italic, in any colour; nearer to the edge or further from it; on some pages only; and on the outer edges of a book's facing pages. Headers and footers have the fonts and colours too.
- The watermark, page number and header panels show your own page with the result on it before you export.

### Fixed
- "Find the blanks" in Make a form could hang the tab for good on a page with a table under a double line. It is also quick now on drawings and sheets with thousands of lines or boxes.
- A saved web page that shows the same picture twice couldn't be opened. Two pictures that start and end alike are no longer taken for one.
- Words put straight into a list on a web page, outside its items, were left out of the PDF; hidden words in a block of code were put in.
- A small web page or a locked Office file made to fill up the device's memory could bring the tab down. Both are refused now, or read within limits.

### Changed
- A watermark is stored once in the file, however many pages show it.
- Saved web pages are read away from the page on screen, so a long one no longer makes Cornerfold stutter, and Cancel stops it at once.
- A change in Edit text that takes long can be stopped.
- Undo lets go of its oldest steps when the copies of pages they keep come to more than 200 MB, so that editing many pages of photos doesn't fill a phone's memory.

## [1.38.0] - 2026-12-31

### Added
- Edit text. Click a line on a page and change what it says: a date, an amount, a name. New letters are written in the page's own font, and the old words are taken out of the file, not covered up. When the font in the file lacks a letter, Cornerfold says which one and uses a standard font like it for that word; when a line can't be changed safely, it says so and leaves it alone. Scans, slanted text, and scripts whose letters join, such as Hindi and Arabic, can't be edited yet.
- Make a form. Put text boxes, tick boxes, choices, lists and signature spots on any PDF, and it becomes a form that can be filled in with any PDF reader. "Find the blanks" looks for the lines, boxes and tick squares of a form that was made to be printed, places a field on each and names it.
- PDF to PowerPoint. A slide for each page, with its text, tables and pictures where they stand on the page, as parts you can move and edit.
- Save for archiving (PDF/A). Makes a PDF/A-2b, the kind courts and archives ask for, with its fonts and colours inside it. A page that can't meet the standard as it is goes in as a picture that can still be searched, and you are told which and why.
- Word, Excel and PowerPoint files locked with a password can be opened. Cornerfold asks for the password, as it does for a PDF, and uses it on your device only.
- Saved web pages (.html and .mhtml) become PDFs to read: the writing, tables and pictures, without the menus. Nothing in the page is run, and nothing it points to on the web is fetched.

### Fixed
- An answer picked from a form's list can be in any script. One in Hindi or Chinese, say, used to stop the export.
- PDF to Word, Excel and Markdown could lose bold, italics and font names when a browser was slow to take a page's fonts in, Firefox above all. They are waited for now.

## [1.37.0] - 2026-12-31

### Added
- Search on the start page. The round button beside the list of tools opens into a box: type a few letters and the list narrows, and Enter picks the first tool. Until now, phones had no way to search before a file was open.
- The Export button fills as the file is made, then says Saved.

### Changed
- Pages arrive more gently. While a page is being drawn, light passes over its blank sheet, and the picture takes its place without a jump.
- A page you drag leans the way it is moving, more the faster it goes, and hangs straight when you hold it still.
- Menus grow out of the button that opened them and go back into it: Tools, the privacy badge, and Find a tool.
- In Appearance and the scanner, the highlight glides from one choice to the next, and switches give a little under the finger.
- With a mouse, the main button on the start page leans slightly towards the pointer.
- All of this follows the Motion setting in Appearance, and a device set to reduce motion sees none of the movement.

## [1.36.0] - 2026-12-29

### Security
- Files made with Cornerfold no longer pass on what a PDF asks its reader to do: run a script, start a program, open a file on another computer, or follow a link that isn't a web, mail or phone address. Until now, such requests in a PDF you added were copied into the export. Ordinary links stay, and so do the small scripts that form fields use to add up or check what is typed.

### Fixed
- The one-file copies open PDFs in older browsers too. The fix in 1.35.1 had worked for the website only.
- A network that answers with a page of its own, such as a Wi-Fi sign-in, could be saved as part of Cornerfold's offline copy, leaving it blank on that device until the site's data was cleared. Every file in the offline copy is now checked against its fingerprint first. A copy that already went wrong is replaced by itself once the new version loads. The same goes for the parts kept after first use, for reading text and for iPhone photos.
- When a new version took over a page that was open, the page could reload too early and stay blank until reloaded by hand. This showed up in Chrome 161, which is still in beta.
- While a new version was spreading across the site's servers, a page with nothing open could reload again and again. It now reloads by itself at most once in five minutes, and otherwise shows the bar.
- Splitting a long PDF into single pages had become twice as slow since 1.32.1. About half of that is won back, with the same care that nothing of a removed page is left behind.

### Changed
- Lighter. The copy kept for offline use downloads as 3.2 MB instead of 4.2 MB, and Read text in scans and adding a Word file each load less code before they start. Nothing was taken away: these were second copies, and parts of libraries that nothing here used.
- Rarely needed parts of the PDF reader (for browsers with WebAssembly switched off, and for two unusual ways of writing Chinese, Japanese and Korean) are now kept for offline use the first time they are needed, not from the first visit.
- Updated the packages Cornerfold is built and tested with.

## [1.35.1] - 2026-12-28

### Fixed
- PDFs open and show their pages again in browsers that are not brand new: Chrome and Edge before 145, Firefox before 144, Safari before 26.2, and others built on them. Since 1.27.0 the part that reads PDFs needed features only the newest browsers have, so pages said Preview unavailable, or the file did not open at all.
- The first letter of text typed on a page is no longer lost when you start typing straight after clicking.
- A notice such as Saved 4 pictures no longer vanishes the moment it appears, when the one before it was just running out.

## [1.35.0] - 2026-12-27

### Added
- Scan with camera. Hold a phone over a page and keep still: it finds the paper, takes the picture itself and waits for the next page. Each page is pulled flat and whitened. Nothing is uploaded or saved, the camera is asked for only when you open the scanner and is off when you leave it, and the microphone is never used. It has its own page, cornerfold.org/scan.
- Scan with camera has two more ways to scan. Open book takes both pages at once and parts them at the fold. ID card puts both sides on one A4 page at their real size, ready for Hide personal numbers.
- Scanned pages can be put right before they are added. Each can be taken again, turned, moved, deleted, or have its corners fixed, and can have a look of its own: colour, grey, black and white, or left as a photo, with lighter or darker writing.
- The scanner points out pages that look the same as an earlier one, and pages whose edges were hard to find.
- Before adding a scan you can name it, choose a page size (A4, A5, Letter, Legal), and have the words read on your device as it is added so they can be searched and copied.
- The scanner has a light, zoom, pressing to focus and changing cameras, where the phone and browser allow them. Without a camera, or for very small print, use photos instead.
- A link to KnightShift Labs, who make Cornerfold, at the foot of every page and on the About page.

### Changed
- The camera is no longer switched off for the site, so that Scan with camera can ask for it. Only Cornerfold's own pages may, and your browser still asks you first.
- Shorter, matching rows of links at the foot of the home screen and every page. Open-source licenses and How it’s built are linked from the About page, and Report a problem is in the privacy panel once a file is open.

## [1.34.0] - 2026-12-26

### Added
- Excel to PDF. Add an .xlsx file like any other and its sheets become pages: cell colours and borders, merged cells, number and date formats (lakhs and crores included), conditional colours, tables, charts, pictures, and headers and footers. The print area, paper, margins, page breaks and repeated title rows the file sets are followed. Where it sets nothing, a wide sheet's columns are kept together on one page, and a number too wide for its cell is made to fit instead of showing as ####. It has its own page, cornerfold.org/excel-to-pdf.
- PowerPoint to PDF. Each slide of a .pptx becomes a page, with its shapes, text, lists, tables, charts, SmartArt and pictures where they were. It has its own page, cornerfold.org/ppt-to-pdf.
- Both use the fonts every PDF program has in place of the file's own, squeezed to the same widths so lines break where they did. Formulas are not worked out here: the results saved in the file are shown. Hidden sheets and slides, animations and notes are left out. Cornerfold says what it could not show. Older .xls and .ppt files, and ones locked with a password, can't be opened.
- iPhone photos (HEIC) open in every browser, upright and in their own colours. Before, only Safari could open them. The decoder is fetched from this site the first time one is added, and works offline after that. They have their own page, cornerfold.org/heic-to-pdf.
- Office files open from the computer's own file menus once Cornerfold is installed as an app: .xlsx and .pptx as well as .docx, and .heic photos.

### Changed
- Word files keep pictures that are not JPEG or PNG, such as GIFs and the old Windows drawings (EMF and WMF) that logos and equations were often saved as. They were left out before.
- A Word file that is locked with a password, or is really an older .doc under a .docx name, is now said to be that, not damaged.

## [1.33.0] - 2026-12-25

### Added
- PDF to Word. Save as Word makes a .docx with the text, headings, lists, tables, columns, headers and footers as parts you can edit, and the pictures where they were. Charts and other drawings go in as pictures. It works out paragraphs and tables from how the page looks, so check the result against the PDF. It has its own page, cornerfold.org/pdf-to-word.
- PDF to Excel. Save as Excel finds the tables, with or without lines round their cells, and puts each on a sheet of its own. A table that goes on over several pages, such as a bank statement, becomes one. Amounts (lakhs and crores too) and dates become real numbers and dates that look as they did; account numbers, and dates that could be read two ways, stay text. It has its own page, cornerfold.org/pdf-to-excel.
- Both apply your redactions before anything is read. A page with a redaction goes into Word as a picture and is left out of Excel, and Cornerfold says so. Scanned pages need Read text in scans first.

### Security
- Find and redact finds words in Hindi and other Indian scripts that it used to miss. The letters of these scripts join and change places, and Cornerfold searched only the shapes on the page, so it could say there were no matches for a name that was plainly there. It now also searches what the file says those shapes stand for. If you used it for words in one of these scripts, check those files again. Not every PDF says what its shapes stand for, so look the pages over in any case.

### Changed
- Save as Markdown makes real tables from PDFs without accessibility tags, where their entries used to come out as lines of text. It reads columns one after the other, and pages printed sideways.

### Fixed
- Extract text and Save as Markdown give Hindi, Bengali, Tamil and other Indian scripts as they were typed, from PDFs that say so, as those saved from Chrome and LibreOffice do. Vowel signs came out in the wrong place or not at all.
- Save as Markdown finds headings that are only bold. It looked for them before, but the PDF reader wasn't asked for the names of the fonts, so it never saw one.
- A hyphen that belongs to a word ("moisture-resistant") stays in Save as Markdown when the word is broken at the end of a line.

## [1.32.1] - 2026-12-25

### Security
- Pages you redact, delete or split off leave nothing behind in the exported file. In every version up to 1.32.0, another page that stayed could bring their original pictures, drawings or notes along: hidden, not shown on any page, but there for someone who takes the file apart. It depended on how the PDF was made. Some programs give all pages one shared list of pictures, and a button, an article or a reply to a note can point from one page to another. Text that is written straight on the page, as in most PDFs, came along only when a page pointed at it in one of those ways. If you redacted or removed pages with something private on them and shared the file, export it again from the original and share the new one.
- When a page that stays shows only part of a picture or drawing that a redacted page shows too, such as the other half of a scanned spread, it is exported as a picture as well. Otherwise the redacted half would still be in the file, off the edge of the page beside it.

### Added
- Cornerfold says so when files come to more than 10,000 pages, the most it can have open at once. A file of a few kilobytes can claim millions, and opening one froze the tab.

### Fixed
- PDFs with lists built to never end no longer keep an export going until you cancel it, or stop it with an error only a programmer would understand.
- Word files with one very long unbroken word, such as a pasted link or code, are laid out in moments. Each line used to take longer the longer the word was. A picture that claims an impossible size, a list numbered in the billions, and hundreds of thousands of page breaks no longer hold things up either.
- A damaged PDF whose list of pages says it has none is repaired. It used to open as nothing, with no word said. And a repaired file can no longer be spoiled by a half-destroyed part left in it, which let it be shown but not exported.
- A form field with a name such as "constructor" keeps what was in it when you answer another field. A few words of program code were written into it.
- Read text in scans reads words on shaded boxes, tinted table rows and coloured cards. It used one darkness for the whole page to tell ink from paper, so those areas turned black and their words were left out without a word about it: on a test page with half its text on grey boxes, 49% of the words were read, and now all are. Hide personal numbers and Find and redact search what was read, so on a scan with shaded areas they could miss words too. If you used either on such a scan, check the result again.
- Cancel always works while Cornerfold is saving pages or pictures, applying redactions, or cleaning or reading scans. If the PDF reader stopped answering, which is rare, Cornerfold stayed busy until it was reloaded, which closes your files. Now Cancel ends it at once, and if you wait, a fresh reader takes over by itself and nothing is lost.

## [1.32.0] - 2026-12-25

### Added
- Hide personal numbers. Looks through every page for Aadhaar, PAN, phone, card and bank account numbers, emails and UPI IDs, passport, voter, licence and Social Security numbers, birth dates and QR codes, and lists them by kind. You check the list, and the ones left ticked are blacked out for good. Aadhaar, card and account numbers can keep their last four digits. For scans it offers to read the page first. It can't find names or addresses, and it can miss a number, so look over the pages before you share them. It has its own page, cornerfold.org/mask-aadhaar.
- Once a page is redacted, personal numbers in the file's own name are left out of the names of exported files.

### Changed
- Cornerfold's pages now tell the browser never to turn text into HTML or a script (Trusted Types), so a slip in the code couldn't be used by a file made to attack the page. Chrome, Edge and recent Safari and Firefox enforce it.
- The site switches off about 25 more browser features it doesn't use, such as screen capture, reading the clipboard and motion sensors.
- Releases are signed and published by a job that runs no third-party packages, and every package used is checked against npm's signature. What was reviewed, and what isn't covered, is in docs/SECURITY-REVIEW.md in the source.
- Find and redact also finds words in form answers, typed notes, and text you added in Cornerfold. Before, it only searched the page's own text.

### Security
- Text added in Cornerfold and then covered by a redaction box is now removed for good. Before, text typed with Fill and sign was drawn on top of the finished redacted page. Under a black box it couldn't be seen, but it could still be selected and copied out of the exported file. This was the case in versions 1.8.0 to 1.31.0. If you typed something on a page in Cornerfold, covered it with a redaction and shared the file, export it again and share the new one. Text that was already in the PDF was never affected.

### Fixed
- Cancel works in the middle of a page in Read text in scans. If a page was being read when you pressed it, Cornerfold stayed busy and nothing else could be done until it was reloaded, which closes your files. Automatic language detection can be stopped the same way.
- Form answers on a redacted page are kept in the export, as part of the page's picture. They used to be left out.

## [1.31.0] - 2026-12-24

### Added
- Flatten a photo. Turns a photo of a page, taken at an angle, into a flat page of the right shape. It finds the paper's four corners; you check them, or drag them into place when the paper can't be told from what it lies on. It can whiten the paper too, and Undo brings the photo back. It has its own page, cornerfold.org/flatten-photo.
- Damaged PDFs are repaired when you add them. A file with a broken index, a missing start, or its end cut off is put together again from the parts still in it, and you're told what was saved and what may be missing. Files that could be shown but not exported are repaired on the way out. Locked files, and ones with no whole page left, can't be. It has its own page, cornerfold.org/repair.
- Pages per sheet. Export 2, 4, 6 or 9 pages on each sheet of paper, or a booklet to print on both sides and fold. Text stays text, and filled-in answers and notes are kept; links and bookmarks are not. It has its own page, cornerfold.org/pages-per-sheet.
- Save as Markdown, in Save as text. Keeps headings, lists and, in files with accessibility tags, tables. In other files headings and lists are worked out from how the page looks. It has its own page, cornerfold.org/pdf-to-markdown.
- A command palette: press Ctrl-K (⌘K on a Mac) anywhere to search every tool and run it with the keyboard. Before you've added a file it lists the tools and opens the one you pick with the file chooser; with pages open it runs the tool there. There's a "Find a tool" button in the tool rail for the mouse, too.
- Highlight and draw. Drag across the page to highlight text, outline an area or draw freehand. Each mark can be moved, resized, copied to other pages or removed, and they are in everything you export. Words under a highlight stay readable. It has its own page, cornerfold.org/highlight.
- Accessibility tags are kept. Exports from a tagged PDF still tell a screen reader what is a heading, a list, a table or a picture, and in what order to read. Before, every export lost this. Text, ticks and signatures you add are tagged too, and page numbers and watermarks are marked as decoration. A file is left untagged if any page came from an untagged file, a page is redacted, or form answers are locked in.
- Cornerfold says so when a file is more than it can show: an XFA form that only Adobe Reader can open, a PDF portfolio (the page is only its cover), or a PDF/A archive copy (an export is an ordinary PDF).
- Clean up scans. Straightens crooked pages, turns grey or shadowed paper white, takes out speckle and clears the dark strips a scanner leaves at the edges, with colours kept or in black and white. You see one page before and after, and Undo brings the originals back. Pages with text, links, form fields or marks of their own are left as they are, and so are photos that aren't of paper. Like everything else, it runs on your device. It has its own page, cornerfold.org/clean-scans.
- Header and footer. Put your own text at the top and bottom of every page: left, centre and right, with the page number, the date or the file name filled in for you. It has its own page, cornerfold.org/header-footer.
- Save your signature as a file. A signature you draw or type can be saved to your own folder and added again another day under Photo or file. Cornerfold itself still keeps no copy: signatures are forgotten when you close the tab, as before.
- "Open with Cornerfold". Once installed as an app in Chrome or Edge on a computer, Cornerfold is offered when you open PDFs, Word files and pictures from your folders. The file goes straight from your disk to the app.
- A redaction box can be drawn by dragging across what it should cover. A single click still places one of the usual size.

### Changed
- Compare two PDFs no longer mistakes moved text for changed text. When an edit pushes lines onto the next page, or the same document is laid out on another paper size, it reports the words that really changed and counts the pages where only the page breaks moved. It also ignores words hyphenated at a line end and joined letters such as "ﬁ", and can compare much longer pages word by word.
- Cornerfold now matches your device's light or dark setting out of the box, and switches with it live. The theme option for this is renamed from "Auto" to "Match device". If you've already picked a theme, it's kept; this only changes what a new visitor, or anyone who never chose one, starts with.
- Updated fonts (Funnel Sans, Hubot Sans, Caveat 5.3.1), the Word reader (mammoth 1.13.1), the Word writer (docx 9.17.0), fflate 0.8.4 and the build tool (Vite 8.4.4). The XML reader stays on 0.8: version 0.9 refuses some real Word files.

### Fixed
- Long jobs go on when you switch to another tab. Cleaning scans, reading text, saving images and applying redactions stopped while Cornerfold's tab was hidden, and only went on when you came back to it.
- A signature picture with a see-through background can be used. Before, it was turned away with "No signature found".
- Dialogs are solid instead of frosted glass, so the pages behind no longer show through their words, and their button bar no longer stands out as a strip of another colour.
- Hidden layers stay hidden. In a PDF with layers, such as a drawing with notes switched off, everything Cornerfold exported showed the hidden layers too. They now stay as the author left them, and the layers can still be switched on and off in readers that support it.
- In a long dialog, the words scrolling behind the button bar no longer show again below it.
- On tablets and small laptops (about 640 to 1,023 pixels wide), the top bar no longer runs off the right edge and hides Export. At those widths Compress and Split are in the Tools menu, and Add files and the privacy badge show just their icons. With pages selected, the selection count drops the word "selected" until there is room for it.

### Security
- A PDF whose index claims billions of entries, by damage or on purpose, no longer keeps the export engine busy until its time limit.
- When a page of a PDF with hidden layers is redacted, the words on those hidden layers no longer come back as invisible text in the export. New tests check that a redacted export has no title, author or bookmarks, and that nothing of the page is left in the browser's storage.
- A Word file that would unpack to far more than is safe (a "zip bomb") is now refused with a message. Before, a small file made this way could use up the memory of the tab that opened it. PDFs already had this protection.
- Word files are now fuzzed like PDFs, with thousands of randomly broken files, and new browser tests open files made to attack the page: scripts in names, form fields and Word text.
- The name Cornerfold gives an export (a download, or the entries inside a zip of pictures or pages) is now cleaned of anything that could escape a folder or break an archive (path separators, "..", control characters), taken from the opened file's name at the point it is read. In practice a browser hands over only a plain name, so this is defence in depth, not a known hole.

## [1.30.0] - 2026-12-22

### Added
- Cornerfold says when it's out of date. It checks which version the site is running when it opens, when you come back to the tab, and every 30 minutes. If it's behind, a notice names the new version and the one you're on. With nothing open, it reloads into the new version by itself. With files open, it lets you choose when, as before. Each release now publishes a small version.json for this.

### Changed
- Opening Cornerfold while online now loads the latest release straight from the site. The copy saved for offline use is used only when there is no connection, or the site takes more than 3 seconds to answer. Before, the saved copy always opened first, so after each release you saw the previous version until the new one had downloaded in the background.
- When a new offline copy finishes downloading and the page is already on that version, it takes over without reloading the page.

## [1.29.0] - 2026-12-20

### Added
- The start page lists every tool, 21 of them in five groups, each with a line saying what it does. Before, most of them could only be found by opening the Tools menu after adding a file. Choosing one shows that tool's page and asks for files straight away; once they are in, the tool opens with them.
- Every tool has a page of its own, such as cornerfold.org/ocr, /compare, /page-numbers, /pdf-to-jpg and /unlock (21 in all, up from 7). Each page has its own title and description for search results and link previews, and is in the sitemap. Back and Forward move between the start page and the tools' pages.
- With files open on a wider screen, a rail beside the pages lists every tool, in place of the Tools menu. It folds down to its icons for more room, and remembers that. The tools that can't be done by hand on the pages come first: signing and redacting, reading text, comparing, converting, compressing and protecting.
- The Tools menu, on phones and tablets, can be searched. Typing "ocr", "jpg" or "password" finds the tool, and Enter opens it. It is now solid rather than frosted glass, so the pages behind it no longer show through its words, and the search box is set into its top.

### Changed
- The tools are grouped the same way everywhere (Organise, Edit and sign, Shrink and secure, Convert, Read and compare), and the group names are no longer in capitals. Redact has its own entry, beside Fill and sign. "Images…" and "Text…" are now "Save as images…" and "Save as text…".
- The turned-up corner in the bottom right of every screen and site page is gone. It sat behind text on phones and under the pages, and in the dark theme looked more like a dark patch than a fold. The folded corner stays where it means something: the logo, the selected-page mark and the document icons.
- Cornerfold has its own icons now, drawn for it, in place of the Lucide set it used before. They use straight cuts, square ends and sharp corners, like cut and folded paper, and every document icon has the folded corner from the logo. The 52 icons keep their places and names. The app no longer depends on lucide-react.

## [1.28.0] - 2026-12-19

### Added
- A lite one-file copy, `cornerfold-X.Y.Z-lite.html` (about 21 MB, beside the full 95 MB one). It has English and Hindi built in for reading text in scans. Any other language, and automatic detection, is downloaded from cornerfold.org the first time it is used (1 to 6 MB) and used only if it matches the fingerprint written into the file. Its security policy allows requests to that one folder of the site and nowhere else, and it never sends anything of yours. The site now lets its reading-text files be read from a copy opened from disk. Everything else works offline, as in the full copy.

### Changed
- Page cards for photographed pages draw about twice as fast again, and use less memory: pdf.js now reads each photo at a reduced size for the card, which is only a few hundred pixels across. 21 full-page photos showed every card in about 4.1 seconds and now take about 2.2, and the most memory in use fell from about 1.8 GB to 1.45 GB (60 photos: 2.05 GB to about 1.7 GB), below what it was before pdf.js 6.5. Everything whose pixels you keep or read still uses each photo at full size, from a second copy of the file in its own pdf.js worker: the large preview, pages saved as pictures, redaction, pictures taken out of a page, and reading text in scans. A browser test checks the large preview keeps fine detail.
- Compress re-encodes a few photos at a time instead of one by one, since the browser decodes and encodes them on threads of its own. On a 2-core computer, 60 full-page photos went from about 10.3 to 8–9 seconds; computers with more cores gain more. It holds a little more memory while it works (about 60 MB at the peak).

## [1.27.0] - 2026-12-18

### Fixed
- A photo that its camera had marked as turned (common with phone pictures) was shown turned on the page in Firefox and Safari, although PDF readers show it as stored. The new browser test caught it in both, with the older pdf.js. It is now shown as stored, and the test checks this along with CMYK photos and JPEG 2000 pictures.

### Changed
- Scanned and photographed pages draw about three times faster: 21 full-page photos showed every page in about 12 seconds on a 2-core computer and now take under 4, and compressing them is about 30% quicker. Cornerfold now uses pdf.js 6.5, which reads photos with the browser's own decoder instead of a slower one written in JavaScript. Pages with many photos use somewhat more memory while they are drawn (about 300 MB more at the peak for 20 to 60 photos).
- Reading text in scans works on several pages at once, one per processor core, up to four at a time (fewer on a device with little memory). Ten scanned pages took 56 seconds on a 2-core computer and now take 32; a computer with more cores gains more.

## [1.26.1] - 2026-12-14

### Fixed
- In the dark look, the text in Extract text was pale grey on a cream box and almost impossible to read. Text in every field and list that sits on a light surface is now dark ink in all looks, and a browser test checks it.

## [1.26.0] - 2026-12-14

### Added
- Each release now includes a list of every software package it was built from (`cornerfold-X.Y.Z.cdx.json`, in the CycloneDX format that security tools read), with exact versions, checksums and licences. It is signed in the same way as the other release files.
- Each release's files (the site archive and the one-file copy) now come with a signed statement from GitHub that they were built from that exact commit. The "How it's built" page says how to check a download.

### Changed
- The one-file copy now checks each part of itself before using it. If the file was cut short or damaged when it was copied or downloaded, it says so and suggests getting a fresh copy, instead of failing with a blank page or an engine that won't start. Starting the text reader also uses far less memory.
- The one-file copy is built and tested on every change, and built a second time in another folder to check the two are identical, so a problem shows up before a release. Dependencies that ship are also checked for known vulnerabilities on every change.

## [1.25.0] - 2026-12-13

### Added
- Cornerfold as one file. Each release now includes `cornerfold-X.Y.Z.html` (about 95 MB): the whole app in a single page you can save, copy to a USB stick and open without a network. Reading text in scans is inside it too, with all 28 languages and script detection, so nothing is ever downloaded. It checks itself the same way as the website: nothing leaves your device, and its checksum is listed with the release.

## [1.24.0] - 2026-12-11

### Added
- "Try with a sample PDF" on the start screen opens a made-up three-page document, so you can try every tool without using a file of your own. It works offline too.
- Links to single tools: cornerfold.org/merge, /split, /compress, /sign, /redact, /ocr and /protect open Cornerfold with a line saying what to pick, and open that tool as soon as you add a file.
- An address that isn't a page now gives a proper "page not found" screen (with the real 404 status) instead of the start screen.

### Changed
- The start screen names the tools it has (merge, split, compress, sign, redact, and reading text in scans), and "Nothing uploaded" now leads to the page that shows how to check it.
- On phones and tablets the start screen asks you to pick PDFs, photos or Word files from your device, instead of mentioning dropping files and keyboard shortcuts.

## [1.23.1] - 2026-12-08

### Fixed
- The privacy policy no longer gives converting Word documents as an example of something that might one day need a server: Word files are already converted on your device. Nothing it promises has changed.
- The preview picture didn't appear when a Cornerfold link was shared on some sites, such as Reddit: the site's rule that nothing of it is loaded from elsewhere covered the picture too. It now makes an exception for that one public picture.

### Changed
- Every page of the site now has its own description and link preview when shared, and search engines get a sitemap. Without JavaScript, the app's page says what Cornerfold does and links to the rest of the site.

## [1.23.0] - 2026-12-07

### Added
- Word lists come out numbered the way Word numbers them: outline numbers such as "1.2.3", letters ("(a)"), Roman numerals ("iv)"), lists that start at a given number or carry on after other text, and headings numbered through their style ("2.1 Scope"). Bullets keep their own shapes (▪, ➢, ✓, ◦) instead of all becoming dots and dashes. Before, every numbered item read "1.", "2.", "3." whatever the document said.
- Word documents in columns keep them: text fills the first column, then the next, then a new page, at the widths and gaps the document gives, and column breaks are followed. A one-column title above a two-column body stays that way on the same page. Before, columns came out as one wide column.
- Word text boxes come out once, as a framed block of their width just after the paragraph they belong to, including boxes saved only the newer way, which used to be lost. They are not placed at their exact spot on the page, and text doesn't flow around them.

## [1.22.0] - 2026-12-07

### Added
- Chinese, Japanese and Korean PDFs now work properly. Most of them use standard character encodings and fonts the file doesn't carry, and Cornerfold could neither draw nor read their text: pages looked blank, Extract text came back empty, and Find and redact found nothing. It now ships pdf.js's character maps (about 1 MB, part of the offline copy, so such files work offline too).
- Bookmarks, page labels ("iii", "A-4") and attached files are kept when you merge, split, rearrange or export pages. Bookmarks for pages you left out are dropped, the rest point at their pages' new places, and labels are rebuilt to match. When several files are merged, each file's bookmarks sit under an entry with its name, and attachments that share a name are numbered. A redacted export keeps neither bookmarks nor attachments, since either could hold what you covered.
- Compare now also finds changes you can only see: a swapped picture, a new colour or a moved block on a page whose words are the same.
- Watermarks, page numbers (including Bates prefixes), text you place on a page, form answers and typed signatures now take any script: Hindi, Chinese, Japanese, Korean, Arabic, Hebrew, Thai, Greek, Cyrillic and the rest. The PDF's built-in fonts write Latin letters only, so these are drawn with your device's own fonts, as a sharp picture, with the same words written over it as invisible text: they can still be searched, selected and copied, including form answers after you lock them. Before, Cornerfold refused such text.
- Word files in any script come out as written. Text the standard fonts lack is drawn with your device's fonts and stays searchable, instead of turning into "?". Chinese and Japanese lines wrap between characters, and paragraphs in Arabic or Hebrew line up on the right.
- Word headers and footers, with page numbers ("Page 3 of 12"). A different first page, separate even-page headers and page numbers that start again at a section are followed.
- Word documents with several sections keep each section's page size, orientation and margins, so a landscape table in a portrait report stays landscape. Before, every page took the last section's size.
- A redacted page stays searchable. It still becomes a picture with the boxes burned in, so nothing under a box survives in any form, but the lines of text well clear of every box are now written back over it as invisible words: you can still search, select and copy them. A whole line is left out if any part of it comes near a box, or if it sits off the page, so only plainly visible text away from the boxes comes back. Before, a redacted page lost all its text.

### Fixed
- A page exported on its own no longer carries hidden copies of other pages. A link on it to another page (a table of contents, "see page 7") used to bring that page's content into the file, unseen but readable by anyone who looked inside. Links now point at the pages that are in the new file, links to pages that aren't are removed, and nothing unused is written. Form fields spread over several pages had the same problem and are fixed the same way.
- Compress now also shrinks photos that some PDF makers wrap in a text-safe encoding (ASCII85 or hex), which it used to skip.

## [1.21.0] - 2026-12-06

### Added
- Read text in scans now reads 28 languages: English, French, German, Spanish, Italian, Portuguese, Dutch, Polish, Turkish, Swedish, Russian and Ukrainian; Hindi, Marathi, Bengali, Tamil, Telugu, Kannada, Malayalam, Gujarati, Punjabi and Urdu; Chinese (simplified and traditional), Japanese, Korean, Arabic and Hebrew. Tick up to three for pages that mix them, and your choice is remembered on this device. Each language is downloaded from cornerfold.org the first time you use it (0.5 to 3 MB) and kept for offline use.
- Or let it detect each page's script. Detection names Latin, Cyrillic, Chinese, Japanese, Korean, Arabic and Hebrew text on its own; where it can't tell, as often with Indian scripts and short pages, it tries the languages you ticked and English, and keeps whichever reads best. It needs about 6 MB more the first time.

### Fixed
- The About, What's new, Privacy and other site pages read in one centred column again, with headings, rules and text lined up, instead of text squeezed to the left of a wide card.
- Version numbers in headings no longer look like "1.2θ.θ": the headline font draws zero with a dot, so digits in headlines now use the body font.

### Changed
- The hidden text Read text in scans adds can now hold any script, so Hindi, Chinese, Arabic and every other language can be searched, selected and copied. It uses a font with no visible letters, the way Tesseract's own searchable PDFs do. Arabic, Urdu and Hebrew may not always search perfectly, since PDF readers put right-to-left words back in order in different ways.

## [1.20.0] - 2026-12-06

### Added
- Read text in scans (OCR), in the Tools menu. It reads the words on scanned pages and photos, then writes them on the page as invisible text, so you can select, search and copy them, and Find and redact, Compare and Extract text all work on them. The pages look exactly as before, their turns and marks stay, and it can be undone. Pages that already have text are left alone. It uses Tesseract, the open-source OCR engine, running on your device like everything else. English only for now; clean, straight scans read best, while handwriting and photos taken at an angle read poorly. It takes a few seconds a page on a computer, longer on a phone. The first time, Cornerfold downloads its text reader from cornerfold.org itself, about 4.5 MB, and keeps it, so it works offline after that.
- Word files become PDFs. Add a .docx like any other file and it turns into pages with real text you can select, search and copy, on the page size and margins the document uses. Headings, bold, italic, underlined and struck-through text, lists, tables, pictures and page breaks come across. It is laid out by Cornerfold, not Word, so it won't match Word exactly: lines and pages can break in different places, and headers, footers, columns, text boxes, comments and tracked changes are left out. Text is set in Helvetica, or Times for documents with a serif font, which covers Latin letters only; anything else becomes "?", and Cornerfold tells you how many. Pictures in formats other than PNG or JPEG are left out, and you are told that too. Older .doc files can't be read; Cornerfold says to save them as .docx first. Like everything else, the conversion happens on your device and works offline.

## [1.19.0] - 2026-12-06

### Added
- Put a redaction box, signature, text, tick or cross on other pages in one step: select it in Fill and sign and choose every other page, or type the pages you want. Each copy goes in the same place on its page, which covers a name or account number that repeats in the same spot on every page. Pages of a different size are skipped and named, since the same place would fall somewhere else on them, and pages that already have the mark don't get a second one.

### Changed
- The folded corner of the window moved to the bottom right, where it no longer sits under the top bar.

## [1.18.0] - 2026-12-06

### Changed
- Night shift, sharpened. Headlines and the name are now set in Hubot Sans, square and narrow, and everything else in Funnel Sans, which is easier to read. The soft glow behind the page is gone: instead, the top corner of the window is turned over, like the corner of a page and the logo. A selected page gets a crisp ring in the accent instead of a glow, and buttons have plain shadows.
- Smoother small movements: switches, notifications and turning pages now slow to a stop instead of bouncing past it.
- The About, Privacy and other pages keep their lines shorter, so they are easier to read on a wide screen.
- The text cursor, ticks, sliders and scrollbars now take Cornerfold's colours.
- Less memory for big scanned files. Exporting, splitting and compressing no longer make extra copies of every photo while they work: the export engine now holds a 43 MB scan about twice over at most, where it used to hold it up to five times. On phones and other devices that report 4 GB of memory or less, page previews are drawn one at a time instead of three at once.

### Fixed
- Compare two PDFs now offers a file that is still being added when the panel opens, as soon as it is ready.

## [1.17.2] - 2026-12-06

### Fixed
- Building Cornerfold gives the same files again wherever it is built. Since 1.17.1 (Vite 8), the names of the built files depended on how deep the folder the build ran in was, so the daily check that compares the live site with this source failed even though the site was right. The service worker is now registered by Cornerfold's own code, and every change is built a second time in another folder to make sure the two match.

## [1.17.1] - 2026-12-06

### Changed
- Cornerfold is now built with Vite 8 and runs on Preact 11. What the app downloads to start is slightly smaller, 57.6 KB instead of 59.5 KB.

### Security
- Development tools only, nothing shipped to the site: moved minimatch and qs, used by the testing tools, to versions without known problems.

## [1.17.0] - 2026-12-05

### Added
- Compare two PDFs, in Tools. Pick an old and a new version, either files you have added or any other PDF on your device, and Cornerfold shows what changed: pages added or taken out, and on each changed page the words taken out and put in. Pages with no text, such as scans, are compared by how they look. Save the comparison as a text file. As with everything else, the files never leave your device.

## [1.16.1] - 2026-12-05

### Added
- Redaction is now proven on every way a file can leave Cornerfold. A test draws a real redaction box, then exports, splits, compresses, locks with a password, numbers, watermarks, resizes, and saves as images and as text, and searches every file that comes out for the covered words: in what a reader sees, in every part of the file, and in its raw bytes. The How it’s built page describes it.
- Mutation testing of the redaction code, every week: Stryker changes the code in about 300 small ways and checks that the tests catch at least 85% of them. It found gaps on its first run (a box on a photo set with margins, a page with a box and a signature together, the text of a redacted page), and tests now cover them.

## [1.16.0] - 2026-12-05

### Changed
- A new look, Night shift. Cornerfold is now dark out of the box: a deep ink-blue desk, pages that glow softly, and a marigold accent. A page you select turns its corner over in the accent, like the logo, and with a mouse a page shows a small curl when you point at it. The new type is Instrument Sans, and the logo, app icon and share picture are new. Day, Paper and Midnight are still in Appearance, and Auto follows your device as before. The accents are now Marigold, Coral, Mint, Sky, Lilac and Chalk; if you had picked one of the old ones, Cornerfold uses Marigold.
- On phones and tablets the buttons for each page sit in a row under it, so they no longer cover the page.

### Added
- A How it’s built page: what Cornerfold is made of, the security settings your browser is given, every kind of test each change must pass, measured speeds and memory use, and how a release reaches you, with each statement linked to the code or check behind it.
- Working offline is now checked automatically on every change, not only by hand before each release.

### Fixed
- The page no longer goes busy for a moment just after it appears on slower phones. Cornerfold now gets its PDF engine ready when you start doing something, or a few seconds after the page has loaded, instead of straight away.

## [1.15.1] - 2026-12-03

### Fixed
- Text or pictures that a PDF's own later edits had deleted could come back when you exported it. A PDF can be saved by adding changes to the end of the file, and a change can delete something from a page; every reader, including Cornerfold's preview, shows it gone, but the export brought it back. Exports now match what you see.
- Choosing files in Firefox and Safari could sometimes do nothing: the browser threw away the file picker while it was still open, so the files you picked never arrived. The picker now stays in the page until it closes.

## [1.15.0] - 2026-12-03

### Added
- A Cancel button for anything that takes more than a moment. A small bar at the bottom of the screen says what Cornerfold is doing (for example "Saving page 2 of 9") and stops it when you press Cancel. It works on every screen size, including phones, where the status text in the top bar was hidden. Stopping ends the PDF engine, so the memory it was using comes back at once, and the next job starts fresh.

### Fixed
- A job that never finishes no longer leaves the page stuck on "Exporting". After a long time (three minutes, plus a minute for every 20 MB of files, never more than twenty), Cornerfold stops it and says so, with what to try: fewer pages or a smaller file. This covers exporting, compressing, locking with a password and opening a protected file.
- Closing the Compress window now stops the compression still running for it, and does not start the remaining levels, so the engine is not left working for nobody.
- Updated two build and test tools (terser and ws) to versions without newly reported security advisories. Neither is part of the app you use, so nothing changes for you.
- Brought the smaller dependencies up to date (the styling tool Tailwind, the state library zustand, the build tool Vite and its offline plugin, the Geist font, and the test and type tooling). Nothing looks or works differently.
- Updated the icons (Lucide 1.86) and the testing and type-checking tools (Vitest 5, TypeScript 5.9, jsdom 30, React 19 types). The icons look the same.

## [1.14.0] - 2026-11-26

Adds a Support page, and says plainly in the terms that Cornerfold is free.

### Added
- A Support page, linked from the foot of the app and of every page. It says that Cornerfold is free to use, with every feature working without payment, a trial, an account, usage limits or watermarks, and that supporting it is optional. Voluntary payments can be made through Ko-fi (international, from $1) or Buy Me a Coffee (for supporters in India). A payment is a gift: it buys no features, priority or support, and Cornerfold works the same whether you pay or not.
- A Price section in the terms: Cornerfold at cornerfold.org is currently free of charge, support payments are gifts that create no contract, and the source code is published under the AGPL.

### Changed
- The privacy policy now covers the support links. They are ordinary links: Cornerfold loads nothing from Ko-fi or Buy Me a Coffee and sends them nothing. If you follow one, that site's own privacy policy applies.

## [1.13.1] - 2026-11-26

Clears the security warning on the build tools, keeps half-finished releases off What's new, and makes two more windows answer Escape at once.

### Fixed
- The security warning GitHub showed for the project (three moderate findings in `npm audit`) is cleared. All three were in the build tools that make the offline copy of the site (`glob` and `minimatch`, used by `workbox-build`), which never reach your browser, and the risky case needs patterns typed by an attacker, which the build never takes. The tool that brings them in (`workbox-build` 7.4.1, the newest) asks for an older `glob`, so Cornerfold now tells npm to use the fixed `glob` 14.0.6 there. The built site, and the list of files kept for offline use, are exactly the same as before.
- What's new now lists only released versions. When the 1.13.0 release stopped half-way, the site already showed its notes with no date while saying you were on 1.12.0. A version still waiting for its release date is now left off the page.
- The privacy badge's popover and the Fill and sign editor now listen for Escape from the moment they are drawn, as the Compress window does since 1.13.0. Before, they started listening a frame later. In Fill and sign this also means Escape always acts on the mark that is selected at that moment.

## [1.13.0] - 2026-11-26

Adds trimming and resizing pages, and saving the pictures stored in a PDF.

### Added
- Trim or resize, in the Tools menu under Pages. Trim cuts a margin you choose, in millimetres, off each side of the page as you see it, so a turned page is trimmed the way it looks. Resize fits each page onto A4, Letter, A3, A5 or Legal: the content is scaled to fit, keeps its shape and sits in the middle, and landscape pages get landscape paper. Both export a new file; the pages in Cornerfold stay as they are.
- Pictures in the pages, in the Tools menu under Save as. It saves the photos and images stored inside the pages, each as its own file at the size it is stored: one picture as it is, several in a ZIP. A page you added from a photo gives that photo back. A picture used on several pages, or a page included twice, comes out once, and tiny ones such as dots and lines are left out. It works for every kind of picture a PDF can hold, because pdf.js, which already draws the pages, decodes them.

### Fixed
- The Compress window now listens for Escape from the moment it opens. Before, it started listening a frame later, so an Escape in that instant was missed. Nobody is likely to press it that fast, but a test did on a busy computer and blocked this release; a new test presses Escape the instant the window appears.

### Things to know
- Trimming hides the edges; it does not delete them. What is cut off is still in the file, and anyone can bring it back with the right program. To remove something for good, use Redact in Fill and sign.
- Pages with a redaction box are skipped when saving pictures, so nothing under a box can come out that way. The notice says how many were skipped.
- Pictures from a PDF come out as PNG, so nothing is lost, but a photo stored as JPEG inside the PDF can come out several times larger.
- A page that is a very different shape from the paper gets wide white margins on two sides when resized. Resizing a page with form fields has not been tested yet; check such a file before relying on it.
- Unit tests check the trimming and fitting geometry for every quarter turn and on a real document, and the conversion of each pixel layout. Browser tests in Chrome check trimming on an upright and a turned page, resizing to Letter, that each picture comes out once at its own size with its transparency, and that a redacted page gives none.

## [1.12.0] - 2026-11-26

Adds Bates numbering, document details, and an optional password for changing a locked file's restrictions.

### Added
- Bates numbers, a new style in Page numbers: a prefix you choose and a number padded with zeros to 4, 6 or 8 digits, such as ACME-000041, the way legal and evidence bundles are numbered. The prefix can use Latin letters, numbers and common symbols, like watermarks; the panel says so if you type something it can't draw.
- Document details, in the Tools menu: a title, author, subject and keywords that Cornerfold writes into every PDF you export, including split parts, compressed files and locked ones, until you clear them. Only the ones you fill in are written. By default nothing changes: Cornerfold still writes no details at all and carries none over from your files. The details are kept only in the open tab.
- Protect with password can now set a second, permissions password. Anyone with it can open the file and lift the restrictions on printing, copying and editing. It is offered only when you tick a restriction, and it has to differ from the password that opens the file. Without it, as before, nobody can change the restrictions afterwards, not even you.

### Changed
- The README now says that the browser tests also run in Firefox and in Safari's engine, as a report that does not block a release, and which two things there are checked by hand instead.
- The privacy policy now mentions the one exception to "exported files carry no document properties": details you type yourself in Document details.

### Things to know
- Compressing a single, untouched PDF normally keeps it as it is, bookmarks and all. With document details set, it is rebuilt first so the details can be written in, the same way every other export works, so its bookmarks are not kept.
- Several keywords are stored as one line, separated by spaces, which is how most PDF readers show them.
- Unit tests check the wording of Bates numbers, that details are written and nothing else is, and, with the real qpdf, that a permissions password lifts the restrictions and the open password does not. Browser tests run each one end to end in Chrome.

## [1.11.1] - 2026-11-26

Fixes pictures being refused when the browser does not report what kind of file they are.

### Fixed
- A picture could be turned away with "isn’t a PDF or an image" when the browser reported no type for it. Cornerfold decided that a file was a picture only from the type the browser reports, and some browsers report none for some files: Safari’s engine, for a `.webp` file, in our tests. The browser could read the file perfectly well; Cornerfold never asked it to. Now, when the browser gives no type (or only the catch-all "application/octet-stream"), the file’s ending decides (jpg, jpeg, png, gif, webp, bmp, avif, heic, heif). A type the browser does give still wins, and a file that is not a picture (notes.txt, a .docx) is still refused as before. A file whose ending says picture but whose contents are not one gets the usual "image format this browser can’t open" notice.
- Found by the browser tests that run in Firefox and Safari’s engine (WebKit), a report that does not block a release. A one-off check there showed Firefox and WebKit both decode WebP, BMP, GIF, PNG and JPEG themselves, and that only the WebP in WebKit was refused by Cornerfold.

### Things to know
- Unit tests cover the new rule; the fix itself can only be confirmed in Safari’s engine on a machine that has it, and was not yet confirmed there when this was written.

## [1.11.0] - 2026-11-26

A test fix for Safari and Firefox, and a one-line summary for every version below. The app is unchanged.

### Changed
- Each version in this list now starts with a one-line summary, so you can see what it was about before reading the details.

### Fixed
- The browser tests that run in Firefox and in Safari's engine (WebKit) had never worked: most of the 178 failures on a first full run were WebKit refusing to load the test copy of the site, because it obeyed the site's "upgrade insecure requests" rule for a plain-http address on the test machine. That one directive is now left out of the test server when those two browsers are run (the live site and the Chromium runs keep the whole policy). Five test assumptions that only held in Chromium were corrected: a font name that Firefox writes with quotes, reading the clipboard, pasting a made-up image, and the dark-colour-scheme tests, which now skip when the browser itself does not report dark. The app did not change.

## [1.10.1] - 2026-11-26

A test fix; the app is unchanged.

### Fixed
- A browser test of the arrow keys in the Appearance panel failed now and then on GitHub (it did on the 1.9.0 release). The app moves focus to the button you just chose one animation frame after the choice, and the test pressed its next key without waiting for that, so on a slow machine the late focus move took the key away. The test now waits for the focus to arrive, as a person would. The app itself did not change.

## [1.10.0] - 2026-11-26

Adds Protect with password, and a minimum for test coverage.

### Added
- Protect with password. A new entry in the Tools menu locks the exported file with a password, using AES-256 encryption. Nobody can open the file without the password, and it works on your device like everything else: nothing is uploaded. You can also ask readers not to allow printing, copying text or editing. Those three are a request that well-behaved PDF readers follow and some programs ignore, so only the password really keeps people out. Cornerfold cannot recover a lost password.
- The locking is done by qpdf, a widely used PDF library, compiled to WebAssembly (about 1.3 MB, 450 KB compressed). It is downloaded only when you lock a file, and it is kept for offline use like the rest of the app. To allow WebAssembly the site's security policy now says `'wasm-unsafe-eval'` for scripts. That permits WebAssembly and nothing else; scripts still cannot use `eval`.
- A minimum for test coverage. The tests now fail if the share of the code in `src/lib` that they run drops below a set level, so new code cannot quietly go untested. The level is the current one, rounded down, and is meant to be raised over time.

### Fixed
- A browser test of the password prompt for opening locked files failed now and then on GitHub for a real reason in the test: a wrong password is refused within a few milliseconds, sometimes before the test looked for the "Checking" button. The test now watches the page as it changes, so it sees the button however quick the answer is. The app itself did not change.

### Things to know
- Locked files use the PDF 2.0 style of AES-256 password (revision 6). Current readers open them; very old ones may not.
- The code that wraps qpdf (`@neslinesli93/qpdf-wasm`, ISC licence) has one maintainer, so it is pinned to one exact version. qpdf itself is Apache-2.0, and its notice is in the open-source licences page.
- Tests lock real files with the real qpdf and check that they open only with the right password, including passwords with unusual characters.

## [1.9.0] - 2026-11-26

Adds Find and redact: search every page for a word and cover the matches.

### Added
- Find and redact. In the Fill and sign editor, a new "Find and redact" button searches every page for a word or phrase and lists each match with the words around it. Tick the ones you want covered and Cornerfold adds a redaction box over each. It can match capitals exactly and whole words only, copes with a phrase that runs over a line break, and skips a match that already has a box on it. Adding the boxes is one step you can undo. Nothing is applied until you export, as with boxes you draw yourself.
- The dialog's buttons now stay at the foot of every pop-up sheet while a long list scrolls, so they cannot slip off a small screen.

### Things to know
- Boxes are placed from the text on the page, then fitted to what is actually drawn there. This is an estimate and can be a little off, so look over every page before you export. A letter or two may show beside a box, or a box may reach a little into a neighbouring word.
- Only text the page really contains is found. A scan or a photo of text has none, so it is not searched (the dialog says how many pages that applies to); draw a box on it by hand.
- As before, a page with a redaction is exported as a picture, so its text can no longer be selected or copied.
- The tests check the boxes against the real position of letters in four standard fonts, but not against every font a document might use.

## [1.8.4] - 2026-11-23

Fixes the home screen being wider than the smallest phones.

### Fixed
- On the smallest phones (320 pixels wide) the home screen was wider than the screen, so the page could be dragged sideways. The top bar's three words (What's new, Privacy, Appearance) did not fit beside the logo. On phones the bar now shows just the Appearance button, and Privacy has joined the links at the bottom of the home screen (the version number there already opens What's new).
- On those phones, while pages dropped onto the desk after you added a file, they briefly stuck out past the screen edge and made the page wobble sideways for about a second. Nothing can stick out sideways there any more.
- This corrects 1.8.3. That release said a failing browser test was measuring at the wrong moment and changed the test to wait. The test was right and the app was wrong: the two problems above were real. The test is strict again, and two new tests cover the home screen and the landing pages at 320, 360 and 390 pixels.

## [1.8.3] - 2026-11-23

A test change that turned out to be wrong; 1.8.4 corrects it.

### Fixed
- A browser test of the toolbar on a 320-pixel phone screen sometimes failed on GitHub for no real reason: it measured the page in the instant after the screen was resized, before the page had finished re-laying itself out. It now keeps measuring until the page settles. A toolbar that really sticks out still fails it. This stops the occasional failure emails; nothing changes in the app.

## [1.8.2] - 2026-11-23

Words only: the site now says plainly that Cornerfold is made with AI, and names who runs it.

### Changed
- Honesty about how Cornerfold is made. The About page, Check our claims, the privacy policy, the terms, the README and CONTRIBUTING now say plainly that Cornerfold is AI-coded (most of its code is written by Claude, an AI model from Anthropic, and reviewed and released by KnightShift Labs), and that it has not had an independent security audit. Check our claims has a new section on what its checks do not cover. The About page no longer says you never have to trust anything, and says the byte-for-byte build needs the same tool versions.
- The privacy policy and terms now name KnightShift Labs as the party responsible for the service.

## [1.8.1] - 2026-11-23

Fixes the automatic check of the live site; the app is unchanged.

### Fixed
- The automatic check of the live site no longer asks for new files before a release has finished going up. Asking early made the check fail, and could leave the site's cache holding a page where a script should be. It now waits for the home page to switch over first, and says which file differs if one does.

## [1.8.0] - 2026-11-23

Adds Redact, and published checksums so a download can be checked.

### Added
- Redact. In Fill and sign, choose Redact, click where the box should go, then drag its corner to cover what must be hidden. When you export, each redacted page becomes a picture with the box burned into the pixels, so the covered text is removed for good, not just hidden under a black shape. This applies to every export: merge, split, compress, page numbers, watermarks and saving pages as images. Redacted pages lose their selectable text, and saving text skips them.
- Every release is now published on GitHub with a `SHA256SUMS.txt` of every file in the built site, so a download can be checked against the site.
- A Source code link in the footer of every page.

### Changed
- Cornerfold is now free software under the GNU Affero General Public License (AGPL-3.0 or later). You may use, study, change and share it; if you run a changed version for others, you must share its source too. See LICENSE and CONTRIBUTING.md. Cornerfold itself is unchanged: it still works the same, and nothing about how your files are handled has changed.

## [1.7.0] - 2026-11-23

Stops very large pictures and long exports from freezing or crashing the tab.

### Fixed
- A picture or signature photo with an enormous pixel size (a "decompression bomb") could freeze or crash the tab. Cornerfold now reads the size from the file's header and refuses a picture over 150 megapixels with a clear message, before decoding it, and keeps the total being decoded at once within a safe limit. Other files added with it are still added.
- Signature photos are limited to 60 megapixels and 40 MB, with a plain message if one is too large.
- Saving many pages as images, or splitting into many parts, could run the browser out of memory while building the ZIP. Cornerfold now estimates the total as it goes and stops early with advice (fewer pages, lower detail, larger parts) instead of failing at the end.

- A new version could reload the page and wipe your undo history. If you had deleted every page, nothing looked open, so Cornerfold reloaded at once, and Undo was gone with it. It now only reloads unasked when nothing is open, nothing can be undone or redone, and no job is running.
- Choosing Later on the update notice left the update waiting with no way back to it. Cornerfold now watches your files: it reloads by itself once nothing is left to lose, and shows the notice again once you have closed every page.

### Security
- SECURITY.md now states that Cornerfold has no paid bug bounty, and that credit is offered instead. It also sets out testing rules: what is in scope, and what not to do.
- The browser test that holds Cornerfold to its privacy promise now also fails a request to itself that hides data in the path (for example `/collect/<data>`), and any request to a path the built site does not have. Before, it only looked at the query string.
- The PDF fuzz test now runs on every push with a fixed seed, and weekly with a random one. It fails on any stray error that comes from Cornerfold's own code. It used to ignore all of them.

## [1.6.0] - 2026-11-23

New versions arrive without a hard refresh, and the other pages now look like the app.

### Added
- A new version now reaches you without a hard refresh. When one is ready, Cornerfold reloads into it by itself if no files are open. If files are open, a small notice asks first, because a reload closes them: choose Reload now when you are ready, or Later.
- The site checks for a new version every half hour and whenever you come back to the tab.

### Changed
- About, What's new, Privacy, Check our claims and Terms now look like the app: the same type, colours and frosted bar, with a bar of links at the top of each page. They also follow what you chose in Appearance (theme, accent colour, desk), so nothing changes when you move between the app and these pages.
- Text on these pages meets WCAG AA contrast in every theme and accent colour, checked by an automatic test on each page.

### Fixed
- After a new version was released, the old one could keep showing until you hard-refreshed the page.

## [1.5.2] - 2026-11-23

Three small fixes, none of them visible in everyday use.

### Fixed
- The daily check of the live site could miss a script from another website on a page that also had a canonical link. It now reads each tag on its own, and also catches addresses without a scheme, srcset images and styles. New tests try to sneak such things past it.
- A signature photo's preview no longer leaves a small picture in memory every time the sheet redraws.
- If Cornerfold's PDF engine receives a message it cannot read, the job now stops with a clear message instead of waiting forever.
- Extract text now tells you which pages could not be read, instead of treating them as pages with no text.
- Signatures and form answers that nothing uses any more are now released, so long sessions use less memory.

### Notes
- Our browser tests now fail if the site sends anything to itself other than plain requests for its own files, such as a POST, a request with a body or a very long address. Before, anything to our own address was allowed.

## [1.5.1] - 2026-11-23

Switches off our host’s network error reports and tightens some wording.

### Changed
- Our host's network error reports, which asked your browser to send Cloudflare a short report when a page failed to load, are now switched off. The daily check of the live site fails if they ever come back, and the privacy policy and Check our claims say so.
- Check our claims: shorter, plainer wording, with the same meaning.

## [1.5.0] - 2026-11-23

Adds Appearance (themes, accents, desks, sizes) and a new look throughout.

### Added
- Appearance, a new panel with over a dozen choices: Light, Dark, Midnight (true black), Paper, or follow your device; seven accent colours; four desks (Graphite, Slate, Linen, Felt); bright, soft or warm paper; flat, soft or lifted page shadows; how chosen pages look (a folded corner, a tick or a ring); sharp, soft or round corners; compact, calm or airy spacing; how frosted the panels are; page size; text size; calm or no animation; higher contrast; keyboard hints; and an optional soft tick when a page lands.
- A page-size slider and keyboard reminders in a floating bar at the bottom of the screen.

### Changed
- A new look throughout. The toolbar floats over the pages as frosted glass, pages are sheets with layered shadows, buttons and switches have a physical feel, and menus show a coloured icon for each tool. Dark is now designed first and light is its equal.
- Chosen pages now show a folded corner, the Cornerfold mark, instead of turning yellow.
- The text is now your device's own system font where it has one, which on Apple devices is San Francisco.

### Notes
- Your choices are saved in your browser's storage on your device, and only when they differ from the defaults. They hold nothing about you or your files and are never sent anywhere. If you never open Appearance, nothing is stored.
- Text, buttons and controls meet WCAG AA contrast in every theme and accent colour, checked by an automatic test in each combination.

### Fixed
- The saved theme is applied before the page is drawn, so reloading never flashes the wrong one.

## [1.4.0] - 2026-11-13

Adds Fill and sign: forms, signatures, text, ticks and dates.

### Added
- Fill and sign, in the Tools menu. Fill in PDF forms right on the page: text boxes, tick boxes, radio buttons and dropdowns. When exporting, you can lock the answers in, so they can't be changed.
- Sign with a signature you draw with your finger, a mouse or a pen, type in a handwriting style, or take from a photo of your signature on paper, with the paper made see-through. Place it, move it, resize it, and reuse it on other pages.
- Add text, a tick, a cross or today's date anywhere: click where it should go, or, with the keyboard, add it and move it with the arrow keys.
- Everything you add stays with its page, so it is kept when you reorder, rotate or split pages, and it appears in every export. Undo takes it back.

### Notes
- A signature added this way is a picture of your signature, not a digital signature with a certificate. That is fine for most everyday forms, but some documents need a certified signature, such as Aadhaar eSign or a digital signature certificate in India. Cornerfold says so where you make one.
- Your signature is kept only in the open tab, and is gone when you close it. It is never saved or sent anywhere.
- For now, typed text, form answers and typed signatures can use Latin letters, numbers and common symbols. To sign in another script, draw your signature or use a photo of it.

### Fixed
- Filled form answers now look right in every PDF viewer, and stay when the answers are locked in.

## [1.3.2] - 2026-11-13

Adds the Check our claims page and a daily check of the live site.

### Added
- A Check our claims page: every promise Cornerfold makes, how it is kept, the automatic test that fails if it stops being true, and how you can check it yourself.
- A daily check of the live site, also run after every change: it builds the public source code and fails unless cornerfold.org serves exactly those files, loads nothing from any other website, and sends the right security headers.

### Changed
- Every page now tells anything between Cornerfold and you not to change it, so no one can add scripts on the way. Our hosting provider's analytics, which tried to add one, are switched off. Its script was always blocked by the site's security settings, and never recorded a visit.
- Other websites can no longer read Cornerfold's files.
- The privacy policy now covers our host's network error logging, saving pages as images or text, and California's privacy law.

### Fixed
- Moving a page with the keyboard is now announced to screen readers in plain words, such as “Picked up page 2 of 9” and “Page 2 dropped at position 5”. Before, they heard an internal code for the page, and the instructions for moving it were cut off as soon as it was picked up.

## [1.3.1] - 2026-11-13

Fixes Save as images on the live site, and clearer messages.

### Fixed
- Save as images failed on cornerfold.org: the site's own security settings, which block a page from fetching data, stopped one step of it. It now works. Found by new tests that run Cornerfold in a real browser under the site's real security settings.

### Changed
- After a wrong password, the password window stays open while the password is checked, then says it was wrong, instead of closing and opening again. When several locked files are added together, each file's tries now finish before the next file is asked about.
- Files that can't be used are named in the message, such as “notes.txt isn’t a PDF or an image.”, instead of “That file isn’t a PDF or an image.”

## [1.3.0] - 2026-11-13

Adds the Tools menu, page selection by number, and duplicate, reverse and blank pages.

### Added
- A Tools menu, which holds everything below. On phones it opens from the bottom of the screen.
- Select pages by typing their numbers, such as 1-3, 7, 10- (a number then a dash means “to the end”), or pick odd pages, even pages or every Nth page. Invert the selection in one tap.
- Duplicate pages, reverse the page order (or only the selected pages), and insert a blank page the same size as the page next to it.
- Find blank pages: Cornerfold looks for empty pages, such as the backs of scanned sheets, and selects them so you can check them before deleting.
- Split by ranges (each range you type becomes its own PDF), every N pages, or by size (as many pages in each PDF as fit under a size you choose, such as 5 MB).
- Page size for photos: place photos on A4 or Letter pages, with a margin, turned to suit each photo or all the same way. PDF pages are not changed.
- WebP, AVIF, GIF and BMP images can be added. Images without see-through parts are stored as JPEG, which keeps PDFs small. An animated GIF gives its first frame.
- A large preview of any page: tap the enlarge button on a page, then zoom in and move between pages, with the arrow keys on a keyboard.
- Save pages as images: JPG or PNG, at screen, standard or print detail. One page saves as an image; several come together in a ZIP.
- Extract text: copy the words on the pages, or save them as a text file. Scans and photos have no text to extract, and Cornerfold says which pages those are.
- Page numbers: six positions, four styles, any starting number, and the option to leave a cover page unnumbered. On turned pages they still sit where you chose, reading upright.
- Watermarks: see-through text across each page, diagonal or straight, in three strengths. For now they can use Latin letters, numbers and common symbols only.
- Page numbers and watermarks are added to the exported copy. Your pages in Cornerfold stay as they are.

### Changed
- On phones, Compress and Split into single pages are in the Tools menu, and while pages are selected the toolbar shows only what you can do with them, so everything fits on the screen.

### Fixed
- On phones the toolbar was wider than the screen, so the page could scroll sideways, especially with pages selected. It now fits on screens from 320 pixels wide.
- See-through parts of images showed as black in page thumbnails. They now show as white, as they appear in the exported PDF.

## [1.2.1] - 2026-11-07

Fixes memory use when compressing or adding many files.

### Fixed
- Compressing a long scanned document no longer uses more memory with every page. In our tests, a 24-page scan took the browser from about 430 MB to over 1.4 GB, and it held on to it afterwards, which could crash the tab on a phone. Now it stays under 1 GB, and adding pages barely changes it. The compressed result is exactly the same as before.
- Adding many files at once no longer reads them all at the same time, which could use a lot of memory. They are read a few at a time, and the pages still appear in the order you added the files.
- After a compression fails (for example, when the browser runs short of memory), trying again now works, instead of repeating the same failure.
- Merging two copies of the same form, such as two applicants’ forms, no longer links their fields. The later copy’s fields are numbered (name, name_2), so typing in one no longer changes the other.

## [1.2.0] - 2026-11-06

Password-protected and restricted PDFs can now be opened.

### Added
- Password-protected PDFs can now be opened. When you add one, Cornerfold asks for its password, opens a copy on your device, and from then on it works like any other file: merge, rearrange, split, rotate, compress. The password is used only on your device to open the file, and is never stored or sent. The copy, and anything you export from it, has no password and none of the original’s editing or printing restrictions.
- PDFs that open without a password but restrict editing or printing, which is common for bank statements, can now be worked on too. Cornerfold asks first, then makes an editable copy. Only use this for documents you’re allowed to change.

### Changed
- PDFs that are encrypted but restrict nothing now open without any message. Before, they were refused as “restricted”.
- Privacy policy and terms: explain how passwords and restrictions are handled, and that you are responsible for having the right to open the documents you unlock.

## [1.1.11] - 2026-11-06

Photos turned into PDFs no longer carry their camera and location details.

### Security
- Photos you turn into PDFs no longer carry their hidden details into the PDF: the camera or phone model, the date and time, and the GPS location where the picture was taken. For JPEGs the details are removed without re-encoding, so the picture’s quality is unchanged. PDFs you made with earlier versions from such photos may still contain that information.

### Changed
- Privacy policy: says exactly what happens to a photo’s hidden details.

## [1.1.10] - 2026-11-06

Adds Report a problem, and compressing leaves a file alone if it already fits.

### Added
- A “Report a problem” link, on the home screen and in the privacy badge. It opens a draft email to hello@cornerfold.org with Cornerfold’s version and your browser’s name filled in. You can edit or delete anything, and nothing is sent unless you press send.

### Changed
- Compressing with a size limit now leaves a PDF exactly as it is when it already fits under the limit, instead of re-encoding its images for no reason.
- The size-limit option now says “High quality that fits the limit”, because the search is a close approximation rather than a guaranteed best.
- Privacy policy: explains what the “Report a problem” draft contains.
- Release history: the 1.1.0 notes now describe the security policy precisely: inline scripts and inline style blocks are blocked.

### Fixed
- Compression now leaves alone any image saved in an unusual internal encoding it doesn’t fully understand, instead of processing it on a guess.

## [1.1.9] - 2026-11-05

Protects against a PDF that claims to hold an enormous image.

### Security
- Compressing a PDF that claims to contain an enormous image no longer risks using up your device’s memory. Such images are now skipped, and no file can make Cornerfold unpack more data than its image declares.

### Changed
- Release history: the 1.0.0 notes now describe the security policy the same way the privacy policy does.

## [1.1.8] - 2026-11-02

The source code is now public, with a security policy.

### Added
- Cornerfold’s source code is now public on GitHub, so anyone can check exactly what it does with files.

### Changed
- Privacy policy: the “Check it yourself” section now points to the source code. The policy’s “Last updated” date also now reflects the wording change made in 1.1.6.

### Security
- A published security policy explains how to report a vulnerability privately, through GitHub or security@cornerfold.org, and security.txt now links to it.

## [1.1.7] - 2026-11-01

Removes one header the site sent; nothing about your files changed.

### Removed
- The site no longer sends the `X-Robots-Tag: noai, noimageai` header. Nothing about how Cornerfold handles your files has changed.

## [1.1.6] - 2026-11-01

Privacy policy wording only.

### Changed
- Privacy policy: describes more precisely what the site’s security policy protects against, and that the first safeguard is Cornerfold’s own code never sending files anywhere.

## [1.1.5] - 2026-11-01

Phones and tablets get the stack of pages on the home screen.

### Changed
- Phones and tablets now show the stack of pages on the home screen, with its landing animation. On phones it sits above the headline, sized so the Choose files button stays on screen even on small phones; tablets in portrait use the same layout with a larger stack.
- On touch screens, the pages fan out when you press them, and sit slightly apart at rest.
- The privacy points line up as a tidy two-by-two grid at every screen size.
- The keyboard hint is hidden on touch screens, where it doesn’t apply.

## [1.1.4] - 2026-10-31

Fixes the custom size box misreading “5 5”.

### Fixed
- The custom size box no longer reads “5 5” as 55 KB; it asks for a proper size instead. Found by the new automated tests.

## [1.1.3] - 2026-10-31

Warns about signed PDFs, and keeps merged forms fillable.

### Added
- A warning when you add a digitally signed PDF: any change, even compressing, makes the signature invalid, though the pages look the same.

### Fixed
- Fillable forms stay fillable after merging. Before, the fields still showed but could no longer be edited.
- A file that’s damaged in a way Cornerfold can’t repair now gets a readable message at export, not a technical error.
- If Cornerfold is updated while you have it open, it keeps working instead of failing to read new files, and tells you plainly if a reload is needed.
- Clearer messages when a file can’t be added: iPhone photos (HEIC) the browser can’t open, PDFs that need a password, PDFs with editing restrictions such as many bank statements, and empty files.
- The custom size box now understands sizes typed like “1,000 KB” or “1.5mb”, and explains what’s wrong instead of silently doing nothing.
- Memory used by files you’ve deleted, and can no longer undo, is now freed, so long sessions stay fast.

### Changed
- About page: describes precisely what Cornerfold does and doesn’t have, rather than claiming no system exists at all.
- Privacy policy: states that forwarded email arrives in Gmail and how long we keep it; lists exactly which document information exported PDFs keep and lose; and explains when India’s DPDP Act rights take effect.
- Terms: lists the browsers Cornerfold supports.

## [1.1.2] - 2026-10-31

Adds the About page and sharper privacy wording.

### Added
- An About page: why Cornerfold exists, how it works without seeing your files, and who makes it.

### Changed
- Privacy policy, made more precise: Cornerfold itself collects nothing, and the policy now states plainly the two limited exceptions, technical details seen by our host and any email you send us.
- Privacy policy: the rights section now reflects that the only personal data we hold is email you’ve sent us.
- Privacy policy: a new Security section with how to report vulnerabilities.

## [1.1.1] - 2026-10-31

Cornerfold moves to cornerfold.org.

### Changed
- Cornerfold has its own address: cornerfold.org.
- Contact address is now hello@cornerfold.org.
- Privacy policy: explains that email to cornerfold.org is forwarded by Cloudflare.

### Security
- Added a security.txt file, so anyone who finds a vulnerability knows how to report it: security@cornerfold.org.

## [1.1.0] - 2026-10-31

Adds Compress, including fitting under a size limit.

### Added
- Compress PDFs. Choose Light, Balanced or Smallest and see each one’s exact size before you download, not a guess.
- Fit under a size limit: pick 100 KB, 200 KB, 500 KB, 1 MB, 2 MB or type your own, and Cornerfold finds the best quality that fits. Useful for forms and portals with upload limits.
- Compress works on whatever is on the page, so you can merge, rearrange and compress in one go.
- Compressing a single, unedited PDF keeps its bookmarks and form fields.

### Changed
- Privacy, front and centre. The home screen now says plainly what Cornerfold is: PDF tools that never see your files.
- While you work, a badge shows that your files are on this device. Lose your connection and it tells you you’re offline, with everything still working.
- Shared links now show a proper preview card in WhatsApp, LinkedIn and other apps.
- About half as much code to download before the app appears, so it opens faster, especially on mobile data.
- The first export after adding files starts instantly; the PDF engine now warms up in the background.

### Security
- Stricter security policy: the app can’t load anything from other websites, and can’t run inline scripts or inline style blocks, and can’t use embedded data URLs.
- Privacy policy: explains what happens if you email us, and how to check for yourself that files never leave your device.

## [1.0.1] - 2026-10-31

Adds the terms, the licences page and the version number.

### Added
- Terms of use.
- Open-source licenses page listing every third-party package Cornerfold ships with, generated on every build.
- The current version number, with links to the terms, licenses and contact, at the bottom of the home screen.

### Changed
- Privacy policy: explains how browser “Do Not Track” and Global Privacy Control signals are handled, and covers the UK GDPR alongside the EU GDPR and India’s DPDP Act.

## [1.0.0] - 2026-10-31

The first release: merge, split, reorder, rotate and delete pages, and turn images into PDFs.

First public release.

### Added
- One workspace for merging, splitting, reordering, rotating and deleting pages, and for turning images into PDFs.
- Export everything or only the pages you select; split pages into separate PDFs, downloaded together as a zip.
- Drag to reorder, Shift-click to select a range, keyboard shortcuts, and undo and redo for every edit.
- Paste screenshots and images straight onto the page.
- Phone photos are placed upright automatically.
- Works offline after the first visit, and can be installed as an app.
- Privacy policy and this release history.

### Security
- All processing happens on your device. Files are never uploaded, and the site's security policy blocks the usual ways a page reaches other websites.
- Exported PDFs carry no author, creator or producer metadata.
