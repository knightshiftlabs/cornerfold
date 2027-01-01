// What a document that flows is made of: paragraphs, tables and pictures in sections, whichever program wrote it, with
// nothing said yet of lines or pages. The readers (docx.ts) write this down; flowLayout.ts puts it on pages.
import type { Colour } from './officeColour'
import type { Box, Pen } from './paint'
import type { Style } from './textSet'

/** How letters look, with what Word can do to them that a slide can't. Lines under them are drawn by the layout. */
export interface Look extends Style {
  /** A colour behind the letters. */
  back?: Colour
  /** So many points above where they would stand. */
  raise?: number
  under?: { kind: LineKind; colour?: Colour; words?: boolean }
  twice?: boolean
  /** A box round them. */
  ring?: Edge
}
export type LineKind = 'single' | 'double' | 'thick' | 'dotted' | 'dashed' | 'wave'
/** A line round something: a paragraph, a cell, a page. */
export interface Edge {
  /** In points, all of it: a double line's three parts together. */
  width: number
  colour: Colour
  kind: LineKind | 'triple'
  /** Between it and what it goes round. */
  space?: number
}
export type Link = { url: string } | { to: string }
export interface Tab {
  at: number
  align: 'left' | 'center' | 'right' | 'decimal' | 'bar'
  leader?: '.' | '-' | '_' | '·'
}

/** A picture, a chart or a drawing: anything that is as large as it is, and can draw itself. */
export interface Thing {
  w: number
  h: number
  draw(pen: Pen, box: Box): Promise<void> | void
}
/** Something that stands on the page by rules of its own, with the text round it, before it or behind it. */
export interface Float {
  /** No size: as large as what is in it. */
  w: number | undefined
  h: number | undefined
  thing?: Thing
  blocks?: Block[]
  x: { from: 'page' | 'margin' | 'column' | 'left' | 'right'; at?: number; align?: 'left' | 'center' | 'right' }
  y: { from: 'page' | 'margin' | 'para' | 'top' | 'bottom'; at?: number; align?: 'top' | 'center' | 'bottom' }
  wrap: 'none' | 'square' | 'tops'
  /** Text goes on this side of it only. */
  side?: 'left' | 'right'
  /** Kept clear round it. */
  room: { t: number; r: number; b: number; l: number }
  behind: boolean
  /** Those that say more are drawn later. */
  order: number
}
export interface Note {
  /** What stands for it in the text. */
  sign: string
  blocks: Block[]
}
export type Inline =
  | { kind: 'text'; text: string; look: Look; link?: Link }
  | { kind: 'tab'; look: Look; link?: Link; /** Straight to a place on the line, whatever stops there are. */ to?: 'left' | 'center' | 'right' }
  | { kind: 'break'; what: 'line' | 'page' | 'column'; look: Look }
  /** A number only the layout knows: this page's, how many there are, or the page another place is on. */
  | { kind: 'number'; what: 'page' | 'pages' | 'section' | 'place'; name?: string; said: string; format?: string; look: Look; link?: Link }
  | { kind: 'thing'; thing: Thing; look: Look; link?: Link; /** How far it reaches below the line. */ below?: number }
  | { kind: 'float'; float: Float }
  | { kind: 'note'; note: Note; look: Look }
  | { kind: 'mark'; name: string }

export interface Para {
  kind: 'para'
  inline: Inline[]
  /** How its end looks: an empty paragraph is as tall as that. */
  end: Look
  align: 'left' | 'center' | 'right' | 'justify' | 'spread'
  /** How much of their width the spaces of a justified line may give up for one more word to go on it. */
  give?: number
  left: number
  right: number
  /** The first line goes this much further in, or out if it is below 0. */
  first: number
  before: number
  after: number
  /** Which of these spaces were left to the program, as on a web page: none at the edge of a cell, or between two items of a list. */
  soft?: { before?: boolean; after?: boolean }
  /** The list it is an item of. */
  list?: string
  /** No space between it and its neighbour when both are of this style. */
  tight?: string
  style?: string
  lines: { times: number } | { points: number; least?: boolean }
  tabs: Tab[]
  /** Where tabs stop past the last of its own. */
  every: number
  label?: { inline: Inline[]; align: 'left' | 'center' | 'right'; then: 'tab' | 'space' | 'nothing'; look: Look }
  edges?: Partial<Record<'top' | 'bottom' | 'left' | 'right' | 'between', Edge>>
  back?: Colour
  keepNext?: boolean
  keepLines?: boolean
  /** A single line of it may stand by itself at the top or the bottom of a page. */
  loose?: boolean
  newPage?: boolean
  rtl?: boolean
  /** A heading, of this level from 1, for the list of contents a PDF reader shows. */
  heading?: number
  /** Lines stand on the page's own ruling, if it has one. */
  ruled?: boolean
}

export interface Cell {
  /** Its first column, and how many it takes. */
  at: number
  across: number
  /** How many rows it takes; the rows below have no cell there. */
  down: number
  blocks: Block[]
  pad: { t: number; r: number; b: number; l: number }
  back?: Colour
  /** Null: no line, even where the cell beside it would like one less than this one. Undefined: nothing said. */
  edges: Partial<Record<'top' | 'bottom' | 'left' | 'right', Edge | null>>
  stand: 'top' | 'center' | 'bottom'
  /** Its text runs upwards or downwards. */
  turn?: 90 | 270
}
export interface Row {
  cells: Cell[]
  height?: { points: number; exact: boolean }
  /** Comes again at the top of each page the table goes on to. */
  head?: boolean
  whole?: boolean
  keepNext?: boolean
}
export interface Table {
  kind: 'table'
  widths: number[]
  rows: Row[]
  /** From the edge of the column, and may be less than 0. */
  left: number
  align: 'left' | 'center' | 'right'
  /** Between cells, when they stand apart. */
  gap: number
  rtl?: boolean
}
export type Block = Para | Table

export interface Section {
  size: [number, number]
  margins: { top: number; right: number; bottom: number; left: number }
  /** The text starts at the margin, however tall the header is. */
  firm: { top: boolean; bottom: boolean }
  /** From the edge of the paper to the header and the footer. */
  header: number
  footer: number
  start: 'page' | 'here' | 'even' | 'odd' | 'column'
  restart?: number
  format?: string
  /** Its first page has a header and footer of its own. */
  titled: boolean
  columns: { width: number; gap: number }[]
  /** A line between the columns. */
  ruled: boolean
  heads: Partial<Record<Turn, Block[]>>
  feet: Partial<Record<Turn, Block[]>>
  edges?: { lines: Partial<Record<'top' | 'bottom' | 'left' | 'right', Edge>>; from: 'page' | 'text'; on: 'all' | 'first' | 'others' }
  /** The page is ruled like an exercise book, its lines this far apart, and the text stands on them. */
  pitch?: number
  stand: 'top' | 'center' | 'bottom' | 'spread'
  blocks: Block[]
}
export type Turn = 'usual' | 'first' | 'even'
export interface Flowing {
  sections: Section[]
  /** Even pages have headers and footers of their own. */
  evenToo: boolean
  /** Single lines may stand at the edge of a page in a table, as they did before Word 2013. */
  looseCells?: boolean
  /** The colour of the paper, when it isn't white. */
  back?: Colour
  /** The space after one paragraph and that before the next are added up, where otherwise the larger of the two counts. */
  added?: boolean
}
