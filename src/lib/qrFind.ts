// Finding QR codes in a picture of a page, to cover them. It doesn't read them: what one holds is nobody's business
// here, and an Aadhaar card's holds its owner's name, address, birth date and photo, so hiding the printed number and
// leaving the code would hide nothing.
//
// Every QR code has three square targets in its corners. Cut through the middle of one in any direction and dark and
// light follow each other in the lengths 1, 1, 3, 1, 1. So: find those, then three of them that stand like the corners
// of a square, then check that what lies between them looks like a code.
import type { Box } from './redactGeometry'

export interface Picture {
  data: ArrayLike<number>
  width: number
  height: number
}
interface Target {
  x: number
  y: number
  /** The width of one of the code's little squares, in pixels. */
  unit: number
  seen: number
}

/** Dark (1) and light (0), judged against how light the picture is round about, so shade across a photo does no harm. */
function darkness(p: Picture, reach: number): Uint8Array {
  const { width: w, height: h, data } = p
  // Sums over any rectangle, from a running total of everything above and to the left.
  const sums = new Float64Array((w + 1) * (h + 1))
  const tone = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const t = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8
      tone[y * w + x] = t
      row += t
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row
    }
  }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - reach), Math.min(h, y + reach + 1)]
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.max(0, x - reach), Math.min(w, x + reach + 1)]
      const mean = (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0]) / ((y1 - y0) * (x1 - x0))
      out[y * w + x] = tone[y * w + x] < mean - 12 ? 1 : 0
    }
  }
  return out
}

/** Whether five lengths go 1, 1, 3, 1, 1, near enough. */
function ratio(r: readonly number[]) {
  const total = r[0] + r[1] + r[2] + r[3] + r[4]
  if (total < 7) return false
  const unit = total / 7
  // Codes on a page can be tiny: a pixel either way is always allowed.
  const slack = Math.max(unit * 0.55, 0.9)
  // Print spreads, and a pixel half covered counts as dark: every dark length can be a little too long, and every light
  // one too short by as much. How much shows in the light ones, and is taken off again.
  const most = Math.min(1.2, unit * 0.6)
  const spread = Math.max(-most, Math.min(most, unit - (r[1] + r[3]) / 2))
  const near = (k: number, dark: boolean, units: number, room: number) => Math.abs(r[k] + (dark ? -spread : spread) - units * unit) < room
  return near(0, true, 1, slack) && near(1, false, 1, slack) && near(2, true, 3, slack * 2.4) && near(3, false, 1, slack) && near(4, true, 1, slack)
}

/** The five lengths through a point, going up and down (or side to side), and the middle of the dark part it is in. */
function through(dark: Uint8Array, w: number, h: number, x: number, y: number, down: boolean, most: number): { mid: number; total: number } | null {
  const at = (k: number) => (down ? dark[k * w + x] : dark[y * w + k])
  const end = down ? h : w
  const start = down ? y : x
  if (!at(start)) return null
  const lengths = [0, 0, 0, 0, 0]
  let k = start
  while (k >= 0 && at(k)) lengths[2]++, k--
  const top = k + 1
  while (k >= 0 && !at(k) && lengths[1] <= most) lengths[1]++, k--
  while (k >= 0 && at(k) && lengths[0] <= most) lengths[0]++, k--
  k = start + 1
  while (k < end && at(k)) lengths[2]++, k++
  const bottom = k
  while (k < end && !at(k) && lengths[3] <= most) lengths[3]++, k++
  while (k < end && at(k) && lengths[4] <= most) lengths[4]++, k++
  return ratio(lengths) ? { mid: (top + bottom) / 2, total: lengths.reduce((a, b) => a + b) } : null
}

function targets(dark: Uint8Array, w: number, h: number): Target[] {
  const found: Target[] = []
  const lengths = [0, 0, 0, 0, 0]
  for (let y = 0; y < h; y++) {
    lengths.fill(0)
    let state = 0 // which of the five lengths is being counted
    for (let x = 0; x <= w; x++) {
      const on = x < w && dark[y * w + x] === 1
      if (on === (state % 2 === 0) && x < w) {
        lengths[state]++
        continue
      }
      if (state === 0 && !lengths[0]) continue
      if (state < 4) {
        lengths[++state]++
        continue
      }
      // Five lengths are in, and the last dark one has just ended.
      if (ratio(lengths)) {
        const total = lengths.reduce((a, b) => a + b)
        const cx = Math.floor(x - lengths[4] - lengths[3] - lengths[2] / 2)
        const up = through(dark, w, h, cx, y, true, total)
        if (up && Math.abs(up.total - total) < Math.max(total * 0.4, 3)) {
          const cy = Math.floor(up.mid)
          const across = through(dark, w, h, cx, cy, false, total)
          if (across && Math.abs(across.total - total) < Math.max(total * 0.4, 3)) {
            const unit = (across.total + up.total) / 14
            const same = found.find((t) => Math.abs(t.x - across.mid) < 2 * unit + 1 && Math.abs(t.y - up.mid) < 2 * unit + 1)
            if (same) {
              same.x = (same.x * same.seen + across.mid) / (same.seen + 1)
              same.y = (same.y * same.seen + up.mid) / (same.seen + 1)
              same.unit = (same.unit * same.seen + unit) / (same.seen + 1)
              same.seen++
            } else if (found.length < 400) found.push({ x: across.mid, y: up.mid, unit, seen: 1 })
          }
        }
      }
      // The last three lengths may be the first three of the next target.
      lengths[0] = lengths[2]
      lengths[1] = lengths[3]
      lengths[2] = lengths[4]
      lengths[3] = 1
      lengths[4] = 0
      state = 3
    }
  }
  return found
}

/** Whether the middle of a square with these corners is as busy as a code: about half dark, and changing all the time. */
function busy(dark: Uint8Array, w: number, h: number, a: Target, b: Target, c: Target, unit: number) {
  let on = 0
  let changes = 0
  let n = 0
  const steps = Math.min(60, Math.max(12, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / unit)))
  for (let i = 1; i < steps; i++) {
    let last = -1
    for (let j = 1; j < steps; j++) {
      const [u, v] = [i / steps, j / steps]
      const x = Math.round(a.x + (b.x - a.x) * u + (c.x - a.x) * v)
      const y = Math.round(a.y + (b.y - a.y) * u + (c.y - a.y) * v)
      if (x < 0 || y < 0 || x >= w || y >= h) continue
      const d = dark[y * w + x]
      n++
      on += d
      if (last >= 0 && d !== last) changes++
      last = d
    }
  }
  return n > 0 && on / n > 0.28 && on / n < 0.72 && changes / n > 0.22
}

/** Boxes round every QR code in the picture, as fractions of it, with room for the code to be a little turned or bent. */
export function findQrCodes(p: Picture): Box[] {
  const { width: w, height: h } = p
  if (w < 21 || h < 21) return []
  const out: Box[] = []
  const long = Math.max(w, h)
  // Judged twice: against a wide surround, for a large code filling a photo, and a narrow one, for a small one in shade.
  for (const reach of [Math.round(long / 12), Math.max(12, Math.round(long / 70))]) {
    const dark = darkness(p, reach)
    // The likeliest targets first; a code's own are cut through many times, a chance pattern in text once or twice.
    const found = targets(dark, w, h)
      .filter((t) => t.seen >= Math.max(1, Math.floor(t.unit)))
      .sort((a, b) => b.seen / b.unit - a.seen / a.unit)
      .slice(0, 90)
    const threes: { t: [Target, Target, Target]; error: number }[] = []
    for (let i = 0; i < found.length; i++)
      for (let j = i + 1; j < found.length; j++) {
        if (Math.max(found[i].unit, found[j].unit) > 1.6 * Math.min(found[i].unit, found[j].unit)) continue
        for (let k = j + 1; k < found.length; k++) {
          const t = [found[i], found[j], found[k]]
          const units = t.map((q) => q.unit)
          if (Math.max(...units) > 1.6 * Math.min(...units)) continue
          // The corner is the one the other two are nearest to.
          const far = (a: Target, b: Target) => Math.hypot(a.x - b.x, a.y - b.y)
          const sides: [number, Target, Target, Target][] = [[far(t[1], t[2]), t[0], t[1], t[2]], [far(t[0], t[2]), t[1], t[0], t[2]], [far(t[0], t[1]), t[2], t[0], t[1]]]
          const [long, corner, a, b] = sides.reduce((m, s) => (s[0] > m[0] ? s : m))
          const [p1, p2] = [far(corner, a), far(corner, b)]
          const unit = (units[0] + units[1] + units[2]) / 3
          // A code is 21 to 177 little squares wide, and its targets stand 7 in from that.
          const across = (p1 + p2) / 2 / unit
          if (across < 11 || across > 190) continue
          const error = Math.abs(p1 - p2) / Math.max(p1, p2) + Math.abs(long / Math.hypot(p1, p2) - 1) * 2
          if (error < 0.4) threes.push({ t: [corner, a, b], error })
        }
      }
    threes.sort((a, b) => a.error - b.error)
    const used = new Set<Target>()
    for (const { t } of threes) {
      const [corner, a, b] = t
      if (t.some((q) => used.has(q))) continue
      const unit = (corner.unit + a.unit + b.unit) / 3
      if (!busy(dark, w, h, corner, a, b, unit)) continue
      for (const q of t) used.add(q)
      const xs = [corner.x, a.x, b.x, a.x + b.x - corner.x]
      const ys = [corner.y, a.y, b.y, a.y + b.y - corner.y]
      // From the middle of a target to the code's edge is three and a half; the rest is room to spare.
      const room = 5 * unit + 0.04 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
      const [x0, y0] = [Math.max(0, Math.min(...xs) - room), Math.max(0, Math.min(...ys) - room)]
      const [x1, y1] = [Math.min(w, Math.max(...xs) + room), Math.min(h, Math.max(...ys) + room)]
      const box = { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h }
      const mid = [box.x + box.w / 2, box.y + box.h / 2]
      if (!out.some((o) => mid[0] > o.x && mid[0] < o.x + o.w && mid[1] > o.y && mid[1] < o.y + o.h)) out.push(box)
    }
  }
  return out
}
