// Comparing two PDFs' text: the word diff, how pages are lined up, and how the result is summed up and written out.
import { describe, expect, it } from 'vitest'
import { alignPages, describeSummary, diffWords, pairLabel, reportText, summarize, withContext, wordsOf, MAX_CELLS, type Op } from '../src/lib/compare'

const w = (s: string) => wordsOf(s)
/** Rebuilds both sides from the ops, which must give back exactly the two inputs. */
const sides = (ops: Op[]) => ({
  a: ops.filter((o) => o.kind !== 'ins').flatMap((o) => o.words),
  b: ops.filter((o) => o.kind !== 'del').flatMap((o) => o.words),
})

describe('word diff', () => {
  it('finds a changed word in the middle of a sentence', () => {
    expect(diffWords(w('The rent is 500 a month'), w('The rent is 650 a month'))).toEqual([
      { kind: 'same', words: ['The', 'rent', 'is'] },
      { kind: 'del', words: ['500'] },
      { kind: 'ins', words: ['650'] },
      { kind: 'same', words: ['a', 'month'] },
    ])
  })

  it('finds words added and taken out, at the start, the end and in between', () => {
    expect(diffWords(w('a b c'), w('x a c y'))).toEqual([
      { kind: 'ins', words: ['x'] },
      { kind: 'same', words: ['a'] },
      { kind: 'del', words: ['b'] },
      { kind: 'same', words: ['c'] },
      { kind: 'ins', words: ['y'] },
    ])
    expect(diffWords([], w('new page'))).toEqual([{ kind: 'ins', words: ['new', 'page'] }])
    expect(diffWords(w('gone'), [])).toEqual([{ kind: 'del', words: ['gone'] }])
    expect(diffWords([], [])).toEqual([])
  })

  it('treats spacing and line breaks as no difference', () => {
    expect(diffWords(w('one  two\nthree'), w(' one two three '))).toEqual([{ kind: 'same', words: ['one', 'two', 'three'] }])
  })

  it('keeps as many words in common as possible, and always gives back both texts exactly', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let t = 0; t < 200; t++) {
      const a = Array.from({ length: Math.floor(rnd() * 30) }, () => 'abcde'[Math.floor(rnd() * 5)])
      const b = Array.from({ length: Math.floor(rnd() * 30) }, () => 'abcde'[Math.floor(rnd() * 5)])
      const ops = diffWords(a, b)!
      expect(sides(ops)).toEqual({ a, b })
      // Brute-force longest common subsequence length, to check the diff keeps the most words.
      const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
      for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
      expect(ops.filter((o) => o.kind === 'same').reduce((n, o) => n + o.words.length, 0)).toBe(L[0][0])
      // Runs of the same kind are joined.
      ops.forEach((o, k) => k && expect(o.kind).not.toBe(ops[k - 1].kind))
    }
  })

  it('sets aside a long shared start and end, so a small edit on a long page is still compared', () => {
    const long = Array.from({ length: 50_000 }, (_, i) => `w${i}`)
    const edited = [...long]
    edited[25_000] = 'CHANGED'
    const ops = diffWords(long, edited)!
    expect(ops.map((o) => o.kind)).toEqual(['same', 'del', 'ins', 'same'])
    expect(ops[1].words).toEqual(['w25000'])
  })

  it('says when what is left is too long to compare word by word', () => {
    const n = Math.ceil(Math.sqrt(MAX_CELLS)) + 1
    const a = Array.from({ length: n }, (_, i) => `a${i}`)
    const b = Array.from({ length: n }, (_, i) => `b${i}`)
    expect(diffWords(a, b)).toBeNull()
  })
})

describe('lining up pages', () => {
  it('pairs identical documents page for page', () => {
    expect(alignPages(['one', 'two'], ['one', 'two'])).toEqual([
      { kind: 'same', a: 0, b: 0 },
      { kind: 'same', a: 1, b: 1 },
    ])
  })

  it('a page added in the middle does not make every later page look changed', () => {
    expect(alignPages(['one', 'two', 'three'], ['one', 'NEW', 'two', 'three'])).toEqual([
      { kind: 'same', a: 0, b: 0 },
      { kind: 'added', b: 1 },
      { kind: 'same', a: 1, b: 2 },
      { kind: 'same', a: 2, b: 3 },
    ])
  })

  it('a page taken out is reported as taken out', () => {
    expect(alignPages(['one', 'two', 'three'], ['one', 'three'])).toEqual([
      { kind: 'same', a: 0, b: 0 },
      { kind: 'removed', a: 1 },
      { kind: 'same', a: 2, b: 1 },
    ])
  })

  it('an edited page pairs with the page in its place; spacing alone is not an edit', () => {
    expect(alignPages(['one', 'two words', 'three'], ['one', 'two  changed words', 'three\n'])).toEqual([
      { kind: 'same', a: 0, b: 0 },
      { kind: 'changed', a: 1, b: 1 },
      { kind: 'same', a: 2, b: 2 },
    ])
  })

  it('several edits between matches pair in order, the rest added or taken out', () => {
    expect(alignPages(['x', 'p', 'q', 'r', 'y'], ['x', 'P', 'Q', 'y'])).toEqual([
      { kind: 'same', a: 0, b: 0 },
      { kind: 'changed', a: 1, b: 1 },
      { kind: 'changed', a: 2, b: 2 },
      { kind: 'removed', a: 3 },
      { kind: 'same', a: 4, b: 3 },
    ])
    expect(alignPages([], ['a'])).toEqual([{ kind: 'added', b: 0 }])
    expect(alignPages(['a'], [])).toEqual([{ kind: 'removed', a: 0 }])
  })

  it('every page of both documents appears exactly once, in order', () => {
    let seed = 3
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let t = 0; t < 100; t++) {
      const a = Array.from({ length: Math.floor(rnd() * 8) }, () => 'pqrs'[Math.floor(rnd() * 4)])
      const b = Array.from({ length: Math.floor(rnd() * 8) }, () => 'pqrs'[Math.floor(rnd() * 4)])
      const pairs = alignPages(a, b)
      expect(pairs.flatMap((p) => ('a' in p ? [p.a] : []))).toEqual(a.map((_, i) => i))
      expect(pairs.flatMap((p) => ('b' in p ? [p.b] : []))).toEqual(b.map((_, i) => i))
      for (const p of pairs) if (p.kind === 'same') expect(a[p.a]).toBe(b[p.b])
    }
  })
})

describe('summing up and writing out', () => {
  const results = [
    { pair: { kind: 'same' as const, a: 0, b: 0 } },
    { pair: { kind: 'changed' as const, a: 1, b: 1 }, ops: diffWords(w('pay 500 now'), w('pay 650 by Friday')) },
    { pair: { kind: 'added' as const, b: 2 } },
    { pair: { kind: 'same' as const, a: 2, b: 3 }, noText: true, looksDifferent: true },
  ]

  it('counts pages and words', () => {
    expect(summarize(results)).toEqual({ changed: 2, added: 1, removed: 0, wordsIn: 3, wordsOut: 2 })
    expect(describeSummary(summarize(results))).toBe('2 pages changed and 1 page added. 2 words taken out and 3 put in.')
    expect(describeSummary({ changed: 0, added: 0, removed: 1, wordsIn: 0, wordsOut: 0 })).toBe('1 page taken out.')
    expect(describeSummary({ changed: 1, added: 1, removed: 1, wordsIn: 1, wordsOut: 1 })).toBe('1 page changed, 1 page added and 1 page taken out. 1 word taken out and 1 put in.')
    expect(describeSummary(summarize([{ pair: { kind: 'same', a: 0, b: 0 } }]))).toBe('No differences found.')
  })

  it('names each page by where it was and where it is now', () => {
    expect(pairLabel({ kind: 'changed', a: 1, b: 1 })).toBe('Page 2')
    expect(pairLabel({ kind: 'changed', a: 1, b: 3 })).toBe('Old page 2, now page 4')
    expect(pairLabel({ kind: 'added', b: 2 })).toBe('New page 3')
    expect(pairLabel({ kind: 'removed', a: 4 })).toBe('Old page 5, taken out')
  })

  it('shortens long unchanged stretches around a change', () => {
    const before = Array.from({ length: 30 }, (_, i) => `b${i}`)
    const after = Array.from({ length: 30 }, (_, i) => `c${i}`)
    const ops = diffWords([...before, 'old', ...after], [...before, 'new', ...after])!
    const short = withContext(ops, 3)
    expect(short).toEqual([
      { kind: 'gap' },
      { kind: 'same', words: ['b27', 'b28', 'b29'] },
      { kind: 'del', words: ['old'] },
      { kind: 'ins', words: ['new'] },
      { kind: 'same', words: ['c0', 'c1', 'c2'] },
      { kind: 'gap' },
    ])
    expect(withContext(diffWords(w('a b c'), w('a x c'))!, 3)).toEqual(diffWords(w('a b c'), w('a x c')))
  })

  it('writes a plain-text report that marks what was taken out and put in, and skips unchanged pages', () => {
    const text = reportText('v1', 'v2', [...results, { pair: { kind: 'removed', a: 3 } }, { pair: { kind: 'changed', a: 4, b: 4 }, ops: null }])
    expect(text).toContain('Comparing v1 (old) with v2 (new)')
    expect(text).toContain('--- Page 2 ---\n\npay [-500 now-] {+650 by Friday+}')
    expect(text).toContain('--- New page 3 ---\n\n(This page is new.)')
    expect(text).toContain('--- Old page 3, now page 4 ---\n\n(No text on these pages, and they look different.)')
    expect(text).toContain('--- Old page 4, taken out ---\n\n(This page is no longer there.)')
    expect(text).toContain('(This page is too long to compare word by word: its text changed.)')
    expect(text).not.toContain('--- Page 1 ---')
  })
})
