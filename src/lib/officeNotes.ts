// What to say when a Word, Excel or PowerPoint file couldn't be opened, or lost something on its way to PDF.
import { MOST_PAGES, type OfficeTrouble } from './fileTrouble'
import type { OfficeNotes } from './sheetPage'

export type Office = 'word' | 'excel' | 'powerpoint'
const APPS = { word: { app: 'Word', a: 'a Word document', now: '.docx', lock: 'Protect Document' }, excel: { app: 'Excel', a: 'an Excel workbook', now: '.xlsx', lock: 'Protect Workbook' }, powerpoint: { app: 'PowerPoint', a: 'a PowerPoint presentation', now: '.pptx', lock: 'Protect Presentation' } }

export function whyNot(name: string, kind: Office, why: OfficeTrouble | 'long'): string {
  const { app, a, now, lock } = APPS[kind]
  const ending = /\.\w+$/.exec(name)?.[0].toLowerCase() ?? ''
  if (why === 'old') return `${name} is in ${app}’s older ${/^\.(doc|dot|xls|xlt|ppt|pps|pot)$/.test(ending) ? `${ending} ` : ''}format, which Cornerfold can’t read. Open it in ${app} and save it as ${now}, then add it again.`
  if (why === 'locked') return `${name} is protected in a way Cornerfold can’t open. Open it in ${app}, take the protection off (File, Info, ${lock}), then add it again.`
  if (why === 'bomb') return `${name} unpacks to far more than ${a} should, more than is safe to open here, so it was not opened.`
  if (why === 'empty') return `${name} has nothing in it to print, so there are no pages to add.`
  if (why === 'cells') return `${name} has more filled cells than Cornerfold can open. Set a print area or delete the sheets you don’t need, then add it again.`
  if (why === 'long') return `${name} comes to more pages than Cornerfold can open (the limit is ${MOST_PAGES.toLocaleString('en')}). ${kind === 'excel' ? 'Set a print area in Excel' : `Split it in ${app}`} first.`
  return `Couldn’t read ${name} as ${a}. It may be damaged, or saved by a program that writes ${now} differently.`
}

/** What didn't make it on to the pages, in a sentence or two. Null when everything did. */
export function describeOffice(name: string, kind: Office, n: OfficeNotes): string | null {
  const [sheet, sheets] = kind === 'excel' ? ['sheet', 'sheets'] : ['slide', 'slides']
  const many = (count: number, one: string, more: string) => `${count.toLocaleString('en')} ${count === 1 ? one : more}`
  const parts = [
    n.pictures && `${many(n.pictures, 'picture or chart', 'pictures or charts')} couldn’t be shown and ${n.pictures === 1 ? 'was' : 'were'} left out`,
    n.unsaved && `${many(n.unsaved, 'formula has', 'formulas have')} no saved result, so ${n.unsaved === 1 ? 'its cell is' : 'their cells are'} blank (open the file in Excel and save it to fix that)`,
    n.rules && `${many(n.rules, 'colour rule', 'colour rules')} that Excel works out as it goes ${n.rules === 1 ? 'was' : 'were'} not applied`,
    n.replaced && `${many(n.replaced, 'character', 'characters')} became “?”`,
    n.hidden && `${many(n.hidden, `hidden ${sheet} was`, `hidden ${sheets} were`)} left out`,
    n.comments && `${many(n.comments, 'comment was', 'comments were')} left out`,
    n.tracked && 'changes that were being tracked are shown as accepted',
  ].filter((p): p is string => !!p)
  return parts.length ? `${name}: ${parts.length > 1 ? `${parts.slice(0, -1).join('; ')}; and ${parts.at(-1)}` : parts[0]}.` : null
}
