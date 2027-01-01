// Who fills in which place, when a document is made for several people to sign (Ask for signatures). A person's name is
// part of the name of each of their fields, as in "Asha Rao: Signature". So any PDF reader shows whose place it is, and
// Cornerfold knows the places again when the file comes back.

export const LONGEST_NAME = 60
/** A name as it can stand in front of a field's: the colon is what ends it. */
export const tidyName = (name: string) => name.replace(/[:\s]+/g, ' ').trim().slice(0, LONGEST_NAME).trim()

/** The whole name of a field: whose it is, and what it is for. */
export const fieldName = (m: { who?: string; name: string }) => (m.who ? `${m.who}: ${m.name}` : m.name)

/** What someone is called until their name is typed. */
export const NAMELESS = /^Signer \d+$/
export const INITIALS = /^Initials\b/
const SIGNING = /^(Signature|Initials)( \d+)?$/

/** The people asked to sign, in the order their places come, by the names of the places for a signature. */
export function peopleIn(signHere: readonly string[]) {
  const found = new Set<string>()
  for (const label of signHere) {
    const at = label.indexOf(': ')
    if (at > 0 && at <= LONGEST_NAME && SIGNING.test(label.slice(at + 2))) found.add(label.slice(0, at))
  }
  return [...found]
}

/** Takes a field's name apart, if it is for one of these people. */
export function whose(label: string, people: readonly string[]): { who?: string; what: string } {
  const who = people.find((p) => label.startsWith(`${p}: `))
  return who === undefined ? { what: label } : { who, what: label.slice(who.length + 2) }
}

/** A colour for each person's places: told apart on white paper, also by most people who are colour-blind. */
export const PERSON_COLORS = ['#1d4ed8', '#c2410c', '#0f766e', '#a21caf', '#4d7c0f', '#b91c1c'] as const
export const personColor = (i: number) => PERSON_COLORS[((i % PERSON_COLORS.length) + PERSON_COLORS.length) % PERSON_COLORS.length]

interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** Whether a signature put on a page stands in this place for one, and didn't only brush against it. */
export function standsIn(mark: Box, place: Box) {
  const w = Math.min(mark.x + mark.w, place.x + place.w) - Math.max(mark.x, place.x)
  const h = Math.min(mark.y + mark.h, place.y + place.h) - Math.max(mark.y, place.y)
  if (w <= 0 || h <= 0) return false
  return w * h >= place.w * place.h * 0.25 || w * h >= mark.w * mark.h * 0.5
}

/** What is at the top first, and from left to right among those level with it: the order a page is filled in. */
export function inReadingOrder<T>(list: readonly T[], boxOf: (t: T) => Box): T[] {
  const left = [...list].sort((a, b) => boxOf(a).y - boxOf(b).y)
  const out: T[] = []
  while (left.length) {
    // Those whose middles are level with the first one's box are on its line.
    const first = boxOf(left[0])
    const line = left.filter((t) => {
      const b = boxOf(t)
      return b.y + b.h / 2 >= first.y && b.y + b.h / 2 <= first.y + first.h
    })
    if (!line.includes(left[0])) line.unshift(left[0])
    out.push(...line.sort((a, b) => boxOf(a).x - boxOf(b).x))
    for (const t of line) left.splice(left.indexOf(t), 1)
  }
  return out
}
