// When to take the picture: once a sheet of paper has been in view and still for a moment. Told where the paper is
// several times a second, it says what to show the person, and when to shoot. Plain arithmetic, tested on its own.
import type { Corners } from './flattenPhoto'

export type Aim =
  | 'looking' // no paper in view
  | 'closer' // paper, but too small to read well
  | 'moving' // paper, not still yet
  | 'holding' // still: about to shoot
  | 'shoot' // now
  | 'taken' // this sheet has just been taken; waiting for the next one
  | 'same' // the sheet that was taken last is back, so it isn't taken again by itself

export interface Seen {
  corners: Corners | null
  /** A small picture of what is on the paper (`printOf`), to tell one page from another. */
  print: Float32Array | null
  /** When, in milliseconds. */
  at: number
}

/** How long the paper must be still, and how far a corner may drift meanwhile, as a share of the picture's width. */
export const HOLD_MS = 800
const STILL = 0.018
/** Paper filling less of the view than this gives too few dots for small print. */
const SMALL = 0.16
/**
 * The sheet just taken is followed as the phone drifts, so that hovering over it doesn't take it twice. It has gone once it
 * has been out of view this long, or has jumped further between two looks than a hand holding a phone would move it.
 */
const GONE_MS = 350
const JUMP = 0.1
const JUMP_PER_SECOND = 0.3
/**
 * How alike two sheets' small pictures are (measured on made-up letters, forms and pages of text): one page seen twice
 * from the same place gives 0.96 or more, even dim, grainy or in shadow, and two pages 0.87 or less. Seen from somewhere
 * else, the same page can give anything from 0.6 up, so between the two nothing is assumed.
 */
export const SAME = 0.93
const OTHER = 0.8
/** Enough to ask whether a finished page was scanned twice: its corners, and so its little picture, are never quite the same again. */
export const TWIN = 0.89
/** The phone hasn't moved: close enough to where the sheet was taken for the two pictures to be compared. */
const IN_PLACE = 0.03
/** Another sheet in the same place must be seen this many times in a row: once could be a hand passing over it. */
const LOOKS = 3

const area = (c: Corners) => Math.abs(c.reduce((s, [x, y], i) => s + x * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * y, 0)) / 2
const drift = (a: Corners, b: Corners) => Math.max(...a.map(([x, y], i) => Math.hypot(x - b[i][0], y - b[i][1])))

/** How alike two pages look, from -1 to 1. */
export function alike(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

export function steadyHand() {
  /** Where the paper was when it came to rest, and since when. */
  let rest: { corners: Corners; since: number } | null = null
  let lastSeen = -Infinity
  /** The sheet last taken: where it lay and what was on it, where it is now, and whether it has gone. */
  let taken: { corners: Corners | null; print: Float32Array | null; now: Corners | null; others: number; left: boolean } | null = null

  /** Whether the sheet in view is still the one last taken. */
  const stillThere = (t: NonNullable<typeof taken>, corners: Corners, print: Float32Array | null, wait: number) => {
    if (t.now && drift(t.now, corners) > JUMP + (JUMP_PER_SECOND * Math.min(wait, 1000)) / 1000) return false
    t.now = corners
    const other = !!t.corners && !!t.print && !!print && drift(t.corners, corners) < IN_PLACE && alike(t.print, print) < OTHER
    t.others = other ? t.others + 1 : 0
    return t.others < LOOKS
  }

  return {
    /** Tells it what one look found. `progress` runs from 0 to 1 while holding. */
    see({ corners, print, at }: Seen): { aim: Aim; progress: number } {
      const wait = at - lastSeen
      if (!corners) {
        // One missed look is not the paper leaving: a hand's shadow, or a focus change.
        if (wait > GONE_MS) {
          rest = null
          if (taken) taken.left = true
        }
        return { aim: taken && !taken.left ? 'taken' : 'looking', progress: 0 }
      }
      lastSeen = at
      if (taken && !taken.left) {
        if (stillThere(taken, corners, print, wait)) return { aim: 'taken', progress: 1 }
        taken.left = true
      }
      if (area(corners) < SMALL) {
        rest = null
        return { aim: 'closer', progress: 0 }
      }
      if (!rest || drift(rest.corners, corners) > STILL) {
        rest = { corners, since: at }
        return { aim: 'moving', progress: 0 }
      }
      if (taken?.print && print && alike(taken.print, print) > SAME) return { aim: 'same', progress: 0 }
      const progress = Math.min(1, (at - rest.since) / HOLD_MS)
      return { aim: progress >= 1 ? 'shoot' : 'holding', progress }
    },
    /** Call when a picture has been taken, by itself or with the button. */
    took(corners: Corners | null, print: Float32Array | null) {
      taken = { corners, print, now: corners, others: 0, left: false }
      rest = null
    },
    /** Forgets the last sheet, so that the one in view is taken (again). */
    again() {
      taken = null
      rest = null
    },
  }
}
