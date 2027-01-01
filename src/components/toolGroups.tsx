// What can be done to the pages that are open, in the same groups as the start page's list of tools. The Tools menu
// (phones and tablets) and the tool rail (wider screens) both show this list. Organising comes last here, unlike on
// the start page: with the pages open it is mostly done on the pages themselves (drag, select, R, Delete), so the
// tools that can't be found that way come first, where a short screen still shows them.
import type { ComponentType } from 'react'
import { splitPages } from '../lib/actions'
import { describePaper } from '../lib/paper'
import { duplicateSelected, insertBlankPage, reverseOrder, selectBlankPages } from '../lib/pageTools'
import { usePrefs } from '../lib/prefs'
import { routeFor } from '../lib/routes'
import { useStore } from '../lib/store'
import type { Group } from '../lib/toolPages'
import { GROUP_COLOR } from './ToolList'
import {
  ArrowDownUp,
  Camera,
  Crop,
  CopyPlus,
  Droplets,
  FileImage,
  ArchiveBox,
  FileSlides,
  FileTable,
  FileWord,
  FilePlus2,
  FlipVertical2,
  GitCompareArrows,
  Hash,
  Highlighter,
  ImageDown,
  ListChecks,
  Lock,
  Mask,
  Palette,
  PanelTop,
  Redact,
  Ruler,
  Flatten,
  EditText,
  FormFields,
  Sheets,
  ScanClean,
  ScanSearch,
  ScanText,
  Scissors,
  Shrink,
  Signature,
  SquareSplitHorizontal,
  Tag,
  Type,
  AskSign,
  Seal,
  SealCheck,
  TextShapes,
} from './icons'

export interface ToolItem {
  icon: ComponentType<{ className?: string }>
  label: string
  hint?: string
  /** Other words someone might search for. */
  keywords?: string
  disabled?: boolean
  run: () => void
}

export interface ToolGroup {
  name: Group | 'Appearance'
  color: string
  /** Only in the Tools menu on phones, where the toolbar has no room for it. */
  menuOnly?: boolean
  items: ToolItem[]
}

const openSign = () => {
  const st = useStore.getState()
  useStore.setState({ tool: 'sign', previewPage: st.pages.find((p) => st.selected.has(p.id))?.id ?? st.pages[0]?.id ?? null })
}

export function useToolGroups(): ToolGroup[] {
  const selected = useStore((s) => s.selected.size)
  const busy = useStore((s) => !!s.busy)
  const openTool = useStore((s) => s.openTool)
  const invert = useStore((s) => s.invertSelection)
  const paper = useStore((s) => s.paper)
  const pagesCount = useStore((s) => s.pages.length)
  const details = useStore((s) => s.details)

  return [
    {
      name: 'Edit and sign',
      color: GROUP_COLOR['Edit and sign'],
      items: [
        { icon: Signature, label: 'Fill and sign…', hint: 'Forms, signatures, text and ticks', keywords: 'signature form write date', run: openSign },
        { icon: AskSign, label: 'Ask for signatures…', hint: 'Places for each person to sign', keywords: 'request signature send sign others several people signers esign contract initials recipient', run: () => routeFor('/request-signatures')?.open?.() },
        { icon: Seal, label: 'Digital signature…', hint: 'With your certificate (.p12, .pfx)', keywords: 'certificate certified digital sign p12 pfx dsc pkcs cryptographic esign pades seal e-signature', run: () => openTool('certify') },
        { icon: EditText, label: 'Edit text…', hint: 'Change, move or restyle the words on a page', keywords: 'change correct fix typo existing words rewrite edit pdf date name amount replace move font size colour color bold italic delete line paragraph', run: () => routeFor('/edit-text')?.open?.() },
        { icon: FormFields, label: 'Make a form…', hint: 'Boxes others can type in, tick and sign', keywords: 'fillable form field fields text box checkbox radio dropdown create acroform blanks interactive', run: () => routeFor('/make-form')?.open?.() },
        { icon: TextShapes, label: 'Add text and shapes…', hint: 'Text, pictures, boxes, arrows and notes', keywords: 'edit pdf annotate insert image picture logo photo textbox rectangle circle line arrow comment note sticky draw', run: openSign },
        { icon: Highlighter, label: 'Highlight and draw…', hint: 'Mark up text, draw, leave notes', keywords: 'annotate annotation markup review pen highlighter comment note sticky', run: openSign },
        { icon: Redact, label: 'Redact…', hint: 'Black out text and areas for good', keywords: 'black out hide remove censor', run: () => routeFor('/redact')?.open?.() },
        { icon: Mask, label: 'Hide personal numbers…', hint: 'Finds Aadhaar, PAN, phone, card numbers', keywords: 'mask aadhar aadhaar pan card uidai phone email upi account bank iban ssn passport qr privacy anonymise anonymize sensitive pii redact', run: () => routeFor('/mask-aadhaar')?.open?.() },
        { icon: Hash, label: 'Page numbers…', keywords: 'number', run: () => openTool('numbers') },
        { icon: PanelTop, label: 'Header and footer…', hint: 'Your own text, the date, the file name', keywords: 'top bottom date title', run: () => openTool('bands') },
        { icon: Droplets, label: 'Watermark…', keywords: 'stamp draft confidential', run: () => openTool('watermark') },
        { icon: Tag, label: 'Document details…', hint: details ? 'On: added to every export' : 'Title, author, subject, keywords', keywords: 'metadata properties', run: () => openTool('details') },
      ],
    },
    {
      name: 'Read and compare',
      color: GROUP_COLOR['Read and compare'],
      items: [
        { icon: Camera, label: 'Scan with camera…', hint: 'Adds paper pages to these', keywords: 'camscanner scanner photo phone paper document id card aadhaar book capture picture add', disabled: busy, run: () => openTool('scan') },
        { icon: ScanText, label: 'Read text in scans…', hint: 'OCR: makes scanned pages searchable', keywords: 'ocr recognise recognize scan searchable', run: () => openTool('ocr') },
        { icon: ScanClean, label: 'Clean up scans…', hint: 'Straighten, whiten, clear dark edges', keywords: 'deskew crooked tilt shadow grey gray black white photo paper contrast', run: () => openTool('clean') },
        { icon: Flatten, label: 'Flatten a photo…', hint: 'A page photographed at an angle', keywords: 'scan camera phone perspective straighten corners crop paper scanner', run: () => openTool('flatten') },
        { icon: GitCompareArrows, label: 'Compare two PDFs…', hint: 'What changed between versions', keywords: 'diff difference changes versions', run: () => openTool('compare') },
        { icon: SealCheck, label: 'Check signatures…', hint: 'Who signed, and if it changed since', keywords: 'verify validate digital signature certificate signed valid tampered', run: () => openTool('signatures') },
      ],
    },
    {
      name: 'Convert',
      color: GROUP_COLOR.Convert,
      items: [
        { icon: FileWord, label: 'Save as Word…', hint: 'A document you can edit', keywords: 'docx doc word convert edit export office', run: () => openTool('word') },
        { icon: FileTable, label: 'Save as Excel…', hint: 'The tables, as a workbook', keywords: 'xlsx xls csv spreadsheet table statement convert export office', run: () => openTool('excel') },
        { icon: FileSlides, label: 'Save as PowerPoint…', hint: 'A slide for each page, to edit', keywords: 'pptx ppt slides presentation deck convert export office', run: () => openTool('powerpoint') },
        { icon: ArchiveBox, label: 'Save for archiving…', hint: 'PDF/A, as courts and archives ask', keywords: 'pdfa pdf/a pdf-a archive archival long term court iso 19005 embed fonts', run: () => openTool('archive') },
        { icon: FileImage, label: 'Save as images…', hint: 'JPG or PNG', keywords: 'jpg jpeg png picture export convert', run: () => openTool('images') },
        { icon: Type, label: 'Save as text…', hint: 'Plain, or Markdown with headings', keywords: 'txt words copy export convert', run: () => openTool('text') },
        { icon: ImageDown, label: 'Pictures in the pages…', hint: 'The photos and images stored inside', keywords: 'extract images photos', run: () => openTool('pictures') },
      ],
    },
    {
      name: 'Shrink and secure',
      color: GROUP_COLOR['Shrink and secure'],
      items: [
        { icon: Shrink, label: 'Compress…', hint: 'Make the file smaller', keywords: 'smaller reduce size shrink', disabled: busy, run: () => useStore.getState().setCompressOpen(true) },
        { icon: Lock, label: 'Protect with password…', hint: 'Lock the exported file', keywords: 'password encrypt secure', run: () => openTool('protect') },
      ],
    },
    {
      name: 'Organise',
      color: GROUP_COLOR.Organise,
      items: [
        { icon: ListChecks, label: 'Select pages…', hint: 'By number, odd, even or every Nth', keywords: 'choose range', run: () => openTool('select') },
        { icon: FlipVertical2, label: 'Invert selection', keywords: 'select', run: invert },
        { icon: CopyPlus, label: 'Duplicate', hint: selected ? undefined : 'Select pages first', keywords: 'copy', disabled: !selected, run: duplicateSelected },
        { icon: ArrowDownUp, label: selected >= 2 ? 'Reverse selected pages' : 'Reverse page order', keywords: 'order backwards', run: reverseOrder },
        { icon: FilePlus2, label: 'Insert blank page', hint: selected ? 'After the selection' : 'At the end', keywords: 'empty add', disabled: busy, run: insertBlankPage },
        { icon: ScanSearch, label: 'Find blank pages', hint: 'Selects them for you to review', keywords: 'empty remove delete', disabled: busy, run: selectBlankPages },
        { icon: Crop, label: 'Trim or resize…', hint: 'Cut margins, or fit to A4, Letter and more', keywords: 'crop margins size a4 letter', run: () => openTool('layout') },
        { icon: Sheets, label: 'Pages per sheet…', hint: '2, 4, 6 or 9 to a sheet, or a booklet', keywords: 'n-up nup booklet print handout fold brochure imposition', run: () => openTool('sheets') },
        { icon: SquareSplitHorizontal, label: 'Split by ranges or size…', keywords: 'separate extract', run: () => openTool('split') },
        { icon: Scissors, label: 'Split into single pages', keywords: 'separate', disabled: busy || pagesCount < 2, run: splitPages },
        { icon: Ruler, label: 'Page size for photos…', hint: describePaper(paper).replace(/^./, (c) => c.toUpperCase()), keywords: 'paper a4 letter image', run: () => openTool('paper') },
      ],
    },
    {
      name: 'Appearance',
      color: '#4a6fd6',
      menuOnly: true,
      items: [{ icon: Palette, label: 'Appearance…', hint: 'Theme, accent and more', keywords: 'theme dark light colour color', run: () => usePrefs.getState().setOpen(true) }],
    },
  ]
}
