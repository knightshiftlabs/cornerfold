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
    expect(toMarkdown([page([['a long line that ends with an exam-', 10], ['ple of a word', 10]])])).toBe('a long line that ends with an example of a word\n')
    const y = 80
    expect(toMarkdown([{ pieces: [{ str: 'Total', x: 60, y, width: 25, size: 10 }, { str: '42', x: 95, y, width: 10, size: 10 }, { str: '%', x: 105, y, width: 5, size: 10 }] }])).toBe('Total 42%\n')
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
