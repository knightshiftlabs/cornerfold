// Reading a page's drawing steps: which lines, boxes, pictures and coloured words it has, and where.
import { describe, expect, it } from 'vitest'
import { walkPage } from '../src/lib/pageWalk'

const names = 'save restore transform setLineWidth setFillRGBColor setStrokeRGBColor setFillColorN setGState clip eoClip endPath stroke closeStroke fill eoFill fillStroke eoFillStroke closeFillStroke closeEOFillStroke constructPath beginText setFont moveText setTextMatrix setTextRenderingMode showText nextLine setLeading setLeadingMoveText setTextRise setHScale setCharSpacing setWordSpacing nextLineShowText nextLineSetSpacingShowText showSpacedText paintFormXObjectBegin paintFormXObjectEnd beginGroup endGroup beginAnnotation endAnnotation paintImageXObject paintInlineImageXObject paintImageXObjectRepeat setFillTransparent'.split(' ')
const OPS = Object.fromEntries(names.map((n, i) => [n, i + 1])) as Record<string, number>
type Step = [string, ...unknown[]]
/** A page 200 by 100, measured from its bottom left as in a PDF. */
const walk = (steps: Step[]) => walkPage({ fnArray: steps.map(([n]) => OPS[n]), argsArray: steps.map(([, ...a]) => a) }, OPS, [1, 0, 0, -1, 0, 100])
const path = (paint: string, ...d: number[]): Step => ['constructPath', OPS[paint], [new Float32Array(d)], null]
const box = (paint: string, x: number, y: number, w: number, h: number) => path(paint, 0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 4)
const word = (s: string) => [...s].map((unicode) => ({ unicode, width: 500, isSpace: unicode === ' ' }))

describe('lines and boxes', () => {
  it('a stroke is a line, from the top of the page, with its colour and thickness', () => {
    const w = walk([['setLineWidth', 2], ['setStrokeRGBColor', '#ff0000'], path('stroke', 0, 10, 20, 1, 110, 20)])
    expect(w.rules).toEqual([{ x1: 10, x2: 110, y1: 80, y2: 80, thick: 2, color: '#ff0000' }])
  })
  it('a thin box is a line too, lying or standing; a bigger one is a box', () => {
    const w = walk([['setFillRGBColor', 0, 0, 255], box('fill', 10, 20, 100, 1), box('fill', 10, 20, 1, 50), box('fill', 30, 30, 40, 20)])
    expect(w.rules).toEqual([{ x1: 10, x2: 110, y1: 79.5, y2: 79.5, thick: 1, color: '#0000ff' }, { x1: 10.5, x2: 10.5, y1: 30, y2: 80, thick: 1, color: '#0000ff' }])
    expect(w.fills).toEqual([{ x: 30, y: 50, w: 40, h: 20, color: '#0000ff' }])
  })
  it('a thin piece with ends cut at a slant is a line as well', () => {
    const w = walk([path('fill', 0, 10, 10, 1, 11, 11, 1, 11, 49, 1, 10, 50, 4)])
    expect(w).toMatchObject({ rules: [{ x1: 10.5, y1: 50, y2: 90, thick: 1 }], shapes: [] })
  })
  it('the frame of a box is four lines, closed or not', () => {
    expect(walk([box('stroke', 10, 10, 50, 30)]).rules).toHaveLength(4)
    expect(walk([path('stroke', 0, 10, 10, 1, 60, 10, 1, 60, 40, 1, 10, 40, 1, 10, 10)]).rules).toHaveLength(4)
    expect(walk([box('fillStroke', 10, 10, 50, 30)])).toMatchObject({ fills: [{ w: 50, h: 30 }], rules: [{}, {}, {}, {}] })
  })
  it('curves and slanted lines are drawings', () => {
    expect(walk([path('stroke', 0, 10, 10, 2, 20, 30, 40, 30, 50, 10)]).shapes).toEqual([{ x: 10, y: 90, w: 40, h: 0 }])
    expect(walk([path('stroke', 0, 10, 10, 1, 50, 60)])).toMatchObject({ rules: [], shapes: [{ x: 10, y: 40, w: 40, h: 50 }] })
    expect(walk([path('fill', 0, 10, 10, 1, 50, 10, 1, 30, 40, 4)]).shapes).toHaveLength(1)
    expect(walk([path('stroke', 0, 10, 10, 3, 20, 30, 50, 10)]).shapes).toHaveLength(1)
  })
  it('steps are moved, saved, and gone back to', () => {
    const w = walk([['save'], ['transform', 2, 0, 0, 2, 10, 10], path('stroke', 0, 0, 0, 1, 10, 0), ['restore'], path('stroke', 0, 0, 0, 1, 10, 0), ['paintFormXObjectBegin', [1, 0, 0, 1, 50, 50], null], path('stroke', 0, 0, 0, 1, 10, 0), ['paintFormXObjectEnd'], ['beginAnnotation', 'a', [0, 0, 1, 1], [1, 0, 0, 1, 5, 5], [1, 0, 0, 1, 0, 0]], path('stroke', 0, 0, 0, 1, 10, 0), ['endAnnotation'], ['restore']])
    expect(w.rules.map((r) => [r.x1, r.x2, r.y1, r.thick])).toEqual([[10, 30, 90, 2], [0, 10, 100, 1], [50, 60, 50, 1], [5, 15, 95, 1]])
  })
  it('nothing outside its frame counts, and only the part inside it', () => {
    const w = walk([['save'], ['clip'], box('endPath', 0, 0, 50, 50), box('fill', 40, 40, 40, 40), box('fill', 60, 60, 30, 30), path('stroke', 0, 10, 20, 1, 110, 20), path('stroke', 0, 10, 80, 1, 110, 80), ['restore'], box('fill', 60, 60, 30, 30), ['paintFormXObjectBegin', null, [0, 0, 20, 20]], box('fill', 10, 10, 90, 90)])
    expect(w.fills.map((f) => [f.x, f.y, f.w, f.h])).toEqual([[40, 50, 10, 10], [60, 10, 30, 30], [10, 80, 10, 10]])
    expect(w.rules.map((r) => [r.x1, r.x2])).toEqual([[10, 50]])
    // A frame with nothing in it hides everything.
    expect(walk([['clip'], ['constructPath', OPS.endPath, [null], null], box('fill', 40, 40, 40, 40)]).fills).toEqual([])
  })
  it('a see-through colour is what it looks like on white, and one that can’t be seen is nothing', () => {
    const w = walk([['setFillRGBColor', '#000000'], ['setGState', [['ca', 0.5]]], box('fill', 0, 0, 50, 50), ['setGState', [['ca', 0]]], box('fill', 0, 0, 50, 50), path('stroke', 0, 0, 0, 1, 50, 0)])
    expect(w.fills.map((f) => f.color)).toEqual(['#808080'])
    expect(w.rules).toEqual([])
  })
  it('a box filled with a pattern is a drawing', () => {
    expect(walk([['setFillColorN', 'TilingPattern'], box('fill', 0, 0, 50, 50)])).toMatchObject({ fills: [], shapes: [{ w: 50, h: 50 }] })
  })
  it('steps it doesn’t know, or with nothing in them, are passed over', () => {
    expect(walk([path('stroke', 0, 1, 1, 9, 9), ['constructPath', OPS.fill, null], path('endPath', 0, 1, 1, 1, 50, 1), ['showText', null], ['setGState', null]])).toEqual({ spots: [], rules: [], fills: [], shapes: [], pictures: [] })
  })
})

describe('pictures', () => {
  it('stand where they are put, the right way up or not', () => {
    const w = walk([['save'], ['transform', 60, 0, 0, 40, 10, 20], ['paintImageXObject', 'a', 600, 400], ['restore'], ['transform', 0, 30, -20, 0, 100, 10], ['paintInlineImageXObject', {}]])
    expect(w.pictures[0]).toEqual({ x: 10, y: 40, w: 60, h: 40, at: 2, upright: true, flipX: false, flipY: false })
    expect(w.pictures[1]).toMatchObject({ x: 80, y: 60, w: 20, h: 30, upright: false })
  })
  it('only the part inside the frame, and each place of one drawn many times', () => {
    const w = walk([['clip'], box('endPath', 0, 0, 40, 100), ['transform', 60, 0, 0, 40, 10, 20], ['paintImageXObject', 'a']])
    expect(w.pictures).toMatchObject([{ x: 10, w: 30 }])
    expect(walk([['paintImageXObjectRepeat', 'a', 10, 10, new Float32Array([0, 0, 50, 0])]]).pictures.map((p) => p.x)).toEqual([0, 50])
  })
})

describe('words', () => {
  it('one mark for each word, with its colour, and whether it shows', () => {
    const w = walk([['beginText'], ['setFont', 'f', 10], ['moveText', 20, 50], ['setFillRGBColor', '#112233'], ['showText', word('ab cd')], ['setTextRenderingMode', 3], ['moveText', 0, -12], ['showText', word('ef')], ['setTextRenderingMode', 1], ['setStrokeRGBColor', '#445566'], ['showText', word('g')]])
    expect(w.spots).toEqual([{ x: 20, y: 50, color: '#112233', hidden: false }, { x: 35, y: 50, color: '#112233', hidden: false }, { x: 20, y: 62, color: '#112233', hidden: true }, { x: 30, y: 62, color: '#445566', hidden: false }])
  })
  it('every way of moving on', () => {
    const w = walk([['beginText'], ['setFont', 'f', 10], ['setTextMatrix', [1, 0, 0, 1, 10, 90]], ['setHScale', 50], ['setCharSpacing', 1], ['setWordSpacing', 2], ['showSpacedText', [...word('a'), -1000, ...word(' b')]], ['setHScale', 100], ['setCharSpacing', 0], ['setLeading', 12], ['nextLine'], ['showText', word('c')], ['nextLineShowText', word('d')], ['setLeadingMoveText', 5, -20], ['setTextRise', 3], ['showText', word('e')], ['nextLineSetSpacingShowText', 1, 1, word('f')], ['setTextMatrix', 1, 0, 0, 1, 150, 90], ['showText', word('g')]])
    expect(w.spots.map((s) => [s.x, s.y])).toEqual([[10, 10], [22, 10], [10, 22], [10, 34], [15, 51], [15, 71], [150, 7]])
  })
})
