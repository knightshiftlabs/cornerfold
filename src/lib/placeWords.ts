// Where recognized words go on the page. Apart from ocrLayer.ts, which writes them, because this half runs in the page
// and that one needs the PDF writer: kept together, everyone who read a scan downloaded the writer twice.

/** A word as text recognition reports it: its box on the picture, in pixels, top-left first. */
export interface SeenWord {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

/** A word placed on the PDF page: where its line starts, which way it runs, how long and how tall it is, in points. */
export interface PlacedWord {
  text: string
  x: number
  y: number
  /** The direction the word runs, in radians from the page's x axis. */
  angle: number
  width: number
  height: number
}

/**
 * Words on the picture, placed on the PDF page. `toPdf` turns a point on the picture into one on the page, which takes
 * care of the page's own turn and where its corner is, so a word lands over its picture however the page was made.
 */
export function placeWords(words: readonly SeenWord[], toPdf: (x: number, y: number) => [number, number]): PlacedWord[] {
  const out: PlacedWord[] = []
  for (const w of words) {
    const text = w.text.trim()
    if (!text || w.x1 <= w.x0 || w.y1 <= w.y0) continue
    const [bx, by] = toPdf(w.x0, w.y1) // bottom left
    const [rx, ry] = toPdf(w.x1, w.y1) // bottom right
    const [tx, ty] = toPdf(w.x0, w.y0) // top left
    out.push({ text, x: bx, y: by, angle: Math.atan2(ry - by, rx - bx), width: Math.hypot(rx - bx, ry - by), height: Math.hypot(tx - bx, ty - by) })
  }
  return out
}
