// Every tool that has a page of its own: its address, name and words. Plain data, with no code from the app, so the
// build can read it too: it writes one HTML page per entry, with that page's title and description (vite.config.ts).
// src/lib/routes.ts adds what each one opens; tests/routes.test.ts keeps the rest of the site in step with this list.

export type Group = 'Organise' | 'Edit and sign' | 'Shrink and secure' | 'Convert' | 'Read and compare'
export const GROUPS: Group[] = ['Organise', 'Edit and sign', 'Shrink and secure', 'Convert', 'Read and compare']

export interface ToolPage {
  path: string
  /** The tool's name, as in the list of tools. */
  name: string
  /** One line under the name: what it does. */
  blurb: string
  group: Group
  /** The headline of its page. */
  heading: string
  /** The line shown on its page saying what to do. */
  hint: string
  /** The page title, for tabs, bookmarks and search results. */
  title: string
}

/** The words search results and link previews show under the title. */
export const describe = (page: ToolPage) => `${page.blurb} Free, and it works on your device: nothing is uploaded, with no account and no ads.`

export const TOOL_PAGES: ToolPage[] = [
  {
    path: '/merge',
    name: 'Merge PDFs',
    blurb: 'Join PDFs, photos and Office files into one, in the order you choose.',
    group: 'Organise',
    heading: 'Merge PDFs without uploading them.',
    title: 'Merge PDFs on your device',
    hint: 'Choose two or more files. Drag the pages into the order you want, then export.',
  },
  {
    path: '/split',
    name: 'Split a PDF',
    blurb: 'By page ranges, by size, or into single pages.',
    group: 'Organise',
    heading: 'Split a PDF without uploading it.',
    title: 'Split a PDF on your device',
    hint: 'Choose a file, then split it by page or range.',
  },
  {
    path: '/organise',
    name: 'Organise pages',
    blurb: 'Drag pages into order, and delete the ones you don’t need.',
    group: 'Organise',
    heading: 'Rearrange and delete PDF pages on your device.',
    title: 'Organise PDF pages on your device',
    hint: 'Choose a file. Drag pages to reorder them, select pages and press Delete to remove them, then export.',
  },
  {
    path: '/rotate',
    name: 'Rotate pages',
    blurb: 'Turn some pages or all of them, a quarter at a time.',
    group: 'Organise',
    heading: 'Rotate PDF pages on your device.',
    title: 'Rotate PDF pages on your device',
    hint: 'Choose a file. Select the pages to turn (or none, for all of them) and press R or the rotate button, then export.',
  },
  {
    path: '/remove-blank-pages',
    name: 'Remove blank pages',
    blurb: 'Finds empty pages and selects them for you to check.',
    group: 'Organise',
    heading: 'Find and remove blank pages on your device.',
    title: 'Remove blank pages from a PDF on your device',
    hint: 'Choose a file. Blank pages are selected for you to check; press Delete to remove them, then export.',
  },
  {
    path: '/crop',
    name: 'Trim or resize pages',
    blurb: 'Cut white margins, or fit pages to A4, Letter and more.',
    group: 'Organise',
    heading: 'Trim margins and resize PDF pages on your device.',
    title: 'Crop and resize PDF pages on your device',
    hint: 'Choose a file, then trim its margins or pick a page size.',
  },
  {
    path: '/pages-per-sheet',
    name: 'Pages per sheet',
    blurb: 'Put 2, 4, 6 or 9 pages on a sheet, or make a booklet to fold.',
    group: 'Organise',
    heading: 'Print several PDF pages on one sheet.',
    title: 'Print several PDF pages per sheet on your device',
    hint: 'Choose a PDF, then how many pages go on each sheet.',
  },
  {
    path: '/sign',
    name: 'Fill and sign',
    blurb: 'Fill in forms, add your signature, text, ticks and dates.',
    group: 'Edit and sign',
    heading: 'Fill in and sign a PDF without uploading it.',
    title: 'Sign a PDF on your device',
    hint: 'Choose a file, then draw or type your signature.',
  },
  {
    path: '/request-signatures',
    name: 'Ask for signatures',
    blurb: 'Mark where each person signs, then send them the file your own way.',
    group: 'Edit and sign',
    heading: 'Get a PDF signed by others without uploading it.',
    title: 'Ask others to sign a PDF, prepared on your device',
    hint: 'Choose a PDF, say who signs, and click on the page where they should.',
  },
  {
    path: '/digital-signature',
    name: 'Digital signature',
    blurb: 'Sign with your own certificate (.p12 or .pfx), so that any later change shows.',
    group: 'Edit and sign',
    heading: 'Sign a PDF with a certificate without uploading either.',
    title: 'Digitally sign a PDF with a certificate on your device',
    hint: 'Choose a PDF, then your certificate file. Neither leaves your device.',
  },
  {
    path: '/edit-text',
    name: 'Edit text',
    blurb: 'Correct a word or an amount in the page itself, move lines, or change how they look.',
    group: 'Edit and sign',
    heading: 'Edit the text in a PDF without uploading it.',
    title: 'Edit PDF text on your device',
    hint: 'Choose a PDF, then click the line to change, or drag it somewhere else.',
  },
  {
    path: '/make-form',
    name: 'Make a form',
    blurb: 'Turn a PDF into a form people can fill in: it finds the blanks for you.',
    group: 'Edit and sign',
    heading: 'Make a fillable PDF form without uploading it.',
    title: 'Make a fillable PDF form on your device',
    hint: 'Choose a PDF, then find its blanks or place the fields yourself.',
  },
  {
    path: '/add-text',
    name: 'Add text and shapes',
    blurb: 'Put text, pictures, boxes, arrows and notes on a page, in any colour.',
    group: 'Edit and sign',
    heading: 'Add text, pictures and shapes to a PDF without uploading it.',
    title: 'Add text, pictures and shapes to a PDF on your device',
    hint: 'Choose a file, then pick Text, Picture, Arrow or another and click on the page.',
  },
  {
    path: '/highlight',
    name: 'Highlight and draw',
    blurb: 'Mark up a PDF: highlight text, draw on it, point things out, leave notes.',
    group: 'Edit and sign',
    heading: 'Highlight and mark up a PDF without uploading it.',
    title: 'Highlight and draw on a PDF on your device',
    hint: 'Choose a file, then pick Highlight, Draw or Outline and drag across the page.',
  },
  {
    path: '/redact',
    name: 'Redact',
    blurb: 'Black out text and areas for good, not just cover them.',
    group: 'Edit and sign',
    heading: 'Redact a PDF without uploading it.',
    title: 'Redact a PDF on your device',
    hint: 'Choose a file, then black out what must not be seen.',
  },
  {
    path: '/mask-aadhaar',
    name: 'Hide personal numbers',
    blurb: 'Finds Aadhaar, PAN, phone and card numbers, and blacks them out.',
    group: 'Edit and sign',
    heading: 'Mask Aadhaar and other personal numbers without uploading them.',
    title: 'Mask Aadhaar and personal numbers on your device',
    hint: 'Choose a file. Check the numbers it finds, then cover the ones that must not be seen.',
  },
  {
    path: '/page-numbers',
    name: 'Add page numbers',
    blurb: 'Numbers where you want them, in your style or your own words.',
    group: 'Edit and sign',
    heading: 'Add page numbers to a PDF on your device.',
    title: 'Add page numbers to a PDF on your device',
    hint: 'Choose a file, then pick where the numbers go.',
  },
  {
    path: '/header-footer',
    name: 'Header and footer',
    blurb: 'Your own text at the top and bottom, with the date or file name.',
    group: 'Edit and sign',
    heading: 'Add a header and footer to a PDF on your device.',
    title: 'Add a header and footer to a PDF on your device',
    hint: 'Choose a file, then type what goes along the top and bottom.',
  },
  {
    path: '/watermark',
    name: 'Add a watermark',
    blurb: 'Words such as DRAFT, or your logo, on every page.',
    group: 'Edit and sign',
    heading: 'Watermark a PDF without uploading it.',
    title: 'Watermark a PDF on your device',
    hint: 'Choose a file, then type the words or pick a picture, and place it.',
  },
  {
    path: '/metadata',
    name: 'Edit document details',
    blurb: 'Set or clear the title, author, subject and keywords.',
    group: 'Edit and sign',
    heading: 'Edit a PDF’s title, author and keywords on your device.',
    title: 'Edit PDF details on your device',
    hint: 'Choose a file, then change its title, author, subject or keywords.',
  },
  {
    path: '/compress',
    name: 'Compress a PDF',
    blurb: 'Make it smaller to email or upload, at the quality you pick.',
    group: 'Shrink and secure',
    heading: 'Compress a PDF without uploading it.',
    title: 'Compress a PDF on your device',
    hint: 'Choose a file, then pick a size.',
  },
  {
    path: '/protect',
    name: 'Password-protect',
    blurb: 'Lock a PDF so it needs a password to open.',
    group: 'Shrink and secure',
    heading: 'Password-protect a PDF on your device.',
    title: 'Password-protect a PDF on your device',
    hint: 'Choose a file, then set a password.',
  },
  {
    path: '/unlock',
    name: 'Unlock a PDF',
    blurb: 'Remove the password from a PDF you have the password for.',
    group: 'Shrink and secure',
    heading: 'Unlock a PDF on your device.',
    title: 'Remove a password from a PDF on your device',
    hint: 'Choose the locked PDF and type its password. Exporting saves a copy that opens without one.',
  },
  {
    path: '/repair',
    name: 'Repair a PDF',
    blurb: 'Opens PDFs that are damaged or cut short, and saves the pages it can.',
    group: 'Shrink and secure',
    heading: 'Repair a damaged PDF without uploading it.',
    title: 'Repair a damaged PDF on your device',
    hint: 'Choose the damaged file. If it can be repaired, its pages open here, ready to export.',
  },
  {
    path: '/word-to-pdf',
    name: 'Word to PDF',
    blurb: 'Turn .docx files into PDFs, with their layout, tables and pictures kept.',
    group: 'Convert',
    heading: 'Turn Word files into PDFs on your device.',
    title: 'Convert Word to PDF on your device',
    hint: 'Choose one or more .docx files. Export when the pages look right.',
  },
  {
    path: '/excel-to-pdf',
    name: 'Excel to PDF',
    blurb: 'Print sheets to PDF, with charts, colours and page setup kept.',
    group: 'Convert',
    heading: 'Turn Excel sheets into PDFs without uploading them.',
    title: 'Convert Excel to PDF on your device',
    hint: 'Choose one or more .xlsx files. Each sheet starts on a page of its own; export when it looks right.',
  },
  {
    path: '/ppt-to-pdf',
    name: 'PowerPoint to PDF',
    blurb: 'One page per slide, with shapes, charts and pictures in place.',
    group: 'Convert',
    heading: 'Turn slides into a PDF without uploading them.',
    title: 'Convert PowerPoint to PDF on your device',
    hint: 'Choose one or more .pptx files, then export.',
  },
  {
    path: '/web-page-to-pdf',
    name: 'Web page to PDF',
    blurb: 'A saved page as a clean document: its words, tables and pictures.',
    group: 'Convert',
    heading: 'Turn saved web pages into PDFs on your device.',
    title: 'Convert saved web pages to PDF on your device',
    hint: 'In your browser, save the page (as “Single file”, or .mhtml, to keep its pictures), then choose it here.',
  },
  {
    path: '/heic-to-pdf',
    name: 'HEIC to PDF',
    blurb: 'iPhone photos into one PDF, on any computer or phone.',
    group: 'Convert',
    heading: 'Turn iPhone photos into a PDF on your device.',
    title: 'Convert HEIC photos to PDF on your device',
    hint: 'Choose your photos (.heic, or any other kind). Drag them into order, then export.',
  },
  {
    path: '/jpg-to-pdf',
    name: 'Photos to PDF',
    blurb: 'JPG, PNG, WebP and other photos and screenshots into one PDF.',
    group: 'Convert',
    heading: 'Turn photos into a PDF on your device.',
    title: 'Convert JPG and photos to PDF on your device',
    hint: 'Choose your photos. Drag them into order, then export.',
  },
  {
    path: '/pdf-to-jpg',
    name: 'PDF to images',
    blurb: 'Save each page as a JPG or PNG picture.',
    group: 'Convert',
    heading: 'Turn PDF pages into images on your device.',
    title: 'Convert PDF to JPG or PNG on your device',
    hint: 'Choose a file, then pick JPG or PNG.',
  },
  {
    path: '/pdf-to-text',
    name: 'PDF to text',
    blurb: 'Copy or save the words in a PDF as plain text.',
    group: 'Convert',
    heading: 'Get the text out of a PDF on your device.',
    title: 'Convert PDF to text on your device',
    hint: 'Choose a file, then copy or save its text.',
  },
  {
    path: '/pdf-to-word',
    name: 'PDF to Word',
    blurb: 'Turn a PDF into a Word document you can edit.',
    group: 'Convert',
    heading: 'Turn a PDF into Word without uploading it.',
    title: 'PDF to Word on your device',
    hint: 'Choose a PDF, then save it as a Word document.',
  },
  {
    path: '/pdf-to-excel',
    name: 'PDF to Excel',
    blurb: 'Put a PDF’s tables into an Excel workbook.',
    group: 'Convert',
    heading: 'Turn a PDF’s tables into Excel without uploading them.',
    title: 'PDF to Excel on your device',
    hint: 'Choose a PDF with tables in it, such as a bank statement.',
  },
  {
    path: '/pdf-to-powerpoint',
    name: 'PDF to PowerPoint',
    blurb: 'A slide for each page, with its text, tables and pictures as parts you can edit.',
    group: 'Convert',
    heading: 'Turn a PDF into PowerPoint without uploading it.',
    title: 'PDF to PowerPoint on your device',
    hint: 'Choose a PDF to turn into slides.',
  },
  {
    path: '/pdf-to-pdfa',
    name: 'PDF to PDF/A',
    blurb: 'A PDF with its fonts and colours inside it, made to be kept for years.',
    group: 'Convert',
    heading: 'Turn a PDF into PDF/A without uploading it.',
    title: 'PDF to PDF/A on your device',
    hint: 'Choose a PDF to save for archiving.',
  },
  {
    path: '/pdf-to-markdown',
    name: 'PDF to Markdown',
    blurb: 'Save a PDF’s words with headings, lists and tables kept.',
    group: 'Convert',
    heading: 'Turn a PDF into Markdown on your device.',
    title: 'PDF to Markdown on your device',
    hint: 'Choose a PDF, then copy its Markdown or save it as a file.',
  },
  {
    path: '/extract-images',
    name: 'Extract pictures',
    blurb: 'Save the photos and images stored inside a PDF.',
    group: 'Convert',
    heading: 'Save the pictures inside a PDF on your device.',
    title: 'Extract images from a PDF on your device',
    hint: 'Choose a file, then pick the pictures to save.',
  },
  {
    path: '/scan',
    name: 'Scan with camera',
    blurb: 'Point your camera at paper: it finds each page, flattens it and makes a PDF.',
    group: 'Read and compare',
    heading: 'Scan paper into a PDF on your device.',
    title: 'Scan documents to PDF on your device',
    hint: 'Hold the camera over a page and keep still. It takes the picture itself, then waits for the next page.',
  },
  {
    path: '/ocr',
    name: 'Read text in scans',
    blurb: 'OCR: makes scanned pages and photos searchable and copyable.',
    group: 'Read and compare',
    heading: 'Read the text in scanned PDFs on your device.',
    title: 'Read text in scanned PDFs on your device',
    hint: 'Choose a scanned PDF or photos, and the text is recognised on your device.',
  },
  {
    path: '/clean-scans',
    name: 'Clean up scans',
    blurb: 'Straighten crooked scans, whiten grey paper and clear dark edges.',
    group: 'Read and compare',
    heading: 'Clean up scanned PDFs without uploading them.',
    title: 'Clean up scanned PDFs on your device',
    hint: 'Choose a scanned PDF or photos of paper, and see them before and after.',
  },
  {
    path: '/flatten-photo',
    name: 'Flatten a photo',
    blurb: 'Turn a photo of a page, taken at an angle, into a flat page.',
    group: 'Read and compare',
    heading: 'Turn a photo of a page into a flat scan.',
    title: 'Turn a photo of a page into a scan on your device',
    hint: 'Choose photos of pages, and check the corners.',
  },
  {
    path: '/compare',
    name: 'Compare two PDFs',
    blurb: 'See what changed between two versions, page by page.',
    group: 'Read and compare',
    heading: 'Compare two PDFs without uploading them.',
    title: 'Compare two PDFs on your device',
    hint: 'Choose the old and new versions, then see what changed.',
  },
  {
    path: '/check-signatures',
    name: 'Check signatures',
    blurb: 'See who digitally signed a PDF, and if it was changed since.',
    group: 'Read and compare',
    heading: 'Check the digital signatures in a PDF without uploading it.',
    title: 'Check the digital signatures in a PDF on your device',
    hint: 'Choose a signed PDF to see who signed it and if it was changed since.',
  },
]

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The start page's HTML, made into one tool's page: its own title, description, address and words for search engines. */
export function toolPageHtml(html: string, page: ToolPage) {
  const url = `https://cornerfold.org${page.path}`
  const title = `${page.title} | Cornerfold`
  const swap = (from: RegExp, to: string) => {
    if (!from.test(html)) throw new Error(`Tool page ${page.path}: index.html has no ${from}`)
    html = html.replace(from, to)
  }
  swap(/<title>[^<]*<\/title>/, `<title>${escape(title)}</title>`)
  swap(/(<meta name="description" content=")[^"]*/, `$1${escape(describe(page))}`)
  swap(/(<meta property="og:title" content=")[^"]*/, `$1${escape(title)}`)
  swap(/(<meta property="og:description" content=")[^"]*/, `$1${escape(describe(page))}`)
  swap(/(<meta property="og:url" content=")[^"]*/, `$1${url}`)
  swap(/(<link rel="canonical" href=")[^"]*/, `$1${url}`)
  swap(/(<noscript>\s*<main>\s*<h1>)[^<]*(<\/h1>\s*<p>)/, `$1${escape(page.heading)}</h1>\n        <p>${escape(page.blurb)}</p>\n        <p>`)
  return html
}

