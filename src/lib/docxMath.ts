// Formulas in Word documents (OMML), set the way a formula is: fractions, roots, sums with their limits, brackets as tall
// as what they hold. Letters come from the same standard fonts as the rest, Greek and signs from the font of signs.
import type { Look, Thing } from './flow'
import type { Box, Pen, Seg } from './paint'
import type { Type } from './textSet'
import { flag, kid, kids, type Node } from './xml'

interface Piece {
  w: number
  above: number
  below: number
  draw(pen: Pen, x: number, y: number): Promise<void> | void
  /** Something a limit may stand over and under. */
  big?: boolean
}
const NONE: Piece = { w: 0, above: 0, below: 0, draw() {} }
/** How far over the line a fraction's bar runs, and a minus sign. */
const AXIS = 0.26

const RELATION = /^[=<>≤≥≠≈≡∼≅∝∈∉⊂⊃⊆⊇→←↔⇒⇐⇔∣:]$/
const BINARY = /^[+\-−±∓×÷∗·∙∪∩∧∨⊕⊗]$/

class Setter {
  constructor(
    readonly type: Type,
    readonly base: Look,
  ) {}

  private glyph(text: string, size: number, italic: boolean, bold = false): Piece {
    const look: Look = { ...this.base, font: 'Cambria', size, italic, bold, under: undefined, back: undefined, shift: undefined, raise: undefined, strike: false }
    return { w: this.type.width(text, look), above: size * 0.72, below: size * 0.2, draw: async (pen, x, y) => void (await pen.text(text, look, x, y)) }
  }
  private row(pieces: readonly Piece[], gap = 0): Piece {
    const list = pieces.filter((p) => p !== NONE)
    if (!list.length) return NONE
    if (list.length === 1) return list[0]
    return {
      w: list.reduce((t, p) => t + p.w, 0) + gap * (list.length - 1),
      above: Math.max(...list.map((p) => p.above)),
      below: Math.max(...list.map((p) => p.below)),
      async draw(pen, x, y) {
        for (const p of list) {
          await p.draw(pen, x, y)
          x += p.w + gap
        }
      },
    }
  }
  private space = (w: number): Piece => ({ w, above: 0, below: 0, draw() {} })

  /** The letters of a run: names of things slanted, numbers and signs upright, signs between two things with room round them. */
  private run(n: Node, size: number): Piece {
    const pr = kids(n, 'rPr')
    const sty = pr.map((p) => kid(p, 'sty')?.attrs.val).find(Boolean)
    const normal = pr.some((p) => kid(p, 'nor'))
    const bold = sty === 'b' || sty === 'bi'
    const slanted = !normal && sty !== 'p' && sty !== 'b'
    const text = kids(n, 't').map((t) => t.text).join('')
    if (normal) return text ? this.glyph(text, size, false, pr.some((p) => kid(p, 'b'))) : NONE
    const out: Piece[] = []
    let word = ''
    let way = false
    const settle = () => {
      if (word) out.push(this.glyph(word, size, way, bold))
      word = ''
    }
    for (const sign of text) {
      // Letters that are slanted by what they are in Unicode are slanted here by the font.
      const own = /[\u{1d400}-\u{1d7ff}\u210e]/u.test(sign)
      const ch = own ? sign.normalize('NFKC') : sign
      const lean = (own ? !/[\u{1d400}-\u{1d433}\u{1d7ce}-\u{1d7ff}]/u.test(sign) : slanted) && /[a-zA-Zα-ωϑϕϵı]/.test(ch)
      const around = RELATION.test(ch) ? size * 0.25 : BINARY.test(ch) ? size * 0.2 : 0
      if (around) {
        settle()
        const first = !out.length
        out.push(this.space(first && BINARY.test(ch) ? 0 : around), this.glyph(ch === '-' ? '−' : ch, size, false, bold), this.space(first && BINARY.test(ch) ? 0 : around))
        continue
      }
      if (lean !== way) settle()
      way = lean
      word += ch
    }
    settle()
    return this.row(out)
  }

  /** Everything in `n`, side by side. */
  all(n: Node | undefined, size: number): Piece {
    return this.row((n?.kids ?? []).map((k) => this.one(k, size)))
  }

  private stacked(top: Piece | null, mid: Piece, under: Piece | null, size: number): Piece {
    const w = Math.max(top?.w ?? 0, mid.w, under?.w ?? 0)
    const gap = size * 0.12
    return {
      w,
      above: mid.above + (top ? gap + top.below + top.above : 0),
      below: mid.below + (under ? gap + under.above + under.below : 0),
      async draw(pen, x, y) {
        await mid.draw(pen, x + (w - mid.w) / 2, y)
        if (top) await top.draw(pen, x + (w - top.w) / 2, y - mid.above - gap - top.below)
        if (under) await under.draw(pen, x + (w - under.w) / 2, y + mid.below + gap + under.above)
      },
    }
  }
  private scripts(e: Piece, sup: Piece | null, sub: Piece | null, size: number, before = false): Piece {
    const up = sup ? Math.max(size * 0.38, e.above - size * 0.35) : 0
    const down = sub ? Math.max(size * 0.18, e.below - size * 0.02) : 0
    const w = Math.max(sup?.w ?? 0, sub?.w ?? 0) + size * 0.05
    return {
      w: e.w + w,
      above: Math.max(e.above, sup ? up + sup.above : 0),
      below: Math.max(e.below, sub ? down + sub.below : 0, sup ? sup.below - up : 0),
      async draw(pen, x, y) {
        await e.draw(pen, before ? x + w : x, y)
        const at = (p: Piece) => (before ? x + w - p.w - size * 0.03 : x + e.w + size * 0.04)
        if (sup) await sup.draw(pen, at(sup), y - up)
        if (sub) await sub.draw(pen, at(sub), y + down)
      },
    }
  }
  /** A bracket as tall as `tall`, by stretching the letter. */
  private bracket(sign: string, tall: number, mid: number, size: number): Piece {
    if (!sign) return NONE
    const own = this.glyph(sign, size, false)
    const k = Math.max(1, tall / (size * 0.92))
    return {
      w: own.w * (k > 1.6 ? 1.15 : 1),
      above: tall / 2 + mid,
      below: tall / 2 - mid,
      async draw(pen, x, y) {
        if (k <= 1.05) return own.draw(pen, x, y)
        await pen.withinAsync(async () => {
          // The letter's own middle is put where the formula's is.
          pen.matrix(k > 1.6 ? 1.15 : 1, 0, 0, k, x, y - mid + size * 0.27 * k)
          await own.draw(pen, 0, 0)
        })
      },
    }
  }

  private one(n: Node, size: number): Piece {
    const small = Math.max(4.5, size * 0.7)
    const sup = () => this.all(kid(n, 'sup'), small)
    const sub = () => this.all(kid(n, 'sub'), small)
    const e = () => this.all(kid(n, 'e'), size)
    const line = Math.max(0.4, size * 0.05)
    const ink = this.base.colour
    switch (n.name) {
      case 'r':
        return this.run(n, size)
      case 'f': {
        const kind = kid(n, 'fPr', 'type')?.attrs.val
        const [num, den] = [this.all(kid(n, 'num'), size * (size < this.base.size ? 0.85 : 1)), this.all(kid(n, 'den'), size * (size < this.base.size ? 0.85 : 1))]
        if (kind === 'lin' || kind === 'skw') return this.row([num, this.glyph('/', size, false), den])
        const w = Math.max(num.w, den.w) + size * 0.2
        const gap = size * 0.14
        const mid = size * AXIS
        return {
          w: w + size * 0.1,
          above: mid + gap + num.below + num.above,
          below: gap + den.above + den.below - mid,
          async draw(pen, x, y) {
            const from = x + size * 0.05
            if (kind !== 'noBar') pen.rect({ x: from, y: y - mid - line / 2, w, h: line }, ink)
            await num.draw(pen, from + (w - num.w) / 2, y - mid - gap - num.below)
            await den.draw(pen, from + (w - den.w) / 2, y - mid + gap + den.above)
          },
        }
      }
      case 'sSup':
        return this.scripts(e(), sup(), null, size)
      case 'sSub':
        return this.scripts(e(), null, sub(), size)
      case 'sSubSup':
        return this.scripts(e(), sup(), sub(), size)
      case 'sPre':
        return this.scripts(e(), sup(), sub(), size, true)
      case 'rad': {
        const inside = e()
        const deg = flag(kid(n, 'radPr', 'degHide')?.attrs.val) || kid(n, 'radPr', 'degHide')?.attrs.val === undefined && !!kid(n, 'radPr', 'degHide') ? NONE : this.all(kid(n, 'deg'), size * 0.55) // prettier-ignore
        const [above, below] = [Math.max(inside.above, size * 0.6) + size * 0.14, Math.max(inside.below, size * 0.1)]
        const lead = Math.max(size * 0.5, deg.w + size * 0.25)
        const tall = above + below
        return {
          w: lead + inside.w + size * 0.12,
          above: Math.max(above + line, deg.w ? tall * 0.45 - below + deg.above + deg.below : 0),
          below,
          async draw(pen, x, y) {
            const [foot, top] = [y + below, y - above]
            const from = x + lead - size * 0.5
            const segs: Seg[] = [['M', from + size * 0.06, foot - tall * 0.42], ['L', from + size * 0.17, foot - tall * 0.48], ['L', from + size * 0.3, foot], ['L', from + size * 0.48, top], ['L', x + lead + inside.w + size * 0.08, top]]
            pen.stroke(segs, { colour: ink, width: line })
            await inside.draw(pen, x + lead, y)
            await deg.draw(pen, x + Math.max(0, lead - size * 0.3 - deg.w), foot - tall * 0.5 - deg.below)
          },
        }
      }
      case 'nary': {
        const pr = kid(n, 'naryPr')
        const chr = kid(pr, 'chr')?.attrs.val ?? '∫'
        const hide = (name: string) => (kid(pr, name) ? flag(kid(pr, name)!.attrs.val, true) : false)
        const tall = size * 1.5
        const sign = this.glyph(chr, tall, false)
        // Its middle on the formula's own.
        const drop = tall * 0.25 - size * AXIS
        const big: Piece = { w: sign.w, above: tall * 0.75 - drop, below: tall * 0.25 + drop, big: true, draw: (pen, x, y) => sign.draw(pen, x, y + drop) }
        const [over, under] = [hide('supHide') ? null : sup(), hide('subHide') ? null : sub()]
        const beside = (kid(pr, 'limLoc')?.attrs.val ?? (/[∫∬∭∮]/.test(chr) ? 'subSup' : 'undOvr')) === 'subSup'
        const some = (p: Piece | null) => (p && p !== NONE ? p : null)
        const head = beside ? this.scripts(big, some(over), some(under), tall * 0.8) : this.stacked(some(over), big, some(under), size)
        return this.row([head, this.space(size * 0.12), e()])
      }
      case 'd': {
        const pr = kid(n, 'dPr')
        const say = (name: string, or: string) => (kid(pr, name) ? (kid(pr, name)!.attrs.val ?? '') : or)
        const parts = kids(n, 'e').map((x) => this.all(x, size))
        const mid = size * AXIS
        const reach = Math.max(size * 0.46, ...parts.map((p) => Math.max(p.above - mid, p.below + mid)))
        const between = this.bracket(say('sepChr', '|'), reach * 2, mid, size)
        const inside = parts.flatMap((p, i) => (i ? [between, p] : [p]))
        return this.row([this.bracket(say('begChr', '('), reach * 2, mid, size), ...inside, this.bracket(say('endChr', ')'), reach * 2, mid, size)])
      }
      case 'func':
        return this.row([this.all(kid(n, 'fName'), size), this.space(size * 0.14), e()])
      case 'limLow':
        return this.stacked(null, e(), this.all(kid(n, 'lim'), small), size)
      case 'limUpp':
        return this.stacked(this.all(kid(n, 'lim'), small), e(), null, size)
      case 'acc': {
        const inside = e()
        const chr = kid(n, 'accPr', 'chr')?.attrs.val ?? '\u0302'
        const top = inside.above + size * 0.06
        return {
          ...inside,
          above: top + size * 0.22,
          async draw(pen, x, y) {
            await inside.draw(pen, x, y)
            const [mid, at, w] = [x + inside.w / 2, y - top, size * 0.28]
            const s = (segs: Seg[]) => pen.stroke(segs, { colour: ink, width: line })
            if (/[\u0304\u0305\u00af]/.test(chr)) s([['M', x, at], ['L', x + inside.w, at]])
            else if (/[\u20d7\u2192]/.test(chr)) s([['M', x, at], ['L', x + inside.w, at], ['L', x + inside.w - w * 0.4, at - w * 0.3], ['M', x + inside.w, at], ['L', x + inside.w - w * 0.4, at + w * 0.3]])
            else if (/[\u0303~]/.test(chr)) s([['M', mid - w, at], ['C', mid - w * 0.5, at - w * 0.7, mid + w * 0.5, at + w * 0.5, mid + w, at - w * 0.2]])
            else if (/[\u0307\u0308\u20db]/.test(chr)) for (const by of chr === '\u0307' ? [0] : chr === '\u0308' ? [-0.4, 0.4] : [-0.8, 0, 0.8]) pen.rect({ x: mid + by * w - line, y: at - line, w: line * 2, h: line * 2 }, ink)
            else if (chr === '\u030c') s([['M', mid - w * 0.6, at - w * 0.5], ['L', mid, at], ['L', mid + w * 0.6, at - w * 0.5]])
            else s([['M', mid - w * 0.6, at], ['L', mid, at - w * 0.5], ['L', mid + w * 0.6, at]])
          },
        }
      }
      case 'bar': {
        const inside = e()
        const under = kid(n, 'barPr', 'pos')?.attrs.val !== 'top'
        const gap = size * 0.1
        return { ...inside, above: inside.above + (under ? 0 : gap + line), below: inside.below + (under ? gap + line : 0), async draw(pen, x, y) { await inside.draw(pen, x, y); pen.rect({ x, y: under ? y + inside.below + gap : y - inside.above - gap, w: inside.w, h: line }, ink) } } // prettier-ignore
      }
      case 'groupChr': {
        const inside = e()
        const over = kid(n, 'groupChrPr', 'pos')?.attrs.val === 'top'
        const [gap, t] = [size * 0.08, size * 0.22]
        return {
          ...inside,
          above: inside.above + (over ? gap + t : 0),
          below: inside.below + (over ? 0 : gap + t),
          async draw(pen, x, y) {
            await inside.draw(pen, x, y)
            const [near, far] = over ? [y - inside.above - gap, y - inside.above - gap - t] : [y + inside.below + gap, y + inside.below + gap + t]
            const [mid, half, turn] = [x + inside.w / 2, (near + far) / 2, Math.min(t, inside.w / 4)]
            pen.stroke([['M', x, near], ['C', x, half, x, half, x + turn, half], ['L', mid - turn, half], ['C', mid, half, mid, half, mid, far], ['C', mid, half, mid, half, mid + turn, half], ['L', x + inside.w - turn, half], ['C', x + inside.w, half, x + inside.w, half, x + inside.w, near]], { colour: ink, width: line })
          },
        }
      }
      case 'm':
      case 'eqArr': {
        const rows = n.name === 'm' ? kids(n, 'mr').map((r) => kids(r, 'e').map((x) => this.all(x, size))) : kids(n, 'e').map((x) => [this.all(x, size)])
        if (!rows.length) return NONE
        const columns = Math.max(...rows.map((r) => r.length))
        const wide = Array.from({ length: columns }, (_, c) => Math.max(0, ...rows.map((r) => r[c]?.w ?? 0)))
        const [gapX, gapY] = [size * 0.8, size * 0.35]
        const tall = rows.map((r) => [Math.max(size * 0.6, ...r.map((p) => p.above)), Math.max(size * 0.15, ...r.map((p) => p.below))])
        const whole = tall.reduce((t, [a, b]) => t + a + b, 0) + gapY * (rows.length - 1)
        const mid = size * AXIS
        const centred = n.name === 'm'
        return {
          w: wide.reduce((t, w) => t + w, 0) + gapX * (columns - 1),
          above: whole / 2 + mid,
          below: whole / 2 - mid,
          async draw(pen, x, y) {
            let top = y - mid - whole / 2
            for (const [i, r] of rows.entries()) {
              let at = x
              for (const [c, p] of r.entries()) {
                await p.draw(pen, at + (centred ? (wide[c] - p.w) / 2 : 0), top + tall[i][0])
                at += wide[c] + gapX
              }
              top += tall[i][0] + tall[i][1] + gapY
            }
          },
        }
      }
      case 'borderBox': {
        const inside = e()
        const pad = size * 0.15
        return { w: inside.w + pad * 2, above: inside.above + pad, below: inside.below + pad, async draw(pen, x, y) { await inside.draw(pen, x + pad, y); const [a, b, c, d] = [x + line, y - inside.above - pad, x + inside.w + pad * 2 - line, y + inside.below + pad]; pen.stroke([['M', a, b], ['L', c, b], ['L', c, d], ['L', a, d], ['Z']], { colour: ink, width: line }) } } // prettier-ignore
      }
      case 'phant': {
        const inside = e()
        return flag(kid(n, 'phantPr', 'show')?.attrs.val, true) ? inside : { ...inside, draw() {} }
      }
      default:
        // Names and looks aside, whatever else there is holds parts of the formula.
        return /Pr$/.test(n.name) ? NONE : this.all(n, size)
    }
  }
}

/** A formula as something that stands in a line, `below` of it under the line. Null when there is nothing in it. */
export function readMath(n: Node, look: Look, type: Type): (Thing & { below: number }) | null {
  const set = new Setter(type, look)
  const parts = n.name === 'oMathPara' ? kids(n, 'oMath') : [n]
  const made = parts.map((p) => set.all(p, look.size)).filter((p) => p !== NONE)
  if (!made.length) return null
  const gap = look.size * 0.4
  const w = Math.max(...made.map((p) => p.w))
  const h = made.reduce((t, p) => t + p.above + p.below, 0) + gap * (made.length - 1)
  const below = made.at(-1)!.below
  return {
    w,
    h,
    below,
    async draw(pen: Pen, box: Box) {
      let y = box.y
      for (const p of made) {
        await p.draw(pen, box.x + (made.length > 1 ? 0 : (box.w - p.w) / 2), y + p.above)
        y += p.above + p.below + gap
      }
    },
  }
}
