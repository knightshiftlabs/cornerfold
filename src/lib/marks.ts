// What Fill and sign adds on top of a page: text, a signature (or any picture), a tick or a cross. No PDF
// library here, so the interface can use it too; the engine draws marks with markDraw.ts.

/**
 * Positions and sizes are fractions of the page as it looks before any turn added in Cornerfold, measured from
 * its top left. A page's own built-in turn counts, so a mark sits where it was put on the page as it appears;
 * a turn added later turns the mark with the page's content, like ink on paper.
 */
export type Mark =
  | { id: string; kind: 'text'; x: number; y: number; text: string; /** In points. */ size: number }
  | { id: string; kind: 'image'; x: number; y: number; w: number; h: number; imageId: string }
  | { id: string; kind: 'tick' | 'cross'; x: number; y: number; /** In points. */ size: number }
  /** An area to black out for good. It is never drawn as a mark: exporting burns it into the page picture (lib/redact.ts). */
  | { id: string; kind: 'redact'; x: number; y: number; w: number; h: number }
  /** Markup for reviewing: a highlighter over text, which stays readable under it, or an outline around an area. */
  | { id: string; kind: 'highlight'; x: number; y: number; w: number; h: number }
  | { id: string; kind: 'outline'; x: number; y: number; w: number; h: number }
  /** A freehand line. Its points are fractions of its own box, so moving or resizing it only changes the box. */
  | { id: string; kind: 'pen'; x: number; y: number; w: number; h: number; points: [number, number][] }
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

/** A picture used by image marks, such as a drawn signature: a PNG with see-through background. */
export interface MarkImage {
  id: string
  png: Uint8Array
  width: number
  height: number
}

/** A form field's answer: text, or whether a box is ticked. Radio buttons and lists hold the chosen option. */
export type FieldValue = string | boolean

/** The review pen: its colour, for lines and outlines, and its thickness in points. */
export const PEN_RED: [number, number, number] = [0.82, 0.16, 0.14]
export const PEN_WIDTH = 2
export const HIGHLIGHT: [number, number, number] = [1, 0.87, 0.25]
export const cssColor = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`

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

/** The line height used for several lines of text, as a multiple of the size. */
export const LINE_HEIGHT = 1.25
/** How far a line of Helvetica rises above where it sits, as a multiple of the size. */
export const ASCENT = 0.8

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** The areas a page's redactions cover, as fractions of the page like every mark. */
export const redactionsOf = (marks: readonly Mark[] | undefined) =>
  (marks ?? []).flatMap((m) => (m.kind === 'redact' ? [{ x: m.x, y: m.y, w: m.w, h: m.h }] : []))
export const hasRedactions = (marks: readonly Mark[] | undefined) => (marks ?? []).some((m) => m.kind === 'redact')
