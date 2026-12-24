// Several pages on one sheet of paper, and booklets: which page goes where. Plain arithmetic; sheetDraw.ts draws it.
import { PAPERS, type PaperName } from './layout'

export type PerSheet = 2 | 4 | 6 | 9
export interface SheetOptions {
  kind: 'pages' | 'booklet'
  /** How many pages on a side; a booklet always has two. */
  per: PerSheet
  paper: PaperName
  /** A thin line round each page. */
  frame: boolean
}
export interface Cell {
  x: number
  y: number
  width: number
  height: number
}
export interface SheetPlan {
  size: [number, number]
  /** Where pages go on a side, in reading order, measured from the bottom left. */
  cells: Cell[]
  /** The page (from 0) in each cell of each side; null is left empty. */
  sides: (number | null)[][]
}

const MARGIN = 14.17 // 5 mm: most printers can't print closer to the edge
const GAP = 11.34 // 4 mm
const GRIDS: Record<PerSheet, [cols: number, rows: number][]> = { 2: [[1, 2], [2, 1]], 4: [[2, 2]], 6: [[2, 3], [3, 2]], 9: [[3, 3]] }

/** The order of pages in a folded booklet: the outside of the outermost sheet first, then its inside, and so on inwards. */
export function bookletSides(count: number): (number | null)[][] {
  const total = Math.ceil(count / 4) * 4
  const page = (n: number) => (n < count ? n : null)
  const out: (number | null)[][] = []
  for (let i = 0; i < total / 2; i += 2) out.push([page(total - 1 - i), page(i)], [page(i + 1), page(total - 2 - i)])
  return out
}

/** Works out the sheets for `count` pages that are mostly shaped like `page` (width and height as seen). */
export function planSheets(count: number, page: [number, number], o: SheetOptions): SheetPlan {
  const upright = PAPERS[o.paper].size
  const ways = o.kind === 'booklet' ? [{ grid: [2, 1] as [number, number], size: [upright[1], upright[0]] as [number, number] }] : GRIDS[o.per].flatMap((grid) => [upright, [upright[1], upright[0]] as [number, number]].map((size) => ({ grid, size })))
  const cellOf = ({ grid: [cols, rows], size: [w, h] }: (typeof ways)[number]) => [(w - 2 * MARGIN - (cols - 1) * GAP) / cols, (h - 2 * MARGIN - (rows - 1) * GAP) / rows]
  // The way that leaves pages largest; upright paper when it makes no difference.
  const scale = (way: (typeof ways)[number]) => Math.min(cellOf(way)[0] / page[0], cellOf(way)[1] / page[1])
  const best = ways.reduce((a, b) => (scale(b) > scale(a) * 1.001 ? b : a))
  const [cols, rows] = best.grid
  const [width, height] = cellOf(best)
  const cells = Array.from({ length: cols * rows }, (_, i) => ({
    x: MARGIN + (i % cols) * (width + GAP),
    y: MARGIN + (rows - 1 - Math.floor(i / cols)) * (height + GAP),
    width,
    height,
  }))
  const sides = o.kind === 'booklet' ? bookletSides(count) : Array.from({ length: Math.ceil(count / cells.length) }, (_, s) => cells.map((_, i) => (s * cells.length + i < count ? s * cells.length + i : null)))
  return { size: best.size, cells, sides }
}

/** The numbers that put a page into a cell: as large as fits, centred, and turned the way it is seen. `turn` is clockwise. */
export function placeInCell(box: Cell, turn: 0 | 90 | 180 | 270, cell: Cell): { matrix: [number, number, number, number, number, number]; seen: Cell } {
  const [w, h] = turn % 180 ? [box.height, box.width] : [box.width, box.height]
  const s = Math.min(cell.width / w, cell.height / h)
  const seen = { x: cell.x + (cell.width - w * s) / 2, y: cell.y + (cell.height - h * s) / 2, width: w * s, height: h * s }
  const { x, y, width, height } = box
  const matrix: [number, number, number, number, number, number] =
    turn === 90
      ? [0, -s, s, 0, seen.x - s * y, seen.y + s * (x + width)]
      : turn === 180
        ? [-s, 0, 0, -s, seen.x + s * (x + width), seen.y + s * (y + height)]
        : turn === 270
          ? [0, s, -s, 0, seen.x + s * (y + height), seen.y - s * x]
          : [s, 0, 0, s, seen.x - s * x, seen.y - s * y]
  return { matrix, seen }
}

export function describeSheets(count: number, o: SheetOptions) {
  const sides = o.kind === 'booklet' ? bookletSides(count).length : Math.ceil(count / o.per)
  const pages = `${count} ${count === 1 ? 'page' : 'pages'}`
  if (o.kind === 'booklet') return `${pages} on ${sides / 2} ${sides === 2 ? 'sheet' : 'sheets'} of ${PAPERS[o.paper].label}, printed on both sides`
  return `${pages} on ${sides} ${sides === 1 ? 'side' : 'sides'} of ${PAPERS[o.paper].label}`
}
