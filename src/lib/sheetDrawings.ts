// Pictures, charts and shapes that lie on a sheet.
import type { Box, Pen, Pictures } from './paint'
import type { Book, Sheet } from './sheetRead'

/** Something drawn on a sheet, pinned to cells: from [row, column], so many points in, to another. */
export interface Placed {
  from: [number, number]
  fromBy: [number, number]
  to: [number, number]
  toBy: [number, number]
  /** Its size, when it keeps one whatever the cells do; and its place, when it isn't pinned to a cell. */
  size?: [number, number]
  at?: [number, number]
  draw(pen: Pen, box: Box, pictures: Pictures): Promise<void>
}
export function drawingsOf(_sheet: Sheet, _book: Book): Placed[] {
  return []
}
