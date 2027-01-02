// What a saved web page is made of once it has been read (webRead.ts), ready to be put on pages (webLayout.ts).
export interface Span {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** Raised or lowered, smaller: footnote marks, x², H₂O. */
  shift?: 'up' | 'down'
}
export type Block =
  | { kind: 'para'; spans: Span[]; level: number; heading?: number; marker?: string }
  | { kind: 'image'; bytes: Uint8Array; type: string; /** The size Word shows it at, in points, when known. */ size?: [number, number] }
  | { kind: 'table'; rows: { span: number; blocks: Block[] }[][] }
  | { kind: 'break' }
  /** Where a new section of the document starts: its page size, margins, headers and footers (Setup.sections). */
  | { kind: 'section'; index: number }
  /** Where the document breaks to the next column. */
  | { kind: 'column' }
  /** A text box's contents, drawn in a frame `width` points wide (0: as wide as the text). */
  | { kind: 'box'; width: number; blocks: Block[] }

/** One line of a header or footer: what sits on the left, in the middle and on the right. */
export interface EdgeLine {
  left: string
  center: string
  right: string
}
/** A header or footer, by line. `\u0001P\u0001` stands for the page number and `\u0001N\u0001` for the page count. */
export type Edge = EdgeLine[]
export interface Edges {
  default?: Edge
  first?: Edge
  even?: Edge
}

/** A part of the document with its own page size and margins, headers and footers. */
export interface Section {
  /** Width and height in points. */
  size: [number, number]
  margins: { top: number; right: number; bottom: number; left: number }
  /** How far headers sit from the top of the page, and footers from the bottom, in points. */
  header: number
  footer: number
  /** How the section starts: on a new page (the usual), on the same page, or on the next even or odd page. */
  start: 'page' | 'continuous' | 'even' | 'odd'
  /** The page number the section's first page gets, when it starts the count again. */
  restart?: number
  /** The first page has its own header and footer (often none). */
  titlePage: boolean
  /** Columns of text: each one's width and the gap after it, in points. One column fills the page between margins. */
  columns: { width: number; gap: number }[]
  headers: Edges
  footers: Edges
}

export interface Setup {
  /** The first section's page, kept for the layout of anything before the first section break. */
  size: [number, number]
  margins: { top: number; right: number; bottom: number; left: number }
  /** Body text size in points. */
  base: number
  serif: boolean
  /** Every section, in order; the blocks mark where each one after the first starts. */
  sections: Section[]
  /** Even pages have their own headers and footers. */
  evenAndOdd: boolean
}

/** What was left out or changed, to tell the person. */
export interface Notes {
  replaced: number
  pictures: number
}
