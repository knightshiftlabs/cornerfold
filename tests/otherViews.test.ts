// Pages that show another part of something a redacted page shows: a spread split in two, by its edges or by its placing.
import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, type PDFRef } from '@cantoo/pdf-lib'
import { otherViews } from '../src/lib/otherViews'

const N = PDFName.of
type Maker = (doc: PDFDocument, things: { image: PDFRef; form: PDFRef }) => { content: string | PDFRef; box?: [number, number, number, number]; crop?: [number, number, number, number]; name?: 'Im' | 'Fm' }[]
async function file(make: Maker) {
  const doc = await PDFDocument.create()
  const c = doc.context
  const image = c.register(c.stream('', { Type: 'XObject', Subtype: 'Image', Width: 2000, Height: 1000 }))
  const form = c.register(c.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1200, 800] }))
  for (const p of make(doc, { image, form })) {
    const page = doc.addPage([600, 800])
    page.node.set(N('Resources'), c.obj({ XObject: { Im: image, Fm: form } }))
    page.node.set(N('Contents'), typeof p.content === 'string' ? c.register(c.stream(p.content)) : p.content)
    if (p.box) page.setMediaBox(p.box[0], p.box[1], p.box[2] - p.box[0], p.box[3] - p.box[1])
    if (p.crop) page.setCropBox(p.crop[0], p.crop[1], p.crop[2] - p.crop[0], p.crop[3] - p.crop[1])
  }
  return doc
}
const spread = (doc: PDFDocument) => doc.context.register(doc.context.stream('q 1200 0 0 800 0 0 cm /Im Do Q'))

describe('a page that is another view of a redacted one', () => {
  const cases: [string, Maker, number[]][] = [
    ['one drawing, two halves by their edges', (d) => ((s) => [{ content: s, box: [0, 0, 600, 800] }, { content: s, box: [600, 0, 1200, 800] }])(spread(d)), [1]],
    ['one drawing, cropped', (d) => ((s) => [{ content: s, box: [0, 0, 1200, 800], crop: [0, 0, 600, 800] }, { content: s, box: [0, 0, 1200, 800], crop: [600, 0, 1200, 800] }])(spread(d)), [1]],
    ['one picture, in drawings of their own, cropped', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q', box: [0, 0, 600, 800] }, { content: 'q 1200 0 0 800 0 0 cm /Im Do Q', box: [600, 0, 1200, 800] }], [1]],
    ['one picture, moved half off the page', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 1 0 0 1 -600 0 cm q 1200 0 0 800 0 0 cm /Im Do Q Q' }], [1]],
    ['one form, moved half off the page', () => [{ content: 'q /Fm Do Q' }, { content: 'q 1 0 0 1 -600 0 cm /Fm Do Q' }], [1]],
    ['one picture, turned', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 0 800 -1200 0 600 0 cm /Im Do Q' }], [1]],
    ['a logo on every page', () => [{ content: 'q 60 0 0 30 20 740 cm /Im Do Q' }, { content: 'q 60 0 0 30 20 740 cm /Im Do Q' }, { content: 'q 90 0 0 45 400 20 cm /Im Do Q' }], []],
    ['a background that runs over the edge the same way on every page', () => [{ content: 'q 660 0 0 860 -30 -30 cm /Im Do Q' }, { content: 'q 660 0 0 860 -30 -30 cm /Im Do Q' }], []],
    ['the redacted page shows a part, the other the whole', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 600 0 0 300 0 0 cm /Im Do Q' }], []],
    ['nothing in common but the list', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: '0 0 9 9 re f' }], []],
    ['a word in brackets that looks like a drawing', () => [{ content: 'q 1200 0 0 800 0 0 cm /Im Do Q' }, { content: '(q 1 0 0 1 -600 0 cm /Im Do) Tj' }], []],
    ['one picture, cropped by a clipping box', () => [{ content: 'q 0 0 300 800 re W n 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 300 0 300 800 re W n 600 0 0 800 0 0 cm /Im Do Q' }], [1]],
    ['one picture, cropped by lines, and by two boxes one within the other', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 300 0 m 600 0 l 600 800 l 300 800 l h W* n 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 0 0 600 800 re W n q 0 0 600 100 re W n 600 0 0 800 0 0 cm /Im Do Q Q' }], [1, 2]],
    ['one picture, clipped away altogether', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 0 0 0 0 re W n 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q W n 600 0 0 800 0 0 cm /Im Do Q' }], [1, 2]],
    ['a clip that ends before the picture', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 0 0 9 9 re W n Q q 600 0 0 800 0 0 cm /Im Do Q' }, { content: '0 0 9 9 re f q 600 0 0 800 0 0 cm /Im Do Q' }], []],
    ['the same clip on every page', () => [{ content: 'q 0 0 300 800 re W n 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 0 0 300 800 re W n 600 0 0 800 0 0 cm /Im Do Q' }], []],
    ['a small picture in the content, whose data looks like drawing', () => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q BI /W 1 /H 1 ID q 0 0 1 1 re W n 0 0 0 0 0 0 cm EI Q q 600 0 0 800 0 0 cm /Im Do Q' }], []],
    ['one picture, squashed to nothing, among words that make no sense', () => [{ content: '/Im Do' }, { content: 'q 0 0 0 0 0 0 cm /Im Do Q Q Q Q . - + cm Do' }, { content: '. - + cm Do re W n Q Q 1 cm' }], [1]],
  ]
  for (const [name, make, expected] of cases)
    it(`${name}: ${expected.length ? 'found' : 'left alone'}`, async () => {
      const doc = await file(make)
      const rest = doc.getPageIndices().slice(1)
      expect(otherViews(doc, [0], rest)).toEqual(expected)
    })
})

describe('drawings within drawings', () => {
  /** Two pages, each showing one drawing of its own that holds the same picture; and what page 2's drawing says. */
  async function nested(second: string, more: Record<string, unknown> = {}) {
    const doc = await PDFDocument.create()
    const c = doc.context
    const image = c.register(c.stream('', { Type: 'XObject', Subtype: 'Image', Width: 2000, Height: 1000 }))
    for (const [i, content] of ['q 600 0 0 800 0 0 cm /Im Do Q', second].entries()) {
      const form = c.register(c.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Resources: { XObject: { Im: image } }, ...(i ? more : {}) } as never))
      const page = doc.addPage([600, 800])
      page.node.set(N('Resources'), c.obj({ XObject: { Fm: form } }))
      page.node.set(N('Contents'), c.register(c.stream('/Fm Do')))
    }
    return otherViews(doc, [0], [1])
  }
  it('finds the picture cropped by the drawing around it, by its box, its placing or its clip', async () => {
    expect(await nested('q 600 0 0 800 0 0 cm /Im Do Q')).toEqual([])
    expect(await nested('q 300 0 300 800 re W n 600 0 0 800 0 0 cm /Im Do Q')).toEqual([1])
    expect(await nested('q 600 0 0 800 0 0 cm /Im Do Q', { BBox: [0, 0, 600, 400] })).toEqual([1])
    expect(await nested('q 600 0 0 800 0 0 cm /Im Do Q', { Matrix: [1, 0, 0, 1, 300, 0] })).toEqual([1])
  })
  it('takes a drawing that can’t be read to hide what it holds, and one that draws itself comes to an end', async () => {
    const doc = await PDFDocument.create()
    const c = doc.context
    const image = c.register(c.stream('', { Type: 'XObject', Subtype: 'Image', Width: 2000, Height: 1000 }))
    const list = { XObject: { Im: image } }
    const add = (contents: PDFRef, resources: object) => {
      const page = doc.addPage([600, 800])
      page.node.set(N('Resources'), c.obj(resources as never))
      page.node.set(N('Contents'), contents)
    }
    add(c.register(c.stream('q 600 0 0 800 0 0 cm /Im Do Q')), list)
    add(c.register(c.stream('not zipped', { Filter: 'FlateDecode' })), list)
    const again = c.nextRef()
    c.assign(again, c.stream('/Fm Do /Fm Do /Im Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Resources: { XObject: { Fm: again, Im: image } } } as never))
    add(c.register(c.stream('/Fm Do')), { XObject: { Fm: again } })
    add(c.register(c.stream('0 0 9 9 re f')), {})
    const t = performance.now()
    expect(otherViews(doc, [0], [1, 2, 3])).toEqual([1]) // page 3 shows the picture whole, though tiny
    expect(performance.now() - t).toBeLessThan(5000)
    // The other way round: the redacted page is the one that can't be read, so it may show everything.
    expect(otherViews(doc, [1], [0, 3])).toEqual([])
  })
})

describe('against a count of points', () => {
  // Pictures placed at random: turned by quarters, flipped, stretched, moved off the page, and clipped by boxes and by
  // paths of every kind. What each page shows is worked out here the slow way, by looking at 40 × 40 points of the
  // picture, and the answer must be the same.
  type M = [number, number, number, number, number, number]
  const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]]
  let seed = 7
  const r = () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
  const between = (a: number, b: number) => a + r() * (b - a)
  const pick = <T,>(...v: T[]): T => v[Math.floor(r() * v.length)]
  const BOX = { x: 40, y: 30, w: 600, h: 500 } // the page's edges don't start at nothing

  /** One page's content, and the points of the picture seen on it. */
  function page(form: boolean) {
    let ctm: M = [1, 0, 0, 1, 0, 0]
    let clip = [BOX.x, BOX.y, BOX.x + BOX.w, BOX.y + BOX.h]
    const out: string[] = []
    const n = (v: number) => v.toFixed(9)
    const cm = (m: M) => ((ctm = mul(m, ctm)), out.push(`${m.map(n).join(' ')} cm`))
    if (r() < 0.3) out.push('q', '5 0 0 5 9 9 cm', '0 0 1 1 re W n', 'Q') // over before the picture
    out.push('q')
    if (r() < 0.5) cm([1, 0, 0, 1, Math.round(between(-60, 60)), Math.round(between(-60, 60))])
    if (r() < 0.6) {
      // A clip, in the measure of the page as it is at this point.
      const [l, b] = [Math.round(between(0, 350)), Math.round(between(0, 300))]
      const [w, h] = [Math.round(between(60, 500)), Math.round(between(60, 400))]
      const [R, T] = [l + w, b + h]
      out.push(
        pick(
          `${l} ${b} ${w} ${h} re`,
          `${R} ${T} ${-w} ${-h} re`,
          `${l} ${b} m ${R} ${b} l ${R} ${T} l ${l} ${T} l h`,
          `${l} ${b} m ${R} ${b} ${R} ${T} ${l} ${T} c h`,
          `${l} ${b} m ${R} ${b} ${R} ${T} v ${l} ${T} l h`,
          `${l} ${T} m ${R} ${b} ${l} ${b} y ${R} ${T} l h`,
        ),
        pick('W', 'W*'),
        pick('n', 'f', 'S', 'B', 's', 'b', 'f*', 'B*', 'b*', 'F'),
      )
      const [x1, y1] = [ctm[0] * l + ctm[4], ctm[3] * b + ctm[5]]
      const [x2, y2] = [ctm[0] * R + ctm[4], ctm[3] * T + ctm[5]]
      clip = [Math.max(clip[0], Math.min(x1, x2)), Math.max(clip[1], Math.min(y1, y2)), Math.min(clip[2], Math.max(x1, x2)), Math.min(clip[3], Math.max(y1, y2))]
    }
    if (r() < 0.3) out.push(`${n(between(0, 99))} 0 9 9 re ${pick('f', 'S')}`) // drawn, but clips nothing
    if (r() < 0.3) out.push('q', '0.5 0 0 0.5 0 0 cm', 'Q')
    if (r() < 0.2) out.push('BI /W 1 /H 1 /CS /G /BPC 8 ID q 0 0 1 1 re W n Q 9 0 0 9 0 0 cm EI')
    const [w, h] = [Math.round(between(200, 900)), Math.round(between(200, 800))]
    cm([1, 0, 0, 1, Math.round(between(-200, 300)), Math.round(between(-200, 300))])
    cm(pick<M>([w, 0, 0, h, 0, 0], [0, w, -h, 0, h, 0], [-w, 0, 0, -h, w, h], [0, -w, h, 0, 0, w], [w, 0, 0, -h, 0, h], [-w, 0, 0, h, w, 0]))
    if (form) cm([1 / 1200, 0, 0, 1 / 800, 0, 0]) // the form's own measure is 1200 by 800
    out.push(`/${form ? 'Fm' : 'Im'} Do`, 'Q')
    const seen: [number, number][] = []
    for (let i = 0; i < 40; i++)
      for (let k = 0; k < 40; k++) {
        const [u, v] = [(i + 0.5) / 40, (k + 0.5) / 40]
        const [px, py] = form ? [u * 1200, v * 800] : [u, v]
        const [x, y] = [ctm[0] * px + ctm[2] * py + ctm[4], ctm[1] * px + ctm[3] * py + ctm[5]]
        if (x > clip[0] && x < clip[2] && y > clip[1] && y < clip[3]) seen.push([u, v])
      }
    const box = seen.length ? [Math.min(...seen.map((p) => p[0])), Math.min(...seen.map((p) => p[1])), Math.max(...seen.map((p) => p[0])), Math.max(...seen.map((p) => p[1]))] : null
    return { content: out.join('\n'), box }
  }

  for (const form of [false, true])
    it(`says the same, for ${form ? 'drawings' : 'pictures'}`, async () => {
      const tally = { flagged: 0, left: 0, close: 0 }
      for (let i = 0; i < 400; i++) {
        const [a, b] = [page(form), page(form)]
        const edges: [number, number, number, number] = [BOX.x, BOX.y, BOX.x + BOX.w, BOX.y + BOX.h]
        const doc = await file(() => [{ content: a.content, box: edges }, { content: b.content, box: edges }])
        // How far what page 1 shows goes beyond what page 2 shows, on the side where it goes furthest.
        const beyond = !a.box ? -1 : !b.box ? 1 : Math.max(b.box[0] - a.box[0], b.box[1] - a.box[1], a.box[2] - b.box[2], a.box[3] - b.box[3])
        // Within a point or two of the allowance, or of not being seen at all, 40 points can't tell.
        const slim = [a.box, b.box].some((x) => x && Math.min(x[2] - x[0], x[3] - x[1]) < 0.05) || (!a.box && r() >= 0) || !b.box
        if (slim || Math.abs(beyond - 0.03) < 0.028) {
          tally.close++
          continue
        }
        const expected = beyond > 0.03
        expect(otherViews(doc, [0], [1]), `${a.content}\n----\n${b.content}\nbeyond ${beyond}`).toEqual(expected ? [1] : [])
        tally[expected ? 'flagged' : 'left']++
      }
      // Enough of each kind for the comparison to mean something.
      expect(tally.flagged).toBeGreaterThan(100)
      expect(tally.left).toBeGreaterThan(15)
    }, 60_000)

  it('a page that is itself redacted is not asked about, and the redacted page may show nothing of the picture', async () => {
    const doc = await file(() => [{ content: 'q 600 0 0 800 0 0 cm /Im Do Q' }, { content: 'q 600 0 0 800 300 0 cm /Im Do Q' }, { content: 'q 600 0 0 800 900 0 cm /Im Do Q' }])
    expect(otherViews(doc, [0], [0, 1, 1, 2])).toEqual([1, 2])
    expect(otherViews(doc, [0, 1], [1, 2])).toEqual([2])
    expect(otherViews(doc, [2], [0, 1])).toEqual([]) // off the edge there: nothing of it was covered
  })
})
