// Putting one mark on other pages too: the same redaction box over a header on every page, say, or initials in the
// corner of each. No browser or PDF library in here, so all of it can be tested on its own.

import type { Mark } from './marks'

/** A page that could take a copy, with its size in points as it looks before any turn added in Cornerfold. */
export interface Target {
  id: string
  /** Its place in the document, counted from 1, to name it in messages. */
  number: number
  size: [number, number]
}

export interface RepeatPlan {
  /** The copies to add, by page id. */
  added: Record<string, Mark[]>
  /** Pages left alone because they are another size, so the mark would land somewhere else on them. */
  otherSize: number[]
  /** Pages that already have the same mark in the same place. */
  already: number[]
}

/** Sizes this close, in points, are the same paper: PDF makers round differently (A4 is 595 or 595.28 wide). */
const SAME_SIZE = 1
/** Marks this close, as a share of the page, count as the same place. */
const SAME_PLACE = 0.002

const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by
const sameSize = (a: [number, number], b: [number, number]) => near(a[0], b[0], SAME_SIZE) && near(a[1], b[1], SAME_SIZE)

/** Whether two marks are the same thing in the same place, so a second copy would add nothing. */
export function sameMark(a: Mark, b: Mark): boolean {
  if (a.kind !== b.kind || !near(a.x, b.x, SAME_PLACE) || !near(a.y, b.y, SAME_PLACE)) return false
  if ((a.kind === 'redact' && b.kind === 'redact') || (a.kind === 'image' && b.kind === 'image'))
    return near(a.w, b.w, SAME_PLACE) && near(a.h, b.h, SAME_PLACE) && (a.kind !== 'image' || a.imageId === (b as typeof a).imageId)
  if (a.kind === 'text' && b.kind === 'text') return a.size === b.size && a.text === b.text
  if (a.kind === 'note' && b.kind === 'note') return a.text === b.text
  if (a.kind === 'pen' && b.kind === 'pen') return near(a.w, b.w, SAME_PLACE) && near(a.h, b.h, SAME_PLACE) && a.points.length === b.points.length && !a.arrow === !b.arrow
  if (a.kind === 'outline' && b.kind === 'outline' && !a.round !== !b.round) return false
  if (a.kind === 'highlight' || a.kind === 'outline') return near(a.w, (b as typeof a).w, SAME_PLACE) && near(a.h, (b as typeof a).h, SAME_PLACE)
  return (a as { size: number }).size === (b as { size: number }).size
}

/**
 * Copies of `mark`, from a page of size `from`, for each target page with its own marks. A page of another size is
 * skipped and named rather than given a box in the wrong place: positions are shares of the page, so on a bigger
 * or differently shaped page the same share is somewhere else.
 */
export function planRepeat(mark: Mark, from: [number, number], targets: readonly (Target & { marks?: readonly Mark[] })[], newId: () => string): RepeatPlan {
  const plan: RepeatPlan = { added: {}, otherSize: [], already: [] }
  for (const t of targets) {
    if (!sameSize(t.size, from)) plan.otherSize.push(t.number)
    else if ((t.marks ?? []).some((m) => sameMark(m, mark))) plan.already.push(t.number)
    else plan.added[t.id] = [{ ...mark, id: newId() }]
  }
  return plan
}

/** What happened, in a sentence or two, for the person who asked. */
export function describeRepeat(plan: RepeatPlan, what: string, format: (pages: number[]) => string): string {
  const done = Object.keys(plan.added).length
  const parts = [done ? `Added the ${what} to ${done} more ${done === 1 ? 'page' : 'pages'}.` : `No pages were changed.`]
  if (plan.otherSize.length)
    parts.push(`Skipped ${plan.otherSize.length === 1 ? 'page' : 'pages'} ${format(plan.otherSize)}: ${plan.otherSize.length === 1 ? 'it is' : 'they are'} a different size, so the ${what} would land in another place.`)
  if (plan.already.length) parts.push(`${plan.already.length === 1 ? 'Page' : 'Pages'} ${format(plan.already)} already ${plan.already.length === 1 ? 'has' : 'have'} it.`)
  return parts.join(' ')
}
