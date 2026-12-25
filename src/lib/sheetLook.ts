// What colours a sheet besides its cells' own styles: tables in one of Excel's ready-made styles, and conditional formats
// (colour scales, bars, rules about the value). Rules that need a formula worked out are left out, and counted.
import { BLACK, WHITE, mixed, sheetColour, tinted, type Colour } from './officeColour'
import type { Fill } from './paint'
import { rangeRef, type Book, type Change, type Edge, type Range, type Sheet } from './sheetRead'
import { flag, kid, kids, num, type Node } from './xml'

/** What is drawn in a cell behind or beside its value. */
export interface Extra {
  bar?: { from: number; to: number; colour: Colour }
  icon?: { kind: string; step: number; steps: number }
  /** Only the bar or the icon, not the value. */
  alone?: boolean
}
export interface Looks {
  table(r: number, c: number): Change | undefined
  rule(r: number, c: number): (Change & Extra) | undefined
  /** Rules that can't be followed here. */
  missed: number
}

const inside = (x: Range, r: number, c: number) => r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2

export function looksOf(sheet: Sheet, book: Book): Looks {
  const tables = tablesOf(sheet, book)
  const { rules, missed } = rulesOf(sheet, book)
  return {
    table(r, c) {
      for (const t of tables) if (inside(t.range, r, c)) return t.look(r, c)
      return undefined
    },
    rule(r, c) {
      let out: (Change & Extra) | undefined
      for (const rule of rules) {
        if (!rule.ranges.some((x) => inside(x, r, c))) continue
        const change = rule.at(r, c)
        if (!change) continue
        // The first rule to say something about a part of the look is the one that counts.
        out = { ...change, ...out, font: { ...change.font, ...out?.font }, edges: { ...change.edges, ...out?.edges } }
        if (rule.stop) break
      }
      return out
    },
    missed,
  }
}

// ---- Tables ----

const thin = (colour: Colour, width = 0.6, double = false): Edge => ({ width, colour, ...(double ? { double } : {}) })
interface TableLook {
  whole?: Change
  header?: Change
  total?: Change
  first?: Change
  last?: Change
  stripe?: Change
  stripe2?: Change
  column?: Change
  column2?: Change
  /** Lines round the table, and between its rows and columns. */
  frame?: Edge
  rows?: Edge
  cols?: Edge
  underHeader?: Edge
  overTotal?: Edge
}

/** Excel's ready-made styles come in sevens: one in black, and one for each of the theme's six accents. */
function ready(name: string, book: Book): TableLook | undefined {
  const m = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(name)
  if (!m) return undefined
  const n = Number(m[2]) - 1
  const [group, which] = [Math.floor(n / 7), n % 7]
  const own = which ? book.theme.colours[`accent${which}`] : BLACK
  // The black one is greys rather than tints.
  const pale = (t: number): Colour => (which ? tinted(own, t) : tinted(WHITE, t > 0.7 ? -0.15 : t > 0.5 ? -0.25 : -0.35))
  const bold = { bold: true }
  const solid: Change = { fill: own, font: { bold: true, colour: WHITE } }
  if (m[1] === 'Light') {
    if (group === 0) return { header: { font: bold }, total: { font: bold }, first: { font: bold }, last: { font: bold }, stripe: { fill: pale(0.8) }, column: { fill: pale(0.8) }, frame: thin(own), underHeader: thin(own), overTotal: thin(own) }
    if (group === 1) return { header: solid, total: { font: bold }, first: { font: bold }, last: { font: bold }, frame: thin(own), rows: thin(own), overTotal: thin(own, 0.6, true) }
    return { header: { font: bold }, total: { font: bold }, first: { font: bold }, last: { font: bold }, stripe: { fill: pale(0.8) }, column: { fill: pale(0.8) }, frame: thin(own), rows: thin(own), cols: thin(own), underHeader: thin(own, 1.3), overTotal: thin(own, 0.6, true) }
  }
  if (m[1] === 'Medium') {
    const line = thin(pale(0.4))
    if (group === 0) return { header: solid, total: { font: bold }, first: { font: bold }, last: { font: bold }, stripe: { fill: pale(0.8) }, column: { fill: pale(0.8) }, frame: line, rows: line, overTotal: thin(own, 0.6, true) }
    if (group === 1) return { whole: { fill: pale(0.8) }, header: solid, total: solid, first: solid, last: solid, stripe: { fill: pale(0.6) }, column: { fill: pale(0.6) }, rows: thin(WHITE), cols: thin(WHITE), underHeader: thin(WHITE, 2), overTotal: thin(WHITE, 2) }
    if (group === 2) return { header: solid, total: { font: bold }, first: solid, last: solid, stripe: { fill: tinted(WHITE, -0.15) }, column: { fill: tinted(WHITE, -0.15) }, frame: thin(BLACK, 1.3), underHeader: thin(BLACK, 1.3), overTotal: thin(BLACK, 0.6, true) }
    return { whole: { fill: pale(0.8) }, header: { font: bold }, total: { font: bold }, first: { font: bold }, last: { font: bold }, stripe: { fill: pale(0.6) }, column: { fill: pale(0.6) }, frame: line, rows: line, cols: line, overTotal: thin(own, 1.3) }
  }
  if (group === 0) {
    const dark = which ? tinted(own, -0.25) : tinted(BLACK, 0.45)
    const light = { colour: WHITE }
    return { whole: { fill: which ? own : tinted(BLACK, 0.45), font: light }, header: { fill: BLACK, font: { ...bold, ...light } }, total: { fill: which ? tinted(own, -0.5) : tinted(BLACK, 0.15), font: { ...bold, ...light } }, first: { fill: dark, font: { ...bold, ...light } }, last: { fill: dark, font: { ...bold, ...light } }, stripe: { fill: dark }, column: { fill: dark }, underHeader: thin(WHITE, 1.3), overTotal: thin(WHITE, 1.3) }
  }
  const [a, b] = which === 0 ? [undefined, undefined] : [book.theme.colours[`accent${which * 2 - 1}`], book.theme.colours[`accent${which * 2}`]]
  const p = (t: number) => (a ? tinted(a, t) : tinted(WHITE, t > 0.7 ? -0.15 : -0.35))
  return { whole: { fill: p(0.8) }, header: { fill: b ?? BLACK, font: { colour: WHITE } }, total: { font: bold }, first: { font: bold }, last: { font: bold }, stripe: { fill: p(0.6) }, column: { fill: p(0.6) }, overTotal: thin(BLACK, 0.6, true) }
}

/** A style the file brings itself. */
function brought(name: string, book: Book, styles: Node | undefined): TableLook | undefined {
  const style = kids(kid(styles, 'tableStyles'), 'tableStyle').find((s) => s.attrs.name === name)
  if (!style) return undefined
  const part = (type: string) => {
    const e = kids(style, 'tableStyleElement').find((x) => x.attrs.type === type)
    return e && book.changes[num(e.attrs.dxfId, -1)]
  }
  const whole = part('wholeTable')
  return { whole: whole && { ...whole, edges: undefined }, header: part('headerRow'), total: part('totalRow'), first: part('firstColumn'), last: part('lastColumn'), stripe: part('firstRowStripe'), stripe2: part('secondRowStripe'), column: part('firstColumnStripe'), column2: part('secondColumnStripe'), frame: whole?.edges?.top ?? whole?.edges?.left }
}

function tablesOf(sheet: Sheet, book: Book): { range: Range; look(r: number, c: number): Change | undefined }[] {
  const out: ReturnType<typeof tablesOf> = []
  const { file } = book
  let styles: Node | undefined
  for (const t of kids(kid(sheet.xml, 'tableParts'), 'tablePart')) {
    const xml = file.xml(file.linked(sheet.part, t.attrs['r:id']))
    const info = kid(xml, 'tableStyleInfo')?.attrs
    if (!xml?.attrs.ref || !info?.name) continue
    const s = ready(info.name, book) ?? brought(info.name, book, (styles ??= file.xml(file.first(file.first('', 'officeDocument') ?? 'xl/workbook.xml', 'styles'))))
    if (!s) continue
    const range = rangeRef(xml.attrs.ref)
    const head = range.r1 + num(xml.attrs.headerRowCount, 1)
    const foot = range.r2 - num(xml.attrs.totalsRowCount)
    const [byRow, byCol] = [flag(info.showRowStripes), flag(info.showColumnStripes)]
    const [first, last] = [flag(info.showFirstColumn), flag(info.showLastColumn)]
    out.push({
      range,
      look(r, c) {
        const [inHead, inFoot] = [r < head, r > foot]
        const parts: (Change | undefined)[] = [s.whole]
        if (!inHead && !inFoot) {
          if (byCol) parts.push((c - range.c1) % 2 ? s.column2 : s.column)
          if (byRow) parts.push((r - head) % 2 ? s.stripe2 : s.stripe)
          if (last && c === range.c2) parts.push(s.last)
          if (first && c === range.c1) parts.push(s.first)
        }
        if (inFoot) parts.push(s.total)
        if (inHead) parts.push(s.header)
        const edges: Change['edges'] = {}
        const side = (name: 'left' | 'right' | 'top' | 'bottom', e: Edge | undefined) => e && (edges[name] = e)
        side('top', r === range.r1 ? s.frame : r === foot + 1 ? (s.overTotal ?? s.rows) : r === head ? (s.underHeader ?? s.rows) : s.rows)
        side('bottom', r === range.r2 ? s.frame : r === head - 1 ? s.underHeader : undefined)
        side('left', c === range.c1 ? s.frame : s.cols)
        side('right', c === range.c2 ? s.frame : undefined)
        return parts.reduce<Change>((all, p) => (p ? { ...all, ...p, fill: p.fill ?? all.fill, font: { ...all.font, ...p.font }, edges: { ...all.edges, ...p.edges } } : all), { edges })
      },
    })
  }
  return out
}

// ---- Conditional formats ----

interface Rule {
  ranges: Range[]
  stop: boolean
  first: number
  at(r: number, c: number): (Change & Extra) | undefined
}

function rulesOf(sheet: Sheet, book: Book): { rules: Rule[]; missed: number } {
  const rules: Rule[] = []
  let missed = 0
  const cell = (r: number, c: number) => {
    const row = sheet.rows.get(r)
    if (!row) return null
    // Most rows are full from their first cell, so the cell is usually where its number says.
    const guess = row.cells[c - 1]
    return (guess?.c === c ? guess : row.cells.find((x) => x.c === c))?.value ?? null
  }
  for (const group of kids(sheet.xml, 'conditionalFormatting')) {
    const ranges = (group.attrs.sqref ?? '').split(/\s+/).filter(Boolean).map(rangeRef)
    // What the cells of the group hold, gathered once, for rules about all of them.
    let gathered: { numbers: number[]; counts: Map<string, number> } | undefined
    const all = () => {
      if (gathered) return gathered
      gathered = { numbers: [], counts: new Map() }
      for (const row of sheet.rows.values())
        for (const x of row.cells) {
          if (x.value === null || !ranges.some((q) => inside(q, row.r, x.c))) continue
          if (typeof x.value === 'number') gathered.numbers.push(x.value)
          const key = String(x.value).toLowerCase()
          gathered.counts.set(key, (gathered.counts.get(key) ?? 0) + 1)
        }
      gathered.numbers.sort((a, b) => a - b)
      return gathered
    }
    for (const n of kids(group, 'cfRule')) {
      const a = n.attrs
      const change = a.dxfId === undefined ? undefined : book.changes[num(a.dxfId, -1)]
      const at = ruleFor(n, change, cell, all, book)
      if (!at) {
        missed++
        continue
      }
      rules.push({ ranges, stop: flag(a.stopIfTrue), first: num(a.priority, 1e9), at })
    }
  }
  return { rules: rules.sort((x, y) => x.first - y.first), missed }
}

/** A formula that is only a number or a text in quotes; anything else would have to be worked out. */
function constant(s: string | undefined): number | string | undefined {
  if (s === undefined) return undefined
  const t = s.trim()
  if (/^".*"$/s.test(t)) return t.slice(1, -1).replace(/""/g, '"')
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i.test(t) ? (t.endsWith('%') ? Number(t.slice(0, -1)) / 100 : Number(t)) : undefined
}

type Gathered = () => { numbers: number[]; counts: Map<string, number> }
type Value = number | string | boolean | null
function ruleFor(n: Node, change: Change | undefined, cell: (r: number, c: number) => Value, all: Gathered, book: Book): Rule['at'] | null {
  const a = n.attrs
  const when = (test: (v: Value) => boolean): Rule['at'] => (r, c) => (test(cell(r, c)) ? change : undefined)
  const words = (test: (v: string, t: string) => boolean) => {
    const t = a.text?.toLowerCase()
    return t === undefined ? null : when((v) => test(String(v ?? '').toLowerCase(), t))
  }
  /** Where a colour scale, a bar or an icon has its marks. */
  const marks = (parent: Node | undefined) =>
    kids(parent, 'cfvo').map((v) => {
      const { type, val } = v.attrs
      return () => {
        const { numbers } = all()
        const [lo, hi] = [numbers[0] ?? 0, numbers.at(-1) ?? 0]
        const given = constant(val)
        const x = typeof given === 'number' ? given : 0
        if (type === 'min' || type === 'autoMin') return lo
        if (type === 'max' || type === 'autoMax') return hi
        if (type === 'percent') return lo + ((hi - lo) * x) / 100
        if (type === 'percentile') return numbers[Math.min(numbers.length - 1, Math.max(0, Math.round((x / 100) * (numbers.length - 1))))] ?? 0
        return x
      }
    })
  switch (a.type) {
    case 'cellIs': {
      const [x, y] = kids(n, 'formula').map((f) => constant(f.text))
      if (x === undefined || (/etween$/.test(a.operator) && y === undefined)) return null
      const than = (v: Value, w: number | string) => (typeof v === 'number' && typeof w === 'number' ? v - w : typeof w === 'string' && typeof v === 'string' ? (v.toLowerCase() < w.toLowerCase() ? -1 : v.toLowerCase() > w.toLowerCase() ? 1 : 0) : typeof v === 'number' ? -1 : 1)
      const tests: Record<string, (v: Value) => boolean> = {
        equal: (v) => than(v, x) === 0, notEqual: (v) => than(v, x) !== 0, greaterThan: (v) => than(v, x) > 0, lessThan: (v) => than(v, x) < 0, greaterThanOrEqual: (v) => than(v, x) >= 0, lessThanOrEqual: (v) => than(v, x) <= 0,
        between: (v) => than(v, x) >= 0 && than(v, y!) <= 0, notBetween: (v) => than(v, x) < 0 || than(v, y!) > 0,
      }
      // An empty cell counts as nought.
      const test = tests[a.operator]
      return test ? when((v) => test(v ?? 0)) : null
    }
    case 'containsText': return words((v, t) => v.includes(t))
    case 'notContainsText': return words((v, t) => !v.includes(t))
    case 'beginsWith': return words((v, t) => v.startsWith(t))
    case 'endsWith': return words((v, t) => v.endsWith(t))
    case 'containsBlanks': return when((v) => v === null || String(v).trim() === '')
    case 'notContainsBlanks': return when((v) => v !== null && String(v).trim() !== '')
    case 'containsErrors': return when((v) => typeof v === 'string' && /^#(N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!)$/.test(v))
    case 'notContainsErrors': return when((v) => !(typeof v === 'string' && /^#(N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!)$/.test(v)))
    case 'duplicateValues': return when((v) => v !== null && all().counts.get(String(v).toLowerCase())! > 1)
    case 'uniqueValues': return when((v) => v !== null && all().counts.get(String(v).toLowerCase()) === 1)
    case 'top10': return when((v) => {
      if (typeof v !== 'number') return false
      const { numbers } = all()
      const many = Math.max(1, flag(a.percent) ? Math.floor((numbers.length * num(a.rank, 10)) / 100) : num(a.rank, 10))
      return flag(a.bottom) ? v <= (numbers[many - 1] ?? Infinity) : v >= (numbers.at(-many) ?? -Infinity)
    })
    case 'aboveAverage': {
      let mean: number | undefined
      return when((v) => {
        if (typeof v !== 'number') return false
        mean ??= all().numbers.reduce((s, x) => s + x, 0) / (all().numbers.length || 1)
        return (flag(a.equalAverage) && v === mean) || (flag(a.aboveAverage, true) ? v > mean : v < mean)
      })
    }
    case 'colorScale': {
      const scale = kid(n, 'colorScale')
      const at = marks(scale)
      const colours = kids(scale, 'color').map((c) => sheetColour(c, book.theme) ?? WHITE)
      if (at.length < 2 || colours.length !== at.length) return null
      return (r, c) => {
        const v = cell(r, c)
        if (typeof v !== 'number') return undefined
        const where = at.map((m) => m())
        let i = 0
        while (i < where.length - 2 && v > where[i + 1]) i++
        const span = where[i + 1] - where[i]
        const fill: Fill = mixed(colours[i], colours[i + 1], span > 0 ? Math.min(1, Math.max(0, (v - where[i]) / span)) : v > where[i] ? 1 : 0)
        return { fill }
      }
    }
    case 'dataBar': {
      const bar = kid(n, 'dataBar')
      const [lo, hi] = marks(bar)
      const colour = sheetColour(kid(bar, 'color'), book.theme)
      if (!lo || !hi || !colour) return null
      const alone = !flag(bar!.attrs.showValue, true)
      return (r, c) => {
        const v = cell(r, c)
        if (typeof v !== 'number') return undefined
        let [from, to] = [lo(), hi()]
        // Bars start at nought unless all the values are on one side of a mark the file sets.
        if (kids(bar, 'cfvo')[0].attrs.type === 'min' && from > 0) from = 0
        if (to < 0) to = 0
        const at = (x: number) => (to > from ? Math.min(1, Math.max(0, (x - from) / (to - from))) : 0)
        const [zero, end] = [at(0), at(v)]
        return { bar: { from: Math.min(zero, end), to: Math.max(zero, end), colour: v < 0 ? [1, 0, 0, 1] : colour }, alone }
      }
    }
    case 'iconSet': {
      const set = kid(n, 'iconSet')
      const at = marks(set)
      if (at.length < 3) return null
      const [turned, alone] = [flag(set!.attrs.reverse), !flag(set!.attrs.showValue, true)]
      return (r, c) => {
        const v = cell(r, c)
        if (typeof v !== 'number') return undefined
        let step = 0
        at.forEach((m, i) => i && (flag(kids(set, 'cfvo')[i].attrs.gte, true) ? v >= m() : v > m()) && (step = i))
        return { icon: { kind: set!.attrs.iconSet ?? '3TrafficLights1', step: turned ? at.length - 1 - step : step, steps: at.length }, alone }
      }
    }
    default:
      return null
  }
}
