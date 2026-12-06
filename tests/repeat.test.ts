import { describe, expect, it } from 'vitest'
import type { Mark } from '../src/lib/marks'
import { describeRepeat, planRepeat, sameMark } from '../src/lib/repeat'

const box: Mark = { id: 'a', kind: 'redact', x: 0.1, y: 0.05, w: 0.4, h: 0.04 }
const a4: [number, number] = [595, 842]
let n = 0
const id = () => `new${++n}`
const fmt = (pages: number[]) => pages.join(', ')

describe('putting a mark on other pages', () => {
  it('copies the mark, with a new id, to every page of the same size', () => {
    const plan = planRepeat(box, a4, [
      { id: 'p2', number: 2, size: a4 },
      { id: 'p3', number: 3, size: [595.28, 841.89] }, // A4 as some makers round it
    ], id)
    expect(Object.keys(plan.added)).toEqual(['p2', 'p3'])
    expect(plan.added.p2[0]).toEqual({ ...box, id: expect.stringMatching(/^new/) })
    expect(plan.added.p2[0].id).not.toBe(plan.added.p3[0].id)
    expect(plan.otherSize).toEqual([])
  })

  it('skips and names pages of another size or shape, rather than putting the box somewhere else', () => {
    const plan = planRepeat(box, a4, [
      { id: 'p2', number: 2, size: [612, 792] },
      { id: 'p3', number: 3, size: [842, 595] }, // A4 on its side
      { id: 'p4', number: 4, size: a4 },
    ], id)
    expect(Object.keys(plan.added)).toEqual(['p4'])
    expect(plan.otherSize).toEqual([2, 3])
  })

  it('does not add a second copy where the same mark already is', () => {
    const plan = planRepeat(box, a4, [{ id: 'p2', number: 2, size: a4, marks: [{ ...box, id: 'old', x: 0.1005 }] }], id)
    expect(plan.added).toEqual({})
    expect(plan.already).toEqual([2])
  })

  it('tells marks apart by kind, place, size, text and picture', () => {
    expect(sameMark(box, { ...box, id: 'b', w: 0.5 })).toBe(false)
    expect(sameMark(box, { ...box, id: 'b', y: 0.2 })).toBe(false)
    const text: Mark = { id: 't', kind: 'text', x: 0.8, y: 0.9, text: 'AB', size: 12 }
    expect(sameMark(text, { ...text, id: 'u' })).toBe(true)
    expect(sameMark(text, { ...text, id: 'u', text: 'CD' })).toBe(false)
    expect(sameMark(text, { ...text, id: 'u', size: 14 })).toBe(false)
    const sig: Mark = { id: 's', kind: 'image', x: 0.5, y: 0.8, w: 0.3, h: 0.1, imageId: 'one' }
    expect(sameMark(sig, { ...sig, id: 'z' })).toBe(true)
    expect(sameMark(sig, { ...sig, id: 'z', imageId: 'two' })).toBe(false)
    const tick: Mark = { id: 'k', kind: 'tick', x: 0.2, y: 0.2, size: 16 }
    expect(sameMark(tick, { ...tick, id: 'j', kind: 'cross' })).toBe(false)
    expect(sameMark(tick, { ...tick, id: 'j', size: 20 })).toBe(false)
    expect(sameMark(tick, { ...tick, id: 'j' })).toBe(true)
  })

  it('says what happened, naming the pages it left alone and why', () => {
    expect(describeRepeat({ added: { p2: [box], p4: [box] }, otherSize: [3], already: [] }, 'box', fmt)).toBe(
      'Added the box to 2 more pages. Skipped page 3: it is a different size, so the box would land in another place.',
    )
    expect(describeRepeat({ added: { p2: [box] }, otherSize: [3, 5], already: [6] }, 'signature', fmt)).toBe(
      'Added the signature to 1 more page. Skipped pages 3, 5: they are a different size, so the signature would land in another place. Page 6 already has it.',
    )
    expect(describeRepeat({ added: {}, otherSize: [], already: [2, 3] }, 'box', fmt)).toBe('No pages were changed. Pages 2, 3 already have it.')
  })
})
