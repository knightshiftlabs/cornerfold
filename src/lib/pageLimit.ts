import { MOST_PAGES, TOO_LONG } from './fileTrouble'

/** Stops a file that comes to more pages than can be open at once, as soon as that is clear. */
export function throwIfTooMany(pages: number) {
  if (pages > MOST_PAGES) throw new Error(TOO_LONG)
}
