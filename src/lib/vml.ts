// Pictures placed the way Office did before 2007 (VML), which its later files still use for a few things: what another
// program made, controls on a sheet, and the pictures in its headers. Often not proper XML, so read a piece at a time.
import type { Package } from './package'

export interface OldPicture {
  id: string
  /** The picture's own part of the file. */
  part: string
  width: number
  height: number
  /** On a sheet: from column, dots in, row, dots down, to the same of its other corner. */
  anchor?: number[]
}
const UNITS: Record<string, number> = { pt: 1, px: 0.75, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12 }

export function oldPictures(file: Package, part: string | undefined): OldPicture[] {
  const text = part && file.text(part)
  if (!text) return []
  const out: OldPicture[] = []
  for (const piece of text.split(/<v:(?:shape|rect)(?=\s)/i).slice(1, 5000)) {
    const end = piece.indexOf('>')
    const head = piece.slice(0, Math.min(end < 0 ? 0 : end, 4000))
    const link = /<v:imagedata\s[^>]{0,500}?o:relid\s*=\s*["']([^"']{1,100})["']/i.exec(piece)
    const target = link && file.linked(part, link[1])
    const style = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(head)
    const say = style?.[1] ?? style?.[2] ?? ''
    if (!target || /visibility:\s*hidden/i.test(say)) continue
    const long = (name: string) => {
      const m = new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]{1,12})(pt|px|in|cm|mm|pc)?`, 'i').exec(say)
      return m ? Math.min(5000, Number(m[1]) * (UNITS[m[2]?.toLowerCase() ?? 'px'] ?? 1)) || 0 : 0
    }
    const pins = /<x:Anchor>([\s\d,-]{1,200})<\/x:Anchor>/i.exec(piece)?.[1].split(',').map(Number)
    out.push({ id: /(?:^|\s)id\s*=\s*["']([^"']{1,100})["']/i.exec(head)?.[1] ?? '', part: target, width: long('width'), height: long('height'), ...(pins?.length === 8 && pins.every((v) => v >= 0) ? { anchor: pins } : {}) })
  }
  return out
}
