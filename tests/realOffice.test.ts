// Whole workbooks and presentations like the ones people have (tests/fixtures/office), from end to end.
import { describe, expect, it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { regionHere } from '../src/lib/numberFormat'
import { fixture } from './helpers/fixtures'
import { book, deck, look, near } from './helpers/office'

installBrowserImageApis()
const INDIA = regionHere('en-IN', 'Asia/Kolkata')
const nothing = { replaced: 0, pictures: 0, hidden: 0, unsaved: 0, rules: 0 }

describe('whole Office files', () => {
  it('an invoice in rupees: one page, every figure, its colours, and its footer', async () => {
    const { bytes, notes } = await book(fixture('office/invoice.xlsx'), INDIA)
    const pages = await look(bytes)
    expect(notes).toEqual(nothing)
    expect(pages).toHaveLength(1)
    const said = pages[0].text.replace(/\s+/g, '')
    for (const t of ['TAX INVOICE', 'Asha Interiors Pvt Ltd', 'INV-0042', '25-Dec-2026', '₹89,460.00', '₹2,63,320.00', 'Page 1 of 1']) expect(said).toContain(t.replace(/\s+/g, ''))
    const title = pages[0].find('TAX INVOICE')!
    expect(near(await pages[0].colour(title.x - 20, title.y - 4), '1f3864')).toBe(true)
  })

  it('a sales sheet with a table, colour scales and bars; its notes in several scripts; and a hidden sheet left out', async () => {
    const { bytes, notes } = await book(fixture('office/sales.xlsx'))
    const pages = await look(bytes)
    expect(notes).toEqual({ ...nothing, hidden: 1 })
    const all = pages.map((p) => p.text).join(' ')
    for (const t of ['Delhi NCR', 'Jammu and Kashmir', 'Growth', 'Total', '1.23E+13', 'TRUE', '#N/A']) expect(all).toContain(t)
    expect(all.replace(/\s+/g, '')).toContain('नमस्तेदुनिया')
    expect(all).not.toContain('hidden words')
    expect(all).not.toContain('##')
  })

  it('charts of every common kind, on a sheet and on a sheet of their own', async () => {
    const { bytes, notes } = await book(fixture('office/charts.xlsx'))
    expect(notes).toEqual(nothing)
    const all = (await look(bytes)).map((p) => p.text).join(' ')
    for (const t of ['column', 'bar stacked', 'line', 'pie', 'doughnut', 'area percent_stacked', 'radar filled', 'Two axes', 'A text box on the sheet']) expect(all).toContain(t)
  })

  it('a letterhead: the picture in the header is on the page', async () => {
    const { bytes, notes } = await book(fixture('office/letterhead.xlsx'))
    const [page] = await look(bytes)
    expect(notes).toEqual(nothing)
    expect(page.text).toContain('Quotation')
    expect(near(await page.colour(60, 40), '223344') || near(await page.colour(60, 40), 'ffcc33')).toBe(true)
  })

  it('a presentation: charts, a table, levels of points, and signs and scripts of many kinds', async () => {
    const { bytes, notes } = await deck(fixture('office/deck.pptx'))
    const pages = await look(bytes)
    expect(notes).toEqual(nothing)
    expect(pages).toHaveLength(9)
    expect(pages.map((p) => p.words[0].text).slice(0, 8)).toEqual(['Columns', 'Stacked bars', 'Lines', 'Pie', 'Scatter', 'Bubbles', 'A table', 'Bullets and levels'])
    const plain = (t: string) => t.normalize('NFKC').replace(/\u2206/g, 'Δ').replace(/\s+/g, '')
    const signs = plain(pages[8].text)
    for (const t of ['πr²', 'Δx≤5µm', 'α→β', '✓done✗not●■▲◆★', 'Ελληνικάείναι', '₹1,20,000', 'हिंदी', 'مرحبا', '总计金额']) expect(signs, t).toContain(plain(t))
  })

  it('the same file always gives the same PDF', async () => {
    const [a, b] = [await deck(fixture('office/deck.pptx')), await deck(fixture('office/deck.pptx'))]
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true)
  })
})
