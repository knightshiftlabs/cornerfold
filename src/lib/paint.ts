// Drawing on a PDF page the way Office files describe it: from the top left, down and to the right, in points. What is
// drawn is written straight into the page's own instructions, packed when the page is done, so a sheet of a hundred
// thousand cells doesn't pile up in memory.
import { PDFArray, PDFDict, PDFName, PDFString, type PDFDocument, type PDFPage, type PDFRef } from '@cantoo/pdf-lib'
import type { Colour } from './officeColour'
import { admit } from './imageLimits'
import { drawMetafile, isMetafile } from './metafile'
import { wordOperators } from './ocrLayer'
import { devicePicture, searchFont, wordSpots } from './scriptText'
import type { Line, Set as TextSet, Span, Style, Type } from './textSet'

export type Seg = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number] | ['Z']
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface Gradient {
  stops: { at: number; colour: Colour }[]
  /** Degrees, clockwise from left to right; or from a point outwards, as shares of the box. */
  angle?: number
  from?: [number, number]
}
/** A picture put in the file: dots, or a drawing that behaves like them. */
export interface Pictured {
  ref: PDFRef
  width: number
  height: number
}
export interface Picture {
  image: Pictured
  /** What is cut off each side, as shares of the picture. */
  crop?: { l: number; t: number; r: number; b: number }
  alpha?: number
  /** Repeated at this size instead of stretched. */
  tile?: { w: number; h: number }
}
export type Fill = Colour | { gradient: Gradient } | { picture: Picture }
export interface Stroke {
  colour: Colour
  width: number
  dash?: number[]
  round?: boolean
}

const N = PDFName.of
/** A number a page can hold: never "1e22", which no PDF may say, whatever sizes a broken file gives. */
const sound = (v: number) => (Number.isFinite(v) ? Math.max(-1e7, Math.min(1e7, v)) : v === Infinity ? 1e7 : v === -Infinity ? -1e7 : 0)
const n = (value: number) => written(sound(value))
const written = (v: number) => (Number.isInteger(v) ? String(v) : (Math.abs(v) < 1e-4 ? 0 : v).toFixed(Math.abs(v) < 10 ? 4 : 2).replace(/\.?0+$/, ''))
const rgb = (c: Colour) => `${n(c[0])} ${n(c[1])} ${n(c[2])}`

/** A box as a path, with corners rounded by `r`. */
export function boxPath({ x, y, w, h }: Box, r = 0): Seg[] {
  if (r <= 0) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']]
  const [q, k] = [Math.min(r, w / 2, h / 2), 0.5523]
  const c = q * (1 - k)
  return [
    ['M', x + q, y], ['L', x + w - q, y], ['C', x + w - c, y, x + w, y + c, x + w, y + q],
    ['L', x + w, y + h - q], ['C', x + w, y + h - c, x + w - c, y + h, x + w - q, y + h],
    ['L', x + q, y + h], ['C', x + c, y + h, x, y + h - c, x, y + h - q],
    ['L', x, y + q], ['C', x, y + c, x + c, y, x + q, y], ['Z'],
  ]
}
export const ellipsePath = (b: Box): Seg[] => {
  const [cx, cy, rx, ry] = [b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2]
  return [...arc(cx, cy, rx, ry, 0, 360), ['Z']]
}
/** Part of an ellipse, from `start` through `sweep` degrees, clockwise as seen. `join` draws a line to where it begins instead of moving there. */
export function arc(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number, join = false): Seg[] {
  const parts = Math.max(1, Math.ceil(Math.abs(sweep) / 90 - 1e-9))
  const step = ((sweep / parts) * Math.PI) / 180
  const k = (4 / 3) * Math.tan(step / 4)
  let a = (start * Math.PI) / 180
  const out: Seg[] = [[join ? 'L' : 'M', cx + rx * Math.cos(a), cy + ry * Math.sin(a)]]
  for (let i = 0; i < parts; i++, a += step) {
    const [c1, s1, c2, s2] = [Math.cos(a), Math.sin(a), Math.cos(a + step), Math.sin(a + step)]
    out.push(['C', cx + rx * (c1 - k * s1), cy + ry * (s1 + k * c1), cx + rx * (c2 + k * s2), cy + ry * (s2 - k * c2), cx + rx * c2, cy + ry * s2])
  }
  return out
}

/** What a pen draws on: a page, or a drawing used on pages. */
interface Surface {
  height: number
  resources: () => PDFDict
  put: (instructions: string, links: PDFRef[]) => void
}
const onPage = (doc: PDFDocument, page: PDFPage): Surface => ({
  height: page.getHeight(),
  resources: () => page.node.normalizedEntries().Resources,
  put(instructions, links) {
    const ctx = doc.context
    page.node.set(N('Contents'), ctx.register(ctx.flateStream(instructions)))
    if (!links.length) return
    const annots = PDFArray.withContext(ctx)
    links.forEach((l) => annots.push(l))
    page.node.set(N('Annots'), annots)
  },
})
/** Makes a drawing that can be placed like a picture. `work` says whether anything came of it. */
export async function drawnApart(doc: PDFDocument, type: Type, width: number, height: number, work: (pen: Pen) => Promise<boolean>): Promise<Pictured | null> {
  const ctx = doc.context
  const resources = ctx.obj({}) as PDFDict
  let ref: PDFRef | undefined
  const pen = new Pen(doc, { height, resources: () => resources, put: (instructions) => void (ref = ctx.register(ctx.flateStream(instructions, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, width, height], Matrix: [1 / width, 0, 0, 1 / height, 0, 0], Resources: resources }))) }, type)
  if (!(await work(pen))) return null
  pen.finish()
  return ref ? { ref, width, height } : null
}

export class Pen {
  private out: string[] = []
  private on: Surface
  private fonts = new Map<PDFRef, string>()
  private images = new Map<PDFRef, string>()
  private looks = new Map<string, string>()
  private shadings = 0
  private links: PDFRef[] = []
  /** What the next instructions would only say again. */
  private last = { fill: '', stroke: '' }
  constructor(
    readonly doc: PDFDocument,
    on: PDFPage | Surface,
    readonly type: Type,
  ) {
    this.on = 'resources' in on ? on : onPage(doc, on)
    this.out.push(`1 0 0 -1 0 ${n(this.on.height)} cm`)
  }

  private resource(kind: 'Font' | 'XObject' | 'ExtGState' | 'Shading', name: string, value: PDFRef | PDFDict) {
    const Resources = this.on.resources()
    let of = Resources.lookupMaybe(N(kind), PDFDict)
    if (!of) Resources.set(N(kind), (of = this.doc.context.obj({}) as PDFDict))
    of.set(N(name), value)
    return `/${name}`
  }
  private once<K>(map: Map<K, string>, key: K, make: () => string) {
    let name = map.get(key)
    if (!name) map.set(key, (name = make()))
    return name
  }

  /** Does `work` with everything it changes put back afterwards. */
  within(work: () => void) {
    this.save()
    work()
    this.restore()
  }
  async withinAsync(work: () => Promise<void>) {
    this.save()
    await work()
    this.restore()
  }
  private kept: { fill: string; stroke: string }[] = []
  save() {
    this.out.push('q')
    this.kept.push({ ...this.last })
  }
  restore() {
    this.out.push('Q')
    this.last = this.kept.pop()!
  }
  matrix(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.out.push(`${[a, b, c, d].map((v) => sound(v).toFixed(6).replace(/\.?0+$/, '') || '0').join(' ')} ${n(e)} ${n(f)} cm`)
  }
  move(x: number, y: number) {
    this.matrix(1, 0, 0, 1, x, y)
  }
  /** Turns everything after it clockwise round a point, and mirrors it if asked. */
  turn(degrees: number, cx: number, cy: number, flipH = false, flipV = false) {
    const t = (degrees * Math.PI) / 180
    const [c, s, h, v] = [Math.cos(t), Math.sin(t), flipH ? -1 : 1, flipV ? -1 : 1]
    this.matrix(c * h, s * h, -s * v, c * v, cx - cx * c * h + cy * s * v, cy - cx * s * h - cy * c * v)
  }

  private path(segs: readonly Seg[]) {
    for (const s of segs) {
      if (s[0] === 'Z') this.out.push('h')
      else this.out.push(`${s.slice(1).map((v) => n(v as number)).join(' ')} ${s[0] === 'M' ? 'm' : s[0] === 'L' ? 'l' : 'c'}`)
    }
  }
  clip(segs: readonly Seg[], evenOdd = false) {
    this.path(segs)
    this.out.push(evenOdd ? 'W* n' : 'W n')
  }
  private alpha(fill: number, stroke = fill) {
    const key = `${n(fill)}/${n(stroke)}`
    const name = this.once(this.looks, key, () => this.resource('ExtGState', `G${this.looks.size + 1}`, this.doc.context.obj({ Type: 'ExtGState', ca: fill, CA: stroke }) as PDFDict))
    this.out.push(`${name} gs`)
  }
  /** Mixes what `work` draws with what is there: `Multiply` keeps what is darker, `Screen` what is lighter. */
  mix(how: 'Multiply' | 'Screen', work: () => void) {
    this.within(() => {
      const name = this.once(this.looks, how, () => this.resource('ExtGState', `G${this.looks.size + 1}`, this.doc.context.obj({ Type: 'ExtGState', BM: how }) as PDFDict))
      this.out.push(`${name} gs`)
      work()
    })
  }
  private see(alpha: number, work: () => void) {
    if (alpha >= 0.999) return work()
    if (alpha <= 0.001) return
    this.within(() => {
      this.alpha(alpha)
      work()
    })
  }
  private ink(c: Colour) {
    const say = `${rgb(c)} rg`
    if (say !== this.last.fill) this.out.push((this.last.fill = say))
  }

  fill(segs: readonly Seg[], fill: Fill, box: Box, evenOdd = false) {
    if (Array.isArray(fill))
      return this.see(fill[3], () => {
        this.ink(fill)
        this.path(segs)
        this.out.push(evenOdd ? 'f*' : 'f')
      })
    if ('gradient' in fill)
      return this.see(fill.gradient.stops.reduce((a, s) => a + s.colour[3], 0) / fill.gradient.stops.length, () =>
        this.within(() => {
          this.clip(segs, evenOdd)
          this.shade(fill.gradient, box)
        }),
      )
    this.within(() => {
      this.clip(segs, evenOdd)
      const { tile } = fill.picture
      if (!tile) return this.picture(fill.picture, box)
      const [across, down] = [Math.ceil(box.w / tile.w), Math.ceil(box.h / tile.h)]
      // Too many to be seen apart: stretched instead.
      if (!(across * down <= 2500)) return this.picture(fill.picture, box)
      for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) this.picture(fill.picture, { x: box.x + x * tile.w, y: box.y + y * tile.h, ...tile })
    })
  }
  /** A box of one colour, the commonest thing drawn. */
  rect(b: Box, fill: Colour) {
    this.see(fill[3], () => {
      this.ink(fill)
      this.out.push(`${n(b.x)} ${n(b.y)} ${n(b.w)} ${n(b.h)} re f`)
    })
  }
  private pen(s: Stroke) {
    const say = `${rgb(s.colour)} RG ${n(s.width)} w [${(s.dash ?? []).map(n).join(' ')}] 0 d ${s.round ? '1 J 1 j' : '0 J 0 j'}`
    if (say !== this.last.stroke) this.out.push((this.last.stroke = say))
  }
  stroke(segs: readonly Seg[], s: Stroke) {
    if (s.width <= 0 && !segs.length) return
    this.see(s.colour[3], () => {
      this.pen(s)
      this.path(segs)
      this.out.push('S')
    })
  }

  private shade(g: Gradient, b: Box) {
    const ctx = this.doc.context
    const stops = [...g.stops].sort((x, y) => x.at - y.at)
    if (stops[0].at > 0) stops.unshift({ ...stops[0], at: 0 })
    if (stops.at(-1)!.at < 1) stops.push({ ...stops.at(-1)!, at: 1 })
    const part = (a: Colour, z: Colour) => ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: a.slice(0, 3), C1: z.slice(0, 3), N: 1 })
    const pairs = stops.slice(1).map((s, i) => part(stops[i].colour, s.colour))
    const fn = pairs.length === 1 ? pairs[0] : ctx.obj({ FunctionType: 3, Domain: [0, 1], Functions: pairs, Bounds: stops.slice(1, -1).map((s) => s.at), Encode: pairs.flatMap(() => [0, 1]) })
    let coords: number[]
    let kind = 2
    if (g.from) {
      kind = 3
      const [cx, cy] = [b.x + b.w * g.from[0], b.y + b.h * g.from[1]]
      const far = Math.max(...[[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => Math.hypot(x - cx, y - cy)))
      coords = [cx, cy, 0, cx, cy, far]
    } else {
      // The line runs through the middle, just long enough for the corners to have the first and last colours.
      const t = ((g.angle ?? 0) * Math.PI) / 180
      const [dx, dy] = [Math.cos(t), Math.sin(t)]
      const half = (Math.abs(b.w * dx) + Math.abs(b.h * dy)) / 2
      const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2]
      coords = [cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half]
    }
    const shading = ctx.obj({ ShadingType: kind, ColorSpace: 'DeviceRGB', Coords: coords, Function: fn, Extend: [true, true] }) as PDFDict
    this.out.push(`${this.resource('Shading', `S${++this.shadings}`, ctx.register(shading))} sh`)
  }

  picture(p: Picture, b: Box) {
    const { l = 0, t = 0, r = 0, b: bottom = 0 } = p.crop ?? {}
    const [w, h] = [1 - l - r, 1 - t - bottom]
    if (!(w > 0.0001 && h > 0.0001) || !b.w || !b.h) return
    this.see(p.alpha ?? 1, () =>
      this.within(() => {
        if (l || t || r || bottom) this.clip(boxPath(b))
        const [fw, fh] = [b.w / w, b.h / h]
        const name = this.once(this.images, p.image.ref, () => this.resource('XObject', `P${this.images.size + 1}`, p.image.ref))
        this.matrix(fw, 0, 0, -fh, b.x - l * fw, b.y - t * fh + fh)
        this.out.push(`${name} Do`)
      }),
    )
  }

  /** Text on one line, from `x`, its letters standing on `y`, with `gap` more at each space. Returns how far along it ends. */
  async text(text: string, s: Style, x: number, y: number, gap = 0): Promise<number> {
    const lift = s.shift === 'up' ? -s.size * 0.33 : s.shift === 'down' ? s.size * 0.12 : 0
    let at = x
    for (const run of this.type.set(text, s)) {
      const spaces = gap ? (run.text.match(/ /g)?.length ?? 0) : 0
      if (run.device && spaces) {
        // A picture of several words can't be drawn apart, so each has its own.
        for (const part of run.text.split(/( )/)) {
          for (const one of part ? this.type.set(part, s) : []) {
            if (one.device) await this.deviceRun(one, at, y + lift)
            at += one.width
          }
          if (part === ' ') at += gap
        }
        continue
      }
      if (run.device) await this.deviceRun(run, at, y + lift)
      else if (run.codes) this.letters(run, s.colour, at, y + lift, gap)
      at += run.width + spaces * gap
    }
    const thick = Math.max(0.4, s.size / 16)
    if (s.underline) this.rect({ x, y: y + s.size * 0.11 - thick / 2, w: at - x, h: thick }, s.colour)
    if (s.strike) this.rect({ x, y: y - s.size * 0.27 - thick / 2, w: at - x, h: thick }, s.colour)
    return at
  }
  private letters(run: TextSet, colour: Colour, x: number, y: number, gap = 0) {
    this.see(colour[3], () => {
      this.ink(colour)
      const font = this.once(this.fonts, run.font.ref, () => this.resource('Font', `F${this.fonts.size + 1}`, run.font.ref))
      const spread = gap && run.text.includes(' ')
      // Letters of two bytes each know no wider spaces: the line is written with a step after each.
      const shown = spread && run.wide ? `[${[...run.text].map((ch, i) => `<${run.codes.slice(i * 4, i * 4 + 4)}>${ch === ' ' ? ` ${n((-gap * 1000) / (run.size * run.squeeze))} ` : ''}`).join('').replace(/></g, '')}] TJ` : `<${run.codes}> Tj`
      this.out.push(`BT ${font} ${n(run.size)} Tf ${n(run.squeeze * 100)} Tz ${run.spacing ? `${n(run.spacing / run.squeeze)} Tc ` : ''}${spread && !run.wide ? `${n(gap / run.squeeze)} Tw ` : ''}1 0 0 -1 ${n(x)} ${n(y)} Tm ${shown}${run.spacing ? ' 0 Tc' : ''}${spread && !run.wide ? ' 0 Tw' : ''} ET`)
    })
  }
  private async deviceRun(run: TextSet, x: number, y: number) {
    if (!run.text.trim()) return
    const { image, p } = devicePicture(this.doc, run.text, run.device!)
    this.picture({ image }, { x, y: y - p.ascent, w: p.width, h: p.ascent + p.descent })
    // The same words over it, unseen, so they can be searched and copied.
    const font = this.once(this.fonts, searchFont(this.doc), () => this.resource('Font', `F${this.fonts.size + 1}`, searchFont(this.doc)))
    const words = wordSpots(run.text, run.device!).map((w) => ({ text: w.text, x: w.offset, y: -run.size * 0.2, angle: 0, width: w.width, height: run.size }))
    this.within(() => {
      this.matrix(1, 0, 0, -1, x, y)
      for (const op of wordOperators(N(font.slice(1)), words)) this.out.push(op.toString())
    })
  }

  /** A line set by breakLines, from `x`, standing on `y`. `gap` is added at each space, for text spread to both edges. */
  async line(line: Line, x: number, y: number, gap = 0) {
    let at = x
    for (const s of line.spans) {
      const from = at
      if (gap) {
        for (const part of s.text.split(/( )/)) {
          at = await this.text(part, s.style, at, y)
          if (part === ' ') at += gap
        }
      } else at = await this.text(s.text, s.style, at, y)
      if (s.link) this.link(s.link, { x: from, y: y - line.above, w: at - from, h: line.above + line.below })
    }
  }

  /** Where a box in the coordinates now in use lies on the page isn't known here, so links are only made for upright content. */
  linkOffset: [number, number, number] | null = [0, 0, 1]
  link(url: string, b: Box) {
    if (!this.linkOffset || !/^(https?|mailto|tel):/i.test(url) || url.length > 2000) return
    const [dx, dy, k] = this.linkOffset
    const [x, y, w, h] = [b.x * k + dx, b.y * k + dy, b.w * k, b.h * k]
    const top = this.on.height
    const ctx = this.doc.context
    this.links.push(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, top - y - h, x + w, top - y].map(sound), Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(decodeSafely(url))) } })))
  }

  /** Leads from a box to another place in the document. */
  jump(b: Box, dest: PDFArray) {
    if (!this.linkOffset) return
    const [dx, dy, k] = this.linkOffset
    const [x, y, w, h] = [b.x * k + dx, b.y * k + dy, b.w * k, b.h * k]
    const ctx = this.doc.context
    const link = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, this.on.height - y - h, x + w, this.on.height - y].map(sound), Border: [0, 0, 0] }) as PDFDict
    link.set(N('Dest'), dest)
    this.links.push(ctx.register(link))
  }

  /** Puts what was drawn on the page. */
  finish() {
    this.on.put(this.out.join('\n'), this.links)
    this.out = []
  }
}
const decodeSafely = (url: string) => {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

export interface Changes {
  two?: [Colour, Colour]
  grey?: boolean
  level?: number
  light?: [number, number]
  swap?: [Colour, Colour]
}
/** Makes the changes a file asks for to a picture's dots, four numbers each. */
export function change(d: Uint8ClampedArray, c: Changes) {
  const [from, to] = (c.swap ?? []).map((x) => x.map((v) => Math.round(v * 255)))
  const slope = c.light ? (c.light[1] >= 1 ? 1e6 : c.light[1] > 0 ? 1 / (1 - c.light[1]) : 1 + c.light[1]) : 1
  for (let i = 0; i < d.length; i += 4) {
    if (from && Math.abs(d[i] - from[0]) + Math.abs(d[i + 1] - from[1]) + Math.abs(d[i + 2] - from[2]) < 4) {
      ;[d[i], d[i + 1], d[i + 2]] = to
      d[i + 3] = Math.min(d[i + 3], to[3])
    }
    if (c.light) for (let k = 0; k < 3; k++) d[i + k] = ((d[i + k] / 255 - 0.5) * slope + 0.5 + c.light[0]) * 255
    if (!c.grey && !c.two && c.level === undefined) continue
    const grey = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
    for (let k = 0; k < 3; k++) d[i + k] = 255 * (c.two ? c.two[0][k] + (c.two[1][k] - c.two[0][k]) * grey : c.level !== undefined ? Number(grey >= c.level) : grey)
  }
}

/** The pictures of one document, each put in once, however often it is shown. */
export class Pictures {
  private made = new Map<string, Promise<Pictured | null>>()
  constructor(
    readonly doc: PDFDocument,
    readonly type: Type,
  ) {}
  get(name: string, bytes: Uint8Array | undefined, changes?: Changes): Promise<Pictured | null> {
    const key = changes ? name + JSON.stringify(changes) : name
    let p = this.made.get(key)
    if (!p) {
      p = this.embed(bytes, changes).catch(() => null)
      this.made.set(key, p)
      void p.then((i) => i || this.type.notes.pictures++)
    }
    return p
  }
  private async embed(b: Uint8Array | undefined, changes?: Changes): Promise<Pictured | null> {
    if (!b?.length) return null
    if ((b[0] === 0x1f && b[1] === 0x8b) || isMetafile(b)) return drawMetafile(b, this.doc, this.type, (inside) => (isMetafile(inside) ? Promise.resolve(null) : this.embed(inside).catch(() => null)))
    admit(b)
    if (!changes && b[0] === 0x89 && b[1] === 0x50) return this.doc.embedPng(b)
    if (!changes && b[0] === 0xff && b[1] === 0xd8) return this.doc.embedJpg(b)
    // Other kinds, if the browser knows them.
    const bmp = await createImageBitmap(new Blob([b as BlobPart]))
    const canvas = new OffscreenCanvas(bmp.width, bmp.height)
    try {
      const g = canvas.getContext('2d')!
      g.drawImage(bmp, 0, 0)
      if (changes) {
        const dots = g.getImageData(0, 0, bmp.width, bmp.height)
        change(dots.data, changes)
        g.putImageData(dots, 0, 0)
      }
      // A photo stays a photo, unless part of it was made clear.
      const photo = b[0] === 0xff && !changes?.swap
      const out = new Uint8Array(await (await canvas.convertToBlob(photo ? { type: 'image/jpeg', quality: 0.9 } : { type: 'image/png' })).arrayBuffer())
      return await (photo ? this.doc.embedJpg(out) : this.doc.embedPng(out))
    } finally {
      bmp.close()
      canvas.width = canvas.height = 0
    }
  }
}
export type { Line, Span }
