// Pages written as slides: sound XML whatever the words are, merged cells accounted for, and pages of odd sizes.
import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { writePptx } from '../src/lib/pptxWrite'
import { parseXml, within } from '../src/lib/xml'
import type { Block, PageModel, Para } from '../src/lib/pageModel'

const para = (text: string, more: Partial<Para> = {}): Para => ({ kind: 'para', x: 50, y: 40, w: 100, h: 12, runs: [{ text, size: 10 }], align: 'left', indent: 0, first: 0, lead: 12, from: 50, to: 50, ...more })
const page = (blocks: Block[], width = 400, height = 300): PageModel => ({ width, height, bands: [{ columns: [{ x: 50, w: 300, blocks }] }] })
const slides = (pages: PageModel[], images = {}) => {
  const parts = unzipSync(writePptx({ pages, images }))
  return { parts, xml: pages.map((_, i) => strFromU8(parts[`ppt/slides/slide${i + 1}.xml`])) }
}

describe('writePptx', () => {
  it('every part is named in the list of types and every link leads somewhere', () => {
    const { parts } = slides([page([para('One'), { kind: 'picture', key: 'a', x: 1, y: 1, w: 5, h: 5 }]), page([para('Two', { runs: [{ text: 'a link', size: 9, link: 'https://example.com/?a=1&b=2' }] })])], { a: { bytes: new Uint8Array(3), type: 'png' } })
    const types = strFromU8(parts['[Content_Types].xml'])
    for (const n of Object.keys(parts)) if (/\.xml$/.test(n) && n[0] !== '[') expect(types).toContain(`PartName="/${n}"`)
    for (const [n, b] of Object.entries(parts)) {
      if (!n.endsWith('.rels')) continue
      const base = n.replace(/_rels\/[^/]+$/, '')
      for (const r of within(parseXml(strFromU8(b)), 'Relationship')) {
        if (r.attrs.TargetMode === 'External') continue
        expect(Object.keys(parts)).toContain(new URL(r.attrs.Target, `http://x/${base}`).pathname.slice(1))
      }
    }
  })
  it('keeps hostile words as words', () => {
    const nasty = '<a:t>&"\u0000\u0008\ud800 ]]>'
    const [xml] = slides([page([para(nasty, { runs: [{ text: nasty, size: 10, font: '"/><x', color: 'red" onload="', link: 'https://e.com/"><y' }] })])]).xml
    expect(xml).not.toMatch(/<x|<y|onload|\u0000/)
    expect([...within(parseXml(xml), 't')].map((t) => t.text).join('')).toContain('<a:t>&" ]]>')
  })
  it('says which cells are covered by a wider or taller one', () => {
    const cell = (text: string, span = 1, down = 1) => ({ span, down, paras: [para(text)] })
    const [xml] = slides([page([{ kind: 'table', x: 50, y: 50, w: 90, h: 40, cols: [30, 30, 30], ruled: true, rows: [{ h: 20, cells: [cell('a', 1, 2), cell('b', 2), null] }, { h: 20, cells: [null, cell('c'), cell('d')] }] }])]).xml
    const rows = [...within(parseXml(xml), 'tr')].map((r) => r.kids.map((c) => [c.attrs.gridSpan, c.attrs.rowSpan, c.attrs.hMerge, c.attrs.vMerge].map((v) => v ?? '-').join('')))
    expect(rows).toEqual([['-2--', '2---', '--1-'], ['---1', '----', '----']])
  })
  it('puts words set far apart on one line each in a place of its own', () => {
    const [xml] = slides([page([para('Delhi\tPune\t9', { tabs: [{ at: 100, right: false }, { at: 250, right: true }] })])]).xml
    expect([...within(parseXml(xml), 'sp')].map((s) => [...within(s, 't')].map((t) => t.text).join(''))).toEqual(['Delhi', 'Pune', '9'])
    expect([...within(parseXml(xml), 'off')].slice(1, 3).map((o) => Number(o.attrs.x) / 12700)).toEqual([50, 150])
  })
  it('fits pages of other sizes on to the usual one, within what PowerPoint allows', () => {
    const { parts, xml } = slides([page([para('a')]), page([para('b')]), page([para('c')], 800, 600)])
    expect(strFromU8(parts['ppt/presentation.xml'])).toContain(`<p:sldSz cx="${400 * 12700}" cy="${300 * 12700}"/>`)
    expect(xml[2]).toContain('sz="500"')
    const huge = strFromU8(slides([page([para('a')], 14400, 10)]).parts['ppt/presentation.xml'])
    const [, w, h] = /sldSz cx="(\d+)" cy="(\d+)"/.exec(huge)!.map(Number)
    expect(w).toBeLessThanOrEqual(51206400)
    expect(h).toBeGreaterThanOrEqual(914400)
  })
})
