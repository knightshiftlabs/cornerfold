// What is put on top of a page: text, pictures, signatures, shapes, lines, ticks, highlights and notes. No PDF
// library here, so the interface can use it too; the engine draws marks with markDraw.ts.
import type { TextLook } from './textLook'

/**
 * Positions and sizes are fractions of the page as it looks before any turn added in Cornerfold, measured from
 * its top left. A page's own built-in turn counts, so a mark sits where it was put on the page as it appears;
 * a turn added later turns the mark with the page's content, like ink on paper.
 */
export type Mark =
  | { id: string; kind: 'text'; x: number; y: number; text: string; /** In points. */ size: number; look?: TextLook; underline?: boolean; align?: 'left' | 'center' | 'right'; /** A colour behind the words. */ fill?: string; opacity?: number }
  | { id: string; kind: 'image'; x: number; y: number; w: number; h: number; imageId: string; opacity?: number }
  | { id: string; kind: 'tick' | 'cross'; x: number; y: number; /** In points. */ size: number; color?: string }
  /** An area to black out for good. It is never drawn as a mark: exporting burns it into the page picture (lib/redact.ts). */
  | { id: string; kind: 'redact'; x: number; y: number; w: number; h: number }
  /** A highlighter over text, which stays readable under it. */
  | { id: string; kind: 'highlight'; x: number; y: number; w: number; h: number; color?: string }
  /** A box or, when `round`, an ellipse: its line, and what fills it, if anything. */
  | { id: string; kind: 'outline'; x: number; y: number; w: number; h: number; round?: boolean; color?: string; /** In points. */ thick?: number; fill?: string; opacity?: number }
  /** A freehand line, or a straight one of two points. Its points are fractions of its own box, so moving or resizing it only changes the box. */
  | { id: string; kind: 'pen'; x: number; y: number; w: number; h: number; points: [number, number][]; color?: string; /** In points. */ thick?: number; opacity?: number; /** With a head at its end. */ arrow?: boolean }
  /** A comment: a real one in the exported file, which PDF readers open when it is clicked. */
  | { id: string; kind: 'note'; x: number; y: number; text: string }
  /** A place to fill in, made here (Make a form). It becomes a real form field as the file is made (lib/formMake.ts). */
  | FieldMark

export type FieldType = 'text' | 'lines' | 'check' | 'radio' | 'list' | 'sign'
export interface FieldMark {
  id: string
  kind: 'field'
  x: number
  y: number
  w: number
  h: number
  type: FieldType
  /** What it is for, in words: shown to whoever fills it in and read out by screen readers. Choices with the same name are one question. */
  name: string
  /** Whose it is to fill in, by name, when several people are asked (lib/people.ts). */
  who?: string
  /** For a choice, which answer this button stands for. */
  option?: string
  /** For a list, the answers to choose from. */
  options?: string[]
  required?: boolean
  /** Without a box of its own, for a page that already has a line or box printed there. */
  bare?: boolean
  /** This many squares, one for each letter, as for a PAN or a date. */
  comb?: number
  /** Its name was read off the page (lib/formFind.ts), not typed: it goes when the page is redacted, in case it was covered. */
  read?: boolean
}

/** A picture used by image marks: a signature, which is a PNG with a see-through background, or any other. */
export interface MarkImage {
  id: string
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  width: number
  height: number
  /** Chosen as a picture, not made as a signature. */
  picture?: boolean
  /** Made as one of these, which are smaller or larger than a signature. */
  what?: 'initials' | 'stamp'
}

/** A form field's answer: text, or whether a box is ticked. Radio buttons and lists hold the chosen option. */
export type FieldValue = string | boolean

/** How marks look until something else is chosen: writing in a dark blue-black, like a pen, and review marks in red. */
export const PEN_LOOK: TextLook = { family: 'sans', color: '#0d1a40' }
export const PEN_COLOR = '#d12924'
/** In points. */
export const PEN_WIDTH = 2
export const HIGHLIGHT_COLOR = '#ffde40'
/** How large a note's sign is, in points. */
export const NOTE_SIZE = 20

/** The area between two corners, whichever way it was dragged, kept on the page. */
export function areaBetween(a: [number, number], b: [number, number]) {
  const [ax, ay, bx, by] = [clamp01(a[0]), clamp01(a[1]), clamp01(b[0]), clamp01(b[1])]
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) }
}

/** A freehand line from the points it passed through on the page: its box, and the points as fractions of that box. */
export function penStroke(path: readonly [number, number][]) {
  const on = path.map(([x, y]): [number, number] => [clamp01(x), clamp01(y)])
  const xs = on.map((p) => p[0])
  const ys = on.map((p) => p[1])
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  // Never a box of no size, so a dead straight line can still be divided into fractions, selected and resized.
  const w = Math.max(0.002, Math.max(...xs) - x)
  const h = Math.max(0.002, Math.max(...ys) - y)
  return { x, y, w, h, points: on.map(([px, py]): [number, number] => [(px - x) / w, (py - y) / h]) }
}

/** The two sides of an arrow's head, as points, for a line that ends at `to` coming from `from`. */
export function arrowHead(from: readonly [number, number], to: readonly [number, number], thick: number): [number, number][] {
  const way = Math.atan2(to[1] - from[1], to[0] - from[0])
  const long = Math.min(Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.6, 6 + thick * 3)
  return [way + 2.65, way - 2.65].map((a) => [to[0] + Math.cos(a) * long, to[1] + Math.sin(a) * long])
}

/** The line height used for several lines of text, as a multiple of the size. */
export const LINE_HEIGHT = 1.25
/** How far a line of Helvetica rises above where it sits, as a multiple of the size. */
export const ASCENT = 0.8

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** The areas a page's redactions cover, as fractions of the page like every mark. */
export const redactionsOf = (marks: readonly Mark[] | undefined) =>
  (marks ?? []).flatMap((m) => (m.kind === 'redact' ? [{ x: m.x, y: m.y, w: m.w, h: m.h }] : []))
export const hasRedactions = (marks: readonly Mark[] | undefined) => (marks ?? []).some((m) => m.kind === 'redact')
