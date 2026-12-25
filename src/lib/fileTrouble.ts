// What files may do that has to be caught: be too much to open, or fail in ways only the engine has words for.

/** What the PDF engine says when a file could be shown but can't be followed well enough to write a new one from it. */
export const DAMAGED = /parse|invalid object|xref|cannot read propert|expected instance of|undefined is not|call stack|too much recursion|is not a function/i

/**
 * The most pages open at once. A PDF only claims a number of pages, and a file of a few kilobytes can claim millions:
 * making a card for each would stop the tab before anything could be said about it.
 */
export const MOST_PAGES = 10_000
/** Said by the engine when a Word file comes to more pages than that. */
export const TOO_LONG = 'too many pages'

/** What a record holds under a name that comes from a file. A plain look-up would find JavaScript's own things under names like "constructor". */
export const own = <T>(record: Record<string, T> | undefined, name: string): T | undefined => (record && Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined)

/** What the engine's reasons for not opening an Excel or PowerPoint file begin with; the reason follows. */
export const OFFICE_TROUBLE = 'office: '
export type OfficeTrouble = 'old' | 'locked' | 'bomb' | 'empty' | 'cells' | 'bad'
