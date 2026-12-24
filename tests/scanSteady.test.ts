// When the scanner takes a picture by itself: once a page has been still for a moment, once per page.
import { describe, expect, it } from 'vitest'
import type { Corners } from '../src/lib/flattenPhoto'
import { HOLD_MS, steadyHand, type Aim } from '../src/lib/scanSteady'

const LOOK = 100
const sheet = (dx = 0, dy = 0, half = 0.35): Corners => [[0.5 - half + dx, 0.5 - half + dy], [0.5 + half + dx, 0.5 - half + dy], [0.5 + half + dx, 0.5 + half + dy], [0.5 - half + dx, 0.5 + half + dy]]
/** A page's small picture, as printOf gives it: any list of numbers of length one. */
const print = (seed: number) => {
  const v = Float32Array.from({ length: 300 }, (_, i) => Math.sin(i * seed * 12.9898 + seed))
  const size = Math.hypot(...v)
  return v.map((x) => x / size)
}
const [A, B] = [print(1), print(2)]
/** The same page, `share` alike. */
const like = (a: Float32Array, share: number) => {
  const other = print(7)
  const along = a.reduce((s, v, i) => s + v * other[i], 0)
  const rest = other.map((v, i) => v - along * a[i])
  const size = Math.hypot(...rest)
  return a.map((v, i) => v * share + (rest[i] / size) * Math.sqrt(1 - share * share))
}

/** Someone holding a phone: `show` keeps something in view for a while, and pictures are taken whenever it says to. */
function person() {
  const hand = steadyHand()
  let at = 0
  let shots = 0
  let aims: Aim[] = []
  return {
    hand,
    show(ms: number, corners: ((t: number) => Corners | null) | Corners | null, p: Float32Array | null = null, look = LOOK) {
      aims = []
      for (const end = at + ms; at < end; at += look) {
        const c = typeof corners === 'function' ? corners(1 - (end - at) / ms) : corners
        const r = hand.see({ corners: c, print: c && p, at })
        aims.push(r.aim)
        if (r.aim === 'shoot') shots++, hand.took(c, c && p)
      }
      return this
    },
    get shots() {
      return shots
    },
    get aims() {
      return aims
    },
    get last() {
      return aims[aims.length - 1]
    },
  }
}

describe('taking a page', () => {
  it('waits until it has been still for a moment, then takes it once', () => {
    const p = person().show(500, null)
    expect(p.last).toBe('looking')
    p.show(HOLD_MS - LOOK, sheet(), A)
    expect(p.shots).toBe(0)
    expect(p.aims.slice(1).every((a) => a === 'holding')).toBe(true)
    p.show(3000, sheet(), A)
    expect(p.shots).toBe(1)
    expect(p.last).toBe('taken')
  })
  it('a trembling hand is still enough, a moving one isn’t', () => {
    expect(person().show(2000, (t) => sheet(Math.sin(t * 90) * 0.006), A).shots).toBe(1)
    const moving = person().show(2000, (t) => sheet(t * 0.5 - 0.25), A)
    expect(moving.shots).toBe(0)
    expect(moving.last).toBe('moving')
  })
  it('asks to come closer when the page is small, and doesn’t take it', () => {
    const p = person().show(2000, sheet(0, 0, 0.18), A)
    expect([p.shots, p.last]).toEqual([0, 'closer'])
  })
  it('a look that misses the paper doesn’t start the wait again', () => {
    let n = 0
    expect(person().show(HOLD_MS + 300, () => (++n % 4 === 0 ? null : sheet()), A).shots).toBe(1)
  })
})

describe('one picture for each page', () => {
  const taken = () => person().show(1500, sheet(), A)
  it('not again while the phone hovers, drifts or comes closer', () => {
    const p = taken()
    p.show(4000, (t) => sheet(Math.sin(t * 9) * 0.3, t * 0.2, 0.35 - t * 0.1), like(A, 0.7))
    p.show(3000, sheet(Math.sin(9) * 0.3, 0.2, 0.25), like(A, 0.7))
    expect(p.shots).toBe(1)
  })
  it('the next page, after the first has gone', () => {
    expect(taken().show(600, null).show(1500, sheet(0.02), B).shots).toBe(2)
  })
  it('the next page, moved to quickly from the first', () => {
    expect(taken().show(1500, sheet(0.3), B).shots).toBe(2)
  })
  it('the next page of a pile, in the same place, with the phone held still', () => {
    expect(taken().show(1800, sheet(0.004), B).shots).toBe(2)
  })
  it('a hand passing over the page is not a new page', () => {
    const p = taken()
    p.show(200, sheet(), B).show(1500, sheet(), like(A, 0.97))
    expect(p.shots).toBe(1)
    p.show(600, null).show(2000, sheet(0.01), like(A, 0.96)) // hidden for longer: it's the same page that comes back
    expect([p.shots, p.last]).toEqual([1, 'same'])
  })
  it('on a slow phone, whose looks are far apart, too', () => {
    const p = person().show(2500, sheet(), A, 400)
    p.show(4000, (t) => sheet(t * 0.25), like(A, 0.7), 400)
    expect(p.shots).toBe(1)
    expect(p.show(1200, null, null, 400).show(2500, sheet(), B, 400).shots).toBe(2)
  })
  it('asked for again, the same page is taken again', () => {
    const p = taken()
    p.hand.again()
    expect(p.show(1500, sheet(), A).shots).toBe(2)
  })
  it('a picture taken by hand of something that wasn’t found counts too', () => {
    const p = person().show(300, null)
    p.hand.took(null, null)
    p.show(200, null)
    expect(p.show(1500, sheet(), A).shots).toBe(1)
  })
})
