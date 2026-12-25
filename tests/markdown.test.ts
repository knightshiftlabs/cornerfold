// Pages as Markdown: from tags where a file has them, and from how the text looks where it hasn't.
import { describe, expect, it } from 'vitest'
import { toMarkdown, type Piece, type Tag } from '../src/lib/markdown'

/** Lines of text down a page, each [text, size, more]. */
const page = (lines: [string, number, Partial<Piece>?][]) => {
  let y = 60
  return { pieces: lines.map(([str, size, more]) => ({ str, x: 60, y: (y += size * 1.3), width: str.length * size * 0.5, size, ...more })) }
}
const LONG = 'The committee met at noon to talk about the budget for the coming year and'

describe('from how a page looks', () => {
  it('finds headings by size and weight, and joins lines into paragraphs', () => {
    const md = toMarkdown([page([['Annual report', 24], ['Money', 16], [LONG, 10], ['agreed on it.', 10], ['Next year', 10, { bold: true, y: 200 }], ['More words follow here.', 10, { y: 213 }]])])
    expect(md).toBe(`# Annual report\n\n## Money\n\n${LONG} agreed on it.\n\n### Next year\n\nMore words follow here.\n`)
  })
  it('keeps lists as lists, with their longer items whole', () => {
    const md = toMarkdown([page([['• Pens and', 10], ['pencils', 10, { x: 72 }], ['• Paper', 10], ['1. First', 10, { y: 300 }], ['2) Second', 10, { y: 313 }]])])
    expect(md).toBe('- Pens and pencils\n- Paper\n1. First\n2. Second\n')
  })
  it('puts words broken at a line’s end together, and spaces where there are gaps', () => {
    expect(toMarkdown([page([['a long line that ends with an exam-', 10], ['ple of a word', 10], ['Another example is here.', 10, { y: 300 }]])])).toBe('a long line that ends with an example of a word\n\nAnother example is here.\n')
    // Lines that all end at the same place are where words are broken.
    expect(toMarkdown([page([['a line of text set flush', 10, { width: 200 }], ['on both sides with an exam-', 10, { width: 200 }], ['ple of a word', 10]])])).toBe('a line of text set flush on both sides with an example of a word\n')
  })
  it('keeps a hyphen that is the word’s own', () => {
    expect(toMarkdown([page([['boards that are moisture-', 10], ['resistant cost more', 10]])])).toBe('boards that are moisture-resistant cost more\n')
    expect(toMarkdown([page([['a line of text set flush', 10, { width: 200 }], ['with boards both moisture-', 10, { width: 200 }], ['resistant and light', 10], ['Moisture-resistant boards', 10, { y: 300 }]])])).toContain('both moisture-resistant and light')
    // As in a tagged file.
    const pieces = [['boards are moisture-', 0], ['resistant and an exam-', 1], ['ple, an example', 2]].map(([str, i]) => ({ str: str as string, x: 60, y: 60 + (i as number) * 12, width: 100, size: 10, id: 'a' }))
    expect(toMarkdown([{ pieces, tree: { role: 'Root', children: [{ role: 'P', children: [{ type: 'content', id: 'a' }] }] } }])).toBe('boards are moisture-resistant and an example, an example\n')
  })
  it('puts a space where there is a gap', () => {
    const y = 80
    expect(toMarkdown([{ pieces: [{ str: 'Total', x: 60, y, width: 25, size: 10 }, { str: '42', x: 95, y, width: 10, size: 10 }, { str: '%', x: 105, y, width: 5, size: 10 }] }])).toBe('Total 42%\n')
  })
  it('makes tables of what stands in columns, or between lines', () => {
    const row = (y: number, cells: string[]) => cells.map((str, i) => ({ str, x: 60 + i * 120, y, width: str.length * 5, size: 10 }))
    const pieces = [...row(80, ['Item', 'Qty', 'Price']), ...row(100, ['Paper | card', '12', '240.00']), ...row(120, ['Pens', '40', '10.50']), ...row(140, ['Clips', '7', '35.25'])]
    expect(toMarkdown([{ pieces }])).toBe('| Item | Qty | Price |\n| --- | --- | --- |\n| Paper \\| card | 12 | 240.00 |\n| Pens | 40 | 10.50 |\n| Clips | 7 | 35.25 |\n')
  })
  it('gives words written sideways too, after the rest', () => {
    expect(toMarkdown([{ ...page([['On the level.', 10]]), turned: ['Up the side'] }])).toBe('On the level.\n\nUp the side\n')
  })
  it('text that looks like Markdown stays as it was written', () => {
    expect(toMarkdown([page([['# not a heading *or* [link] a_b <tag>', 10]])])).toBe('\\# not a heading \\*or\\* \\[link\\] a\\_b \\<tag>\n')
  })
  it('gives nothing for pages without text', () => {
    expect(toMarkdown([{ pieces: [] }, { pieces: [], tree: null }])).toBe('')
  })
  it('a page of one size has no headings', () => {
    expect(toMarkdown([page([['One line here.', 12], ['Another line here.', 12, { y: 300 }]])])).not.toContain('#')
  })
})

describe('from a file’s tags', () => {
  let id = 0
  const pieces: Piece[] = []
  const say = (str: string, size = 10): Tag => {
    pieces.push({ str, x: 60, y: 60 + id * 14, width: str.length * 5, size, id: `m${id}` })
    return { type: 'content', id: `m${id++}` }
  }
  const el = (role: string, ...children: Tag[]): Tag => ({ role, children })
  it('headings, lists in lists, tables with empty cells, quotes and pictures', () => {
    const tree = el(
      'Root',
      el('H1', say('Title')),
      el('P', say('Some words'), el('Link', say('and a link'))),
      el('L', el('LI', el('Lbl', say('• ')), el('LBody', el('P', say('One')), el('L', el('LI', el('LBody', say('Inside')))))), el('LI', el('LBody', say('Two')))),
      el('Table', el('THead', el('TR', el('TH', say('Item')), el('TH', say('Cost')))), el('TBody', el('TR', el('TD', say('Paper | card')), el('TD')), el('TR', el('TD', say('Ink')), el('TD', say('40'))))),
      el('BlockQuote', say('Said once')),
      { role: 'Figure', alt: 'A red kite', children: [] },
    )
    pieces.push({ str: '7', x: 300, y: 800, width: 5, size: 10 }) // a page number, which no tag speaks for
    expect(toMarkdown([{ pieces, tree }])).toBe(
      ['# Title', 'Some words and a link', '- One\n  - Inside\n- Two', '| Item | Cost |\n| --- | --- |\n| Paper \\| card |  |\n| Ink | 40 |', '> Said once', '*Picture: A red kite*'].join('\n\n') + '\n',
    )
  })
  it('goes by looks when the tags leave out most of the page', () => {
    const p = page([['Everything that matters is untagged here.', 10]])
    expect(toMarkdown([{ ...p, tree: el('Root', el('P', { type: 'content', id: 'none' })) }])).toContain('Everything that matters')
  })
})
