// Colours a workbook works out: conditional formats and table styles, checked by the colour a cell comes out in.
import { describe, expect, it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { PLAIN_REGION } from '../src/lib/numberFormat'
import { Package } from '../src/lib/package'
import { looksOf } from '../src/lib/sheetLook'
import { readBook } from '../src/lib/sheetRead'
import { rels, rowsOf, xlsx } from './helpers/office'

installBrowserImageApis()
const DXF = '<styleSheet><fonts><font><sz val="11"/><name val="Arial"/></font></fonts><cellXfs><xf/></cellXfs><dxfs><dxf><font><b/><color rgb="FFFF0000"/></font><fill><patternFill><bgColor rgb="FFFFFF00"/></patternFill></fill></dxf><dxf><fill><patternFill><bgColor rgb="FF00FF00"/></patternFill></fill></dxf></dxfs></styleSheet>'
const COLUMN = [[1], [2], [3], [3], [10], ['Overdue'], ['paid'], [null as never], [-4]]
/** Which rows of column A a rule applies to. */
const rows = (rule: string, values = COLUMN, extra = '') => {
  const b = readBook(new Package(xlsx([`<sheetData>${rowsOf(values)}</sheetData><conditionalFormatting sqref="A1:A${values.length}">${rule}</conditionalFormatting>${extra}`], { styles: DXF })), PLAIN_REGION)
  const l = looksOf(b.sheets[0], b)
  return { on: values.map((_, i) => l.rule(i + 1, 1)).flatMap((x, i) => (x?.fill || x?.font ? [i + 1] : [])), at: (r: number) => l.rule(r, 1), missed: l.missed }
}

describe('conditional formats', () => {
  // As in Excel, words are larger than any number, and an empty cell counts as nought.
  it.each([
    ['cellIs', 'operator="greaterThan"', '<formula>2</formula>', [3, 4, 5, 6, 7]],
    ['cellIs', 'operator="between"', '<formula>2</formula><formula>3</formula>', [2, 3, 4]],
    ['cellIs', 'operator="notBetween"', '<formula>2</formula><formula>3</formula>', [1, 5, 6, 7, 8, 9]],
    ['cellIs', 'operator="equal"', '<formula>"Overdue"</formula>', [6]],
    ['containsText', 'operator="containsText" text="over"', '<formula>x</formula>', [6]],
    ['beginsWith', 'operator="beginsWith" text="pa"', '<formula>x</formula>', [7]],
    ['endsWith', 'operator="endsWith" text="due"', '<formula>x</formula>', [6]],
    ['duplicateValues', '', '', [3, 4]],
    ['top10', 'rank="2"', '', [3, 4, 5]],
    ['top10', 'rank="1" bottom="1"', '', [9]],
    ['aboveAverage', '', '', [3, 4, 5]],
    ['aboveAverage', 'aboveAverage="0"', '', [1, 2, 9]],
  ])('%s %s %s', (type, attrs, formula, want) => {
    const got = rows(`<cfRule type="${type}" dxfId="0" priority="1" ${attrs}>${formula}</cfRule>`).on
    // The two threes share second place; Excel colours both.
    expect(got).toEqual(want)
  })
  it('the first rule wins, and one that says stop ends it', () => {
    const { at } = rows('<cfRule type="cellIs" dxfId="1" priority="2" operator="greaterThan"><formula>0</formula></cfRule><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>5</formula></cfRule>')
    expect(at(1)?.fill).toEqual([0, 1, 0, 1])
    expect(at(5)?.fill).toEqual([1, 1, 0, 1])
    expect(at(5)?.font?.bold).toBe(true)
  })
  it('colours between two or three by how large a number is', () => {
    const scale = '<cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/><color rgb="FFFF0000"/><color rgb="FFFFFFFF"/><color rgb="FF0000FF"/></colorScale></cfRule>'
    const { at } = rows(scale, [[0], [5], [10], ['x']] as never)
    expect(at(1)?.fill).toEqual([1, 0, 0, 1])
    expect(at(2)?.fill).toEqual([1, 1, 1, 1])
    expect(at(3)?.fill).toEqual([0, 0, 1, 1])
    expect(at(4)?.fill).toBeUndefined()
  })
  it('draws bars as long as the number is large', () => {
    const { at } = rows('<cfRule type="dataBar" priority="1"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="10"/><color rgb="FF638EC6"/></dataBar></cfRule>', [[0], [5], [10]] as never)
    const lengths = [1, 2, 3].map((r) => JSON.stringify(at(r)?.bar))
    expect(new Set(lengths).size).toBe(3)
  })
  it('counts a rule that needs a formula worked out, and applies nothing for it', () => {
    const { on, missed } = rows('<cfRule type="expression" dxfId="0" priority="1"><formula>SUM(A1:A9)&gt;MEDIAN(B1:B9)</formula></cfRule>')
    expect([on, missed]).toEqual([[], 1])
  })
})

describe('tables', () => {
  it('a table gets its style: a dark heading, and every other row shaded', () => {
    const b = readBook(new Package(xlsx([{ xml: `<sheetData>${rowsOf([['Name', 'Sum'], ['a', 1], ['b', 2], ['c', 3]])}</sheetData><tableParts count="1"><tablePart r:id="t1"/></tableParts>`, rels: rels(['t1', 'table', '../tables/table1.xml']) }], { parts: { 'xl/tables/table1.xml': '<table id="1" ref="A1:B4" headerRowCount="1"><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>' } })), PLAIN_REGION)
    const l = looksOf(b.sheets[0], b)
    const fill = (r: number) => l.table(r, 1)?.fill
    expect(fill(1)).toBeDefined()
    expect(l.table(1, 1)?.font?.bold).toBe(true)
    expect(fill(2)).toBeDefined()
    expect(fill(3)).not.toEqual(fill(2))
    expect(fill(4)).toEqual(fill(2))
    expect(l.table(5, 1)).toBeUndefined()
    expect(l.table(2, 3)).toBeUndefined()
  })
})
