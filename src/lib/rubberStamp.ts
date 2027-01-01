// A stamp as an office has it: a ring or a frame, a name around it, a word across the middle and a line below. Drawn here
// from what is typed, as a picture on a see-through background.
import type { MarkImage } from './marks'
import { inkToImage } from './signature'

export interface StampText {
  shape: 'round' | 'box'
  top: string
  middle: string
  bottom: string
  color: string
}
/** Letters that join or change with the ones beside them can't be set one by one around a ring. */
const JOINED = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/
const FONT = '"Liberation Sans", Arial, Helvetica, "Noto Sans", sans-serif'

/** Draws it in a square of `size`, or a box half as tall. */
export function drawStamp(ctx: CanvasRenderingContext2D, size: number, { shape, top, middle, bottom, color }: StampText) {
  const height = shape === 'round' ? size : size * 0.5
  ctx.clearRect(0, 0, size, height)
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const set = (weight: number, px: number) => (ctx.font = `${weight} ${px}px ${FONT}`)
  /** As large as `most`, or as much smaller as it takes to fit. */
  const fitted = (text: string, weight: number, most: number, across: number) => {
    set(weight, most)
    const px = Math.min(most, (most * across) / Math.max(1, ctx.measureText(text).width))
    set(weight, px)
    return px
  }
  const line = (text: string, weight: number, most: number, across: number, y: number) => {
    if (!text) return
    fitted(text, weight, most, across)
    ctx.fillText(text, size / 2, y)
  }
  if (shape === 'box') {
    const frame = (inset: number, width: number, round: number) => {
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.roundRect(inset, inset, size - 2 * inset, height - 2 * inset, round)
      ctx.stroke()
    }
    frame(size * 0.02, size * 0.016, size * 0.04)
    frame(size * 0.045, size * 0.006, size * 0.025)
    const rows = [top, middle, bottom].filter(Boolean).length
    const y = rows === 1 ? [0, 0.5, 0] : !top ? [0, 0.4, 0.76] : !bottom ? [0.26, 0.62, 0] : [0.22, 0.52, 0.8]
    line(top, 600, size * 0.062, size * 0.84, height * y[0])
    line(middle, 800, size * 0.17, size * 0.84, height * y[1])
    line(bottom, 500, size * 0.056, size * 0.84, height * y[2])
    return
  }
  const c = size / 2
  const ring = (r: number, width: number) => {
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.arc(c, c, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ring(size * 0.48, size * 0.018)
  ring(size * 0.455, size * 0.006)
  const around = top && !JOINED.test(top)
  if (around) {
    ring(size * 0.315, size * 0.006)
    const r = size * 0.385
    const signs = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(top)].map((s) => s.segment)
    // Over the top, and as far down the sides as it takes, but never so far that it meets itself.
    const most = Math.PI * 1.55
    let px = size * 0.082
    const wide = (p: number) => {
      set(700, p)
      return signs.reduce((n, s) => n + ctx.measureText(s).width + p * 0.08, 0)
    }
    if (wide(px) > most * r) px *= (most * r) / wide(px)
    const all = wide(px) / r
    let at = -Math.PI / 2 - all / 2
    for (const s of signs) {
      const w = (ctx.measureText(s).width + px * 0.08) / r
      ctx.save()
      ctx.translate(c + Math.cos(at + w / 2) * r, c + Math.sin(at + w / 2) * r)
      ctx.rotate(at + w / 2 + Math.PI / 2)
      ctx.fillText(s, 0, 0)
      ctx.restore()
      at += w
    }
    if (all < Math.PI * 1.3) {
      set(700, size * 0.07)
      ctx.fillText('★', c, c + r)
    }
  }
  const inner = around ? size * 0.315 : size * 0.45
  const across = (y: number) => 2 * Math.sqrt(Math.max(0, (inner * 0.93) ** 2 - y ** 2))
  if (!around) line(top, 600, size * 0.075, across(size * 0.2), c - size * 0.17)
  line(middle, 800, size * 0.13, across(size * 0.06), bottom ? c - size * 0.03 : c)
  line(bottom, 500, size * 0.055, across(size * 0.13), c + size * 0.095)
}

export async function stampImage(text: StampText): Promise<MarkImage | null> {
  if (!`${text.top}${text.middle}${text.bottom}`.trim()) return null
  const size = 900
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = text.shape === 'round' ? size : size / 2
  drawStamp(canvas.getContext('2d')!, size, text)
  const made = await inkToImage(canvas)
  return made && { ...made, what: 'stamp' }
}
