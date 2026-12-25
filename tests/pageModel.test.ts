// Pages put together again: lines, paragraphs, lists, tables, columns, shading. Everything here is plain data.
import { describe, expect, it } from 'vitest'
import { linesOf, modelPage, textOf, wordsOf, type Block, type PageModel, type PageParts, type Para, type Table, type Word } from '../src/lib/pageModel'
import type { Rule } from '../src/lib/pageWalk'

const w = (str: string, x: number, y: number, more: Partial<Word> = {}): Word => ({ str, x, y, size: 10, width: [...str].length * 5, font: 'Arial', ...more })
const page = (words: Word[], more: Partial<PageParts> = {}): PageParts => ({ width: 600, height: 800, words, rules: [], fills: [], pictures: [], ...more })
const h = (x1: number, x2: number, y: number, more: Partial<Rule> = {}): Rule => ({ x1, x2, y1: y, y2: y, ...more })
const v = (x: number, y1: number, y2: number): Rule => ({ x1: x, x2: x, y1, y2 })
const level = (size: number) => (size > 18 ? 1 : size > 12 ? 2 : 0)
const model = (words: Word[], more: Partial<PageParts> = {}) => modelPage(page(words, more), { level, known: wordsOf(words) })
const blocks = (m: PageModel) => m.bands.flatMap((b) => b.columns.flatMap((c) => c.blocks))
const say = (p: Para) => p.runs.map((r) => r.text).join('')
const paras = (m: PageModel) => blocks(m).filter((b): b is Para => b.kind === 'para')
const table = (m: PageModel) => blocks(m).find((b): b is Table => b.kind === 'table')!
const cells = (t: Table) => t.rows.map((r) => r.cells.map((c) => (c ? c.paras.map(say).join('/') : null)))
/** A block of text: lines as wide as they say, one under another. */
const text = (x: number, y: number, lines: string[], more: Partial<Word> = {}) => lines.map((t, i) => w(t, x, y + i * 12, more))
const A = 'this line is one of several that fill the column up to its end' // 62 letters: 310 points
const LONG = [`Here ${A}`, `then ${A}`, `last ${A}`]

describe('lines', () => {
  it('words on one line are one line, in the order they stand', () => {
    const [l, ...rest] = linesOf([w('world', 90, 100), w('Hello', 60, 100.4)])
    expect(rest).toEqual([])
    expect(textOf(l)).toBe('Hello world')
  })
  it('a wide gap parts them when asked, and a narrow one where columns part', () => {
    const words = [w('left', 60, 100), w('right', 110, 100)]
    expect(linesOf(words)).toHaveLength(1)
    expect(linesOf(words, 1.6)).toHaveLength(2)
    const close = [w('left', 60, 100), w('right', 88, 100)]
    expect(linesOf(close, 1.6)).toHaveLength(1)
    expect(linesOf(close, 1.6, [84])).toHaveLength(2)
    expect(linesOf([w('left', 60, 100), w('right', 84, 100)], 1.6, [82])).toHaveLength(1) // as close as words in a line
  })
  it('small raised and lowered figures stay with their word', () => {
    const [m] = paras(model([w('H', 60, 100), w('2', 65, 102.5, { size: 6, width: 3 }), w('O at 10', 68, 100), w('3', 103, 96, { size: 6, width: 3 }), w('degrees', 110, 100)]))
    expect(m.runs.map((r) => [r.text, r.shift])).toEqual([['H', undefined], ['2', 'down'], ['O at 10', undefined], ['3', 'up'], [' degrees', undefined]])
    // Raised a long way, it is a line above; but still nothing is lost.
    const far = paras(model([w('H', 60, 100), w('2', 65, 103, { size: 8, width: 4 }), w('O', 69, 100), w('x', 100, 95.5, { size: 8, width: 4 })]))
    expect(far.map(say).join('|')).toContain('H2O')
  })
  it('Arabic is read from the right', () => {
    expect(textOf(linesOf([w('عالم', 60, 100, { rtl: true }), w('مرحبا', 90, 100, { rtl: true })])[0])).toBe('مرحبا عالم')
    expect(paras(model([w('مرحبا', 500, 100, { rtl: true })]))[0]).toMatchObject({ rtl: true, align: 'right' })
  })
})

describe('paragraphs', () => {
  it('lines that fill the column are one; a line that ends early, or a gap, ends it', () => {
    const p = paras(model([...text(60, 100, [...LONG, 'and that is all.']), ...text(60, 148, ['A new one', `goes on ${A}`]), ...text(60, 190, ['Far below.'])]))
    expect(p.map(say)).toEqual([`${LONG.join(' ')} and that is all.`, 'A new one', `goes on ${A}`, 'Far below.'])
  })
  it('a word broken over two lines is whole again; one with a hyphen of its own keeps it', () => {
    const lines = (a: string, b: string, more: Word[] = []) => say(paras(model([w(a, 60, 100), w(b, 60, 112), ...more]))[0])
    expect(lines(`${A} exam-`, 'ple of it', [w('example', 60, 300)])).toContain('example of')
    expect(lines(`${A} moisture-`, 'resistant')).toContain('moisture-resistant')
    expect(lines(`${A} soft\u00ad`, 'ened')).toContain('softened')
    expect(lines(`${A} 26-27/`, '0457')).toContain('26-27/0457')
    expect(lines(`${A} word`, 'word')).toContain('word word')
  })
  it('how lines stand in the column says how they are lined up', () => {
    const body = text(60, 100, LONG)
    const right = 60 + LONG[0].length * 5
    const mid = (60 + right) / 2
    const at = (words: Word[]) => paras(model([...body, ...words])).slice(-1)[0].align
    expect(at([w('Middle', mid - 15, 200)])).toBe('center')
    expect(at([w('At the right', right - 60, 200)])).toBe('right')
    expect(at([w('Left', 60, 200)])).toBe('left')
    expect(at([w('Middle one', mid - 25, 200), w('and two', mid - 17.5, 212)])).toBe('center')
    expect(paras(model(body))[0].align).toBe('both')
    expect(paras(model(text(60, 100, [LONG[0], LONG[1].slice(0, 60), LONG[2], 'end'])))[0].align).toBe('left')
  })
  it('lines in the middle, or at the right, that could have been one are left as they were', () => {
    const body = text(60, 100, LONG)
    const right = 60 + LONG[0].length * 5
    const p = paras(model([...body, w('No. 2041', right - 40, 200), w('14 Dec 2026', right - 55, 212)]))
    expect(p.slice(1).map((x) => [say(x), x.align])).toEqual([['No. 2041', 'right'], ['14 Dec 2026', 'right']])
  })
  it('headings by size, by their tag, and not when they go on and on', () => {
    expect(paras(model([w('Title', 60, 60, { size: 20 }), w('Part', 60, 90, { size: 14 }), ...text(60, 120, LONG)])).map((p) => p.heading)).toEqual([1, 2, undefined])
    expect(paras(model([w('Tagged', 60, 60, { role: 'H3' })]))[0].heading).toBe(3)
    expect(paras(model(text(60, 100, Array.from({ length: 5 }, () => A), { size: 14 })))[0].heading).toBeUndefined()
  })
  it('lists, their marks taken off, and how deep they stand', () => {
    const p = paras(model([w('•', 60, 100), w('Pens', 72, 100), w('•', 60, 112), w('Paper', 72, 112), w('•', 84, 124), w('A4', 96, 124), w('1. First', 60, 150), w('2. Second', 60, 162), w('b) Third', 60, 174)]))
    expect(p.map((x) => [say(x), x.list && (x.list.ordered ? `${x.list.n}${x.list.close}` : '•'), x.list?.level])).toEqual([['Pens', '•', 0], ['Paper', '•', 0], ['A4', '•', 1], ['First', '1.', 0], ['Second', '2.', 0], ['b) Third', undefined, undefined]])
  })
  it('a row of marks, a minus and a year are no list', () => {
    for (const t of ['• • •', '— — —', 'o o o', '-5.00', '2026. It was']) expect(paras(model([w(t, 60, 100), w(LONG[0], 60, 112)]))[0].list, t).toBeUndefined()
  })
  it('clause numbers stand apart from their text by a tab, and the rest hangs under it', () => {
    const [p] = paras(model([w('1.1', 60, 100), w(A, 90, 100), w('and goes on', 90, 112)]))
    expect(say(p)).toBe(`1.1\t${A} and goes on`)
    expect([p.indent, p.first]).toEqual([30, -30])
    // Without anything hanging from it, and as close as any word, it is just a number.
    expect(say(paras(model([w('1.1', 60, 100), w(A, 78, 100)]))[0])).toBe(`1.1 ${A}`)
  })
  it('parts of a line that stand apart are parted by tabs, at the places they stood', () => {
    const right = 60 + LONG[0].length * 5
    const p = paras(model([...text(60, 100, LONG), w('Senior Manager', 60, 200), w('2023 to now', right - 55, 200)])).at(-1)!
    expect(say(p)).toBe('Senior Manager\t2023 to now')
    expect(p.tabs).toEqual([{ at: right - 60, right: true }])
    const q = paras(model([...text(60, 100, LONG), w('Name', 60, 200), w('Asha', 160, 200)])).at(-1)!
    expect(q.tabs).toEqual([{ at: 100, right: false }])
  })
  it('bold, colours, links and underlines are kept, and a sign from another font joins its neighbours', () => {
    const [p] = paras(model([w('Pay', 60, 100), w('₹', 80, 100, { font: 'Other' }), w('500', 85, 100, { bold: true }), w('here', 105, 100, { link: 'https://example.com', color: '#0000ee' }), w('now', 130, 100)], { rules: [h(130, 145, 101.4, { thick: 0.6 }), h(60, 75, 97, { thick: 0.6 })] }))
    expect(p.runs.map((r) => [r.text, r.font, r.bold, r.link, r.color, r.lined])).toEqual([
      ['Pay', 'Arial', undefined, undefined, undefined, 'through'],
      [' ₹500', 'Arial', true, undefined, undefined, undefined],
      [' here', 'Arial', undefined, 'https://example.com', '#0000ee', undefined],
      [' now', 'Arial', undefined, undefined, undefined, 'under'],
    ])
  })
})

describe('tables with lines', () => {
  const grid = [...[100, 120, 140, 160].map((y) => h(60, 360, y)), ...[60, 160, 260, 360].map((x) => v(x, 100, 160))]
  const words = [w('Item', 65, 113), w('Qty', 165, 113), w('Price', 265, 113), w('Pens', 65, 133), w('40', 245, 133), w('10.50', 330, 133), w('Paper', 65, 153), w('2', 250, 153), w('240.00', 325, 153)]
  it('rows and columns, with what is in each', () => {
    const t = table(model(words, { rules: grid }))
    expect(cells(t)).toEqual([['Item', 'Qty', 'Price'], ['Pens', '40', '10.50'], ['Paper', '2', '240.00']])
    expect(t.cols).toEqual([100, 100, 100])
    expect(t.rows.map((r) => r.h)).toEqual([20, 20, 20])
    expect(t.rows[1].cells[2]!.paras[0].align).toBe('right')
  })
  it('cells over several columns and rows', () => {
    const rules = [h(60, 360, 100), h(60, 360, 120), h(160, 360, 140), h(60, 360, 160), v(60, 100, 160), v(360, 100, 160), v(160, 120, 160), v(260, 120, 160)]
    const t = table(model([w('Across', 65, 113), w('Down', 65, 143), w('a', 165, 133), w('b', 265, 133), w('c', 165, 153), w('d', 265, 153)], { rules }))
    expect(cells(t)).toEqual([['Across', null, null], ['Down', 'a', 'b'], [null, 'c', 'd']])
    expect([t.rows[0].cells[0]!.span, t.rows[1].cells[0]!.down]).toEqual([3, 2])
  })
  it('lines drawn in pieces, one for each cell', () => {
    const pieces = grid.flatMap((r) => (r.y1 === r.y2 ? [0, 1, 2].map((k) => h(60 + k * 100, 160 + k * 100, r.y1)) : [0, 1, 2].map((k) => v(r.x1, 100 + k * 20, 120 + k * 20))))
    // The top row is one cell: no upright line touches the pieces between its corners.
    const t = table(model(words, { rules: pieces.filter((r) => !(r.x1 === r.x2 && r.x1 > 60 && r.x1 < 360 && r.y1 === 100)) }))
    expect(t.rows[0].cells[0]!.span).toBe(3)
    expect(cells(t)[2]).toEqual(['Paper', '2', '240.00'])
  })
  it('shaded cells side by side are a table too, and keep their colour', () => {
    const fills = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => ({ x: 60 + c * 100, y: 100 + r * 20, w: 100, h: 20, color: r ? '#ffffff' : '#dddddd' })))
    const t = table(model(words, { fills }))
    expect(cells(t)).toHaveLength(3)
    expect(t.rows.map((r) => r.cells[0]!.fill)).toEqual(['#dddddd', undefined, undefined])
  })
  it('what was written on separate lines of a cell stays so, when it would have fitted on one', () => {
    const rules = [h(60, 460, 100), h(60, 460, 160), v(60, 100, 160), v(260, 100, 160), v(460, 100, 160)]
    const t = table(model([w('Plot 14', 65, 113), w('New Delhi', 65, 125), w('A long entry that goes on to the end of', 265, 113), w('its cell and then some', 265, 125)], { rules }))
    expect(cells(t)[0]).toEqual(['Plot 14/New Delhi', 'A long entry that goes on to the end of its cell and then some'])
  })
  it('a chart’s empty grid is not a table', () => {
    const rules = [...Array.from({ length: 11 }, (_, i) => h(60, 360, 100 + i * 20)), ...Array.from({ length: 11 }, (_, i) => v(60 + i * 30, 100, 300))]
    expect(table(model([w('one', 65, 113)], { rules }))).toBeUndefined()
  })
  it('rows with lines between them only, or every other one shaded', () => {
    const rows = [w('Item', 65, 113), w('Amount', 320, 113), w('Pens', 65, 133), w('420.00', 320, 133), w('Total', 65, 153), w('660.00', 320, 153)]
    const lined = table(model(rows, { rules: [h(60, 360, 100), h(60, 360, 120, { color: '#cccccc', thick: 1 }), h(60, 360, 140), h(60, 360, 160)] }))
    expect(cells(lined)).toEqual([['Item', 'Amount'], ['Pens', '420.00'], ['Total', '660.00']])
    expect(lined.edges![1]).toEqual({ color: '#cccccc', thick: 1 })
    const striped = table(model(rows, { fills: [{ x: 60, y: 100, w: 300, h: 20, color: '#eeeeee' }, { x: 60, y: 140, w: 300, h: 20, color: '#eeeeee' }] }))
    expect(cells(striped)).toEqual(cells(lined))
    expect(striped.edges).toEqual([null, null, null, null])
  })
  it('three lines in all, and rows of figures with nothing between them', () => {
    const row = (y: number, a: string, b: string, c: string) => [w(a, 65, y), w(b, 200, y), w(c, 330 - b.length, y)]
    const t = table(model([...row(113, 'Town', '2016', '2026'), ...row(133, 'Aldham', '412', '371'), ...row(145, 'Berrow', '1,208', '1,144'), w('Notes', 65, 157), ...row(169, 'Colne', '96', '103')], { rules: [h(60, 360, 100), h(60, 360, 120), h(60, 360, 175)] }))
    expect(cells(t).map((r) => r[0])).toEqual(['Town', 'Aldham', 'Berrow', 'Notes', 'Colne'])
    expect(t.edges!.map(Boolean)).toEqual([true, true, false, false, false, true])
  })
  it('a line under the head of the page, and a note of the same width, are not part of it', () => {
    const rows = [w('Item', 65, 213), w('Amount', 320, 213), w('Pens', 65, 233), w('420.00', 320, 233), w('Total', 65, 253), w('660.00', 320, 253)]
    const m = model([w('Billed to', 60, 130), w('Someone', 60, 142), ...rows, w('Please pay soon.', 65, 283)], { rules: [h(60, 360, 100), ...[200, 220, 240, 260].map((y) => h(60, 360, y))], fills: [{ x: 60, y: 270, w: 300, h: 20, color: '#fff6d6' }] })
    expect(cells(table(m))).toHaveLength(3)
    expect(paras(m).map((p) => [say(p), p.shade?.color])).toEqual([['Billed to', undefined], ['Someone', undefined], ['Please pay soon.', '#fff6d6']])
  })
})

describe('tables with nothing drawn', () => {
  const row = (y: number, cells: string[]) => cells.map((c, i) => w(c, 60 + i * 120, y))
  it('entries that stand in columns', () => {
    const t = table(model([...row(100, ['Item', 'Qty', 'Price']), ...row(115, ['Pens', '40', '10.50']), ...row(130, ['Clips', '7', '35.25'])]))
    expect(cells(t)).toEqual([['Item', 'Qty', 'Price'], ['Pens', '40', '10.50'], ['Clips', '7', '35.25']])
    expect(t.ruled).toBe(false)
  })
  it('the rest of a long entry stays in its row', () => {
    const t = table(model([...row(100, ['1', 'A long name', '10.50']), w('that goes on', 180, 111), ...row(130, ['2', 'Short', '35.25']), ...row(160, ['3', 'Other', '5.25'])]))
    expect(cells(t)[0]).toEqual(['1', 'A long name that goes on', '10.50'])
  })
  it('two columns of running text are not a table, nor is a list', () => {
    expect(table(model([...text(60, 100, LONG.map((t) => t.slice(0, 44))), ...text(320, 100, LONG.map((t) => t.slice(0, 44)))]))).toBeUndefined()
    expect(table(model([0, 1, 2, 3].flatMap((i) => [w(`${i + 1}.`, 60, 100 + i * 14), w('An entry in a list', 80, 100 + i * 14)])))).toBeUndefined()
  })
})

describe('columns', () => {
  const half = LONG.concat(LONG).map((t) => t.slice(0, 44)) // 220 points
  it('are read one after the other, under a title that runs across', () => {
    const m = model([w('A title over both of the columns of this page, from side to side', 100, 60, { size: 14, width: 400 }), ...text(60, 100, half), ...text(300, 100, half)])
    expect(m.bands.map((b) => b.columns.length)).toEqual([1, 2])
    expect(m.bands[1].columns.map((c) => c.x)).toEqual([60, 300])
  })
  it('even when they stand closer together than some words do', () => {
    const m = model([...text(60, 100, half), ...text(289, 100, half)])
    expect(m.bands.map((b) => b.columns.length)).toEqual([2])
  })
  it('a short heading above both, or below both, belongs to neither', () => {
    const m = model([w('Above', 60, 70, { size: 14 }), ...text(60, 100, half), ...text(300, 100, half), w('Below', 60, 190, { size: 14 }), w(`${A} ${A}`, 60, 210, { width: 460 })])
    expect(m.bands.map((b) => b.columns.length)).toEqual([1, 2, 1])
    expect(paras(m).map(say).at(0)).toBe('Above')
    expect(paras(m).map(say).slice(-2)).toEqual(['Below', `${A} ${A}`])
  })
})

describe('what is drawn behind', () => {
  it('a line under a title goes with it; one between columns stays where it is', () => {
    const m = model([w('Title', 60, 60, { size: 20 }), ...text(60, 100, LONG)], { rules: [h(60, 400, 68, { color: '#0000ff', thick: 1.5 }), v(450, 100, 300)] })
    expect(paras(m)[0].under).toEqual({ color: '#0000ff', thick: 1.5, y: 68 })
    expect(m.backs).toEqual([{ x: 449.75, y: 100, w: 0.5, h: 200, color: '#000000' }])
  })
  it('a box round one note is its shading; a panel or a slide’s colour is drawn behind', () => {
    const note = { x: 50, y: 85, w: 400, h: 50, color: '#ffeecc' }
    expect(paras(model(text(60, 100, LONG), { fills: [note] }))[0].shade).toMatchObject(note)
    const slide = { x: 0, y: 0, w: 600, h: 800, color: '#112233' }
    const m = model(text(60, 100, LONG, { color: '#ffffff' }), { fills: [slide] })
    expect(m.backs).toEqual([slide])
    expect(paras(m)[0].runs[0].color).toBe('#ffffff')
  })
  it('white writing with nothing dark behind it would not be seen, so it loses its colour', () => {
    expect(paras(model([w('Unseen', 60, 100, { color: '#ffffff' })]))[0].runs[0].color).toBeUndefined()
  })
  it('hundreds of loose boxes are a drawing, not a background', () => {
    expect(model([w('x', 60, 700)], { fills: Array.from({ length: 200 }, (_, i) => ({ x: 60 + (i % 20) * 20, y: 100 + Math.floor(i / 20) * 30, w: 12, h: 21, color: '#ff0000' })) }).backs).toBeUndefined()
  })
})

it('no word is lost and none is said twice, whatever the page looks like', () => {
  let seed = 7
  const rnd = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n)
  const paraText = (b: Block): string[] => (b.kind === 'para' ? [say(b)] : b.kind === 'table' ? b.rows.flatMap((r) => r.cells.flatMap((c) => c?.paras.map(say) ?? [])) : [])
  for (let round = 0; round < 150; round++) {
    const words = Array.from({ length: 1 + rnd(120) }, (_, i) => w(`w${i}q`, rnd(3) ? 40 + rnd(8) * 60 : rnd(560), rnd(4) ? 40 + rnd(40) * 12 : rnd(780), { size: [10, 10, 10, 14, 22, 6][rnd(6)] }))
    const rules = Array.from({ length: rnd(3) ? rnd(30) : 0 }, () => (rnd(2) ? h(40, 40 + rnd(520), 40 + rnd(40) * 12) : v(40 + rnd(8) * 60, 40, 40 + rnd(700))))
    const fills = Array.from({ length: rnd(3) ? 0 : rnd(20) }, () => ({ x: rnd(500), y: rnd(700), w: rnd(400), h: rnd(200), color: rnd(2) ? '#ffffff' : '#88aa88' }))
    const got = blocks(model(words, { rules, fills })).flatMap(paraText).join(' ').match(/w\d+q/g) ?? []
    expect([...got].sort(), `round ${round}`).toEqual(words.map((x) => x.str).sort())
  }
})
